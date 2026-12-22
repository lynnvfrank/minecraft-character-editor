import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cellAcrossEdge, opaqueTexels, shellCells, voxelArrays, type ShellSource, type SkinAlpha } from './voxelLayer';

type V3 = [number, number, number];

/**
 * A shell face as two triangles. `corners` run bottom-left, bottom-right, top-right, top-left as
 * seen from outside; `rect` is its sheet rectangle (row 0 at the top), its top row at the top corners.
 */
function face(corners: [V3, V3, V3, V3], rect: { x: number; y: number; w: number; h: number }, normal: V3) {
  const uv = (x: number, y: number): [number, number] => [x / 64, 1 - y / 64];
  const uvs = [uv(rect.x, rect.y + rect.h), uv(rect.x + rect.w, rect.y + rect.h), uv(rect.x + rect.w, rect.y), uv(rect.x, rect.y)];
  const order = [0, 1, 2, 0, 2, 3];
  return {
    positions: order.flatMap((i) => corners[i]!),
    uvs: order.flatMap((i) => uvs[i]!),
    normals: order.flatMap(() => normal),
  };
}

function shell(...faces: ReturnType<typeof face>[]): ShellSource {
  return {
    positions: faces.flatMap((f) => f.positions),
    uvs: faces.flatMap((f) => f.uvs),
    normals: faces.flatMap((f) => f.normals),
  };
}

/** The jacket's front: 8 × 12 pixels on the z = 0 plane, one unit to a pixel. */
const jacketFront = () =>
  face([[0, 0, 0], [8, 0, 0], [8, 12, 0], [0, 12, 0]], { x: 20, y: 36, w: 8, h: 12 }, [0, 0, 1]);
/** The jacket's top, 8 × 4, meeting the front along its top edge. */
const jacketTop = () =>
  face([[0, 12, 0], [8, 12, 0], [8, 12, -4], [0, 12, -4]], { x: 20, y: 32, w: 8, h: 4 }, [0, 1, 0]);

function sheet(size: number, opaque: (x: number, y: number) => boolean): SkinAlpha {
  const data = new Uint8ClampedArray(size * size * 4);
  const m = size / 64;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) data[(y * size + x) * 4 + 3] = opaque(Math.floor(x / m), Math.floor(y / m)) ? 255 : 0;
  return { data, size, flipY: true };
}

const maxAlong = (positions: Float32Array, axis: number) => {
  let max = -Infinity;
  for (let i = axis; i < positions.length; i += 3) max = Math.max(max, positions[i]!);
  return max;
};

describe('outer layer blocks', () => {
  test('every pixel of a face is found once, one unit wide, facing out', () => {
    const cells = shellCells(shell(jacketFront()));
    assert.equal(cells.size, 96);
    const corner = cells.get((64 - 48) * 64 + 20)!;
    assert.deepEqual(corner.p.map((c) => +c.toFixed(6)), [0.5, 0.5, 0]);
    assert.deepEqual(corner.n, [0, 0, 1]);
    assert.ok(Math.abs(Math.hypot(...corner.a) - 1) < 1e-9);
  });

  test('a solid face is one block per pixel with no sides between them', () => {
    const cells = shellCells(shell(jacketFront()));
    const arrays = voxelArrays(cells, opaqueTexels(cells, sheet(64, () => true)), { shellGapPx: 0 });
    assert.equal(arrays.blocks, 96);
    // 96 tops plus the 40 sides around the face's rim, two triangles each.
    assert.equal(arrays.index.length / 3, (96 + 40) * 2);
  });

  test('see-through pixels get no block; at double size one opaque texel is enough', () => {
    const cells = shellCells(shell(jacketFront()));
    const holes = opaqueTexels(cells, sheet(64, (x, y) => !(x === 22 && y === 40)));
    assert.equal(holes.size, 95);
    const fine = sheet(128, () => false);
    fine.data[(80 * 128 + 41) * 4 + 3] = 255;
    const one = opaqueTexels(cells, fine);
    assert.equal(one.size, 1);
    assert.ok(one.has((63 - 40) * 64 + 20));
  });

  test('blocks stand on the base layer, the shell gap below them', () => {
    const cells = shellCells(shell(jacketFront()));
    const arrays = voxelArrays(cells, opaqueTexels(cells, sheet(64, () => true)), { shellGapPx: 0.25, heightPx: 1 });
    assert.ok(Math.abs(maxAlong(arrays.position, 2) - 0.75) < 1e-6);
  });

  test('an edge block reaches over the edge only when the pixel across it has a block', () => {
    const cells = shellCells(shell(jacketFront(), jacketTop()));
    const frontTop = cells.get((63 - 36) * 64 + 20)!;
    const across = cellAcrossEdge(cells, frontTop, 0, 1);
    assert.ok(across);
    assert.equal(63 - across.cy, 35);

    const frontOnly = voxelArrays(cells, opaqueTexels(cells, sheet(64, (_x, y) => y >= 36)), { shellGapPx: 0, heightPx: 1 });
    assert.ok(Math.abs(maxAlong(frontOnly.position, 1) - 12) < 1e-6);
    const both = voxelArrays(cells, opaqueTexels(cells, sheet(64, () => true)), { shellGapPx: 0, heightPx: 1 });
    assert.ok(maxAlong(both.position, 1) > 12.9);
  });

  test('an edge block reaches no further than the blocks on the next face stand', () => {
    const cells = shellCells(shell(jacketFront(), jacketTop()));
    const raised = voxelArrays(cells, opaqueTexels(cells, sheet(64, () => true)), { shellGapPx: 0.25, heightPx: 1 });
    const top = maxAlong(raised.position, 1);
    assert.ok(top <= 12.75 + 1e-6 && top > 12.7, `top at ${top}`);
  });

  test('bone weights are blended at the pixel centre and kept to four that sum to one', () => {
    const f = jacketFront();
    const skinIndex: number[] = [];
    const skinWeight: number[] = [];
    for (let i = 0; i < 6; i++) {
      const y = f.positions[i * 3 + 1]!;
      skinIndex.push(y > 6 ? 1 : 2, 0, 0, 0);
      skinWeight.push(1, 0, 0, 0);
    }
    const cells = shellCells({ ...shell(f), skinIndex, skinWeight });
    const middle = cells.get((63 - 42) * 64 + 24)!;
    assert.deepEqual([...middle.skinIndex!.slice(0, 2)].sort(), [1, 2]);
    for (const cell of cells.values()) {
      const total = cell.skinWeight!.reduce((s, w) => s + w, 0);
      assert.ok(Math.abs(total - 1) < 1e-9);
    }
  });

  test('the pants soles get no blocks', () => {
    const sole = face([[0, 0, 0], [4, 0, 0], [4, 0, -4], [0, 0, -4]], { x: 8, y: 48, w: 4, h: 4 }, [0, -1, 0]);
    const cells = shellCells(shell(sole));
    assert.equal(cells.size, 16);
    assert.equal(opaqueTexels(cells, sheet(64, () => true)).size, 0);
  });
});
