import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { skinFaces } from '../skin/faces';
import { detectArmModelFromRGBA } from '../skin/armModel';
import { countStylePart, eyeKeys, mixParts, regionsFromTags, type TaggedSkin } from './mixParts';
import { irisPixels, recolorEyes } from './eyeColor';
import { applyLook } from './applyLook';
import { createTagMap, setTag, tagAt, type SkinTag } from './skinTags';
import { createSkinPixels, getPixel, key, rgbToHsv, setPixel, styleSkin, type RGBA } from './skinStyler';

const CLEAR: RGBA = [0, 0, 0, 0];
const WHITE: RGBA = [250, 250, 250, 255];
const LASH: RGBA = [15, 10, 10, 255];

type Look = { tone: RGBA; hair: RGBA; shirt: RGBA; iris: RGBA; longHair?: boolean; slim?: boolean };

/** Hair on the head and hat, eyes on row 12, a shirt on the body and sleeves, bare arms and legs. */
function person({ tone, hair, shirt, iris, longHair = false, slim = false }: Look): TaggedSkin {
  const pixels = createSkinPixels(64, 64);
  const tags = createTagMap();
  const put = (x: number, y: number, c: RGBA, tag: SkinTag) => {
    setPixel(pixels, x, y, c);
    setTag(tags, x, y, tag);
  };
  for (const f of skinFaces(slim)) {
    for (let y = f.y; y < f.y + f.height; y++)
      for (let x = f.x; x < f.x + f.width; x++) {
        const face = f.part === 'head' && f.side === 'front';
        if (f.layer === 'outer') {
          if (f.part === 'head' && !face) put(x, y, hair, 'hair');
          else if (f.part === 'body' && f.side === 'back' && longHair) put(x, y, hair, 'hair');
          else if (f.part.endsWith('arm')) put(x, y, shirt, 'outfit');
        } else if (f.part === 'head' && (!face || y < 10)) put(x, y, hair, 'hair');
        else if (f.part === 'body') put(x, y, shirt, 'outfit');
        else put(x, y, tone, 'skin');
      }
  }
  for (const [x, c] of [[9, WHITE], [10, iris], [13, iris], [14, WHITE]] as const) {
    put(x, 12, c, 'eyes');
    put(x, 11, LASH, 'eyes');
  }
  return { pixels, tags };
}

const outfit = person({ tone: [205, 145, 115, 255], hair: [90, 50, 20, 255], shirt: [10, 180, 40, 255], iris: [30, 60, 200, 255], longHair: true });
const other = person({ tone: [110, 70, 50, 255], hair: [230, 200, 90, 255], shirt: [200, 20, 20, 255], iris: [40, 160, 60, 255], slim: true });
const px = (s: TaggedSkin, x: number, y: number) => getPixel(s.pixels, x, y);

describe('mixParts', () => {
  test('with nothing picked the outfit is unchanged', () => {
    assert.equal(mixParts(outfit, {}), outfit);
  });

  test('hair from another skin replaces all of the outfit\'s hair', () => {
    const out = mixParts(outfit, { hair: other });
    assert.deepEqual(px(out, 2, 10), px(other, 2, 10));
    assert.deepEqual(px(out, 34, 40), CLEAR, 'long hair on the back is taken off');
    assert.deepEqual(px(out, 22, 25), px(outfit, 22, 25), 'the shirt stays');
    assert.deepEqual(px(out, 10, 12), px(outfit, 10, 12), 'the eyes stay');
    assert.equal(tagAt(out.tags, 34, 40), 'empty');
  });

  test('eyes from another skin replace the drawn face only', () => {
    const lower = person({ tone: [205, 145, 115, 255], hair: [90, 50, 20, 255], shirt: [10, 180, 40, 255], iris: [40, 160, 60, 255] });
    for (const x of [9, 10, 13, 14]) {
      setPixel(lower.pixels, x, 13, getPixel(lower.pixels, x, 12));
      setTag(lower.tags, x, 13, 'eyes');
      setPixel(lower.pixels, x, 11, [205, 145, 115, 255]);
      setTag(lower.tags, x, 11, 'skin');
    }
    const out = mixParts(outfit, { eyes: lower });
    assert.deepEqual(px(out, 10, 13), px(lower, 10, 13));
    assert.deepEqual(px(out, 10, 11), px(outfit, 11, 14), 'where the old eyes were is skin');
    assert.deepEqual(px(out, 2, 10), px(outfit, 2, 10));
  });

  test('skin from another skin covers the face, arms and legs, not the clothes', () => {
    const out = mixParts(outfit, { skin: other });
    for (const [x, y] of [[11, 14], [4, 25], [44, 25], [47, 25]] as const) assert.deepEqual(px(out, x, y), px(other, 11, 14), `${x},${y}`);
    assert.deepEqual(px(out, 22, 25), px(outfit, 22, 25));
    assert.deepEqual(px(out, 10, 12), px(outfit, 10, 12));
  });

  test('the result keeps the outfit\'s arm width', () => {
    assert.equal(detectArmModelFromRGBA(mixParts(outfit, { skin: other }).pixels.data, 64), 'classic');
    assert.equal(detectArmModelFromRGBA(mixParts(other, { skin: outfit, hair: outfit }).pixels.data, 64), 'slim');
  });

  test('the body itself never has holes', () => {
    const out = mixParts(outfit, { hair: other, eyes: other, skin: other });
    for (const f of skinFaces(false)) {
      if (f.layer === 'outer') continue;
      for (let y = f.y; y < f.y + f.height; y++) for (let x = f.x; x < f.x + f.width; x++) assert.equal(px(out, x, y)[3], 255, `${f.name} ${x},${y}`);
    }
  });

  test('skins without a part are counted as having none', () => {
    assert.ok(countStylePart(outfit, 'hair') > 100);
    const bald = { pixels: outfit.pixels, tags: createTagMap() };
    assert.equal(countStylePart(bald, 'hair'), 0);
  });

  test('tags can stand in for the styler\'s own detection', () => {
    const { image } = styleSkin(outfit.pixels, { targetHairColor: [40, 200, 60], regions: regionsFromTags(outfit) });
    assert.notDeepEqual(getPixel(image, 2, 10), px(outfit, 2, 10));
    assert.deepEqual(getPixel(image, 22, 25), px(outfit, 22, 25));
  });
});

