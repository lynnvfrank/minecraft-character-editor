import * as THREE from 'three';

/**
 * Where the camera is at time `t` (seconds). Shots between two keyframes glide; two keyframes at
 * almost the same time make a cut. Anything left out keeps the previous keyframe's value.
 */
export type IntroCameraKey = {
  t: number;
  /** Degrees around the character: 0 is straight in front, positive moves to its left side. */
  yaw?: number;
  /** 1 shows the whole body with headroom for jumps; 2 is twice as close. */
  zoom?: number;
  /** Height the camera looks at: about 1.25 is the middle of the body, 1.75 the face. */
  lookY?: number;
  /** Camera height above the point it looks at; negative looks up at the character. */
  height?: number;
};

export type Shot = Required<Omit<IntroCameraKey, 't'>>;

/** The shot used when a routine has no camera moves: slightly off-centre, a little above. */
export const DEFAULT_SHOT: Shot = { yaw: 12.6, zoom: 1, lookY: 1.25, height: 0.25 };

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
