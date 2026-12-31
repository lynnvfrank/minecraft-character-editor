import * as THREE from 'three';
import type { IntroCameraKey } from '../domain/dailyIntro';

export type { IntroCameraKey };

export type Shot = Required<Omit<IntroCameraKey, 't'>>;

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
      return { t: key.t, ...last };
    });
}

/** The shot at time t: keyframes filled in from the ones before them, eased from one to the next. */
export function shotAt(keys: readonly IntroCameraKey[], t: number): Shot {
  const sorted = [...keys].sort((a, b) => a.t - b.t);
  let from: Shot = { ...DEFAULT_SHOT };
  let fromT = -Infinity;
  for (const key of sorted) {
    const to: Shot = {
      yaw: key.yaw ?? from.yaw,
      zoom: key.zoom ?? from.zoom,
      lookY: key.lookY ?? from.lookY,
      height: key.height ?? from.height,
    };
    if (t < key.t) {
      if (fromT === -Infinity) return to;
      const k = THREE.MathUtils.smoothstep((t - fromT) / (key.t - fromT), 0, 1);
      return {
        yaw: THREE.MathUtils.lerp(from.yaw, to.yaw, k),
        zoom: THREE.MathUtils.lerp(from.zoom, to.zoom, k),
        lookY: THREE.MathUtils.lerp(from.lookY, to.lookY, k),
        height: THREE.MathUtils.lerp(from.height, to.height, k),
      };
    }
    from = to;
    fromT = key.t;
  }
  return from;
}