describe('eye color', () => {
  const hue = (c: RGBA) => rgbToHsv(c[0] / 255, c[1] / 255, c[2] / 255)[0];
  const keys = (s: TaggedSkin) => eyeKeys(s.tags);

  test('changes the iris, not the whites, lashes or skin', () => {
    const { image, iris } = recolorEyes(outfit.pixels, [200, 40, 40], keys(outfit));
    assert.deepEqual([...iris].sort((a, b) => a - b), [key(10, 12), key(13, 12)]);
    const h = hue(getPixel(image, 10, 12));
    assert.ok(h < 0.05 || h > 0.95, `hue ${h}`);
    assert.deepEqual(getPixel(image, 9, 12), WHITE);
    assert.deepEqual(getPixel(image, 10, 11), LASH);
    assert.deepEqual(getPixel(image, 11, 14), px(outfit, 11, 14));
  });

  test('brown and grey eyes can be recolored too', () => {
    for (const iris of [[110, 60, 30, 255], [120, 120, 120, 255]] as RGBA[]) {
      const s = person({ tone: [205, 145, 115, 255], hair: [90, 50, 20, 255], shirt: [10, 180, 40, 255], iris });
      const { image } = recolorEyes(s.pixels, [40, 90, 220], keys(s));
      assert.ok(Math.abs(hue(getPixel(image, 10, 12)) - 0.62) < 0.05, `${iris}: ${getPixel(image, 10, 12)}`);
    }
  });

  test('eye shadow in a skin color is left alone when the iris is another color', () => {
    const s = person({ tone: [205, 145, 115, 255], hair: [90, 50, 20, 255], shirt: [10, 180, 40, 255], iris: [30, 60, 200, 255] });
    setPixel(s.pixels, 9, 11, [150, 90, 70, 255]);
    assert.ok(!irisPixels(s.pixels, keys(s)).has(key(9, 11)));
  });

  test('dark tinted lashes over a bright iris keep their color, a shaded iris changes whole', () => {
    const s = person({ tone: [205, 145, 115, 255], hair: [90, 50, 20, 255], shirt: [10, 180, 40, 255], iris: [90, 170, 180, 255] });
    setPixel(s.pixels, 10, 11, [35, 70, 72, 255]);
    assert.ok(!irisPixels(s.pixels, keys(s)).has(key(10, 11)));
    setPixel(s.pixels, 10, 11, [55, 110, 120, 255]);
    assert.ok(irisPixels(s.pixels, keys(s)).has(key(10, 11)));
  });

  test('solid black eyes have no iris to recolor', () => {
    const s = person({ tone: [205, 145, 115, 255], hair: [90, 50, 20, 255], shirt: [10, 180, 40, 255], iris: [5, 5, 5, 255] });
    assert.equal(recolorEyes(s.pixels, [40, 90, 220], keys(s)).image, s.pixels);
  });
});

describe('applyLook', () => {
  const getTags = () => outfit.tags;

  test('without mixing or eye color it is exactly the styler, and never asks for tags', () => {
    const options = { targetHairColor: [40, 200, 60] as const };
    const look = applyLook(outfit.pixels, { ...options, getTags: () => { throw new Error('asked for tags'); } });
    assert.deepEqual(look.image, styleSkin(outfit.pixels, options).image);
    assert.equal(look.mixedTags, null);
  });

  test('my hair color goes on the hair picked from another skin', () => {
    const look = applyLook(outfit.pixels, { styles: { hair: other }, targetHairColor: [40, 60, 220], getTags });
    const [r, g, b] = getPixel(look.image, 2, 10);
    assert.ok(b > r && b > g, `${r},${g},${b}`);
    assert.deepEqual(getPixel(look.image, 34, 40), CLEAR);
    assert.equal(tagAt(look.mixedTags!, 2, 10), 'hair');
  });

  test('eye color goes on the eyes picked from another skin', () => {
    const look = applyLook(outfit.pixels, { styles: { eyes: other }, targetEyeColor: [200, 40, 40], getTags });
    const [r, g, b] = getPixel(look.image, 10, 12);
    assert.ok(r > g && r > b, `${r},${g},${b}`);
  });

  test('hair fixes still count when only the eyes are swapped', () => {
    const fix = key(22, 21);
    const look = applyLook(outfit.pixels, { styles: { eyes: other }, targetHairColor: [40, 60, 220], hairAdd: [fix], hairRemove: [key(2, 10)], getTags });
    assert.ok(look.hairMask.has(fix));
    assert.deepEqual(getPixel(look.image, 2, 10), px(outfit, 2, 10));
  });
});
