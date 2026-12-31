/**
 * Daily intro export (dev only): renders a studio routine on the primary character, frame by
 * frame at a fixed time step, into one transparent PNG sprite sheet. Driven by
 * `scripts/export-daily-intros.mjs` through `window.__introExport`; the Minecraft "Daily Intro"
 * mod plays the sheet when the player wakes up in that outfit.
 *
 * Everything for one clip happens in a single synchronous loop, so the app's own animation loop
 * never runs between frames and the result does not depend on how fast the machine is.
 */
import * as THREE from 'three';
import { shotAt, type IntroCameraKey, type Shot } from './introCamera';
import { routineWeightsAt, stepAtTime, totalDuration, type RoutineStep } from '../animation/studioRoutine';
import type { CharacterState } from '../controllers/characterTypes';
import type { SavedSequenceStep } from '../domain/sequences';
import { ARM_MODEL_PATHS, type ArmModel } from '../skin/armModel';
import { getLightingPreset, setLightingPreset, type LightingPresetId } from '../viewer/scene';
import { captureStagePhoto } from '../viewer/stagePhoto';

export type IntroExportDeps = {
  getCharacter: () => CharacterState | undefined;
  getSceneContext: () => { scene: THREE.Scene; renderer: THREE.WebGLRenderer } | null;
  switchSkin: (skinPath: string) => void;
  setModel: (modelPath: string) => Promise<void>;
  /** Visual heading of the character (radians); the camera stands in front of it. */
  getFacing: () => number;
  isStudioActive: () => boolean;
};

/**
 * One clip in an intro step. `at` starts the clip that many seconds in when the step begins, so a
 * step can open on the good part of a long clip. A step that repeats the previous step's clip
 * with `timeScale: 0` and no `at` holds the pose the clip had reached.
 */
export type IntroLayer = { name: string; weight: number; timeScale?: number; at?: number };
export type IntroStep = SavedSequenceStep | { type: 'blend'; layers: IntroLayer[]; duration?: number };

export type IntroExportOptions = {
  skinUrl: string;
  armModel: ArmModel;
  steps: IntroStep[];
  camera?: IntroCameraKey[];
  fps?: number;
  frameWidth?: number;
  frameHeight?: number;
  columns?: number;
  /** Lighting look for the recording; the app's current look is put back afterwards. */
  lighting?: LightingPresetId;
};

export type IntroExportResult = {
  /** PNG data URL of the sprite sheet (frames left to right, top to bottom). */
  sheet: string;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  frameCount: number;
  fps: number;
};

/** World-space band the frame shows, feet to above the head, with room for jumps and flips. */
const VIEW_BOTTOM = -0.25;
const VIEW_TOP = 2.75;
const CAMERA_FOV = 28;

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

async function waitFor(test: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const start = performance.now();
  while (!test()) {
    if (performance.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

/** Saved steps as fixed-length routine steps (a single clip becomes a one-layer blend). */
export function toRoutineSteps(steps: readonly IntroStep[]): RoutineStep[] {
  return steps.map((s): RoutineStep => {
    const duration = s.duration ?? 1;
    if (s.type === 'blend') return { type: 'blend', layers: s.layers, duration };
    if (s.type === 'animation') return { type: 'blend', layers: [{ name: s.name, weight: 1 }], duration };
    return { type: 'pause', duration };
  });
}

function applyWeights(char: CharacterState, weights: Map<string, { weight: number; timeScale: number }>): void {
  for (const [key, action] of Object.entries(char.actions)) {
    const r = weights.get(key);
    if (r) {
      if (!action.isRunning()) {
        action.reset();
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.clampWhenFinished = false;
        action.play();
      }
      action.enabled = true;
      action.paused = false;
      action.setEffectiveTimeScale(r.timeScale);
      action.setEffectiveWeight(r.weight);
    } else if (action.isRunning()) {
      action.stop();
    }
  }
}

/**
 * Turn off the rig's specular highlight: on flat block faces it covers a whole face or chest at
 * once and washes the skin out to white in some poses. Returns a function that puts it back.
 */
function muteSpecular(model: THREE.Object3D): () => void {
  const restore: Array<() => void> = [];
  model.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const mat = m as THREE.MeshPhongMaterial;
      if (!mat?.specular?.isColor) continue;
      const was = mat.specular.clone();
      mat.specular.setScalar(0);
      restore.push(() => mat.specular.copy(was));
    }
  });
  return () => restore.forEach((fn) => fn());
}


function placeCamera(camera: THREE.PerspectiveCamera, origin: THREE.Vector3, facing: number, shot: Shot): void {
  const fullBodyDistance = (VIEW_TOP - VIEW_BOTTOM) / 2 / Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
  const distance = fullBodyDistance / Math.max(0.2, shot.zoom);
  const yaw = facing + THREE.MathUtils.degToRad(shot.yaw);
  const lookY = origin.y + shot.lookY;
  camera.position.set(origin.x + Math.sin(yaw) * distance, lookY + shot.height / Math.max(0.2, shot.zoom), origin.z + Math.cos(yaw) * distance);
  camera.lookAt(origin.x, lookY, origin.z);
  camera.updateMatrixWorld(true);
}

/**
 * Opaque in the middle, fading to nothing over the outer 8% of the width on every side, so a
 * close-up that runs past the frame melts away instead of ending in a straight cut.
 */
