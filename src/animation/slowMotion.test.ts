import { test } from 'node:test';
import assert from 'node:assert/strict';
import { danceSpeedAt, danceTimeAt, keepMovesWhole, placeForSlow, type SlowMoment } from './slowMotion';
import type { RoutineStep } from './studioRoutine';

const slow: SlowMoment[] = [{ at: 1, length: 1, speed: 0.3 }, { at: 2, length: 0.3, speed: 0.15 }];
const step = (duration: number): RoutineStep => ({ type: 'blend', layers: [{ name: 'a', weight: 1 }], duration });

test('the dance eases into its slow speed and back out', () => {
  assert.equal(danceSpeedAt(slow, 1), 1);
  assert.ok(Math.abs(danceSpeedAt(slow, 1.5) - 0.3) < 1e-9);
  assert.equal(danceSpeedAt(slow, 2), 1);
  assert.equal(danceSpeedAt([], 5), 1);
});

test('dance time is the speed added up, and never goes back', () => {
  let sum = 0;
  const dt = 1e-3;
  for (let i = 0; i < 3000; i++) {
    sum += danceSpeedAt(slow, (i + 0.5) * dt) * dt;
    if (i % 100 === 99) assert.ok(Math.abs(sum - danceTimeAt(slow, (i + 1) * dt)) < 1e-4, `at ${(i + 1) * dt}`);
  }
  assert.equal(danceTimeAt(slow, 0.7), 0.7);
});

test('moves get longer so they show as much as before, and go back exactly', () => {
  const steps = [step(1.5), step(2), step(1)];
  const longer = keepMovesWhole(steps, [], slow);
  const ends = longer.map((_, i) => longer.slice(0, i + 1).reduce((t, s) => t + s.duration, 0));
  ends.forEach((end, i) => assert.ok(Math.abs(danceTimeAt(slow, end) - [1.5, 3.5, 4.5][i]!) < 0.003));
  assert.deepEqual(keepMovesWhole(longer, slow, []).map((s) => Math.round(s.duration * 100) / 100), [1.5, 2, 1]);
  assert.equal(keepMovesWhole(steps, [], [])[1], steps[1]);
});

test('a new slow moment fits between others and before the end', () => {
  assert.deepEqual(placeForSlow([], 2, 5, 0.3), { at: 1.75, length: 1, speed: 0.3 });
  assert.deepEqual(placeForSlow([], 5, 5, 0.3), { at: 4, length: 1, speed: 0.3 });
  assert.deepEqual(placeForSlow(slow, 0.5, 5, 0.3), { at: 0, length: 1, speed: 0.3 });
  assert.equal(placeForSlow([{ at: 0.2, length: 4.7, speed: 0.3 }], 0.1, 5, 0.3), null);
});
