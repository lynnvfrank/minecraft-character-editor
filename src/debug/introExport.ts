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
import { routineWeightsAt, totalDuration, type RoutineStep } from '../animation/studioRoutine';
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

export type IntroExportOptions = {
  skinUrl: string;
  armModel: ArmModel;
  steps: SavedSequenceStep[];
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
/** Slightly off-centre, like the studio's own three-quarter framing but closer to straight on. */
const CAMERA_SIDE_RAD = 0.22;

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

async function waitFor(test: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const start = performance.now();
  while (!test()) {
    if (performance.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

/** Saved steps as fixed-length routine steps (a single clip becomes a one-layer blend). */
export function toRoutineSteps(steps: readonly SavedSequenceStep[]): RoutineStep[] {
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

function frameCamera(char: CharacterState, facing: number, aspect: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, aspect, 0.1, 100);
  const p = char.container.position;
  const centerY = p.y + (VIEW_TOP + VIEW_BOTTOM) / 2;
  const distance = (VIEW_TOP - VIEW_BOTTOM) / 2 / Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
  const yaw = facing + CAMERA_SIDE_RAD;
  camera.position.set(p.x + Math.sin(yaw) * distance, centerY + 0.25, p.z + Math.cos(yaw) * distance);
  camera.lookAt(p.x, centerY, p.z);
  camera.updateMatrixWorld(true);
  return camera;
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
      const camera = frameCamera(char, deps.getFacing(), source.width / source.height);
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
      const dt = 1 / fps;
      for (let i = 0; i < frameCount; i++) {
        applyWeights(char, routineWeightsAt(steps, i * dt));
        char.mixer.update(i === 0 ? 0 : dt);
        const photo = captureStagePhoto({ scene: ctx.scene, camera, renderer: ctx.renderer }, { transparent: true });
        if (!photo) throw new Error('Capture failed');
        g.drawImage(
          photo,
          cropX, 0, cropWidth, source.height,
          (i % columns) * frameWidth, Math.floor(i / columns) * frameHeight, frameWidth, frameHeight
        );
      }

      restoreSpecular();
      if (options.lighting) setLightingPreset(lightingWas);

      return { sheet: sheet.toDataURL('image/png'), frameWidth, frameHeight, columns, frameCount, fps };
    },
  };
  (window as unknown as Record<string, unknown>).__introExport = api;
}
