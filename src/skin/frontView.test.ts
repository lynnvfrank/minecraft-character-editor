import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRONT_VIEW_SIZE, frontViewPieces, partView } from './frontView';

/** How many base pieces cover each spot of the picture. */
function coverage(slim: boolean): number[][] {
  const spots = Array.from({ length: FRONT_VIEW_SIZE.height }, () => new Array<number>(FRONT_VIEW_SIZE.width).fill(0));
  for (const p of frontViewPieces(slim).slice(0, 6))
    for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) spots[p.toY + y]![p.toX + x]!++;
  return spots;
}

test('the pieces meet without gaps or overlap', () => {
  for (const [slim, arm] of [[false, 4], [true, 3]] as const) {
    const spots = coverage(slim);
    assert.ok(spots.flat().every((n) => n <= 1));
    const width = (y: number) => spots[y]!.join('').replace(/^0+|0+$/g, '');
    assert.equal(width(0), '1'.repeat(8));
    assert.equal(width(10), '1'.repeat(8 + 2 * arm));
    assert.equal(width(31), '1'.repeat(8));
  }
});

test('the face, and the character’s right arm on the left', () => {
  const pieces = frontViewPieces(false);
  assert.deepEqual(pieces[5], { x: 8, y: 8, width: 8, height: 8, toX: 4, toY: 0 });
  assert.deepEqual(pieces[3], { x: 44, y: 20, width: 4, height: 12, toX: 0, toY: 8 });
  assert.equal(pieces.length, 12);
});

/** A see-through 64x64 sheet with one painted pixel. */
function sheetWith(x: number, y: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(64 * 64 * 4);
  rgba[(y * 64 + x) * 4 + 3] = 255;
  return rgba;
}

test('a piece is cut to its own size', () => {
  const size = (rgba: Uint8ClampedArray, slim: boolean, ...layers: Parameters<typeof partView>[3][]) => {
    const view = partView(rgba, 64, slim, layers.flat())!;
    return [view.width, view.height, view.pieces.length];
  };
  assert.deepEqual(size(sheetWith(8, 8), false, ['head', 'hat']), [8, 8, 2]);
  assert.deepEqual(size(sheetWith(44, 20), false, ['arms']), [16, 12, 2]);
  assert.deepEqual(size(sheetWith(44, 20), true, ['arms']), [14, 12, 2]);
  assert.deepEqual(size(sheetWith(4, 20), false, ['legs', 'pants']), [8, 12, 4]);
});

test('a piece painted only behind is seen from the back, and an unpainted one is left out', () => {
  const ponytail = sheetWith(32 + 24, 8);
  assert.equal(partView(ponytail, 64, false, ['hat'])!.pieces[0]!.x, 32 + 24);
  assert.equal(partView(sheetWith(40, 8), 64, false, ['hat'])!.pieces[0]!.x, 40);
  // The outer side of the right sleeve only.
  assert.deepEqual(partView(sheetWith(40, 36), 64, false, ['sleeves']), {
    width: 4,
    height: 12,
    pieces: [{ x: 40, y: 36, width: 4, height: 12, toX: 0, toY: 0 }],
  });
  assert.equal(partView(ponytail, 64, false, ['sleeves']), null);
  // The corner beside the hat's top is on no face.
  assert.equal(partView(sheetWith(33, 1), 64, false, ['hat']), null);
});
