import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchSkins } from './skinSearch';

const skins = [
  { path: '/wardrobe/daily-dress/beach-girl%20(1).png', label: 'Beach Girl 1' },
  { path: '/wardrobe/skins/2026_x-ocean.png', label: 'Riviera' },
  { path: 'data:image/png;base64,beach', label: 'My outfit' },
];
const found = (search: string) => searchSkins(skins, search).map((s) => s.label);

test('words match the name or the file name, in any order', () => {
  assert.deepEqual(found(' girl BEACH '), ['Beach Girl 1']);
  assert.deepEqual(found('ocean'), ['Riviera']);
  assert.deepEqual(found('beach'), ['Beach Girl 1']);
  assert.deepEqual(found('girl ocean'), []);
  assert.equal(found('  ').length, 3);
});
