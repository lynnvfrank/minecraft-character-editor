import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeOfRoute, nextItemIndex } from './modeMenuState';

test('every route belongs to a mode', () => {
  assert.equal(modeOfRoute('viewer'), 'home');
  assert.equal(modeOfRoute('preview'), 'home');
  assert.equal(modeOfRoute('creator'), 'design');
  assert.equal(modeOfRoute('studio'), 'studio');
});

test('arrow keys go around the menu, Home and End to its ends', () => {
  assert.equal(nextItemIndex('ArrowDown', 2, 3), 0);
  assert.equal(nextItemIndex('ArrowUp', 0, 3), 2);
  assert.equal(nextItemIndex('Home', 2, 3), 0);
  assert.equal(nextItemIndex('End', 0, 3), 2);
  assert.equal(nextItemIndex('a', 0, 3), null);
});
