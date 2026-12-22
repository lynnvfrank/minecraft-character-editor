import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { findSkinFace, skinFaceAt, skinFaces } from './faces';
import { SKIN_DEAD_ZONES, SKIN_LAYER_BOUNDS, LAYER_KEYS, isInDeadZone } from './layout';

describe('skin faces', () => {
  test('72 faces that never overlap', () => {
    for (const slim of [false, true]) {
      const faces = skinFaces(slim);
      assert.equal(faces.length, 72);
      const seen = new Set<number>();
      for (const f of faces)
        for (let y = f.y; y < f.y + f.height; y++)
          for (let x = f.x; x < f.x + f.width; x++) {
            assert.ok(!seen.has(y * 64 + x), `${f.name} overlaps at ${x},${y}`);
            seen.add(y * 64 + x);
          }
    }
  });

  test('matches the layout reference', () => {
    const expect = (x: number, y: number, name: string) => assert.equal(skinFaceAt(x, y)?.name, name, `${x},${y}`);
    expect(8, 0, 'Top of the head');
    expect(16, 0, 'Bottom of the head');
    expect(8, 8, 'Front of the head');
    expect(24, 8, 'Back of the head');
    expect(56, 8, 'Back of the hat');
    expect(20, 16, 'Top of the body');
    expect(20, 20, 'Front of the body');
    expect(32, 20, 'Back of the body');
    expect(32, 36, 'Back of the jacket');
    expect(8, 16, 'Bottom of the right leg');
    expect(12, 20, 'Back of the right leg');
    expect(12, 36, 'Back of the right pants');
    expect(24, 48, 'Bottom of the left leg');
    expect(28, 52, 'Back of the left leg');
    expect(12, 52, 'Back of the left pants');
    expect(44, 20, 'Front of the right arm');
    expect(44, 36, 'Front of the right sleeve');
    expect(36, 52, 'Front of the left arm');
    expect(52, 52, 'Front of the left sleeve');
  });

  test('names are spelled out', () => {
    for (const f of skinFaces()) assert.match(f.name, /^(Top|Bottom|Right|Front|Left|Back) of the (head|hat|body|jacket|(right|left) (arm|sleeve|leg|pants))$/);
  });

  test('slim arms are three pixels wide', () => {
    const front = findSkinFace('right arm', 'base', 'front', true);
    assert.deepEqual([front.x, front.y, front.width, front.height], [44, 20, 3, 12]);
    assert.equal(findSkinFace('right arm', 'base', 'back', true).x, 51);
  });

  test('the unused areas are exactly the pixels on no face', () => {
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) assert.equal(isInDeadZone(x, y), skinFaceAt(x, y) === null, `${x},${y}`);
  });

  test('every face sits inside its layer bounds', () => {
    const allBounds = LAYER_KEYS.flatMap((layer) => SKIN_LAYER_BOUNDS[layer]);
    for (const f of skinFaces())
      assert.ok(allBounds.some((b) => f.x >= b.x && f.y >= b.y && f.x + f.width <= b.x + b.w && f.y + f.height <= b.y + b.h), f.name);
    assert.ok(SKIN_DEAD_ZONES.length > 3);
  });
});
