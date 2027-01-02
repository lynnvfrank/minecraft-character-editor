/**
 * Puts blended clip weights on a character's mixer actions. Shared by the studio's live preview
 * and the intro recorder, so an intro looks the same in both.
 */
import * as THREE from 'three';
import type { ResolvedLayer } from './studioMix';
import type { RoutineStep } from './studioRoutine';

type Actions = Record<string, THREE.AnimationAction>;

function start(action: THREE.AnimationAction): void {
  action.reset();
  action.setLoop(THREE.LoopRepeat, Infinity);
  action.clampWhenFinished = false;
  action.play();
}

/** Clips with a weight loop at that weight and speed; the others stop. */
export function applyClipWeights(actions: Actions, weights: ReadonlyMap<string, ResolvedLayer>): void {
  for (const [key, action] of Object.entries(actions)) {
    const r = weights.get(key);
    // isScheduled, not isRunning: a clip held at speed 0 counts as not running and would restart.
    if (r) {
      if (!action.isScheduled()) start(action);
      action.enabled = true;
      action.paused = false;
      action.setEffectiveTimeScale(r.timeScale);
      action.setEffectiveWeight(r.weight); // cancels any fade still in progress
    } else if (action.isScheduled()) {
      action.stop();
    }
  }
}

/** Jump the clips of a step that has just begun to the point where the step wants them to start. */
export function seekStepClips(actions: Actions, step: RoutineStep | undefined): void {
  if (step?.type !== 'blend') return;
  for (const layer of step.layers) {
    const action = actions[layer.name];
    if (!action || layer.at == null) continue;
    // At the very start of a crossfade the clip has no weight yet; starting it later would rewind it.
    if (!action.isScheduled()) {
      start(action);
      action.setEffectiveWeight(0);
    }
    action.time = Math.min(layer.at, action.getClip().duration);
  }
}
