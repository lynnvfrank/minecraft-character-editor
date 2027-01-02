import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepPace, steerYaw } from './walkSteer';
import { wrapAngle } from './wander';

const DT = 1 / 60;

/** Walk toward `wanted` from a standstill; distance covered after each frame. */
function walk(facing: number, wanted: number, seconds: number) {
  let pace = 0;
  let travelled = 0;
  const log: { off: number; travelled: number }[] = [];
  for (let t = 0; t < seconds; t += DT) {
    facing = steerYaw(facing, wanted, DT);
    pace = stepPace(pace, facing, wanted, DT);
    travelled += pace * DT;
    log.push({ off: Math.abs(wrapAngle(wanted - facing)), travelled });
  }
  return log;
}

test('sets off at once when facing the way it is going', () => {
  assert.ok(walk(0, 0, DT * 2)[0]!.travelled > 0);
});

test('a quarter turn happens while walking, not before it', () => {
  const log = walk(0, Math.PI / 2, 1);
  const moving = log.find((f) => f.travelled > 0.02)!;
  assert.ok(moving.off > 0.2, `still turning when under way (${moving.off})`);
});

test('even facing the other way, it is under way within half a second', () => {
  const log = walk(0, Math.PI, 0.5);
  assert.ok(log.at(-1)!.travelled > 0.03, String(log.at(-1)!.travelled));
});

test('turns the short way round', () => {
  assert.ok(wrapAngle(steerYaw(3, -3, DT) - 3) > 0);
});
