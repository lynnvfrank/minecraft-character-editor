import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLightVolume, type LightBox, type LightVolume } from './lightVolume';

const cube = (x: number, y: number, z: number, kind: LightBox['kind'] = 'solid'): LightBox => ({
  x: x + 0.5, y: y + 0.5, z: z + 0.5, sx: 1, sy: 1, sz: 1, kind,
});

/** [filled, daylight, lamp light] of the cell whose low corner is at (x, y, z), light as levels 0 to 15. */
function cellAt({ data, size, min }: LightVolume, x: number, y: number, z: number): number[] {
  const at = 4 * (x - min[0] + size[0] * (y - min[1] + size[1] * (z - min[2])));
  return [data[at]! / 255, data[at + 1]! / 17, data[at + 2]! / 17];
}

const floor = (reach: number) =>
  Array.from({ length: (2 * reach + 1) ** 2 }, (_, i) => cube((i % (2 * reach + 1)) - reach, -1, Math.floor(i / (2 * reach + 1)) - reach));

test('open ground has full daylight, and a filled cell takes the light beside it', () => {
  const volume = buildLightVolume(floor(3));
  assert.deepEqual(cellAt(volume, 0, 0, 0), [0, 15, 0]);
  assert.deepEqual(cellAt(volume, 0, -1, 0), [1, 15, 0]);
});

test('daylight weakens by a level for each block under a roof', () => {
  const roof = floor(3).map((b) => ({ ...b, y: 2.5 }));
  const volume = buildLightVolume([...floor(6), ...roof]);
  assert.equal(cellAt(volume, 3, 0, 0)[1], 14);
  assert.equal(cellAt(volume, 2, 0, 0)[1], 13);
  assert.equal(cellAt(volume, 0, 0, 0)[1], 11);
});

test('leaves dim the daylight below them, and a closed box is dark', () => {
  const leaf = buildLightVolume([...floor(4), cube(0, 1, 0, 'thin')]);
  assert.equal(cellAt(leaf, 0, 1, 0)[1], 13);
  assert.equal(cellAt(leaf, 0, 0, 0)[1], 14);
  const shell = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
  assert.equal(cellAt(buildLightVolume(shell.map(([x, y, z]) => cube(x, y, z))), 0, 0, 0)[1], 0);
});

test('a lamp lights what is around it, but not through a wall', () => {
  const wall = Array.from({ length: 81 }, (_, i) => cube(1, Math.floor(i / 9) - 4, (i % 9) - 4));
  const volume = buildLightVolume([...floor(4), { ...cube(-1, 0, 0), sx: 0.4, sy: 0.4, sz: 0.4, kind: 'lamp' }, ...wall]);
  assert.equal(cellAt(volume, -1, 0, 0)[2], 14);
  assert.equal(cellAt(volume, -3, 0, 1)[2], 11);
  assert.ok(cellAt(volume, 2, 0, 0)[2]! < 8);
});
