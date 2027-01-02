/** The floor characters stand on in a schematic world, from its walk map (walk.ts). */
import { cellAt, isLinked, type GridXZ, type NavGrid } from '../gridPath';

const STAIRS = 0.75;
const isStairs = (height: number): boolean => Math.abs(height - Math.floor(height) - STAIRS) < 1e-3;

/** How much of the next cell's height shows at `from` the middle of this one (0 to 0.5), for a ramp `half` wide on each side. */
const share = (from: number, half: number): number => Math.max(0, (from - (0.5 - half)) / (2 * half));

/**
 * Height of the floor under a point: ramps where a step is taken, so characters climb rather than
 * jump. Undefined off the walkable ground.
 */
export function floorHeight(grid: NavGrid, floor: Float32Array, p: GridXZ): number | undefined {
  const { col, row } = cellAt(grid, p);
  const at = (c: number, r: number) => floor[r * grid.cols + c]!;
  if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows || Number.isNaN(at(col, row))) return undefined;
  const here = at(col, row);
  const fx = (p.x - grid.originX) / grid.cellSize - col - 0.5, fz = (p.z - grid.originZ) / grid.cellSize - row - 0.5;
  const dc = fx < 0 ? -1 : 1, dr = fz < 0 ? -1 : 1;
  const across = isLinked(grid, col, row, dc, 0) ? at(col + dc, row) : here;
  const along = isLinked(grid, col, row, 0, dr) ? at(col, row + dr) : here;
  const corner = isLinked(grid, col, row, dc, 0) && isLinked(grid, col + dc, row, 0, dr) ? at(col + dc, row + dr) : across + along - here;
  const wide = (to: number) => (isStairs(here) || isStairs(to) ? 0.5 : 0.25);
  const wx = share(Math.abs(fx), wide(across)), wz = share(Math.abs(fz), wide(along));
  return (here * (1 - wx) + across * wx) * (1 - wz) + (along * (1 - wx) + corner * wx) * wz;
}
