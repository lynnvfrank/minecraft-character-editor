import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRONT_VIEW_SIZE, frontViewPieces } from './frontView';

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
