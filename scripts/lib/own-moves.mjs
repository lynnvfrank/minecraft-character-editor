/**
 * Moves we made ourselves for the Running boy rig: a martial arts bow, kicks and a chop, which the
 * downloaded packs don't have. Each move is a few poses with times; the poses between are worked
 * out here, and the hips are set so the lower foot always stands on the ground.
 *
 * A pose gives degrees [x, y, z] per bone, added to the standing pose and measured from its parent
 * bone. The character faces +Z with its left side on +X: a negative x swings an arm or leg forward
 * and leans the body back, a positive x bends a knee. Bones a pose leaves out stay in the guard stance.
 */

import * as THREE from 'three';
import { TARGET_PARENT, targetReference } from './retarget-ual.mjs';

const FPS = 30;

/** Fighting stance: left foot forward, fists up. */
const GUARD = {
  BonesCharacter: [0, -20, 0],
  Body: [6, 0, 0],
  Head: [-4, 20, 0],
  ArmLeftUpper: [-45, 0, 0],
  ArmLeftLower: [-75, 0, 0],
  ArmRightUpper: [-30, 0, 0],
  ArmRightLower: [-100, 0, 0],
  LegLeftUpper: [-26, 0, 0],
  LegLeftLower: [24, 0, 0],
  LegRightUpper: [14, 0, 0],
  LegRightLower: [24, 0, 0],
};

/** Standing straight, arms at the sides. */
const STAND = Object.fromEntries(Object.keys(GUARD).map((bone) => [bone, [0, 0, 0]]));
const BOW = { ...STAND, Body: [42, 0, 0], Head: [14, 0, 0], ArmLeftUpper: [-12, 0, 0], ArmRightUpper: [-12, 0, 0] };

const KNEE_UP = { BonesCharacter: [0, -5, 0], Body: [2, 0, 0], Head: [-2, 5, 0], LegLeftUpper: [-6, 0, 0], LegLeftLower: [12, 0, 0], LegRightUpper: [-98, 0, 0], LegRightLower: [100, 0, 0] };
const KICK = {
  BonesCharacter: [0, 8, 0], Body: [-20, 0, 0], Head: [14, -8, 0],
  ArmRightUpper: [25, 0, -18], ArmRightLower: [-50, 0, 0],
  LegLeftUpper: [-2, 0, 0], LegLeftLower: [6, 0, 0], LegRightUpper: [-102, 0, 0], LegRightLower: [6, 0, 0],
};
const spin = (yaw) => ({
  BonesCharacter: [0, yaw, 0], Body: [4, 0, -24], Head: [0, 0, 16],
  ArmLeftUpper: [-25, 0, 50], ArmLeftLower: [-50, 0, 0], ArmRightUpper: [-20, 0, -35], ArmRightLower: [-60, 0, 0],
  LegLeftUpper: [-6, 0, 0], LegLeftLower: [12, 0, 0], LegRightUpper: [0, 0, -84], LegRightLower: [6, 0, 0],
});
const CHOP = {
  BonesCharacter: [0, 6, 0], Body: [20, 14, 0], Head: [-16, -14, 0],
  ArmLeftUpper: [15, 0, 12], ArmLeftLower: [-100, 0, 0], ArmRightUpper: [-88, 0, 0], ArmRightLower: [-4, 0, 0],
  LegLeftUpper: [-48, 0, 0], LegLeftLower: [48, 0, 0], LegRightUpper: [28, 0, 0], LegRightLower: [12, 0, 0],
};

