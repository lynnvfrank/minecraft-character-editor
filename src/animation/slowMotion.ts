/**
 * Slow motion in a dance (pure). The timeline keeps real time, so the camera, the music and the
 * dancers coming on are not touched; only the moves run slower for a while.
 */
import type { SlowMoment } from '../domain/dailyIntro';
import type { ResolvedLayer } from './studioMix';
import { MAX_STEP_SEC, type RoutineStep } from './studioRoutine';

export type { SlowMoment };

export const MIN_SLOW_SEC = 0.3;
export const MAX_SLOW_SEC = 5;
/** Time it takes to slow down, and to pick up again. */
export const SLOW_RAMP_SEC = 0.25;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

const rampOf = (m: SlowMoment) => Math.min(SLOW_RAMP_SEC, m.length / 3);

/** How slowed down `m` is at `t`: 0 is not at all, 1 all the way. */
function depth(m: SlowMoment, t: number): number {
  const u = Math.min(1, Math.max(0, Math.min(t - m.at, m.at + m.length - t) / rampOf(m)));
  return u * u * (3 - 2 * u);
}

/** All of `depth` up to `t`, in seconds. */
function depthSoFar(m: SlowMoment, t: number): number {
  const ramp = rampOf(m);
  const x = Math.min(m.length, Math.max(0, t - m.at));
  const rise = (sec: number) => {
    const u = Math.min(1, Math.max(0, sec / ramp));
    return ramp * (u ** 3 - u ** 4 / 2);
  };
  const flat = Math.min(Math.max(0, x - ramp), m.length - 2 * ramp);
  return rise(x) + flat + (x > m.length - ramp ? ramp / 2 - rise(m.length - x) : 0);
}

/** Speed of the dance at `t`: 1 is normal. */
export function danceSpeedAt(slow: readonly SlowMoment[], t: number): number {
  return slow.reduce((speed, m) => speed - (1 - m.speed) * depth(m, t), 1);
}

/** How much of the dance has gone by at `t`: as many seconds as there are, less what slow motion took. */
export function danceTimeAt(slow: readonly SlowMoment[], t: number): number {
  return slow.reduce((sec, m) => sec - (1 - m.speed) * depthSoFar(m, t), t);
}

/** The same clips, running at `speed` times their own speed. */
export function atDanceSpeed(weights: Map<string, ResolvedLayer>, speed: number): Map<string, ResolvedLayer> {
  return speed === 1 ? weights : new Map([...weights].map(([name, w]) => [name, { ...w, timeScale: w.timeScale * speed }]));
}

/**
 * The steps made longer or shorter so each still shows as much of its moves when the slow moments
 * change from `was` to `now`: a jump that hangs in the air still lands.
 */
export function keepMovesWhole(steps: readonly RoutineStep[], was: readonly SlowMoment[], now: readonly SlowMoment[]): readonly RoutineStep[] {
  let oldStart = 0;
  let start = 0;
  return steps.map((step) => {
    const shown = danceTimeAt(was, oldStart + step.duration) - danceTimeAt(was, oldStart);
    const before = danceTimeAt(now, start);
    let low = 0;
    let high = MAX_STEP_SEC;
    for (let i = 0; i < 40; i++) {
      const mid = (low + high) / 2;
      if (danceTimeAt(now, start + mid) - before < shown) low = mid;
      else high = mid;
    }
    // Finer than steps are otherwise, so changing it back and forth ends up where it began.
    const duration = Math.abs(round3(high) - high) < 1e-4 ? round3(high) : Math.round(high * 1e6) / 1e6;
    oldStart += step.duration;
    start += duration;
    return Math.abs(duration - step.duration) <= 1e-4 ? step : { ...step, duration };
  });
}

/** Room for a new slow moment around `t`, or null where there is none. */
export function placeForSlow(slow: readonly SlowMoment[], t: number, total: number, speed: number): SlowMoment | null {
  const LENGTH = 1;
  const end = Math.min(total, ...slow.filter((m) => m.at + m.length > t).map((m) => m.at));
  const start = Math.max(0, ...slow.filter((m) => m.at < end).map((m) => m.at + m.length));
  // Already slow at `t`, unless that is too near the end.
  const at = Math.max(start, Math.min(Math.round((t - SLOW_RAMP_SEC) * 20) / 20, end - LENGTH));
  const length = Math.min(LENGTH, end - at);
  return length >= MIN_SLOW_SEC ? { at: round3(at), length: round3(length), speed } : null;
}
