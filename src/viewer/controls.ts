/**
 * Orbit controls, pointer handlers, tool switching for creator 3D paint.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { snapWorkingToSkinCellCenter, uvToWorkingCoords, RESOLUTION_MULTIPLIER } from '../skin';
import { getHairBrushMode, hairBrushEnd, hairBrushPaint, onHairBrushModeChanged } from '../creator/hairFixBrush';
import { getTagBrush, noteTagUnderPointer, onTagEditingChanged, tagBrushEnd, tagBrushPaint } from '../creator/skinTagEditing';
import {
  getEditMode3D,
  getActiveTool,
  getBrushSize,
  getPaintBrushWorkingDimensions,
  getBrushCursorStyleFor3D,
  getPaintBrushCursorStyleFor3D,
  getLayer3DVisible,
  getLayer3DLocked,
  getLayerAndPartAtCoords,
  getPartVisible,
  paintStartFrom3D,
  paintMoveFrom3D,
  paintEndFrom3D,
  sampleColorAtWithAlpha,
  EYEDROPPER_ALPHA_THRESHOLD,
  applySampledColor,
  updateHoverInfo,
  getPartDisplayNameAtCoords,
  update3DSkinHoverPreview,
  clearSkinHoverPreview,
} from '../creator';
import {
  creatorLockFeedbackSlice,
  creatorModeSlice,
  creatorToolsSlice,
} from '../state/creatorSlices';

const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();

export type Creator3DPaintDeps = {
  getControls: () => OrbitControls;
  setControls: (c: OrbitControls) => void;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  getCharacterModel: () => THREE.Group | null;
  getRoute: () => 'creator' | 'viewer' | 'preview' | 'studio';
  onWindowResize: () => void;
  onUpdateViewPlacement: () => void;
};

function getCharacterMeshes(getCharacterModel: () => THREE.Group | null): THREE.Object3D[] {
  const model = getCharacterModel();
  if (!model) return [];
  const meshes: THREE.Object3D[] = [];
  model.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) meshes.push(obj);
  });
  return meshes;
}

function sampleColorFromRaycast(
  deps: Creator3DPaintDeps,
  clientX: number,
  clientY: number
): string | null {
  const { camera, renderer, getCharacterModel } = deps;
  const canvas = renderer.domElement;
  const rect = canvas.getBoundingClientRect();
  mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const meshes = getCharacterMeshes(getCharacterModel);
  const intersects = raycaster.intersectObjects(meshes, false);
  const layerLocked = getLayer3DLocked();
  for (const hit of intersects) {
    const uv = (hit as THREE.Intersection<THREE.Object3D> & { uv?: THREE.Vector2 }).uv;
    if (!uv) continue;
    const { x, y } = uvToWorkingCoords(uv.x, uv.y);
    const info = getLayerAndPartAtCoords(x, y);
    if (!info) continue;
    const layerVisible = getLayer3DVisible();
    const visible =
      info.side !== undefined
        ? getPartVisible(info.layer, info.side)
        : layerVisible[info.layer] !== false;
    if (!visible) continue;
    if (layerLocked[info.layer] === true) continue;
    const sample = sampleColorAtWithAlpha(x, y);
    if (sample && sample.alpha >= EYEDROPPER_ALPHA_THRESHOLD) return sample.hex;
  }
  return null;
}

/** First visible, non-transparent skin texel under the pointer (skips see-through overlay pixels). */
function raycastToVisibleSkinPixel(
  deps: Creator3DPaintDeps,
  clientX: number,
  clientY: number
): { x: number; y: number } | null {
  const { camera, renderer, getCharacterModel } = deps;
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const intersects = raycaster.intersectObjects(getCharacterMeshes(getCharacterModel), false);
  const layerVisible = getLayer3DVisible();
  for (const hit of intersects) {
    const uv = (hit as THREE.Intersection<THREE.Object3D> & { uv?: THREE.Vector2 }).uv;
    if (!uv) continue;
    const { x, y } = uvToWorkingCoords(uv.x, uv.y);
    const info = getLayerAndPartAtCoords(x, y);
    if (!info) continue;
    const visible =
      info.side !== undefined ? getPartVisible(info.layer, info.side) : layerVisible[info.layer] !== false;
    if (!visible) continue;
    const sample = sampleColorAtWithAlpha(x, y);
    if (sample && sample.alpha >= EYEDROPPER_ALPHA_THRESHOLD) return { x, y };
  }
  return null;
}