export const OWN_MOVES = [
  {
    key: 'deep-bow',
    label: 'Deep Bow',
    poses: [[0, STAND], [0.2, STAND], [0.6, BOW], [1, BOW], [1.4, STAND], [1.75, {}]],
  },
  {
    key: 'front-kick',
    label: 'Front Kick',
    poses: [[0, {}], [0.26, KNEE_UP], [0.4, KICK], [0.56, KICK], [0.74, KNEE_UP], [1.05, {}]],
  },
  {
    key: 'spin-kick',
    label: 'Spin Kick',
    poses: [
      [0, {}],
      [0.28, { BonesCharacter: [0, -95, 0], Body: [14, 0, 0], LegLeftUpper: [-38, 0, 0], LegLeftLower: [56, 0, 0], LegRightUpper: [-20, 0, 0], LegRightLower: [56, 0, 0] }],
      [0.52, spin(-210)],
      [0.82, spin(-350)],
      [1.05, { BonesCharacter: [0, -385, 0], Body: [10, 0, 0], LegLeftUpper: [-34, 0, 0], LegLeftLower: [40, 0, 0], LegRightUpper: [6, 0, 0], LegRightLower: [40, 0, 0] }],
      [1.35, { BonesCharacter: [0, -380, 0] }],
    ],
  },
  {
    key: 'karate-chop',
    label: 'Karate Chop',
    poses: [
      [0, {}],
      [0.32, { BonesCharacter: [0, -32, 0], Body: [-10, -14, 0], Head: [6, 40, 0], ArmRightUpper: [-172, 0, 0], ArmRightLower: [-35, 0, 0], ArmLeftUpper: [-80, 0, 0], ArmLeftLower: [-15, 0, 0] }],
      [0.46, CHOP],
      [0.74, CHOP],
      [1.1, {}],
    ],
  },
];

const turn = ([x, y, z]) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x * THREE.MathUtils.DEG2RAD, y * THREE.MathUtils.DEG2RAD, z * THREE.MathUtils.DEG2RAD, 'YXZ'));

/** Degrees of every bone at time t, easing in and out of each pose. */
function poseAt(poses, t) {
  let i = 1;
  while (i < poses.length - 1 && t > poses[i][0]) i++;
  const [t0, from] = poses[i - 1];
  const [t1, to] = poses[i];
  const k = THREE.MathUtils.smoothstep(t, t0, t1);
  return Object.fromEntries(
    Object.keys(TARGET_PARENT).map((bone) => {
      const rest = GUARD[bone] ?? [0, 0, 0];
      const a = from[bone] ?? rest;
      const b = to[bone] ?? rest;
      return [bone, a.map((v, axis) => v + (b[axis] - v) * k)];
    }),
  );
}

/** @param {THREE.Object3D} rigGroup  loaded RunningboyRig.fbx */
export function buildOwnMoves(rigGroup) {
  const { bind } = targetReference(rigGroup);
  const at = (name) => rigGroup.getObjectByName(name).getWorldPosition(new THREE.Vector3());
  const legs = ['Left', 'Right'].map((side) => ({
    upper: `Leg${side}Upper`,
    lower: `Leg${side}Lower`,
    hip: at(`Leg${side}Upper`).sub(at('BonesCharacter')),
    thigh: at(`Leg${side}Lower`).sub(at(`Leg${side}Upper`)),
    shin: at(`Leg${side}Lower_end`).sub(at(`Leg${side}Lower`)),
  }));

  return OWN_MOVES.map(({ key, poses }) => {
    const duration = poses.at(-1)[0];
    const frames = Math.round(duration * FPS) + 1;
    const times = new Float32Array(frames);
    const pos = new Float32Array(frames * 3);
    const quats = Object.fromEntries(Object.keys(TARGET_PARENT).map((n) => [n, new Float32Array(frames * 4)]));
    for (let f = 0; f < frames; f++) {
      times[f] = Math.min(duration, f / FPS);
      const degrees = poseAt(poses, times[f]);
      const turned = {};
      const world = {};
      for (const [bone, parent] of Object.entries(TARGET_PARENT)) {
        turned[bone] = parent ? turned[parent].clone().multiply(turn(degrees[bone])) : turn(degrees[bone]);
        world[bone] = turned[bone].clone().multiply(bind[bone]);
        const local = parent ? world[parent].clone().invert().multiply(world[bone]) : world[bone].clone();
        local.normalize().toArray(quats[bone], f * 4);
      }
      const feet = legs.map((leg) =>
        leg.hip.clone().applyQuaternion(turned.BonesCharacter)
          .add(leg.thigh.clone().applyQuaternion(turned[leg.upper]))
          .add(leg.shin.clone().applyQuaternion(turned[leg.lower])).y,
      );
      pos[f * 3 + 1] = -Math.min(...feet);
    }
    const tracks = [new THREE.VectorKeyframeTrack('BonesCharacter.position', times, pos)];
    for (const name of Object.keys(TARGET_PARENT)) {
      tracks.push(new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, quats[name]));
    }
    return new THREE.AnimationClip(key, duration, tracks);
  });
}
