import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropIndex, moveStepTo, rulerTicks, snapTime, splitStep, splittableStep, stepEdges } from './studioTimeline';
import { routineMomentAt } from './routineMoment';
import { totalDuration, type RoutineStep } from './studioRoutine';

const step = (name: string, duration: number): RoutineStep => ({ type: 'blend', layers: [{ name, weight: 1 }], duration });
const steps = [step('a', 1), step('b', 2), step('c', 1)];
const names = (s: readonly RoutineStep[]) => s.map((x) => (x.type === 'blend' ? x.layers[0]!.name : '-')).join('');

test('times snap to a nearby edge, otherwise to the grid', () => {
  assert.deepEqual(stepEdges(steps), [0, 1, 3, 4]);
  assert.equal(snapTime(1.08, [0, 1, 3], 0.1), 1);
  assert.equal(snapTime(1.08, [0, 1, 3], 0.05), 1.1);
  assert.equal(snapTime(2.93, [2.9, 3], 0.2), 2.9);
});

test('ruler marks keep their distance', () => {
  assert.deepEqual(rulerTicks(4, 50), [0, 1, 2, 3, 4]);
  assert.deepEqual(rulerTicks(1, 100), [0, 0.5, 1]);
});

test('a dropped step lands between the steps around the pointer', () => {
  assert.equal(names(moveStepTo(steps, 0, dropIndex(steps, 0, 2.5))), 'bac');
  assert.equal(names(moveStepTo(steps, 0, dropIndex(steps, 0, 9))), 'bca');
  assert.equal(names(moveStepTo(steps, 2, dropIndex(steps, 2, 0.2))), 'cab');
  assert.equal(moveStepTo(steps, 1, dropIndex(steps, 1, 1.5)), steps);
});

test('a split changes nothing on screen', () => {
  const length = () => 0.7;
  const cut = splitStep(steps, 2, length);
  assert.equal(cut.length, 4);
  assert.equal(totalDuration(cut), totalDuration(steps));
  for (const t of [0.5, 1.7, 2, 2.2, 2.9, 3.5]) {
    const was = routineMomentAt(steps, t, length);
    const now = routineMomentAt(cut, t, length);
    assert.deepEqual([...now.weights.keys()], [...was.weights.keys()]);
    for (const [name, time] of was.times) assert.ok(Math.abs(now.times.get(name)! - time) < 0.002, `${name} at ${t}`);
  }
});

test('steps too short to split are left alone', () => {
  assert.equal(splittableStep(steps, 1.1), null);
  assert.equal(splitStep(steps, 2.9, () => 1), steps);
  assert.equal(splittableStep(steps, 4), null);
  assert.deepEqual(splitStep([{ type: 'pause', duration: 1 }], 0.5, () => 1), [{ type: 'pause', duration: 0.5 }, { type: 'pause', duration: 0.5 }]);
});
