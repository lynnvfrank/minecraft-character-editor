import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { towardMidday } from './dayNightController';

const night = {
  skyScale: [0.1, 0.1, 0.2] as [number, number, number],
  lightDirection: [1, 0, 0] as [number, number, number],
  referenceDirection: [0, 1, 0] as [number, number, number],
  presetDirection: 0,
  sunTint: [0.5, 0.6, 1] as [number, number, number],
  sunScale: 0.2,
  ambientTint: [0.5, 0.6, 1] as [number, number, number],
  ambientScale: 0.3,
  fogScale: 0.5,
};

describe('towardMidday', () => {
  test('0 is as given, 1 changes nothing about the preset', () => {
    assert.equal(towardMidday(night, 0), night);
    assert.deepEqual(towardMidday(night, 1), {
      skyScale: [1, 1, 1], lightDirection: [0, 1, 0], referenceDirection: [0, 1, 0], presetDirection: 1,
      sunTint: [1, 1, 1], sunScale: 1, ambientTint: [1, 1, 1], ambientScale: 1, fogScale: 1,
    });
  });
  test('brightens steadily in between', () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map((t) => towardMidday(night, t).sunScale);
    for (let i = 1; i < steps.length; i++) assert.ok(Math.abs(steps[i]! - steps[i - 1]! - 0.2) < 1e-9);
    assert.ok(Math.abs(Math.hypot(...towardMidday(night, 0.5).lightDirection) - 1) < 1e-9);
  });
});
