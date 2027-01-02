/** Timeline math for the dance studio (pure): editing a routine by position, snapping, the ruler. */
import type { BlendLayerSpec } from '../domain/sequences';
import { MIN_STEP_SEC, stepStart, stepAtTime, totalDuration, type RoutineStep } from './studioRoutine';
import { routineMomentAt } from './routineMoment';
import type { SlowMoment } from './slowMotion';

const GRID_SEC = 0.05;
const TICK_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 30];
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Times where a step begins or the routine ends. */
export function stepEdges(steps: readonly RoutineStep[]): number[] {
  return [...steps.map((_, i) => stepStart(steps, i)), totalDuration(steps)];
}

/** The nearest of `edges` within `reach` seconds, otherwise the nearest twentieth of a second. */
export function snapTime(t: number, edges: readonly number[], reach: number): number {
  let best: number | null = null;
  for (const e of edges) if (Math.abs(e - t) <= reach && (best === null || Math.abs(e - t) < Math.abs(best - t))) best = e;
  return round3(best ?? Math.round(t / GRID_SEC) * GRID_SEC);
}

/** Ruler marks at least `minPx` apart. */
export function rulerTicks(total: number, pxPerSec: number, minPx = 48): number[] {
  const every = TICK_STEPS.find((s) => s * pxPerSec >= minPx) ?? 60;
  return Array.from({ length: Math.floor(total / every + 1e-6) + 1 }, (_, i) => round3(i * every));
}

/** Where step `from` ends up when it is dropped at time `t`. */
export function dropIndex(steps: readonly RoutineStep[], from: number, t: number): number {
  return steps.filter((s, i) => i !== from && stepStart(steps, i) + s.duration / 2 < t).length;
}

/** Moves one step can mix. */
export const MAX_MIXED = 8;
/** The middle of a step takes a drop as a mix; nearer its ends the drop goes beside it. */
const MIX_ZONE = [0.3, 0.7] as const;

export type DropPlace = { into: number } | { before: number };

/** What a drop at time `t` does; `from` is the step being dragged, or -1 for something new. */
export function dropPlace(steps: readonly RoutineStep[], from: number, t: number, canMix: (into: number) => boolean): DropPlace {
  const into = steps.findIndex((s, i) => {
    const part = (t - stepStart(steps, i)) / s.duration;
    return part > MIX_ZONE[0] && part < MIX_ZONE[1] && i !== from && canMix(i);
  });
  return into >= 0 ? { into } : { before: dropIndex(steps, from, t) };
}

/** Whether these clips can be mixed into a step: it has moves, room for them, and not all of them yet. */
export function canMixInto(step: RoutineStep | undefined, clips: readonly string[]): boolean {
  if (step?.type !== 'blend') return false;
  const added = clips.filter((c) => !step.layers.some((l) => l.name === c)).length;
  return added > 0 && step.layers.length + added <= MAX_MIXED;
}

/** Mix step `from` into step `into`, half and half. The result keeps the place and length of `into`. */
export function mixSteps(steps: readonly RoutineStep[], from: number, into: number): readonly RoutineStep[] {
  const a = steps[into];
  const b = steps[from];
  if (from === into || a?.type !== 'blend' || b?.type !== 'blend') return steps;
  const layers: BlendLayerSpec[] = a.layers.map((l) => ({ ...l, weight: l.weight / 2 }));
  for (const l of b.layers) {
    const same = layers.find((x) => x.name === l.name);
    if (same) same.weight += l.weight / 2;
    else layers.push({ ...l, weight: l.weight / 2 });
  }
  const mixed: RoutineStep = { ...a, layers: layers.map((l) => ({ ...l, weight: round3(l.weight) })) };
  return steps.map((s, i) => (i === into ? mixed : s)).filter((_, i) => i !== from);
}

export function moveStepTo(steps: readonly RoutineStep[], from: number, to: number): readonly RoutineStep[] {
  const step = steps[from];
  if (!step || from === to || to < 0 || to >= steps.length) return steps;
  const next = steps.filter((_, i) => i !== from);
  next.splice(to, 0, step);
  return next;
}

/** The step that can be cut in two at `t`, or null when either half would be too short. */
export function splittableStep(steps: readonly RoutineStep[], t: number): number | null {
  const at = stepAtTime(steps, t);
  if (!at) return null;
  const left = steps[at.index]!.duration - at.localTime;
  return at.localTime >= MIN_STEP_SEC - 1e-6 && left >= MIN_STEP_SEC - 1e-6 ? at.index : null;
}

/** Cut the step at `t` in two. The second half picks its clips up where the first leaves them. */
export function splitStep(steps: readonly RoutineStep[], t: number, clipLength: (name: string) => number, slow: readonly SlowMoment[] = []): readonly RoutineStep[] {
  const index = splittableStep(steps, t);
  if (index === null) return steps;
  const step = steps[index]!;
  const first = round3(t - stepStart(steps, index));
  const { times } = routineMomentAt(steps, t, clipLength, undefined, slow);
  const second: RoutineStep =
    step.type === 'pause'
      ? { type: 'pause', duration: round3(step.duration - first) }
      : {
          ...step,
          duration: round3(step.duration - first),
          layers: step.layers.map((l) => ({ ...l, at: round3(times.get(l.name) ?? l.at ?? 0) })),
        };
  return [...steps.slice(0, index), { ...step, duration: first }, second, ...steps.slice(index + 1)];
}
