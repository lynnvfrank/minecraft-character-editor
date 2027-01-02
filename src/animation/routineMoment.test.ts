import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyClipWeights, seekStepClips } from './clipWeights';
import { routineMomentAt } from './routineMoment';
import { atDanceSpeed, danceSpeedAt, type SlowMoment } from './slowMotion';
import { routineWeightsAt, stepAtTime, totalDuration, type RoutineStep } from './studioRoutine';

const LENGTHS: Record<string, number> = { wave: 1.3, clap: 0.8, spin: 2.1 };
const clipLength = (name: string) => LENGTHS[name] ?? 0;
const blend = (duration: number, ...layers: { name: string; weight: number; at?: number; timeScale?: number }[]): RoutineStep => ({ type: 'blend', layers, duration });
const steps: RoutineStep[] = [
  blend(1, { name: 'wave', weight: 1, at: 0.4 }),
  blend(1.5, { name: 'wave', weight: 0.5, timeScale: 0.5 }, { name: 'clap', weight: 0.5 }),
  { type: 'pause', duration: 0.5 },
  blend(0.25, { name: 'spin', weight: 1, at: 1 }),
  blend(2, { name: 'spin', weight: 0.6, at: 0.2, timeScale: 1.5 }, { name: 'wave', weight: 0.4 }),
];
const apart = (a: number, b: number, length: number) => Math.min(Math.abs(a - b), length - Math.abs(a - b));

const slowParts: SlowMoment[] = [{ at: 0.8, length: 0.9, speed: 0.3 }, { at: 3.3, length: 1, speed: 0.15 }];

for (const slow of [[], slowParts]) test(`any moment matches playing up to it${slow.length ? ', slow motion too' : ''}`, () => {
  const root = new THREE.Object3D();
  const mixer = new THREE.AnimationMixer(root);
  const actions = Object.fromEntries(
    Object.entries(LENGTHS).map(([name, length]) => [
      name,
      mixer.clipAction(new THREE.AnimationClip(name, length, [new THREE.NumberKeyframeTrack('.position[x]', [0, length], [0, 1])])),
    ])
  );
  const dt = 1 / 240;
  let index = -1;
  let checked = 0;
  for (let i = 0; i * dt < totalDuration(steps); i++) {
    const t = i * dt;
    const weights = routineWeightsAt(steps, t);
    applyClipWeights(actions, atDanceSpeed(weights, danceSpeedAt(slow, t)));
    const now = stepAtTime(steps, t)!.index;
    if (now !== index) seekStepClips(actions, steps[(index = now)]);
    if (i % 12 === 0) {
      const moment = routineMomentAt(steps, t, clipLength, undefined, slow);
      assert.deepEqual([...moment.weights.keys()].sort(), [...weights.keys()].sort(), `clips at ${t}`);
      for (const [name, time] of moment.times) {
        assert.ok(apart(time, actions[name]!.time, LENGTHS[name]!) < 0.03, `${name} at ${t}: ${time} vs ${actions[name]!.time}`);
        checked++;
      }
    }
    mixer.update(dt);
  }
  assert.ok(checked > 100);
});

test('before the start the first clips are wound back, and the end shows the last moment', () => {
  const early = routineMomentAt(steps, -0.25, clipLength);
  assert.ok(Math.abs(early.times.get('wave')! - 0.15) < 1e-9);
  assert.deepEqual([...routineMomentAt(steps, 99, clipLength).weights.keys()].sort(), ['spin', 'wave']);
  assert.equal(routineMomentAt([], 1, clipLength).weights.size, 0);
});

test('a move that starts exactly on a frame still starts where its step says', () => {
  const mixer = new THREE.AnimationMixer(new THREE.Object3D());
  const actions = Object.fromEntries(['clap', 'spin'].map((name) => [name, mixer.clipAction(new THREE.AnimationClip(name, LENGTHS[name], []))]));
  const two = [blend(1, { name: 'clap', weight: 1 }), blend(1, { name: 'spin', weight: 1, at: 1.2 })];
  applyClipWeights(actions, routineWeightsAt(two, 1));
  seekStepClips(actions, two[1]);
  applyClipWeights(actions, routineWeightsAt(two, 1.0625));
  assert.equal(actions.spin!.time, 1.2);
});