function raycastToPaintableUV(
  deps: Creator3DPaintDeps,
  clientX: number,
  clientY: number
): { u: number; v: number } | null {
  const { camera, renderer, getCharacterModel } = deps;
  const canvas = renderer.domElement;
  const rect = canvas.getBoundingClientRect();
  mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const meshes = getCharacterMeshes(getCharacterModel);
  const intersects = raycaster.intersectObjects(meshes, false);
  const layerLocked = getLayer3DLocked();
  for (const hit of intersects) {
    const uv = (hit as THREE.Intersection<THREE.Object3D> & { uv?: THREE.Vector2 }).uv;
    if (!uv) continue;
    const { x, y } = uvToWorkingCoords(uv.x, uv.y);
    const info = getLayerAndPartAtCoords(x, y);
    if (!info) continue;
    const layerVisible = getLayer3DVisible();
    const visible =
      info.side !== undefined
        ? getPartVisible(info.layer, info.side)
        : layerVisible[info.layer] !== false;
    if (!visible) continue;
    if (layerLocked[info.layer] === true) continue;
    return { u: uv.x, v: uv.y };
  }
  return null;
}

/** Returns layer info for first visible hit (including locked). Used for lock feedback when paint is blocked. */
function raycastToVisibleLayer(
  deps: Creator3DPaintDeps,
  clientX: number,
  clientY: number
): { layer: string; isLocked: boolean } | null {
  const { camera, renderer, getCharacterModel } = deps;
  const canvas = renderer.domElement;
  const rect = canvas.getBoundingClientRect();
  mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const meshes = getCharacterMeshes(getCharacterModel);
  const intersects = raycaster.intersectObjects(meshes, false);
  const layerLocked = getLayer3DLocked();
  const layerVisible = getLayer3DVisible();
  for (const hit of intersects) {
    const uv = (hit as THREE.Intersection<THREE.Object3D> & { uv?: THREE.Vector2 }).uv;
    if (!uv) continue;
    const { x, y } = uvToWorkingCoords(uv.x, uv.y);
    const info = getLayerAndPartAtCoords(x, y);
    if (!info) continue;
    const visible =
      info.side !== undefined
        ? getPartVisible(info.layer, info.side)
        : layerVisible[info.layer] !== false;
    if (!visible) continue;
    return { layer: info.layer, isLocked: layerLocked[info.layer] === true };
  }
  return null;
}

export function updateOrbitControlsForEditMode(
  controls: OrbitControls,
  getRoute: () => 'creator' | 'viewer' | 'preview' | 'studio'
): void {
  if (getRoute() !== 'creator') return;
  if (getEditMode3D()) {
    const isNavigate = getActiveTool() === 'navigate';
    controls.mouseButtons = {
      LEFT: isNavigate ? THREE.MOUSE.ROTATE : null,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE
    };
  } else {
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  }
}

export function updateCreator3DCanvasCursor(
  renderer: THREE.WebGLRenderer,
  getRoute: () => 'creator' | 'viewer' | 'preview' | 'studio'
): void {
  const canvas = renderer.domElement;
  if (getRoute() !== 'creator' || !getEditMode3D()) {
    canvas.style.cursor = '';
    return;
  }
  const tool = getActiveTool();
  if (tool === 'pencil' || tool === 'eraser' || tool === 'fill') {
    canvas.style.cursor = getBrushCursorStyleFor3D(getBrushSize());
  } else if (tool === 'paintBrush') {
    const { w, h } = getPaintBrushWorkingDimensions();
    canvas.style.cursor = getPaintBrushCursorStyleFor3D(w, h);
  } else if (tool === 'eyedropper') {
    canvas.style.cursor = 'crosshair';
  } else {
    canvas.style.cursor = '';
  }
}

export function recreateOrbitControls(
  camera: THREE.PerspectiveCamera,
  renderer: THREE.WebGLRenderer,
  /** When re-attaching the canvas (e.g. 2D → 3D), keep orbit target so wardrobe/focused presets aren’t lost. */
  previousControls?: OrbitControls | null
): OrbitControls {
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  if (previousControls) {
    controls.target.copy(previousControls.target);
  } else {
    controls.target.set(0, 1, 0);
  }
  controls.update();
  return controls;
}

