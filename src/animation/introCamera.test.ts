import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SHOT, fillShots, INTRO_FOV, shotAt, shotFromView, shotPose } from './introCamera';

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

test('a shot read back from the camera frames the same view, whatever the lens', () => {
  const shot = { yaw: -20, zoom: 1.5, lookY: 1.5, height: -0.3 };
  const center = { x: 2, y: 0.5, z: -1 };
  for (const fov of [INTRO_FOV, 45]) {
    const { position, target } = shotPose(shot, center, 0.7, fov);
    assert.deepEqual(shotFromView(position, target, center, 0.7, fov), shot);
  }
});

test('filled-in shots play the same moves, and a shot added between them changes no other', () => {
  const keys = [{ t: 4, zoom: 1.7 }, { t: 0, yaw: -20, lookY: 1.5 }, { t: 2, yaw: 10 }, { t: 2, yaw: 90 }];
  const full = fillShots(keys);
  for (const t of [0, 1, 1.9, 2, 3, 4, 5]) assert.deepEqual(shotAt(full, t), shotAt(keys, t));
  const more = [...full, { t: 1, yaw: 0, zoom: 0.5, lookY: 1, height: 2 }];
  assert.deepEqual(shotAt(more, 4), shotAt(keys, 4));
});
