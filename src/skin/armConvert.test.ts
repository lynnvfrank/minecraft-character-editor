import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { convertArmLayout } from './armConvert';
import { detectArmModelFromRGBA } from './armModel';
import { skinFaces } from './faces';

/** A sheet whose classic arm pixels each hold a color that says where they are. */
function classicSkin(size = 64): Uint8ClampedArray {
  const scale = size / 64;
  const d = new Uint8ClampedArray(size * size * 4);
  for (const f of skinFaces(false)) {
    for (let y = f.y * scale; y < (f.y + f.height) * scale; y++)
      for (let x = f.x * scale; x < (f.x + f.width) * scale; x++) d.set([x, y, 7, 255], (y * size + x) * 4);
  }
  return d;
}
const at = (d: Uint8ClampedArray, x: number, y: number, size = 64) => [...d.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];

describe('convertArmLayout', () => {
  test('the same layout is an unchanged copy', () => {
    const d = classicSkin();
    const out = convertArmLayout(d, 'classic', 'classic');
    assert.deepEqual(out, d);
    assert.notEqual(out, d);
  });

  test('classic to slim keeps both edges of a face and shifts the next ones left', () => {
    const d = classicSkin();
    const slim = convertArmLayout(d, 'classic', 'slim');
    for (const [left, top] of [[40, 16], [40, 32], [32, 48], [48, 48]] as const) {
      assert.deepEqual(at(slim, left + 4, top + 8), at(d, left + 4, top + 8), 'front, first column');
      assert.deepEqual(at(slim, left + 6, top + 8), at(d, left + 7, top + 8), 'front, last column');
      assert.deepEqual(at(slim, left + 7, top + 8), at(d, left + 8, top + 8), 'left side');
      assert.deepEqual(at(slim, left + 13, top + 8), at(d, left + 15, top + 8), 'back, last column');
      assert.deepEqual(at(slim, left + 7, top + 1), at(d, left + 8, top + 1), 'bottom');
      assert.equal(at(slim, left + 14, top + 8)[3], 0, 'unused on slim arms');
    }
    assert.equal(detectArmModelFromRGBA(slim, 64), 'slim');
  });

  test('slim to classic fills the wider arm, and back again changes nothing', () => {
    const slim = convertArmLayout(classicSkin(), 'classic', 'slim');
    const classic = convertArmLayout(slim, 'slim', 'classic');
    assert.equal(detectArmModelFromRGBA(classic, 64), 'classic');
    for (const f of skinFaces(false)) assert.equal(at(classic, f.x + f.width - 1, f.y)[3], 255, f.name);
    assert.deepEqual(convertArmLayout(classic, 'classic', 'slim'), slim);
  });

  test('the rest of the skin is untouched', () => {
    const d = classicSkin();
    const slim = convertArmLayout(d, 'classic', 'slim');
    for (const f of skinFaces(false)) {
      if (f.part.endsWith('arm')) continue;
      assert.deepEqual(at(slim, f.x, f.y), at(d, f.x, f.y), f.name);
    }
  });

  test('works at the creator\'s double size and on label maps', () => {
    const big = classicSkin(128);
    const slim = convertArmLayout(big, 'classic', 'slim', { size: 128 });
    assert.deepEqual(at(slim, 93, 49, 128), at(big, 95, 49, 128));
    assert.equal(detectArmModelFromRGBA(slim, 128), 'slim');
    const labels = new Uint8Array(64 * 64);
    labels[24 * 64 + 47] = 5;
    assert.equal(convertArmLayout(labels, 'classic', 'slim', { stride: 1 })[24 * 64 + 46], 5);
  });
});