export function resetCameraFor2DPreview(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls
): void {
  camera.position.set(0, 1.5, 4);
  controls.target.set(0, 1, 0);
  controls.update();
}

export function setupCreator3DPaint(deps: Creator3DPaintDeps): void {
  const { getControls, renderer } = deps;
  const canvas = renderer.domElement;
  let is3DPainting = false;
  let isHairBrushing = false;
  let controlsTemporarilyDisabled = false;

  /** Brushes on the model that aren't colors: Me tab hair spot-correction, or the Parts tag brush (Me and 3D tabs). */
  const meBrushOn = () => getHairBrushMode() != null || (getTagBrush() != null && (document.body.dataset.editMode === 'style' || document.body.dataset.editMode === '3d'));
  const hairBrushAt = (clientX: number, clientY: number): boolean => {
    const hit = raycastToVisibleSkinPixel(deps, clientX, clientY);
    if (!hit) return false;
    const x = Math.floor(hit.x / RESOLUTION_MULTIPLIER);
    const y = Math.floor(hit.y / RESOLUTION_MULTIPLIER);
    if (getHairBrushMode()) hairBrushPaint(x, y);
    else tagBrushPaint(x, y);
    return true;
  };
  /** Last brush point on screen, so a fast drag is filled in instead of leaving gaps. */
  let lastBrushPoint: { x: number; y: number } | null = null;
  const BRUSH_STEP_PX = 4;
  const brushStrokeTo = (clientX: number, clientY: number) => {
    const from = lastBrushPoint ?? { x: clientX, y: clientY };
    const steps = Math.max(1, Math.ceil(Math.hypot(clientX - from.x, clientY - from.y) / BRUSH_STEP_PX));
    for (let i = 1; i <= steps; i++) hairBrushAt(from.x + ((clientX - from.x) * i) / steps, from.y + ((clientY - from.y) * i) / steps);
    lastBrushPoint = { x: clientX, y: clientY };
  };
  /**
   * While one of these brushes is on, a drag that starts on the model paints; a drag that
   * starts off the model, or with the right button, turns it.
   */
  const updateHairBrushCursor = () => {
    if (deps.getRoute() === 'creator' && meBrushOn()) {
      canvas.style.cursor = 'crosshair';
      getControls().mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    } else {
      updateOrbitControlsForEditMode(getControls(), deps.getRoute);
      updateCreator3DCanvasCursor(renderer, deps.getRoute);
    }
  };
  onHairBrushModeChanged(updateHairBrushCursor);
  onTagEditingChanged(updateHairBrushCursor);

  const refreshControls = () => {
    if (controlsTemporarilyDisabled) return;
    clearSkinHoverPreview();
    updateOrbitControlsForEditMode(getControls(), deps.getRoute);
    deps.onUpdateViewPlacement();
    updateCreator3DCanvasCursor(renderer, deps.getRoute);
  };

  const releasePaintControl = () => {
    if (!controlsTemporarilyDisabled) return;
    controlsTemporarilyDisabled = false;
    getControls().enabled = true;
    updateHairBrushCursor();
  };

  function handlePointerDown(e: MouseEvent) {
    if (deps.getRoute() === 'creator' && meBrushOn() && e.button === 0) {
      if (!raycastToVisibleSkinPixel(deps, e.clientX, e.clientY)) return;
      controlsTemporarilyDisabled = true;
      getControls().enabled = false;
      isHairBrushing = true;
      lastBrushPoint = null;
      brushStrokeTo(e.clientX, e.clientY);
      e.preventDefault();
      return;
    }
    if (deps.getRoute() !== 'creator' || !getEditMode3D()) return;
    if (e.button !== 0) return;
    const activeTool = getActiveTool();
    if (activeTool === 'navigate') return;
    controlsTemporarilyDisabled = true;
    getControls().enabled = false;
    if (activeTool === 'eyedropper' || e.altKey) {
      clearSkinHoverPreview();
      const hex = sampleColorFromRaycast(deps, e.clientX, e.clientY);
      if (hex) applySampledColor(hex);
      releasePaintControl();
      return;
    }
    const uv = raycastToPaintableUV(deps, e.clientX, e.clientY);
    if (!uv) {
      clearSkinHoverPreview();
      const visibleHit = raycastToVisibleLayer(deps, e.clientX, e.clientY);
      if (visibleHit?.isLocked) {
        creatorLockFeedbackSlice.notify({ layer: visibleHit.layer });
      }
      releasePaintControl();
      return;
    }
    const { x, y } = uvToWorkingCoords(uv.u, uv.v);
    paintStartFrom3D(x, y);
    is3DPainting = true;
    e.preventDefault();
  }

  function handlePointerMove(e: MouseEvent) {
    if (deps.getRoute() === 'creator' && getTagBrush() && !isHairBrushing) {
      const hit = raycastToVisibleSkinPixel(deps, e.clientX, e.clientY);
      noteTagUnderPointer(hit ? { x: Math.floor(hit.x / RESOLUTION_MULTIPLIER), y: Math.floor(hit.y / RESOLUTION_MULTIPLIER) } : null);
    }
    if (isHairBrushing) {
      brushStrokeTo(e.clientX, e.clientY);
      e.preventDefault();
      return;
    }
    if (deps.getRoute() !== 'creator' || !getEditMode3D()) return;
    const activeTool = getActiveTool();
    const eyedropperHoverColor = activeTool === 'eyedropper'
      ? sampleColorFromRaycast(deps, e.clientX, e.clientY)
      : null;
    const uv = raycastToPaintableUV(deps, e.clientX, e.clientY);
    if (uv) {
      let { x, y } = uvToWorkingCoords(uv.u, uv.v);
      if (activeTool === 'paintBrush') {
        const s = snapWorkingToSkinCellCenter(x, y);
        x = s.x;
        y = s.y;
      }
      const part = getPartDisplayNameAtCoords(x, y);
      const skinX = Math.floor(x / 2);
      const skinY = Math.floor(y / 2);
      updateHoverInfo(part, skinX, skinY, eyedropperHoverColor);
    } else {
      updateHoverInfo(null, -1, -1, null);
    }

    if (!is3DPainting) {
      if (
        (activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'paintBrush') &&
        !e.altKey &&
        uv
      ) {
        const { x, y } = uvToWorkingCoords(uv.u, uv.v);
        update3DSkinHoverPreview(x, y);
      } else {
        clearSkinHoverPreview();
      }
    }

    if (!is3DPainting) return;
    const paintUv = raycastToPaintableUV(deps, e.clientX, e.clientY);
    if (!paintUv) return;
    const { x, y } = uvToWorkingCoords(paintUv.u, paintUv.v);
    paintMoveFrom3D(x, y);
    e.preventDefault();
  }

  function handle3DCanvasLeave() {
    if (deps.getRoute() === 'creator' && getEditMode3D()) {
      clearSkinHoverPreview();
      updateHoverInfo(null, -1, -1);
    }
  }

  function handlePointerUp(e: MouseEvent) {
    if (e.button !== 0) return;
    if (isHairBrushing) {
      isHairBrushing = false;
      hairBrushEnd();
      tagBrushEnd();
      controlsTemporarilyDisabled = false;
      getControls().enabled = true;
      updateHairBrushCursor();
      return;
    }
    if (is3DPainting) {
      paintEndFrom3D();
      is3DPainting = false;
      e.preventDefault();
    }
    releasePaintControl();
  }

  // Runs before the orbit controls see the press, so a brush stroke on the model never also turns it.
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || deps.getRoute() !== 'creator' || !meBrushOn()) return;
    if (!raycastToVisibleSkinPixel(deps, e.clientX, e.clientY)) return;
    controlsTemporarilyDisabled = true;
    getControls().enabled = false;
  }, { capture: true });
  canvas.addEventListener('mousedown', handlePointerDown);
  canvas.addEventListener('mousemove', handlePointerMove);
  canvas.addEventListener('mouseup', handlePointerUp);
  window.addEventListener('mouseup', handlePointerUp);
  canvas.addEventListener('mouseleave', (e) => {
    handle3DCanvasLeave();
    handlePointerUp(e);
  });
  canvas.addEventListener('mouseenter', () => {
    updateHairBrushCursor();
  });

  creatorModeSlice.subscribe(() => {
    refreshControls();
    updateHairBrushCursor();
  });
  creatorToolsSlice.subscribe(() => {
    refreshControls();
  });
  document.addEventListener('keydown', () => {
    // Keyboard tool shortcuts (B/P/E/G/H) update creator state; sync controls/cursor immediately.
    refreshControls();
  });
  refreshControls();
}
