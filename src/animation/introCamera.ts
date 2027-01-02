import * as THREE from 'three';
import type { CameraEase, IntroCameraKey } from '../domain/dailyIntro';

export type { IntroCameraKey };

export type Shot = Required<Omit<IntroCameraKey, 't' | 'ease' | 'through'>>;

/** The shot used when a routine has no camera moves: slightly off-centre, a little above. */
export const DEFAULT_SHOT: Shot = { yaw: 12.6, zoom: 1, lookY: 1.25, height: 0.25 };

/** World-space band a frame shows at zoom 1, feet to above the head, with room for jumps and flips. */
const VIEW_HEIGHT = 3;
/** Lens the intros are recorded with (degrees). */
export const INTRO_FOV = 28;
const MIN_ZOOM = 0.2;

type Point = { x: number; y: number; z: number };

/** Distance at which a lens of `fov` degrees shows the whole band. */
const fullBodyDistance = (fov: number) => VIEW_HEIGHT / 2 / Math.tan(THREE.MathUtils.degToRad(fov / 2));

/** Camera position and look-at point for a shot of a stage centred on `center`, for any lens. */
export function shotPose(shot: Shot, center: Point, facing: number, fov: number = INTRO_FOV): { position: Point; target: Point } {
  const zoom = Math.max(MIN_ZOOM, shot.zoom);
  const distance = fullBodyDistance(fov) / zoom;
  // `height` is measured at the recording lens; another lens stands elsewhere but keeps the angle.
  const rise = (shot.height / zoom) * (fullBodyDistance(fov) / fullBodyDistance(INTRO_FOV));
  const yaw = facing + THREE.MathUtils.degToRad(shot.yaw);
  const lookY = center.y + shot.lookY;
  return {
    position: { x: center.x + Math.sin(yaw) * distance, y: lookY + rise, z: center.z + Math.cos(yaw) * distance },
    target: { x: center.x, y: lookY, z: center.z },
  };
}

/** The shot that frames the stage the way this camera does now (the reverse of `shotPose`). */
export function shotFromView(position: Point, target: Point, center: Point, facing: number, fov: number): Shot {
  const dx = position.x - target.x;
  const dz = position.z - target.z;
  const distance = Math.max(0.01, Math.hypot(dx, dz));
  const turn = THREE.MathUtils.radToDeg(Math.atan2(dx, dz) - facing);
  const round = (v: number, step: number) => Math.round(Math.round(v / step) * step * 1000) / 1000;
  return {
    yaw: round(THREE.MathUtils.euclideanModulo(turn + 180, 360) - 180, 1),
    zoom: round(Math.min(4, Math.max(MIN_ZOOM, fullBodyDistance(fov) / distance)), 0.01),
    lookY: round(target.y - center.y, 0.01),
    height: round(((position.y - target.y) / distance) * fullBodyDistance(INTRO_FOV), 0.01),
  };
}

/**
 * The same camera moves with every keyframe spelled out in full, so adding, changing or removing
 * one leaves the others as they are.
 */
export function fillShots(keys: readonly IntroCameraKey[]): (IntroCameraKey & Shot)[] {
  let last: Shot = DEFAULT_SHOT;
  return [...keys]
    .sort((a, b) => a.t - b.t)
    .map((key) => {
      last = { yaw: key.yaw ?? last.yaw, zoom: key.zoom ?? last.zoom, lookY: key.lookY ?? last.lookY, height: key.height ?? last.height };
      return { t: key.t, ...last, ...(key.ease && key.ease !== 'smooth' ? { ease: key.ease } : {}), ...(key.through ? { through: true } : {}) };
    });
}

const smooth = (u: number): number => u * u * (3 - 2 * u);

/** A glide past the shot, back a little too far, then onto it. */
const BOUNCE: readonly [at: number, value: number][] = [[0, 0], [0.55, 1.14], [0.8, 0.96], [1, 1]];

/** How far along a move is at `u` (0 to 1). Each of them leaves and arrives at a standstill. */
const EASES: Record<Exclude<CameraEase, 'cut'>, (u: number) => number> = {
  smooth,
  snappy: (u) => u ** 4 / (u ** 4 + (1 - u) ** 4),
  'slow-start': (u) => smooth(u ** 2.4),
  'slow-finish': (u) => 1 - smooth((1 - u) ** 2.4),
  bouncy: (u) => {
    const i = Math.max(1, BOUNCE.findIndex(([at]) => u <= at));
    const [[fromAt, from], [toAt, to]] = [BOUNCE[i - 1]!, BOUNCE[i]!];
    return from + (to - from) * smooth((u - fromAt) / (toAt - fromAt));
  },
};

/** Speed in a shot the camera sweeps through, as a part of the speed around it. */
const SWEEP_SPEED = 0.55;
const CHANNELS = ['yaw', 'zoom', 'lookY', 'height'] as const;

/** Change per second while sweeping through `key`; 0 for what turns back there, so nothing swings too far. */
function sweepSpeed(before: IntroCameraKey & Shot, key: IntroCameraKey & Shot, after: IntroCameraKey & Shot, channel: (typeof CHANNELS)[number]): number {
  const into = (key[channel] - before[channel]) / (key.t - before.t);
  const onward = (after[channel] - key[channel]) / (after.t - key.t);
  return into * onward > 0 ? (SWEEP_SPEED * 2 * into * onward) / (into + onward) : 0;
}

/** The shot at time t: keyframes filled in from the ones before them, each reached in its own way. */
export function shotAt(keys: readonly IntroCameraKey[], t: number): Shot {
  const shots = fillShots(keys);
  if (shots.length === 0) return { ...DEFAULT_SHOT };
  const next = shots.findIndex((key) => t < key.t);
  const to = shots[next < 0 ? shots.length - 1 : next]!;
  const from = shots[next - 1];
  const pick = (key: Shot): Shot => ({ yaw: key.yaw, zoom: key.zoom, lookY: key.lookY, height: key.height });
  if (next < 0 || !from) return pick(to);
  const ease = to.ease ?? 'smooth';
  if (ease === 'cut') return pick(from);

  const length = to.t - from.t;
  const u = (t - from.t) / length;
  const before = shots[next - 2];
  const after = shots[next + 1];
  // A cut on either side of a shot leaves nothing to sweep on from, or to.
  const sweepsIn = from.through && before && before.t < from.t && from.ease !== 'cut';
  const sweepsOut = to.through && after && after.t > to.t && after.ease !== 'cut';
  const along = EASES[ease](u);
  const out = pick(from);
  for (const channel of CHANNELS) {
    const start = sweepsIn ? sweepSpeed(before, from, to, channel) * length : 0;
    const end = sweepsOut ? sweepSpeed(from, to, after, channel) * length : 0;
    // The speeds at both ends come on top of a move that has none there.
    out[channel] = THREE.MathUtils.lerp(from[channel], to[channel], along) + start * u * (1 - u) ** 2 - end * u ** 2 * (1 - u);
  }
  out.zoom = Math.max(MIN_ZOOM, out.zoom);
  return out;
}