function softEdgeMask(width: number, height: number): HTMLCanvasElement {
  const mask = document.createElement('canvas');
  mask.width = width;
  mask.height = height;
  const g = mask.getContext('2d');
  if (!g) throw new Error('No 2D canvas');
  const feather = Math.round(width * 0.08);
  const image = g.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const edge = Math.min(x, y, width - 1 - x, height - 1 - y);
      image.data[(y * width + x) * 4 + 3] = Math.round(255 * THREE.MathUtils.smoothstep(edge, 0, feather));
    }
  }
  g.putImageData(image, 0, 0);
  return mask;
}

/** Seek clips that the step starting at `index` wants to open part-way in. */
function seekStepClips(char: CharacterState, step: IntroStep | undefined): void {
  if (step?.type !== 'blend') return;
  for (const layer of step.layers as IntroLayer[]) {
    const action = char.actions[layer.name];
    if (action && layer.at != null) action.time = layer.at;
  }
}

export function installIntroExport(deps: IntroExportDeps): void {
  const api = {
    ready: (): boolean => !!deps.getCharacter() && deps.isStudioActive(),

    /** Length in seconds of every loaded clip, for tuning routine step lengths. */
    clipDurations(): Record<string, number> {
      const char = deps.getCharacter();
      const out: Record<string, number> = {};
      for (const [key, clip] of Object.entries(char?.clips ?? {})) out[key] = Math.round(clip.duration * 1000) / 1000;
      return out;
    },

    async render(options: IntroExportOptions): Promise<IntroExportResult> {
      const fps = options.fps ?? 16;
      const frameWidth = options.frameWidth ?? 400;
      const frameHeight = options.frameHeight ?? 600;
      const steps = toRoutineSteps(options.steps);
      const frameCount = Math.floor(totalDuration(steps) * fps);
      if (frameCount <= 0) throw new Error('The routine is empty');
      const columns = options.columns ?? Math.ceil(Math.sqrt((frameCount * frameHeight) / frameWidth));

      await waitFor(api.ready, 30_000, 'the studio');
      deps.switchSkin(options.skinUrl);
      await waitFor(() => deps.getCharacter()?.currentSkin === options.skinUrl, 15_000, 'the skin');
      // Let the automatic arm-model detection finish its own swap before forcing ours.
      await sleep(400);
      await deps.setModel(ARM_MODEL_PATHS[options.armModel]);
      await sleep(100);

      const ctx = deps.getSceneContext();
      const char = deps.getCharacter();
      if (!ctx || !char) throw new Error('No scene or character');

      const source = ctx.renderer.domElement;
      const camera = new THREE.PerspectiveCamera(CAMERA_FOV, source.width / source.height, 0.1, 100);
      const origin = char.container.position.clone();
      const facing = deps.getFacing();
      const cameraKeys = options.camera ?? [];
      // The frame is the centre column of the render, full height.
      const cropWidth = Math.min(source.width, Math.round((source.height * frameWidth) / frameHeight));
      const cropX = Math.round((source.width - cropWidth) / 2);

      const sheet = document.createElement('canvas');
      sheet.width = columns * frameWidth;
      sheet.height = Math.ceil(frameCount / columns) * frameHeight;
      const g = sheet.getContext('2d');
      if (!g) throw new Error('No 2D canvas');
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';

      const lightingWas = getLightingPreset();
      if (options.lighting) setLightingPreset(options.lighting);
      const restoreSpecular = muteSpecular(char.model);
      for (const action of Object.values(char.actions)) action.stop();
      const cellCanvas = document.createElement('canvas');
      cellCanvas.width = frameWidth;
      cellCanvas.height = frameHeight;
      const cell = cellCanvas.getContext('2d');
      if (!cell) throw new Error('No 2D canvas');
      const edgeMask = softEdgeMask(frameWidth, frameHeight);

      const dt = 1 / fps;
      let stepIndex = -1;
      for (let i = 0; i < frameCount; i++) {
        applyWeights(char, routineWeightsAt(steps, i * dt));
        const index = stepAtTime(steps, i * dt)?.index ?? stepIndex;
        if (index !== stepIndex) {
          stepIndex = index;
          seekStepClips(char, options.steps[index]);
        }
        char.mixer.update(i === 0 ? 0 : dt);
        placeCamera(camera, origin, facing, shotAt(cameraKeys, i * dt));
        const photo = captureStagePhoto({ scene: ctx.scene, camera, renderer: ctx.renderer }, { transparent: true });
        if (!photo) throw new Error('Capture failed');
        cell.globalCompositeOperation = 'copy';
        cell.drawImage(photo, cropX, 0, cropWidth, source.height, 0, 0, frameWidth, frameHeight);
        cell.globalCompositeOperation = 'destination-in';
        cell.drawImage(edgeMask, 0, 0);
        g.drawImage(cellCanvas, (i % columns) * frameWidth, Math.floor(i / columns) * frameHeight);
      }

      restoreSpecular();
      if (options.lighting) setLightingPreset(lightingWas);

      return { sheet: sheet.toDataURL('image/png'), frameWidth, frameHeight, columns, frameCount, fps };
    },
  };
  (window as unknown as Record<string, unknown>).__introExport = api;
}
