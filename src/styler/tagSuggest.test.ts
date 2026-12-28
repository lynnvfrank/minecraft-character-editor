import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { type RGBA, createSkinPixels, setPixel } from './skinStyler';
import { createTagMap, setTag } from './skinTags';
import { suggestExactPixels, suggestSimilarPixels, suggestTolerance } from './tagSuggest';

const ORANGE: RGBA = [220, 120, 40, 255];
const ORANGE_SHADOW: RGBA = [150, 82, 28, 255];
const ORANGE_LIGHT: RGBA = [235, 140, 60, 255];
const SKIN: RGBA = [240, 200, 170, 255];
const at = (x: number, y: number) => y * 64 + x;

/** A row of hair (orange, a shadow and a highlight) next to skin, on row 10. */
function sheet() {
  const skin = createSkinPixels(64, 64);
  for (let x = 0; x < 6; x++) setPixel(skin, x, 10, x === 2 ? ORANGE_SHADOW : x === 4 ? ORANGE_LIGHT : ORANGE);
  for (let x = 6; x < 10; x++) setPixel(skin, x, 10, SKIN);
  setPixel(skin, 30, 30, ORANGE); // same color in another area (like the other leg)
  setPixel(skin, 31, 30, ORANGE_SHADOW); // and its shade beside it
  setPixel(skin, 40, 40, SKIN); // skin elsewhere
  return skin;
}

describe('suggestSimilarPixels', () => {
  test('grows from a painted pixel into its shades, and stops at other colors', () => {
    const skin = sheet();
    const map = createTagMap();
    setTag(map, 0, 10, 'hair');
    const added = new Set(suggestSimilarPixels(skin, map, 'hair', [at(0, 10)]));
    for (let x = 1; x < 6; x++) assert.ok(added.has(at(x, 10)), `pixel ${x} should be suggested`);
    for (let x = 6; x < 10; x++) assert.ok(!added.has(at(x, 10)), `skin pixel ${x} should not be`);
    assert.ok(added.has(at(30, 30)), 'the same color in another area is found');
    assert.ok(added.has(at(31, 30)), 'and grows from there');
    assert.ok(!added.has(at(40, 40)), 'other colors elsewhere are left alone');
  });

  test('pixels painted as something else are never suggested', () => {
    const skin = sheet();
    const map = createTagMap();
    setTag(map, 0, 10, 'hair');
    const added = new Set(suggestSimilarPixels(skin, map, 'hair', [at(0, 10)], new Set([at(1, 10)])));
    assert.ok(!added.has(at(1, 10)), 'the blocked pixel stays as it is');
  });

  test('nothing to suggest without painted pixels', () => {
    assert.deepEqual(suggestSimilarPixels(sheet(), createTagMap(), 'hair', []), []);
  });

  test('varied samples reach further than one color', () => {
    assert.ok(suggestTolerance([ORANGE, ORANGE_SHADOW]) > suggestTolerance([ORANGE]));
  });
});

describe('suggestExactPixels', () => {
  test('finds the painted color anywhere, but not its shades', () => {
    const map = createTagMap();
    setTag(map, 0, 10, 'hair');
    setTag(map, 1, 10, 'outfit');
    assert.deepEqual(suggestExactPixels(sheet(), map, 'hair', [at(0, 10)]), [at(1, 10), at(3, 10), at(5, 10), at(30, 30)]);
  });

  test('leaves pixels painted as something else, and needs a sample of the part', () => {
    const map = createTagMap();
    setTag(map, 0, 10, 'hair');
    assert.ok(!suggestExactPixels(sheet(), map, 'hair', [at(0, 10)], new Set([at(1, 10)])).includes(at(1, 10)));
    assert.deepEqual(suggestExactPixels(sheet(), map, 'hair', [at(6, 10)]), []);
  });
});

describe('hair next to skin of the same tone', () => {
  test('brown hair does not spread into peach skin', () => {
    const skin = createSkinPixels(64, 64);
    const BROWN: RGBA = [140, 72, 40, 255];
    const BROWN_DARK: RGBA = [112, 56, 32, 255];
    const PEACH: RGBA = [240, 190, 160, 255];
    const PEACH_SHADE: RGBA = [222, 170, 140, 255];
    // Along the front of the face: hair on the left half, skin on the right.
    for (let x = 8; x < 12; x++) setPixel(skin, x, 10, x % 2 ? BROWN_DARK : BROWN);
    for (let x = 12; x < 16; x++) setPixel(skin, x, 10, x % 2 ? PEACH_SHADE : PEACH);
    const map = createTagMap();
    setTag(map, 8, 10, 'hair');
    const added = new Set(suggestSimilarPixels(skin, map, 'hair', [at(8, 10)]));
    for (let x = 9; x < 12; x++) assert.ok(added.has(at(x, 10)), `hair pixel ${x} should be suggested`);
    for (let x = 12; x < 16; x++) assert.ok(!added.has(at(x, 10)), `skin pixel ${x} should not be`);
  });
});

describe('hair across the joints of the model', () => {
  test('hair down the back of the head carries on down the back', () => {
    const skin = createSkinPixels(64, 64);
    const HAIR: RGBA = [120, 60, 30, 255];
    for (let x = 24; x < 32; x++) for (let y = 8; y < 16; y++) setPixel(skin, x, y, HAIR); // back of the head
    // A darker shade on the back: too different to start a patch of its own, so only the joint reaches it.
    const HAIR_SHADOW: RGBA = [80, 40, 20, 255];
    for (let x = 32; x < 40; x++) for (let y = 20; y < 26; y++) setPixel(skin, x, y, HAIR_SHADOW);
    const map = createTagMap();
    setTag(map, 28, 12, 'hair');
    const added = new Set(suggestSimilarPixels(skin, map, 'hair', [at(28, 12)]));
    assert.ok(added.has(at(24, 15)), 'the rest of the back of the head');
    assert.ok(added.has(at(36, 22)), 'and on down the back');
  });

  test('without the joint the darker back would be missed', () => {
    const skin = createSkinPixels(64, 64);
    const HAIR: RGBA = [120, 60, 30, 255];
    const HAIR_SHADOW: RGBA = [80, 40, 20, 255];
    setPixel(skin, 28, 12, HAIR); // one pixel, not touching the back
    for (let x = 32; x < 40; x++) for (let y = 20; y < 26; y++) setPixel(skin, x, y, HAIR_SHADOW);
    const map = createTagMap();
    setTag(map, 28, 12, 'hair');
    assert.equal(suggestSimilarPixels(skin, map, 'hair', [at(28, 12)]).length, 0);
  });
});
