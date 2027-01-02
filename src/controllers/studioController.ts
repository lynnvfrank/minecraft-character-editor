/**
 * Dance studio (`#/studio`): drives the primary character's AnimationMixer directly from a
 * StudioMix (clips and their weights). The math lives in `animation/studioMix.ts`;
 * this module only applies it to actions and owns enter/exit. It also previews a routine
 * (`animation/studioRoutine.ts`) by applying the routine's weights instead of the mix's.
 *
 * The studio is its own stage: it is updated from the main loop's `onWorldUpdate` hook, the home world (block village, crowd) is hidden on this route, and the idle AI
 * doesn't run, so nothing walks the character away.
 */
import * as THREE from 'three';
import { createSubscribable, type Unsubscribe } from '../lib/subscribable';
import { logger } from '../lib';
import {
  clamp,
  createEmptyMix,
  dominantClip,
  resolveMixWeights,
  type StudioMix,
} from '../animation/studioMix';
import { routineWeightsAt, stepAtTime, totalDuration, type RoutineStep } from '../animation/studioRoutine';
import { atDanceSpeed, danceSpeedAt, type SlowMoment } from '../animation/slowMotion';
import { routineMomentAt, type RoutineMoment } from '../animation/routineMoment';
import { applyClipWeights, seekStepClips } from '../animation/clipWeights';
import { INTRO_FOV, shotAt, shotFromView, shotPose, type Shot } from '../animation/introCamera';
import { stageToWorld, type StageOffset } from '../domain/groupDance';
import type { IntroCameraKey } from '../domain/dailyIntro';
import type { CharacterState } from './characterTypes';

export type StudioControllerDeps = {
  getCharacter: () => CharacterState | undefined;
  /** Stop any running sequence/walk so it doesn't fight the studio for the mixer. */
  stopSequences: () => void;
  getSceneContext: () => { camera: THREE.PerspectiveCamera; controls: { target: THREE.Vector3; update: () => void } } | null;
  /** Visual heading of the character (radians), used to put the camera in front of it. */
  getFacing: () => number;
};

/** Read-only view of the studio for the panel. */
export type StudioSnapshot = {
  mix: StudioMix;
  /** Effective weights being applied right now (after normalization). */
  applied: Map<string, { weight: number; timeScale: number }>;
  /** Step of the routine that is playing, or null when none is. */
  routineIndex: number | null;
  /** Seconds into the routine on screen, playing or held; null when the live mix is in control. */
  routineTime: number | null;
  /** The routine is standing still at `routineTime`. */
  routineHeld: boolean;
  /** A routine is waiting for the next bar line of the beat before it starts. */
  routinePending: boolean;
};

export type RoutinePlayOptions = {
  /** Start this many seconds in. */
  from?: number;
  /** Camera moves to play along, around a point on stage; the user's view comes back afterwards. */
  camera?: { keys: readonly IntroCameraKey[]; center: StageOffset } | null;
  /** Where the dance runs slower. */
  slow?: readonly SlowMoment[];
  /** Stand still where it stops or ends, for the timeline, instead of going back to the live mix. */
  thenHold?: boolean;
};

const EXIT_FADE_SEC = 0.3;

