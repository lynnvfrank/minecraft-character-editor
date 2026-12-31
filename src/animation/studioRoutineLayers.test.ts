import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addStepLayer, removeStepLayer, setStepLayer, stepStart, toRoutineSteps, updateStep, type RoutineStep } from './studioRoutine';

const steps: readonly RoutineStep[] = [
  { type: 'blend', layers: [{ name: 'waving', weight: 1, timeScale: 1.3, at: 1.2 }], duration: 2 },
  { type: 'pause', duration: 0.5 },
  { type: 'blend', layers: [{ name: 'groove', weight: 0.5 }, { name: 'clapping', weight: 0.5 }], duration: 1 },
];
const layersOf = (list: readonly RoutineStep[], i: number) => {
  const s = list[i]!;
  return s.type === 'blend' ? s.layers : [];
};

test('swapping a move keeps its speed and starts the new clip from its beginning', () => {
  const next = setStepLayer(steps, 0, 0, { name: 'jump' });
  assert.deepEqual(layersOf(next, 0), [{ name: 'jump', weight: 1, timeScale: 1.3 }]);
  assert.equal(next[0]!.duration, 2);
  assert.equal(layersOf(steps, 0)[0]!.name, 'waving');
});

test('a step can not hold the same move twice', () => {
  assert.equal(setStepLayer(steps, 2, 0, { name: 'clapping' }), steps);
  assert.equal(addStepLayer(steps, 2, 'groove'), steps);
});

test('blend shares always add up to 1', () => {
  assert.deepEqual(layersOf(setStepLayer(steps, 2, 0, { weight: 0.8 }), 2).map((l) => l.weight), [0.8, 0.2]);
  const three = addStepLayer(steps, 2, 'jump');
  assert.ok(Math.abs(layersOf(three, 2).reduce((n, l) => n + l.weight, 0) - 1) < 0.002);
  assert.deepEqual(layersOf(removeStepLayer(steps, 2, 0), 2), [{ name: 'clapping', weight: 1 }]);
  const all = setStepLayer(steps, 2, 0, { weight: 1 });
  assert.deepEqual(layersOf(setStepLayer(all, 2, 0, { weight: 0.6 }), 2).map((l) => l.weight), [0.6, 0.4]);
});

test('the last move, pauses and missing steps are left alone', () => {
  assert.equal(removeStepLayer(steps, 0, 0), steps);
  assert.equal(setStepLayer(steps, 1, 0, { weight: 1 }), steps);
  assert.equal(addStepLayer(steps, 9, 'jump'), steps);
});

test('updating a step from the sliders keeps where its moves start', () => {
  const next = updateStep(steps, 0, { type: 'blend', layers: [{ name: 'waving', weight: 0.6 }, { name: 'jump', weight: 0.4 }] });
  assert.deepEqual(layersOf(next, 0), [{ name: 'waving', weight: 0.6, at: 1.2 }, { name: 'jump', weight: 0.4 }]);
});

test('step starts and saved steps', () => {
  assert.equal(stepStart(steps, 0), 0);
  assert.equal(stepStart(steps, 2), 2.5);
  assert.deepEqual(toRoutineSteps([{ type: 'animation', name: 'jab', duration: 0.87 }, { type: 'pause' }]), [
    { type: 'blend', layers: [{ name: 'jab', weight: 1 }], duration: 0.87 },
    { type: 'pause', duration: 1 },
  ]);
});
