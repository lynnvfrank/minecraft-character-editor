import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { surfaceNeighbors } from './skinSurface';

const at = (x: number, y: number) => y * 64 + x;
const touches = (a: [number, number], b: [number, number], slim = false) =>
  surfaceNeighbors(slim)[at(...a)]!.includes(at(...b));

describe('surfaceNeighbors', () => {
  test('pixels side by side on one face touch', () => {
    assert.ok(touches([10, 10], [11, 10]));
  });

  test('the back of the head runs onto the back of the body', () => {
    assert.ok(touches([24, 15], [32, 20]));
    assert.ok(touches([32, 20], [24, 15]));
  });

  test('the front of the head runs onto the front of the body', () => {
    assert.ok(touches([8, 15], [20, 20]));
  });

  test("a box's back folds onto its side", () => {
    assert.ok(touches([31, 10], [0, 10]));
  });

  test('the body touches the arms and the legs', () => {
    assert.ok(touches([20, 25], [47, 25]), 'body front to right arm front');
    assert.ok(touches([20, 31], [4, 20]), 'body front to right leg front');
    assert.ok(touches([27, 25], [36, 57]), 'body front to left arm front');
    assert.ok(!touches([27, 25], [39, 57]), 'but not to the far edge of that arm');
  });

  test('the outer layer touches the base layer under it', () => {
    assert.ok(touches([40, 10], [8, 10]), 'hat over head');
    assert.ok(touches([20, 36], [20, 20]), 'jacket over body');
  });

  test('faces that only sit side by side on the sheet do not touch', () => {
    assert.ok(!touches([15, 3], [16, 3]), 'head top and head bottom');
  });

  test('slim arms are three pixels wide', () => {
    assert.ok(touches([20, 25], [46, 25], true), 'body to the slim arm front');
  });
});
