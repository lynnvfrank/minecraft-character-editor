/** Turns a box of blocks into the faces to draw: only those that can be seen. Water is kept apart (viewer/schematicWorld.ts draws it). */
import { baseName, cellIndex, isAir, isInside, stateAt, type Volume } from './volume';
import type { Models, Quad } from './models';

const SIDE: Record<string, readonly [number, number, number]> = {
  east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0], south: [0, 0, 1], north: [0, 0, -1],
};
/** Clear blocks that hide the faces they share with the same block. */
const JOINS_ITSELF = /^(ice|frosted_ice|slime_block|honey_block|glass|tinted_glass|\w+_stained_glass)$/;
const SEE_THROUGH = /(^|_)glass(_pane)?$|^(ice|frosted_ice|slime_block|honey_block|nether_portal)$/;
const WATER = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/;

export const isWater = (state: string): boolean => WATER.test(baseName(state)) || state.includes('waterlogged=true');

export type Face = { x: number; y: number; z: number; quad: Quad; clear: boolean };

/** `hidden` is a part nobody sees from outside, such as the sides of the sea bed. */
export function visibleFaces(v: Volume, models: Models, hidden: (x: number, y: number, z: number, side: string) => boolean = () => false): Face[] {
  const names = v.palette.map(baseName);
  const look = v.palette.map((state) => (isAir(state) || WATER.test(baseName(state)) && !/kelp|seagrass/.test(state) ? undefined : models.get(state)));
  const out: Face[] = [];
  for (let y = 0; y < v.height; y++)
    for (let z = 0; z < v.length; z++)
      for (let x = 0; x < v.width; x++) {
        const number = v.blocks[cellIndex(v, x, y, z)]!;
        const model = look[number];
        if (!model) continue;
        const clear = SEE_THROUGH.test(names[number]!);
        for (const quad of model.quads) {
          const side = quad.cull ? SIDE[quad.cull] : undefined;
          if (side) {
            const [nx, ny, nz] = [x + side[0], y + side[1], z + side[2]];
            if (isInside(v, nx, ny, nz)) {
              const next = v.blocks[cellIndex(v, nx, ny, nz)]!;
              if (look[next]?.opaque || (names[next] === names[number] && JOINS_ITSELF.test(names[next]!))) continue;
            } else if (hidden(x, y, z, quad.cull!)) continue;
          }
          out.push({ x, y, z, quad, clear });
        }
      }
  return out;
}

/** Cells whose water surface shows: nothing wet or solid right above. */
export function waterSurface(v: Volume, models: Models): { x: number; y: number; z: number }[] {
  const wet = v.palette.map(isWater);
  const out: { x: number; y: number; z: number }[] = [];
  for (let y = 0; y < v.height; y++)
    for (let z = 0; z < v.length; z++)
      for (let x = 0; x < v.width; x++) {
        if (!wet[v.blocks[cellIndex(v, x, y, z)]!]) continue;
        const above = stateAt(v, x, y + 1, z);
        if (!isWater(above) && !models.get(above)?.opaque) out.push({ x, y, z });
      }
  return out;
}
