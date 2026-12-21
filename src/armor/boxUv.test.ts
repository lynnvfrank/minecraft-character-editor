import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxQuads, faceAt, netCells, remapNetPoint } from './boxUv';

const HEAD = { u: 0, v: 0, w: 8, h: 8, d: 8 };
const ARM = { u: 40, v: 16, w: 4, h: 12, d: 4 };
const SLIM_ARM = { u: 40, v: 16, w: 3, h: 12, d: 4 };
const LEFT_ARM_SKIN = { u: 32, v: 48, w: 4, h: 12, d: 4 };

test('head net matches the skin layout: face at (8,8), top at (8,0), back at (24,8)', () => {
  const c = netCells(HEAD);
  assert.deepEqual(c.front, { x: 8, y: 8, w: 8, h: 8 });
  assert.deepEqual(c.top, { x: 8, y: 0, w: 8, h: 8 });
  assert.deepEqual(c.bottom, { x: 16, y: 0, w: 8, h: 8 });
  assert.deepEqual(c.west, { x: 0, y: 8, w: 8, h: 8 });
  assert.deepEqual(c.east, { x: 16, y: 8, w: 8, h: 8 });
  assert.deepEqual(c.back, { x: 24, y: 8, w: 8, h: 8 });
});

test('faceAt finds the face under a pixel and nothing in the gaps', () => {
  assert.equal(faceAt(ARM, 45, 25), 'front');
  assert.equal(faceAt(ARM, 41, 25), 'west');
  assert.equal(faceAt(ARM, 45, 17), 'top');
  assert.equal(faceAt(ARM, 41, 17), null);
});

test('remap keeps the spot on the same face when not mirrored', () => {
  assert.deepEqual(remapNetPoint(ARM, ARM, 'front', 45, 22, false), [45, 22]);
  assert.deepEqual(remapNetPoint(LEFT_ARM_SKIN, ARM, 'back', 46, 60, false), [54, 28]);
});

test('mirrored remap swaps the sides and flips each face like a left limb', () => {
  // Left edge of the west side lands on the right edge of the east side.
  assert.deepEqual(remapNetPoint(LEFT_ARM_SKIN, ARM, 'west', 32, 56, true), [52, 24]);
  assert.deepEqual(remapNetPoint(LEFT_ARM_SKIN, ARM, 'front', 36, 52, true), [48, 20]);
});

test('a slim arm stretches onto the classic armor arm', () => {
  // Right edge of the 3-wide slim front is the right edge of the 4-wide armor front.
  assert.deepEqual(remapNetPoint(SLIM_ARM, ARM, 'front', 47, 20, false), [48, 20]);
  // The slim back starts one pixel earlier than the classic back.
  assert.deepEqual(remapNetPoint(SLIM_ARM, ARM, 'back', 51, 20, false), [52, 20]);
});

test('boxQuads: the visual top (min y) uses the top cell and growing keeps the texture size', () => {
  const quads = boxQuads([-4, -8, -4], [8, 8, 8], [0, 0], 1);
  const top = quads.find((q) => q.face === 'top')!;
  for (const c of top.corners) assert.equal(c[1], -9);
  const us = top.uvs.map((uv) => uv[0]);
  assert.equal(Math.min(...us), 8);
  assert.equal(Math.max(...us), 16);
  const front = quads.find((q) => q.face === 'front')!;
  for (const c of front.corners) assert.equal(c[2], -5);
});

test('boxQuads mirror: same box, sides swapped, faces flipped', () => {
  const plain = boxQuads([0, 0, 0], [10, 20, 2], [22, 0], 0, false);
  const mirrored = boxQuads([0, 0, 0], [10, 20, 2], [22, 0], 0, true);
  const xsOf = (q: (typeof plain)[number]) => q.corners.map((c) => c[0]);
  const westPlain = plain.find((q) => q.face === 'west')!;
  const westMirror = mirrored.find((q) => q.face === 'west')!;
  assert.deepEqual(new Set(xsOf(westPlain)), new Set([0]));
  assert.deepEqual(new Set(xsOf(westMirror)), new Set([0]));
  // The mirrored west face shows the texture the plain box puts on its east side.
  const eastPlain = plain.find((q) => q.face === 'east')!;
  assert.deepEqual(new Set(westMirror.uvs.map((uv) => uv[0])), new Set(eastPlain.uvs.map((uv) => uv[0])));
});