export function createStudioController(deps: StudioControllerDeps) {
  let mix: StudioMix = createEmptyMix();
  let applied = new Map<string, { weight: number; timeScale: number }>();
  let active = false;
  const slice = createSubscribable();
  /** Action set the mix was last applied to; changes when the character loads or its rig swaps. */
  let appliedTo: Record<string, THREE.AnimationAction> | null = null;
  /**
   * Routine preview. While set, it (not the mix) decides the weights, so the two never fight
   * over the mixer; the mix itself is left alone and takes over again when the preview ends.
   * Any edit to the mix ends the preview.
   */
  let routine: {
    steps: readonly RoutineStep[];
    time: number;
    total: number;
    startAt: number | null;
    /** Step whose clips were last sent to their starting points. */
    seekedStep: number | null;
    camera: RoutinePlayOptions['camera'];
    slow: readonly SlowMoment[];
    thenHold: boolean;
    held: boolean;
    /** The clips have been put where they belong at `time`; from there the mixer runs them. */
    placed: boolean;
  } | null = null;
  /** The user's own view while camera moves play. */
  let viewBefore: { position: THREE.Vector3; target: THREE.Vector3; fov: number } | null = null;
  /** The view before camera shots first moved it, for leaving the studio. */
  let viewToLeaveWith: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;

  function setLens(camera: THREE.PerspectiveCamera, fov: number): void {
    if (camera.fov === fov) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  function endRoutine(): void {
    routine = null;
    const ctx = viewBefore && deps.getSceneContext();
    if (ctx && viewBefore) {
      ctx.camera.position.copy(viewBefore.position);
      ctx.controls.target.copy(viewBefore.target);
      setLens(ctx.camera, viewBefore.fov);
      ctx.camera.lookAt(ctx.controls.target);
    }
    viewBefore = null;
  }

  /** Where the camera moves circle around, in the world. */
  function stageCenter(offset: StageOffset): THREE.Vector3 | null {
    const char = deps.getCharacter();
    if (!char) return null;
    const d = stageToWorld(offset, deps.getFacing());
    return char.container.position.clone().add(new THREE.Vector3(d.x, 0, d.z));
  }

  function playCamera(): void {
    if (!routine?.camera || routine.time < 0) return;
    const ctx = deps.getSceneContext();
    const center = stageCenter(routine.camera.center);
    if (!ctx || !center) return;
    viewToLeaveWith ??= { position: ctx.camera.position.clone(), target: ctx.controls.target.clone() };
    viewBefore ??= { position: ctx.camera.position.clone(), target: ctx.controls.target.clone(), fov: ctx.camera.fov };
    const pose = shotPose(shotAt(routine.camera.keys, routine.time), center, deps.getFacing());
    setLens(ctx.camera, INTRO_FOV);
    ctx.camera.position.copy(pose.position);
    ctx.controls.target.copy(pose.target);
    ctx.camera.lookAt(ctx.controls.target);
  }

  /** What a pause with nothing before it shows: the idle clip. */
  function restWeights(): Map<string, { weight: number; timeScale: number }> {
    const char = deps.getCharacter();
    const idleKey = char && Object.entries(char.actions).find(([, a]) => a === char.idleAction)?.[0];
    return new Map(idleKey ? [[idleKey, { weight: 1, timeScale: 1 }]] : []);
  }

  const clipLength = (name: string): number => deps.getCharacter()?.actions[name]?.getClip().duration ?? 0;

  /** The routine on screen, `offset` seconds from where it is now. */
  function momentNear(offset: number): RoutineMoment | null {
    if (!routine || routine.time < 0) return null;
    return routineMomentAt(routine.steps, routine.time + offset, clipLength, restWeights(), routine.slow);
  }

  /** Put every clip of the lead exactly where the routine has it now. */
  function placeClips(actions: Record<string, THREE.AnimationAction>): void {
    const moment = momentNear(0);
    if (!routine || !moment) return;
    applied = routine.held ? new Map([...moment.weights].map(([k, w]) => [k, { ...w, timeScale: 0 }])) : atDanceSpeed(moment.weights, danceSpeedAt(routine.slow, routine.time));
    applyClipWeights(actions, applied);
    for (const [name, time] of moment.times) if (actions[name]) actions[name]!.time = time;
    routine.seekedStep = stepAtTime(routine.steps, routine.time)?.index ?? null;
    routine.placed = true;
  }

  /** Stand still at a moment of a routine, looking through its camera moves when they are given. */
  function hold(steps: readonly RoutineStep[], t: number, camera: RoutinePlayOptions['camera'], slow: readonly SlowMoment[]): void {
    const total = totalDuration(steps);
    // Coming from camera moves: keep the view, but with the user's own lens.
    const ctx = deps.getSceneContext();
    if (viewBefore && ctx) setLens(ctx.camera, viewBefore.fov);
    viewBefore = null;
    routine = { steps, time: clamp(t, 0, total), total, startAt: null, seekedStep: null, camera, slow, thenHold: true, held: true, placed: false };
    apply();
    if (camera) lookThroughShot(camera.keys, routine.time, camera.center);
  }

  function lookThroughShot(keys: readonly IntroCameraKey[], t: number, offset: StageOffset): void {
    const ctx = deps.getSceneContext();
    const center = stageCenter(offset);
    if (!ctx || !center) return;
    viewToLeaveWith ??= { position: ctx.camera.position.clone(), target: ctx.controls.target.clone() };
    const pose = shotPose(shotAt(keys, t), center, deps.getFacing(), ctx.camera.fov);
    ctx.camera.position.copy(pose.position);
    ctx.controls.target.copy(pose.target);
    ctx.camera.lookAt(ctx.controls.target);
  }

  function apply(): void {
    applied = routine && routine.time >= 0 ? atDanceSpeed(routineWeightsAt(routine.steps, routine.time, restWeights()), danceSpeedAt(routine.slow, routine.time)) : resolveMixWeights(mix);
    // Nothing to play: idle, or the character would freeze in its bind pose.
    if (applied.size === 0) applied = restWeights();
    const char = deps.getCharacter();
    if (char && active) {
      const swapped = appliedTo !== char.actions;
      appliedTo = char.actions;
      if (routine && routine.time >= 0 && (!routine.placed || routine.held || swapped)) placeClips(char.actions);
      else applyClipWeights(char.actions, applied);
      const step = routine ? (stepAtTime(routine.steps, routine.time)?.index ?? null) : null;
      if (routine && step !== null && step !== routine.seekedStep) {
        routine.seekedStep = step;
        seekStepClips(char.actions, routine.steps[step]);
      }
      // So leaving the studio (fadeToAction → idle) crossfades from what's on screen.
      const top = dominantClip(applied);
      char.currentAction = top ? char.actions[top] ?? null : null;
    }
    slice.notify();
  }

  function frameCamera(): void {
    const ctx = deps.getSceneContext();
    const char = deps.getCharacter();
    if (!ctx || !char) return;
    const p = char.container.position;
    const yaw = deps.getFacing();
    // Front three-quarter view, a little above chest height.
    const dist = 5.2;
    const side = 0.45;
    ctx.controls.target.set(p.x, p.y + 1, p.z);
    ctx.camera.position.set(
      p.x + Math.sin(yaw + side) * dist,
      p.y + 1.8,
      p.z + Math.cos(yaw + side) * dist
    );
    ctx.camera.lookAt(ctx.controls.target);
    ctx.controls.update();
  }

  return {
    enter(): void {
      if (active) return;
      active = true;
      deps.stopSequences();
      apply();
      frameCamera();
      logger.info('animation', 'Studio enter', { clips: applied.size });
    },
    /** Fade out every studio layer except the dominant one (the route's resume crossfades that). */
    exit(): void {
      if (!active) return;
      active = false;
      appliedTo = null;
      endRoutine();
      const ctx = viewToLeaveWith && deps.getSceneContext();
      if (ctx && viewToLeaveWith) {
        ctx.camera.position.copy(viewToLeaveWith.position);
        ctx.controls.target.copy(viewToLeaveWith.target);
        ctx.camera.lookAt(ctx.controls.target);
      }
      viewToLeaveWith = null;
      const char = deps.getCharacter();
      if (char) {
        for (const action of Object.values(char.actions)) {
          if (action !== char.currentAction && action.isRunning()) action.fadeOut(EXIT_FADE_SEC);
        }
        // The dominant clip may be below weight 1; restore it so the next crossfade starts clean.
        char.currentAction?.setEffectiveWeight(1);
        char.currentAction?.setEffectiveTimeScale(1);
      }
      slice.notify();
    },
    isActive: () => active,
    /** Called every frame from the main loop's onWorldUpdate. */
    update(delta: number): void {
      if (!active) return;
      const char = deps.getCharacter();
      if (char && char.actions !== appliedTo) {
        // Opened #/studio before the character finished loading, or the rig was swapped.
        const first = appliedTo === null;
        apply();
        if (first) frameCamera();
      }
      if (routine?.held) return;
      if (routine) {
        // Started on a beat: follow the clock, not frame deltas, so it stays with the music.
        routine.time =
          routine.startAt != null ? (performance.now() - routine.startAt) / 1000 : routine.time + Math.min(delta, 0.1);
        if (routine.time >= routine.total) {
          if (routine.thenHold) return hold(routine.steps, routine.total, routine.camera, routine.slow);
          endRoutine(); // finished: back to the live mix
        }
        apply();
        playCamera();
        return;
      }
    },
    getSnapshot: (): StudioSnapshot => ({
      mix,
      applied,
      routineIndex: routine && !routine.held ? stepAtTime(routine.steps, routine.time)?.index ?? null : null,
      routineTime: routine && routine.time >= 0 ? routine.time : null,
      routineHeld: !!routine?.held,
      routinePending: !!routine && routine.time < 0,
    }),
    subscribe: (listener: () => void): Unsubscribe => slice.subscribe(listener),

    /** Play nothing: the character idles. */
    reset(): void {
      mix = createEmptyMix();
      endRoutine();
      apply();
    },
    /** Replace the whole mix (e.g. load a routine step back into the sliders). */
    setMix(next: StudioMix): void {
      mix = next;
      endRoutine();
      apply();
    },
    /**
     * Preview a routine from its first step; plays once. False if there is nothing to play.
     * `startAtMs` (a `performance.now()` time, e.g. the beat's next bar line) delays the start; the
     * live mix keeps playing until then.
     */
    playRoutine(steps: readonly RoutineStep[], startAtMs?: number | null, options: RoutinePlayOptions = {}): boolean {
      const total = totalDuration(steps);
      if (!active || total <= 0) return false;
      const startAt = startAtMs != null && Number.isFinite(startAtMs) ? startAtMs : null;
      endRoutine();
      const from = startAt != null ? 0 : clamp(options.from ?? 0, 0, total);
      routine = {
        steps,
        time: startAt != null ? (performance.now() - startAt) / 1000 : from,
        total,
        startAt,
        seekedStep: null,
        camera: options.camera,
        slow: options.slow ?? [],
        thenHold: !!options.thenHold,
        held: false,
        placed: false,
      };
      apply();
      playCamera();
      return true;
    },
    /** Show a routine standing still at `t`, on the lead and the backup dancers. */
    holdRoutine(steps: readonly RoutineStep[], t: number, camera: RoutinePlayOptions['camera'] = null, slow: readonly SlowMoment[] = []): boolean {
      if (!active || totalDuration(steps) <= 0) return false;
      hold(steps, t, camera, slow);
      return true;
    },
    /** Weights and clip times of the routine on screen `offset` seconds from now; null without one. */
    momentNear,
    clipLength,
    /** End the preview: hand back to the live mix, or stand still if it was played that way. */
    stopRoutine(): void {
      if (!routine) return;
      if (routine.thenHold && !routine.held) return hold(routine.steps, Math.max(0, routine.time), routine.camera, routine.slow);
      endRoutine();
      apply();
    },
    /** Look at the stage through one shot of a routine's camera moves. */
    lookThrough(keys: readonly IntroCameraKey[], t: number, offset: StageOffset): void {
      if (!active) return;
      if (routine && !routine.held) {
        endRoutine();
        apply();
      }
      lookThroughShot(keys, t, offset);
    },
    /** The current view as a shot, or null before there is a stage. */
    viewAsShot(offset: StageOffset): Shot | null {
      const ctx = deps.getSceneContext();
      const center = stageCenter(offset);
      if (!ctx || !center) return null;
      return shotFromView(ctx.camera.position, ctx.controls.target, center, deps.getFacing(), ctx.camera.fov);
    },
  };
}

export type StudioController = ReturnType<typeof createStudioController>;
