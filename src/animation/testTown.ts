/** A small town for crowd tests: a square with lamps, four houses, a pond, and roads to every edge. */
import { cellCenter, createNavGrid, findPath, isCellWalkable, isClearAt, setBlocked, type GridXZ } from '../lib/gridPath';
import type { CrowdNav } from './crowd';

const SIZE = 36;
/** Inclusive cell rectangles nobody can walk on: houses, then the pond, then the lamp posts. */
const HOUSES = [[5, 3, 12, 8], [23, 2, 30, 7], [29, 9, 34, 14], [1, 20, 5, 23]] as const;
const POND = [22, 25, 29, 29] as const;
const LAMPS = [[13, 13], [22, 13], [13, 22], [22, 22]] as const;
const DOORSTEPS = [[8, 9], [9, 9], [26, 8], [27, 8], [28, 11], [3, 19]] as const;

export function townNav(): CrowdNav {
  const nav = createNavGrid(SIZE, SIZE, -SIZE / 2, -SIZE / 2);
  for (const [col0, row0, col1, row1] of [...HOUSES, POND, ...LAMPS.map(([col, row]) => [col, row, col, row] as const)])
    for (let row = row0; row <= row1; row++) for (let col = col0; col <= col1; col++) setBlocked(nav, col, row);
  const at = ([col, row]: readonly [number, number]) => cellCenter(nav, col, row);
  const spots: GridXZ[] = [];
  for (let row = 0; row < SIZE; row++)
    for (let col = 0; col < SIZE; col++) {
      const p = at([col, row]);
      if (isCellWalkable(nav, col, row) && Math.hypot(p.x, p.z) <= 15) spots.push(p);
    }
  const isBeside = (p: GridXZ) => LAMPS.some((l) => Math.max(Math.abs(at(l).x - p.x), Math.abs(at(l).z - p.z)) === 1);
  const edge = SIZE / 2 - 0.5;
  return {
    spots,
    gates: [{ x: 0, z: -edge }, { x: 0, z: edge }, { x: -edge, z: 0 }, { x: edge, z: 0 }],
    findPath: (from, to) => findPath(nav, from, to, { radius: 0.3 }),
    isClear: (p) => isClearAt(nav, p, 0.24),
    plaza: spots.filter((p) => Math.max(Math.abs(p.x), Math.abs(p.z)) < 3),
    restSpots: [...spots.filter(isBeside), ...DOORSTEPS.map(at)],
  };
}
