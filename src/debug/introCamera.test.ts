import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SHOT, shotAt } from './introCamera';

test('a routine with no camera moves keeps the default shot', () => {
  assert.deepEqual(shotAt([], 3), DEFAULT_SHOT);
});

test('the camera glides from one keyframe to the next and then stays', () => {
  const keys = [
    { t: 0, yaw: 0, zoom: 1 },
    { t: 2, yaw: 40, zoom: 2 },
  ];
  assert.equal(shotAt(keys, 0).zoom, 1);
  assert.equal(shotAt(keys, 1).yaw, 20);
  assert.equal(shotAt(keys, 1).zoom, 1.5);
  assert.equal(shotAt(keys, 2).zoom, 2);
  assert.equal(shotAt(keys, 9).yaw, 40);
});

test('a keyframe keeps whatever it does not mention from the one before', () => {
  const keys = [
    { t: 0, yaw: 30, lookY: 1.7 },
    { t: 1, zoom: 1.5 },
  ];
  const end = shotAt(keys, 1);
  assert.equal(end.yaw, 30);
  assert.equal(end.lookY, 1.7);
  assert.equal(end.zoom, 1.5);
  assert.equal(end.height, DEFAULT_SHOT.height);
});

test('before the first keyframe the camera is already on it', () => {
  assert.equal(shotAt([{ t: 1, zoom: 1.8 }], 0).zoom, 1.8);
});
