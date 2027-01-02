/**
 * How much light reaches each cell of a block scene, worked out once from its boxes, the way the
 * game does it: daylight falls straight down and spreads sideways, lamp light spreads from each
 * lamp, and both get a level weaker with every block. Pure data; viewer/villageLook.ts draws with it.
 */

export type LightBox = {
  x: number; y: number; z: number;
  sx: number; sy: number; sz: number;
  /** solid stops light, thin (leaves) weakens it, clear lets it through, lamp gives it off. */
  kind: 'solid' | 'thin' | 'clear' | 'lamp';
  /** Solid to light though it does not fill its cell, as stairs and slabs in a roof are. */
  tight?: boolean;
};

/** Four bytes a cell: how full it is, daylight, lamp light, and an unused one. X runs fastest, then Y, then Z. */
export type LightVolume = { data: Uint8Array<ArrayBuffer>; size: [number, number, number]; min: [number, number, number] };

const FULL = 15;
const LAMP = 14;
/** Open air kept around the scene, so its edges are lit like open ground. */
const MARGIN = 2;
/** A box at least this big in every direction fills its cell. */
const FILLS = 0.9;

export function buildLightVolume(boxes: readonly LightBox[]): LightVolume {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes)
    [[b.x, b.sx], [b.y, b.sy], [b.z, b.sz]].forEach(([at, size], axis) => {
      min[axis] = Math.min(min[axis]!, Math.floor(at! - size! / 2 + 1e-6));
      max[axis] = Math.max(max[axis]!, Math.ceil(at! + size! / 2 - 1e-6));
    });
  if (boxes.length === 0) { min.fill(0); max.fill(1); }
  const size = min.map((m, axis) => max[axis]! - m + 2 * MARGIN) as [number, number, number];
  for (let axis = 0; axis < 3; axis++) min[axis]! -= MARGIN;
  const [w, h, d] = size;
  const count = w * h * d;
  const filled = new Float32Array(count);
  /** What entering a cell costs: 1 for air, 2 for leaves, 0 for no way in. */
  const cost = new Uint8Array(count).fill(1);
  const sky = new Uint8Array(count);
  const lamp = new Uint8Array(count);
  const index = (x: number, y: number, z: number) => x + w * (y + h * z);

  const lamps: number[] = [];
  for (const b of boxes) {
    const at = index(Math.floor(b.x - min[0]), Math.floor(b.y - min[1]), Math.floor(b.z - min[2]));
    if (b.kind === 'lamp') {
      lamps.push(at);
      continue;
    }
    if (b.kind === 'clear') continue;
    filled[at] = Math.min(1, filled[at]! + b.sx * b.sy * b.sz);
    if (b.tight || Math.min(b.sx, b.sy, b.sz) >= FILLS) cost[at] = b.kind === 'solid' ? 0 : 2;
  }

  const steps = [1, -1, w, -w, w * h, -w * h];
  const neighbours = (at: number): number[] => {
    const x = at % w, y = Math.floor(at / w) % h, z = Math.floor(at / (w * h));
    // The margin is open air, so only its outermost cells have a side missing.
    if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && z > 0 && z < d - 1) return steps.map((step) => at + step);
    const inside = [x < w - 1, x > 0, y < h - 1, y > 0, z < d - 1, z > 0];
    return steps.filter((_, i) => inside[i]).map((step) => at + step);
  };
  /** Spread outward; a cell already as bright is left alone. */
  const spread = (levels: Uint8Array, from: number[]) => {
    for (let i = 0; i < from.length; i++) {
      const at = from[i]!;
      for (const next of neighbours(at)) {
        const level = levels[at]! - cost[next]!;
        if (cost[next] === 0 || level <= levels[next]!) continue;
        levels[next] = level;
        from.push(next);
      }
    }
  };

  const lit: number[] = [];
  for (let z = 0; z < d; z++)
    for (let x = 0; x < w; x++)
      for (let y = h - 1; y >= 0 && cost[index(x, y, z)] === 1; y--) {
        sky[index(x, y, z)] = FULL;
        lit.push(index(x, y, z));
      }
  spread(sky, lit);
  for (const at of lamps) lamp[at] = LAMP;
  spread(lamp, lamps);

  const data = new Uint8Array(count * 4);
  const byte = (level: number) => Math.round((level / FULL) * 255);
  for (let at = 0; at < count; at++) {
    // A full cell takes its brightest neighbour's light, so it doesn't darken the faces beside it.
    const around = cost[at] === 0 ? neighbours(at) : [at];
    data[at * 4] = Math.round(filled[at]! * 255);
    data[at * 4 + 1] = byte(Math.max(...around.map((n) => sky[n]!)));
    data[at * 4 + 2] = byte(Math.max(...around.map((n) => lamp[n]!)));
  }
  return { data, size, min };
}
