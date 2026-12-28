import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDailyDressCorrections, asCanvasPixels, categoryForTag, correctionsFromTags } from './dailyDressMarks';
import { createTagMap, setTag, tagAt } from './skinTags';

/** Automatic rows that are see-through except for the letters given for the top row. */
const autoRows = (top: string) => [top.padEnd(64, '.'), ...Array<string>(63).fill('.'.repeat(64))];

test('parts without a Daily Dress label are left un-recolored', () => {
  assert.equal(categoryForTag('shoes'), 'outfit');
  for (const tag of ['brows', 'mouth', 'feature', 'custom:Freckles']) assert.equal(categoryForTag(tag), 'ignore');
  assert.equal(categoryForTag('empty'), null);
});

test('only pixels that differ from the automatic guess become corrections', () => {
  const map = createTagMap();
  ['hair', 'hair', 'shoes', 'mouth', 'mouth', 'skin'].forEach((tag, x) => setTag(map, x, 0, tag));
  assert.deepEqual(correctionsFromTags(map, autoRows('hooxs.h')), { '1,0': 'hair', '4,0': 'ignore' });
});

test('a pixel guessed as two categories always gets a correction', () => {
  const map = createTagMap();
  setTag(map, 0, 0, 'eyes');
  assert.deepEqual(correctionsFromTags(map, autoRows('?')), { '0,0': 'eyes' });
});

test('canvas pixels round only partly see-through colors', () => {
  const pixels = new Uint8ClampedArray([170, 170, 85, 12, 9, 8, 7, 255, 9, 8, 7, 0]);
  assert.deepEqual([...asCanvasPixels(pixels)], [170, 170, 85, 12, 9, 8, 7, 255, 0, 0, 0, 0]);
  assert.deepEqual([...asCanvasPixels(new Uint8ClampedArray([170, 170, 85, 2]))], [128, 128, 128, 2]);
});

test('corrections change tags but keep finer labels that already agree', () => {
  const map = createTagMap();
  ['shoes', 'skin', 'brows', 'outfit'].forEach((tag, x) => setTag(map, x, 0, tag));
  const out = applyDailyDressCorrections(map, {
    '0,0': 'outfit',
    '1,0': 'hair',
    '2,0': 'ignore',
    '3,0': 'ignore',
    '9,0': 'hair',
  });
  assert.deepEqual([0, 1, 2, 3, 9].map((x) => tagAt(out, x, 0)), ['shoes', 'hair', 'brows', 'feature', 'empty']);
  assert.equal(tagAt(map, 1, 0), 'skin');
});
