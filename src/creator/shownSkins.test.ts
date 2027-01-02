import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createSkinOrigins } from './shownSkins';

const skin = (...v: number[]) => new Uint8ClampedArray(v);

describe('skin origins', () => {
  test('gives back what a shown skin was made from', () => {
    const o = createSkinOrigins();
    o.remember(skin(1, 2), skin(9, 9));
    assert.deepEqual(o.sourceOf(skin(1, 2)), skin(9, 9));
    assert.equal(o.sourceOf(skin(1, 3)), null);
  });

  test('later edits to either skin do not change what is remembered', () => {
    const o = createSkinOrigins();
    const shown = skin(1);
    const source = skin(2);
    o.remember(shown, source);
    shown[0] = 5;
    source[0] = 6;
    assert.deepEqual(o.sourceOf(skin(1)), skin(2));
  });

  test('a skin shown as it is has no other origin', () => {
    const o = createSkinOrigins();
    o.remember(skin(1), skin(2));
    o.remember(skin(1), skin(1));
    assert.equal(o.sourceOf(skin(1)), null);
  });

  test('a skin loaded fresh is not taken for a copy that looks the same', () => {
    const o = createSkinOrigins();
    o.remember(skin(1), skin(2));
    o.forget(skin(1));
    assert.equal(o.sourceOf(skin(1)), null);
  });

  test('forgets the oldest past its limit', () => {
    const o = createSkinOrigins(2);
    for (const n of [1, 2, 3]) o.remember(skin(n), skin(n + 10));
    assert.equal(o.sourceOf(skin(1)), null);
    assert.deepEqual(o.sourceOf(skin(3)), skin(13));
  });
});
