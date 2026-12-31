/**
 * Daily intro export (dev only): renders a studio routine on the primary character, frame by
 * frame at a fixed time step, into transparent PNGs. Driven by
 * `scripts/export-daily-intros.mjs` through `window.__introExport`; the Minecraft "Daily Intro"
 * mod plays the frames when the player wakes up in that outfit.
 *
 * Everything for one clip happens in a single synchronous loop, so the app's own animation loop
 * never runs between frames and the result does not depend on how fast the machine is.
 */
import * as THREE from 'three';
import { applyClipWeights, seekStepClips } from '../animation/clipWeights';
import { INTRO_FOV, shotAt, shotPose } from '../animation/introCamera';
import { routineWeightsAt, stepAtTime, toRoutineSteps, totalDuration } from '../animation/studioRoutine';
import { routineMomentAt, type RoutineMoment } from '../animation/routineMoment';
import type { ResolvedLayer } from '../animation/studioMix';
import { introFrameSize, introStageCenter, type IntroCameraKey, type IntroDancers } from '../domain/dailyIntro';
import { stageToWorld } from '../domain/groupDance';
import type { CharacterState } from '../controllers/characterTypes';
import { dressCharacter, sleep, waitFor, type DressDeps } from '../controllers/dressCharacter';
import type { SavedSequenceStep } from '../domain/sequences';
import type { ArmModel } from '../skin/armModel';
import { getLightingPreset, setLightingPreset, type LightingPresetId } from '../viewer/scene';
import { captureStagePhoto } from '../viewer/stagePhoto';

export type IntroExportDeps = DressDeps & {
  getSceneContext: () => { scene: THREE.Scene; renderer: THREE.WebGLRenderer } | null;
  /** Visual heading of the character (radians); the camera stands in front of it. */
  getFacing: () => number;
  isStudioActive: () => boolean;
  /** Backup dancers: bring a group on stage (null sends it home) and move it along with the lead. */
  dancers: {
    cast: (dancers: IntroDancers | null) => void;
    onStage: () => CharacterState[];
    update: (delta: number, leadWeights: Map<string, ResolvedLayer>, routineNear: (offset: number) => RoutineMoment) => void;
  };
};

export type IntroExportOptions = {
  skinUrl: string;
  armModel: ArmModel;
  steps: SavedSequenceStep[];
  camera?: IntroCameraKey[];
  dancers?: IntroDancers;
  fps?: number;
  frameWidth?: number;
  frameHeight?: number;
  /** Lighting look for the recording; the app's current look is put back afterwards. */
  lighting?: LightingPresetId;
};

export type IntroExportResult = {
  /** One PNG data URL per frame. */
  frames: string[];
  width: number;
  height: number;
  fps: number;
};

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
      const frameWidth = options.frameWidth ?? introFrameSize(options.dancers).width;
      const frameHeight = options.frameHeight ?? introFrameSize(options.dancers).height;
      const steps = toRoutineSteps(options.steps);
      const frameCount = Math.floor(totalDuration(steps) * fps);
      if (frameCount <= 0) throw new Error('The routine is empty');

      await waitFor(api.ready, 30_000, 'the studio');
      await dressCharacter(deps, options.skinUrl, options.armModel);
      const group = options.dancers;
      deps.dancers.cast(group ?? null);
      await waitFor(() => deps.dancers.onStage().length === (group?.count ?? 0), 60_000, 'the backup dancers');
      await sleep(100);

      const ctx = deps.getSceneContext();
      const char = deps.getCharacter();
      if (!ctx || !char) throw new Error('No scene or character');

      const source = ctx.renderer.domElement;
      const camera = new THREE.PerspectiveCamera(INTRO_FOV, source.width / source.height, 0.1, 100);
      const facing = deps.getFacing();
      const shift = stageToWorld(introStageCenter(group), facing);
      const center = char.container.position.clone().add(new THREE.Vector3(shift.x, 0, shift.z));
      const cameraKeys = options.camera ?? [];
      // The frame is the centre column of the render, full height.
      const cropWidth = Math.round((source.height * frameWidth) / frameHeight);
      if (cropWidth > source.width) throw new Error('The window is too narrow for this frame');
      const cropX = Math.round((source.width - cropWidth) / 2);

      const lightingWas = getLightingPreset();
      if (options.lighting) setLightingPreset(options.lighting);
      const restoreSpecular = [char, ...deps.dancers.onStage()].map((c) => muteSpecular(c.model));
      for (const action of Object.values(char.actions)) action.stop();
      const cellCanvas = document.createElement('canvas');
      cellCanvas.width = frameWidth;
      cellCanvas.height = frameHeight;
      const cell = cellCanvas.getContext('2d');
      if (!cell) throw new Error('No 2D canvas');
      cell.imageSmoothingEnabled = true;
      cell.imageSmoothingQuality = 'high';
      const frames: string[] = [];
      const edgeMask = softEdgeMask(frameWidth, frameHeight);

      const dt = 1 / fps;
      const clipLength = (name: string) => char.actions[name]?.getClip().duration ?? 0;
      let stepIndex = -1;
      for (let i = 0; i < frameCount; i++) {
        const weights = routineWeightsAt(steps, i * dt);
        applyClipWeights(char.actions, weights);
        const index = stepAtTime(steps, i * dt)?.index ?? stepIndex;
        if (index !== stepIndex) {
          stepIndex = index;
          seekStepClips(char.actions, steps[index]);
        }
        char.mixer.update(i === 0 ? 0 : dt);
        if (group) deps.dancers.update(i === 0 ? 0 : dt, weights, (offset) => routineMomentAt(steps, i * dt + offset, clipLength));
        const pose = shotPose(shotAt(cameraKeys, i * dt), center, facing);
        camera.position.copy(pose.position);
        camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
        camera.updateMatrixWorld(true);
        const photo = captureStagePhoto({ scene: ctx.scene, camera, renderer: ctx.renderer }, { transparent: true });
        if (!photo) throw new Error('Capture failed');
        cell.globalCompositeOperation = 'copy';
        cell.drawImage(photo, cropX, 0, cropWidth, source.height, 0, 0, frameWidth, frameHeight);
        cell.globalCompositeOperation = 'destination-in';
        cell.drawImage(edgeMask, 0, 0);
        frames.push(cellCanvas.toDataURL('image/png'));
      }

      restoreSpecular.forEach((restore) => restore());
      if (options.lighting) setLightingPreset(lightingWas);

      return { frames, width: frameWidth, height: frameHeight, fps };
    },
  };
  (window as unknown as Record<string, unknown>).__introExport = api;
}
