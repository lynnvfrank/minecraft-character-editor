/**
 * Where a routine's clips are at one moment (pure). Playing gets there frame by frame; the timeline
 * jumps straight to any time, and backup dancers with a delay look a little way back.
 */
import type { ResolvedLayer } from './studioMix';
import { danceTimeAt, type SlowMoment } from './slowMotion';
import { ROUTINE_FADE_SEC, routineWeightsAt, stepAtTime, totalDuration, type RoutineStep } from './studioRoutine';

export type RoutineMoment = {
  weights: Map<string, ResolvedLayer>;
  /** Seconds into each of those clips. */
  times: Map<string, number>;
};

/** Speeds and weights change while steps cross over, so that part is walked in small ticks. */
const TICK_SEC = 1 / 60;
const LAST_MOMENT_SEC = 0.001;
const wrap = (t: number, length: number) => (length > 0 ? ((t % length) + length) % length : 0);

/**
 * The routine `t` seconds in, matching how playing it advances the clips: a clip starts from its
 * beginning when it comes in, keeps going through steps that share it, and jumps where a step says
 * so. The end shows the last moment. Before 0 the first step's clips are wound back, which is how a
 * dancer with a delay begins.
 */
export function routineMomentAt(
  steps: readonly RoutineStep[],
  t: number,
  clipLength: (name: string) => number,
  rest: Map<string, ResolvedLayer> = new Map(),
  slow: readonly SlowMoment[] = []
): RoutineMoment {
  const total = totalDuration(steps);
  if (!(total > 0)) return { weights: new Map(), times: new Map() };
  const end = Math.min(t, total - LAST_MOMENT_SEC);
  let weights = new Map<string, ResolvedLayer>();
  let times = new Map<string, number>();

  const arrive = (at: number, step: RoutineStep | null) => {
    weights = routineWeightsAt(steps, at, rest);
    times = new Map([...weights.keys()].map((name) => [name, times.get(name) ?? 0]));
    if (step?.type !== 'blend') return;
    // Also for clips that have no weight yet, at the very start of a crossfade.
    for (const l of step.layers) if (l.at != null) times.set(l.name, Math.min(l.at, clipLength(l.name)));
  };
  const advance = (from: number, to: number) => {
    const sec = slow.length ? danceTimeAt(slow, to) - danceTimeAt(slow, from) : to - from;
    for (const [name, r] of weights) times.set(name, wrap(times.get(name)! + sec * r.timeScale, clipLength(name)));
  };

  if (end <= 0) {
    arrive(0, steps[0]!);
    advance(0, end);
    return { weights, times };
  }
  let start = 0;
  for (const step of steps) {
    if (start > end) break;
    const stop = Math.min(start + step.duration, end);
    const fadeEnd = Math.min(start + ROUTINE_FADE_SEC, stop);
    let at = start;
    arrive(at, step);
    while (fadeEnd - at > 1e-6) {
      const next = Math.min(at + TICK_SEC, fadeEnd);
      advance(at, next);
      at = next;
      if (stepAtTime(steps, at) && at < start + step.duration) arrive(at, null);
    }
    advance(at, stop);
    start += step.duration;
  }
  weights = routineWeightsAt(steps, end, rest);
  times = new Map([...weights.keys()].map((name) => [name, times.get(name) ?? 0]));
  return { weights, times };
}
