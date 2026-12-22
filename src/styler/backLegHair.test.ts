import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { detectBackLegHair } from './backLegHair';
import { createSkinPixels, setPixel, type RGBA } from './skinStyler';
import { findSkinFace, type BodyPart, type FaceSide } from '../skin/faces';

const SKIN: RGBA = [230, 190, 160, 255];
const PANTS: RGBA = [40, 60, 160, 255];
const HAIR: RGBA = [110, 60, 25, 255];

function paint(image: ReturnType<typeof createSkinPixels>, part: BodyPart, side: FaceSide, color: RGBA, rows?: [number, number], columns?: [number, number]) {
  const face = findSkinFace(part, 'base', side);
  const [r0, r1] = rows ?? [0, face.height];
  const [c0, c1] = columns ?? [0, face.width];
  for (let y = r0; y < r1; y++) for (let x = c0; x < c1; x++) setPixel(image, face.x + x, face.y + y, color);
}

function longHairSkin(pantsFront: RGBA) {
  const image = createSkinPixels();
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (y < 32 || x >= 16) setPixel(image, x, y, SKIN);
  for (const leg of ['right leg', 'left leg'] as const)
    for (const side of ['front', 'back', 'right', 'left'] as const) paint(image, leg, side, side === 'front' ? pantsFront : PANTS);
  paint(image, 'body', 'back', HAIR);
  // Hair down to the middle of the right leg (the second half of the back of the body).
  paint(image, 'right leg', 'back', HAIR, [0, 6]);
  // A brown patch on the front of the left leg is outfit, not hair.
  paint(image, 'left leg', 'front', HAIR, [8, 10], [1, 3]);
  const hairKeys = new Set<number>();
  const back = findSkinFace('body', 'base', 'back');
  for (let y = back.y; y < back.y + back.height; y++) for (let x = back.x; x < back.x + back.width; x++) hairKeys.add(y * 64 + x);
  return { image, hairKeys };
}

const keysOf = (part: BodyPart, side: FaceSide, rows: [number, number]) => {
  const face = findSkinFace(part, 'base', side);
  const out: number[] = [];
  for (let y = rows[0]; y < rows[1]; y++) for (let x = 0; x < face.width; x++) out.push((face.y + y) * 64 + face.x + x);
  return out;
};

describe('hair down the back of the legs', () => {
  test('continues the hair on the back of the body, and stops where it ends', () => {
    const { image, hairKeys } = longHairSkin(PANTS);
    const found = detectBackLegHair(image, (k) => hairKeys.has(k), () => true);
    assert.deepEqual([...found].sort((a, b) => a - b), keysOf('right leg', 'back', [0, 6]).sort((a, b) => a - b));
  });

  test('trousers the color of the hair are not hair', () => {
    const { image, hairKeys } = longHairSkin(HAIR);
    assert.equal(detectBackLegHair(image, (k) => hairKeys.has(k), () => true).size, 0);
  });

  test('no hair on the back of the body means none on the legs', () => {
    const { image } = longHairSkin(PANTS);
    assert.equal(detectBackLegHair(image, () => false, () => true).size, 0);
  });

  test('only pixels that may be hair change', () => {
    const { image, hairKeys } = longHairSkin(PANTS);
    const firstRow = new Set(keysOf('right leg', 'back', [0, 1]));
    const found = detectBackLegHair(image, (k) => hairKeys.has(k), (k) => !firstRow.has(k));
    assert.equal(found.size, 0);
  });
});
