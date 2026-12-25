import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { type RGBA, createSkinPixels, setPixel } from './skinStyler';
import {
  countTags,
  createTagMap,
  detectSkinTags,
  parseTags,
  serializeTags,
  setTag,
  skinFingerprint,
  tagAt,
  tagForName,
  tagName,
} from './skinTags';

const SKIN: RGBA = [205, 145, 115, 255];
const HAIR: RGBA = [40, 20, 10, 255];
const EYE: RGBA = [20, 30, 80, 255];
const MOUTH: RGBA = [120, 40, 45, 255];
const PANTS: RGBA = [30, 60, 160, 255];
const SHOE: RGBA = [240, 240, 235, 255];

function fill(image: ReturnType<typeof createSkinPixels>, x0: number, y0: number, x1: number, y1: number, c: RGBA) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) setPixel(image, x, y, c);
}

/** Bald-ish head with hair on top, two eyes, a mouth, green shirt, blue pants and white shoes. */
function person() {
  const image = createSkinPixels(64, 64);
  fill(image, 0, 0, 32, 16, HAIR);
  fill(image, 8, 8, 16, 16, SKIN);
  fill(image, 0, 8, 8, 16, SKIN);
  fill(image, 16, 8, 32, 16, SKIN);
  setPixel(image, 10, 13, EYE);
  setPixel(image, 13, 13, EYE);
  setPixel(image, 11, 15, MOUTH);
  setPixel(image, 12, 15, MOUTH);
  fill(image, 16, 20, 40, 32, [10, 180, 40, 255]);
  fill(image, 0, 20, 16, 30, PANTS);
  fill(image, 0, 30, 16, 32, SHOE);
  fill(image, 8, 16, 12, 20, SHOE);
  return image;
}

describe('skin tags', () => {
  test('file round trip keeps every label', () => {
    const map = createTagMap();
    setTag(map, 0, 0, 'hair');
    setTag(map, 63, 63, 'shoes');
    setTag(map, 10, 13, 'eyes');
    const file = serializeTags(map, 'abc1234', true);
    assert.equal(file.rows.length, 64);
    assert.ok(file.rows.every((r) => r.length === 64));
    const back = parseTags(JSON.parse(JSON.stringify(file)));
    assert.ok(back);
    assert.equal(back.fingerprint, 'abc1234');
    assert.equal(back.edited, true);
    assert.deepEqual([...back.map.labels], [...map.labels]);
  });

  test('parse rejects other JSON', () => {
    assert.equal(parseTags({ rows: [] }), null);
    assert.equal(parseTags(null), null);
    assert.equal(parseTags({ format: 'blockygotchi-skin-tags', version: 1, fingerprint: 'x', rows: ['..'] }), null);
  });

  test('fingerprint changes when one pixel changes', () => {
    const a = person();
    const b = person();
    assert.equal(skinFingerprint(a), skinFingerprint(b));
    setPixel(b, 30, 30, [1, 2, 3, 255]);
    assert.notEqual(skinFingerprint(a), skinFingerprint(b));
  });

  test('detects hair, skin, eyes, mouth, outfit and shoes by placement', () => {
    const map = detectSkinTags(person());
    assert.equal(tagAt(map, 2, 2), 'hair');
    assert.equal(tagAt(map, 9, 9), 'skin');
    assert.equal(tagAt(map, 10, 13), 'eyes');
    assert.equal(tagAt(map, 13, 13), 'eyes');
    assert.equal(tagAt(map, 11, 15), 'mouth');
    assert.equal(tagAt(map, 20, 25), 'outfit');
    assert.equal(tagAt(map, 4, 25), 'outfit');
    assert.equal(tagAt(map, 4, 31), 'shoes');
    assert.equal(tagAt(map, 9, 17), 'shoes');
    assert.equal(tagAt(map, 60, 60), 'empty');
  });

  test('legs all one color are not shoes', () => {
    const image = person();
    fill(image, 0, 30, 16, 32, PANTS);
    fill(image, 8, 16, 12, 20, PANTS);
    const counts = countTags(detectSkinTags(image));
    assert.equal(counts.get('shoes') ?? 0, 0);
  });

  test('tall boots are found above the sole', () => {
    const image = person();
    fill(image, 0, 26, 16, 32, SHOE);
    const map = detectSkinTags(image);
    assert.equal(tagAt(map, 4, 26), 'shoes');
    assert.equal(tagAt(map, 4, 24), 'outfit');
  });
});

describe('named parts', () => {
  test('a name that matches a built-in part uses it', () => {
    assert.equal(tagForName(' brows '), 'brows');
    assert.equal(tagForName('Flowers'), 'custom:Flowers');
    assert.equal(tagForName('  '), null);
  });

  test('named parts save and load with their names', () => {
    const map = createTagMap();
    setTag(map, 1, 1, 'custom:Flowers');
    setTag(map, 2, 1, 'custom:Freckles');
    setTag(map, 3, 1, 'hair');
    const file = serializeTags(map, 'abc', true);
    assert.ok(Object.values(file.legend).includes('custom:Flowers'));
    const back = parseTags(JSON.parse(JSON.stringify(file)))!;
    assert.equal(tagAt(back.map, 1, 1), 'custom:Flowers');
    assert.equal(tagAt(back.map, 2, 1), 'custom:Freckles');
    assert.equal(tagAt(back.map, 3, 1), 'hair');
    assert.equal(countTags(back.map).get('custom:Flowers'), 1);
    assert.equal(tagName('custom:Flowers'), 'Flowers');
  });
});

describe('checked mark', () => {
  test('survives saving and loading, and is left out until set', () => {
    const map = createTagMap();
    assert.equal('checked' in serializeTags(map, 'abc1234', false), false);
    assert.equal(parseTags(serializeTags(map, 'abc1234', false))!.checked, false);
    assert.equal(parseTags(serializeTags(map, 'abc1234', true, true))!.checked, true);
  });
});
