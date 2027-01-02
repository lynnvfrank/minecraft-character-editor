import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAMERA_EASES, type CameraEase, type IntroCameraKey } from '../domain/dailyIntro';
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

/** Turn per second at `t`. */
const speed = (keys: IntroCameraKey[], t: number): number => (shotAt(keys, t + 1e-4).yaw - shotAt(keys, t - 1e-4).yaw) / 2e-4;

test('every way to move starts and ends on its shots, standing still', () => {
  for (const ease of CAMERA_EASES.filter((e) => e !== 'cut')) {
    const keys: IntroCameraKey[] = [{ t: 0, yaw: 0 }, { t: 2, yaw: 40, ease }];
    assert.equal(shotAt(keys, 0).yaw, 0, ease);
    assert.ok(Math.abs(shotAt(keys, 1.99999).yaw - 40) < 0.01, ease);
    assert.ok(Math.abs(speed(keys, 0.001)) < 2 && Math.abs(speed(keys, 1.999)) < 2, ease);
  }
});

test('the ways to move differ where their names say', () => {
  const at = (ease: CameraEase, t: number) => shotAt([{ t: 0, yaw: 0 }, { t: 1, yaw: 100, ease }], t).yaw;
  assert.ok(at('slow-start', 0.5) < 20);
  assert.ok(at('slow-finish', 0.5) > 80);
  assert.ok(at('snappy', 0.3) < at('smooth', 0.3) && at('snappy', 0.7) > at('smooth', 0.7));
  assert.ok(at('bouncy', 0.55) > 110);
  assert.equal(at('cut', 0.99), 0);
  assert.equal(at('cut', 1), 100);
});

test('sweeping through a shot slows down there without stopping or jumping', () => {
  const keys: IntroCameraKey[] = [{ t: 0, yaw: 0, zoom: 1 }, { t: 2, yaw: 60, zoom: 2, through: true }, { t: 4, yaw: 120, zoom: 1 }];
  assert.ok(Math.abs(shotAt(keys, 2).yaw - 60) < 1e-9);
  const here = speed(keys, 2);
  assert.ok(here > 10 && here < speed(keys, 1) && here < speed(keys, 3));
  assert.ok(Math.abs(speed(keys, 1.999) - speed(keys, 2.001)) < 0.5);
  for (let t = 0; t <= 4; t += 0.05) assert.ok(shotAt(keys, t).zoom <= 2 + 1e-9, 'the zoom turns back at the shot');
  assert.ok(Math.abs(speed(keys.map(({ through: _, ...k }) => k), 2)) < 0.1);
});

test('the first and last shot, and one next to a cut, have nothing to sweep on to', () => {
  const ends: IntroCameraKey[] = [{ t: 0, yaw: 0, through: true }, { t: 1, yaw: 40, through: true }];
  assert.deepEqual(shotAt(ends, 0.5), shotAt(ends.map(({ through: _, ...k }) => k), 0.5));
  const cut: IntroCameraKey[] = [{ t: 0, yaw: 0 }, { t: 1, yaw: 40, through: true }, { t: 2, yaw: 80, ease: 'cut' }];
  assert.ok(Math.abs(speed(cut, 0.999)) < 1);
});

test('filled-in shots keep how the camera gets there', () => {
  const [, , last] = fillShots([{ t: 0 }, { t: 1, ease: 'smooth' }, { t: 2, ease: 'snappy', through: true }]);
  assert.deepEqual([last!.ease, last!.through], ['snappy', true]);
  assert.equal('ease' in fillShots([{ t: 1, ease: 'smooth' }])[0]!, false);
});
