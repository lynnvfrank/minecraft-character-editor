import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTagMap, setTag } from './skinTags';
import { EDGE_BOTTOM, EDGE_LEFT, EDGE_RIGHT, EDGE_TOP, highlightTexels, tagEdges, traceOutlines } from './tagHighlight';

function filled(size: number, rgba: [number, number, number, number]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < out.length; i += 4) out.set(rgba, i);
  return out;
}
const px = (data: Uint8ClampedArray, size: number, x: number, y: number) =>
  Array.from(data.slice((y * size + x) * 4, (y * size + x) * 4 + 4));

describe('tagEdges', () => {
  test('outlines the focused part against everything else', () => {
    const map = createTagMap();
    setTag(map, 10, 10, 'eyes');
    setTag(map, 11, 10, 'eyes');
    setTag(map, 10, 11, 'skin');
    assert.equal(tagEdges(map, 10, 10, 'eyes'), EDGE_TOP | EDGE_BOTTOM | EDGE_LEFT);
    assert.equal(tagEdges(map, 11, 10, 'eyes'), EDGE_TOP | EDGE_BOTTOM | EDGE_RIGHT);
    assert.equal(tagEdges(map, 10, 11, 'eyes'), 0, 'not the focused part');
  });

  test('the skin edge counts as outside', () => {
    const map = createTagMap();
    setTag(map, 0, 0, 'hair');
    assert.equal(tagEdges(map, 0, 0, 'hair'), EDGE_TOP | EDGE_RIGHT | EDGE_BOTTOM | EDGE_LEFT);
  });
});

describe('highlightTexels', () => {
  test('keeps the focused part and fades the rest', () => {
    const size = 128;
    const skin = filled(size, [200, 100, 50, 255]);
    const map = createTagMap();
    for (let x = 4; x < 8; x++) for (let y = 4; y < 8; y++) setTag(map, x, y, 'skin');
    const out = highlightTexels(skin, size, map, 'skin');
    assert.deepEqual(px(out, size, 8, 9), [200, 100, 50, 255], 'edge of the part keeps its color');
    assert.deepEqual(px(out, size, 15, 15), [200, 100, 50, 255], 'inside keeps its color');
    const faded = px(out, size, 16, 9);
    assert.ok(faded[0]! - faded[2]! < (200 - 50) / 2 && faded[3] === 255, 'outside fades toward gray');
    assert.ok(faded[0]! + faded[1]! + faded[2]! >= 0.85 * (200 + 100 + 50), 'fading does not darken');
    assert.deepEqual(Array.from(highlightTexels(skin, size, map, null)), Array.from(skin), 'no focus, no change');
  });

  test('leaves transparent texels and untagged skins alone', () => {
    const skin = filled(64, [0, 0, 0, 0]);
    const map = createTagMap();
    setTag(map, 3, 3, 'hair');
    assert.deepEqual(Array.from(highlightTexels(skin, 64, map, 'hair')), Array.from(skin));
  });
});

describe('traceOutlines', () => {
  const paint = (cells: [number, number][]) => {
    const map = createTagMap();
    for (const [x, y] of cells) setTag(map, x, y, 'outfit');
    return map;
  };

  test('a filled rectangle is one loop of four corners', () => {
    const cells: [number, number][] = [];
    for (let y = 2; y < 5; y++) for (let x = 3; x < 7; x++) cells.push([x, y]);
    const outlines = traceOutlines(paint(cells), 'outfit');
    assert.equal(outlines.length, 1);
    assert.deepEqual([...outlines[0]!].map((p) => p.join(',')).sort(), ['3,2', '3,5', '7,2', '7,5']);
  });

  test('a ring has an outer edge and a hole', () => {
    const cells: [number, number][] = [];
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (x !== 1 || y !== 1) cells.push([x + 10, y + 10]);
    assert.equal(traceOutlines(paint(cells), 'outfit').length, 2);
  });

  test('shapes that touch only at a corner stay separate', () => {
    const outlines = traceOutlines(paint([[5, 5], [6, 6]]), 'outfit');
    assert.equal(outlines.length, 2);
    for (const o of outlines) assert.equal(o.length, 4);
  });

  test('an L shape has six corners', () => {
    const outlines = traceOutlines(paint([[0, 0], [0, 1], [1, 1]]), 'outfit');
    assert.equal(outlines.length, 1);
    assert.equal(outlines[0]!.length, 6);
  });

  test('unmarked pixels stop at the edge of the skin', () => {
    const middle = traceOutlines(paint([[5, 5]]), 'empty');
    assert.equal(middle.length, 2, 'around the skin, and around the marked pixel');
    const edges: [number, number][] = [[0, 20], [63, 20], [20, 0], [20, 63], [0, 0], [63, 63]];
    for (const cell of edges) {
      const outlines = traceOutlines(paint([cell]), 'empty');
      assert.equal(outlines.length, 1, `marked pixel at ${cell}`);
      assert.ok(outlines[0]!.every(([x, y]) => x >= 0 && y >= 0 && x <= 64 && y <= 64));
    }
  });

  test('other parts are not traced', () => {
    assert.equal(traceOutlines(paint([[1, 1]]), 'hair').length, 0);
  });
});
