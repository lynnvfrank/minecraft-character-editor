import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { skinFaces } from '../skin/faces';
import { detectArmModelFromRGBA } from '../skin/armModel';
import { countGarment, dressMe, withoutBodyHair } from './dressMe';
import type { TaggedSkin } from './mixParts';
import { createTagMap, setTag, tagAt, type SkinTag } from './skinTags';
import { createSkinPixels, getPixel, setPixel, type RGBA } from './skinStyler';

const CLEAR: RGBA = [0, 0, 0, 0];
const WHITE: RGBA = [250, 250, 250, 255];

type Look = { tone: RGBA; hair: RGBA; shirt: RGBA; trousers?: RGBA; iris: RGBA; slim?: boolean };

/** Hair on the head, eyes on row 12, a shirt on the body and sleeves, trousers or bare legs. */
function person({ tone, hair, shirt, trousers, iris, slim = false }: Look): TaggedSkin {
  const pixels = createSkinPixels(64, 64);
  const tags = createTagMap();
  const skin = { pixels, tags };
  for (const f of skinFaces(slim)) {
    for (let y = f.y; y < f.y + f.height; y++)
      for (let x = f.x; x < f.x + f.width; x++) {
        const face = f.part === 'head' && f.side === 'front';
        if (f.layer === 'outer') {
          if (f.part === 'head' && !face) put(skin, x, y, hair, 'hair');
          else if (f.part.endsWith('arm')) put(skin, x, y, shirt, 'outfit');
        } else if (f.part === 'head' && (!face || y < 10)) put(skin, x, y, hair, 'hair');
        else if (f.part === 'body') put(skin, x, y, shirt, 'outfit');
        else if (f.part.endsWith('leg') && trousers) put(skin, x, y, trousers, 'outfit');
        else put(skin, x, y, tone, 'skin');
      }
  }
  for (const [x, c] of [[9, WHITE], [10, iris], [13, iris], [14, WHITE]] as const) put(skin, x, 12, c, 'eyes');
  return skin;
}

function put(skin: TaggedSkin, x: number, y: number, c: RGBA, tag: SkinTag): void {
  setPixel(skin.pixels, x, y, c);
  setTag(skin.tags, x, y, tag);
}

const copyOf = (skin: TaggedSkin): TaggedSkin => ({
  pixels: { width: 64, height: 64, data: new Uint8ClampedArray(skin.pixels.data) },
  tags: { labels: new Uint8Array(skin.tags.labels) },
});

const TONE: RGBA = [205, 145, 115, 255];
const HAIR: RGBA = [90, 50, 20, 255];
const GREEN: RGBA = [10, 180, 40, 255];
const RED: RGBA = [200, 20, 20, 255];
const BLUE: RGBA = [30, 60, 200, 255];
const GOLD: RGBA = [240, 200, 40, 255];

const lynn = person({ tone: TONE, hair: HAIR, shirt: GREEN, iris: BLUE });
const other = person({ tone: [110, 70, 50, 255], hair: [230, 200, 90, 255], shirt: RED, trousers: BLUE, iris: [40, 160, 60, 255] });
const me = { hair: lynn, eyes: lynn, skin: lynn };
const px = (s: TaggedSkin, x: number, y: number) => getPixel(s.pixels, x, y);
/** Front of the body, front of the right leg, back of the body and back of the jacket. */
const BODY = [22, 26] as const;
const LEG = [5, 26] as const;
const BACK = [34, 26] as const;
const JACKET_BACK = [34, 42] as const;

