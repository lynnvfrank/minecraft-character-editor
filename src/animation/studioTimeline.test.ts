import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canMixInto, dropIndex, dropPlace, mixSteps, moveStepTo, rulerTicks, snapTime, splitStep, splittableStep, stepEdges } from './studioTimeline';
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

test('the middle of a move takes a drop as a mix, its ends put it beside', () => {
  const at = (t: number, from = -1, ok = true) => dropPlace(steps, from, t, () => ok);
  assert.deepEqual(at(2), { into: 1 });
  assert.deepEqual(at(1.2), { before: 1 });
  assert.deepEqual(at(2.9), { before: 2 });
  assert.deepEqual(at(9), { before: 3 });
  assert.ok('before' in at(2, 1), 'not into itself');
  assert.ok('before' in at(2, -1, false), 'not where it cannot mix');
});

test('mixing two moves keeps the place and length of the one it landed on', () => {
  const [mixed, rest] = mixSteps(steps, 2, 1).slice(1) as RoutineStep[];
  assert.equal(rest, undefined);
  assert.equal(mixed!.duration, 2);
  assert.deepEqual(mixed!.type === 'blend' && mixed!.layers.map((l) => [l.name, l.weight]), [['b', 0.5], ['c', 0.5]]);
  const same = mixSteps([step('a', 1), step('a', 2)], 0, 1);
  assert.deepEqual(same[0]!.type === 'blend' && same[0]!.layers, [{ name: 'a', weight: 1 }]);
  assert.equal(mixSteps(steps, 1, 1), steps);
});

test('a move can take another that is new to it, up to the limit', () => {
  assert.equal(canMixInto(steps[0], ['b']), true);
  assert.equal(canMixInto(steps[0], ['a']), false);
  assert.equal(canMixInto(steps[0], []), false);
  assert.equal(canMixInto(undefined, ['b']), false);
  const full: RoutineStep = { type: 'blend', duration: 1, layers: [...'abcdefgh'].map((name) => ({ name, weight: 1 / 8 })) };
  assert.equal(canMixInto(full, ['z']), false);
});