describe('dressMe', () => {
  test('Me alone keeps hair, eyes and skin, and wears plain underwear', () => {
    const out = dressMe(me);
    assert.deepEqual(px(out, 2, 10), HAIR);
    assert.deepEqual(px(out, 10, 12), BLUE);
    assert.deepEqual(px(out, ...LEG), TONE);
    assert.deepEqual(px(out, ...BODY), TONE, 'the shirt Me was drawn in is not part of Me');
    assert.equal(tagAt(out.tags, ...BODY), 'skin');
    assert.equal(tagAt(out.tags, 22, 22), 'outfit', 'undershirt');
    assert.equal(tagAt(out.tags, 5, 21), 'outfit', 'shorts');
    assert.notDeepEqual(px(out, 22, 22), GREEN);
    assert.deepEqual(px(out, 46, 40), CLEAR, 'sleeves come off');
  });

  test('a top replaces the undershirt and leaves the shorts', () => {
    const out = dressMe(me, { top: other });
    assert.deepEqual(px(out, ...BODY), RED);
    assert.deepEqual(px(out, 22, 22), RED);
    assert.deepEqual(px(out, 46, 40), RED, 'sleeves come along');
    assert.deepEqual(px(out, ...LEG), TONE, 'the trousers stay behind');
    assert.equal(tagAt(out.tags, 5, 21), 'outfit', 'shorts');
    assert.deepEqual(px(out, 2, 10), HAIR, 'hair stays Me\'s');
    assert.deepEqual(px(out, 10, 12), BLUE, 'eyes stay Me\'s');
  });

  test('a bottom is the outfit on the legs only', () => {
    const out = dressMe(me, { bottom: other });
    assert.deepEqual(px(out, ...LEG), BLUE);
    assert.deepEqual(px(out, 5, 21), BLUE, 'no shorts under trousers');
    assert.deepEqual(px(out, ...BODY), TONE);
    assert.equal(tagAt(out.tags, 22, 22), 'outfit', 'undershirt');
  });

  test('skin the outfit showed becomes Me\'s skin', () => {
    const out = dressMe(me, { top: other, bottom: person({ tone: [110, 70, 50, 255], hair: HAIR, shirt: RED, iris: BLUE }) });
    assert.deepEqual(px(out, ...LEG), TONE);
  });

  test('what the outfit\'s own hair covered is filled in from beside it', () => {
    const dress = copyOf(other);
    for (let y = 20; y < 32; y++) for (let x = 34; x < 38; x++) put(dress, x, y, [230, 200, 90, 255], 'hair');
    const bare = withoutBodyHair(dress);
    assert.deepEqual(px(bare, ...BACK), RED);
    assert.equal(tagAt(bare.tags, ...BACK), 'outfit');
    assert.deepEqual(px(dressMe(me, { top: dress }), ...BACK), RED);
  });

  test('hair with nothing beside it leaves nothing behind', () => {
    const dress = copyOf(other);
    for (let y = 36; y < 48; y++) for (let x = 32; x < 40; x++) put(dress, x, y, [230, 200, 90, 255], 'hair');
    const out = dressMe(me, { top: dress });
    assert.deepEqual(px(out, ...JACKET_BACK), CLEAR);
    assert.deepEqual(px(out, ...BACK), RED);
  });

  test('Me\'s hair stays on top of what is worn', () => {
    const longHair = copyOf(lynn);
    for (let y = 20; y < 28; y++) for (let x = 33; x < 39; x++) put(longHair, x, y, HAIR, 'hair');
    const coat = copyOf(other);
    for (let y = 36; y < 48; y++) for (let x = 32; x < 40; x++) put(coat, x, y, GOLD, 'outfit');
    const out = dressMe({ ...me, hair: longHair }, { top: coat });
    assert.deepEqual(px(out, ...BACK), HAIR);
    assert.deepEqual(px(out, ...JACKET_BACK), CLEAR, 'the coat does not cover hair drawn on the body');
    assert.deepEqual(px(out, 34, 46), GOLD, 'below the hair the coat shows');
  });

  test('something worn on the head sits in the hair; elsewhere hair wins', () => {
    const bow = copyOf(other);
    put(bow, 2, 10, GOLD, 'accessory');
    put(bow, 34, 22, GOLD, 'custom:Bag');
    const longHair = copyOf(lynn);
    put(longHair, 34, 22, HAIR, 'hair');
    const out = dressMe({ ...me, hair: longHair }, { accessory: bow });
    assert.deepEqual(px(out, 2, 10), GOLD);
    assert.deepEqual(px(out, 34, 22), HAIR);
    assert.equal(countGarment(bow, 'accessory'), 2);
  });

  test('a piece hidden under painted skin is not worn', () => {
    const socks = copyOf(other);
    for (let y = 36; y < 48; y++) for (let x = 0; x < 16; x++) put(socks, x, y, [110, 70, 50, 255], 'skin');
    const out = dressMe(me, { bottom: socks });
    assert.deepEqual(px(out, ...LEG), TONE);
    assert.deepEqual(px(out, 21, 56), BLUE, 'the other leg keeps its trousers');
  });

  test('shoes are worn on their own', () => {
    const boots = copyOf(other);
    for (let x = 0; x < 16; x++) put(boots, x, 31, GOLD, 'shoes');
    const out = dressMe(me, { shoes: boots });
    assert.deepEqual(px(out, 5, 31), GOLD);
    assert.deepEqual(px(out, ...LEG), TONE);
  });

  test('pieces are refitted to Me\'s arms', () => {
    const slimMe = person({ tone: TONE, hair: HAIR, shirt: GREEN, iris: BLUE, slim: true });
    const out = dressMe({ hair: slimMe, eyes: slimMe, skin: slimMe }, { top: other });
    assert.equal(detectArmModelFromRGBA(out.pixels.data, 64), 'slim');
    assert.equal(detectArmModelFromRGBA(dressMe(me, { top: slimMe }).pixels.data, 64), 'classic');
  });

  test('a Me with no skin picked gets the given tone', () => {
    const out = dressMe({ hair: null, eyes: null, skin: null }, {}, { tone: [1, 2, 3] });
    assert.deepEqual(px(out, ...LEG), [1, 2, 3, 255]);
    assert.deepEqual(px(out, 2, 10), [1, 2, 3, 255], 'no hair: a bare head');
  });
});
