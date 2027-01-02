/** Builds a stage recipe into one box of blocks: first the island, then the schematics on it. */
import { AIR, baseName, createVolume, isAir, setState, stateAt, turnVolume, type Volume } from '../../lib/schematic/volume';
import { isEnclosed, type Entry } from '../../lib/schematic/entry';
import type { Place, Side, StageRecipe, StageStamp } from './recipe';

/** Layers below the level ground, and above it. */
export const GROUND = 8;
const SKY = 40;
/** Cells of slope between a house's level ground and a hill. */
const APRON = 5;

/** No trees this near the middle, where the view begins. */
const CLEARING = 17;

const SIDES: readonly Side[] = ['south', 'west', 'north', 'east'];
const OUT: Record<Side, Place> = { south: [0, 1], west: [-1, 0], north: [0, -1], east: [1, 0] };
const PATH = [...Array<string>(8).fill('minecraft:dirt_path'), 'minecraft:coarse_dirt', 'minecraft:gravel'];
const WATER = 'minecraft:water';

export type BuiltStage = {
  volume: Volume;
  /** Each schematic's front step, and the place just inside its door. */
  doors: { stamp: string; x: number; z: number; inside: [x: number, z: number] }[];
  notes: string[];
};

/** Deterministic number in [0, 1), so that a stage comes out the same every time. */
function chance(a: number, b: number, salt: number): number {
  let h = (a * 374761393 + b * 668265263 + salt * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The same, changing smoothly over about `scale` blocks. */
function wander(x: number, z: number, scale: number, salt: number): number {
  const [fx, fz] = [x / scale, z / scale];
  const [x0, z0] = [Math.floor(fx), Math.floor(fz)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [tx, tz] = [ease(fx - x0), ease(fz - z0)];
  const row = (z: number) => chance(x0, z, salt) * (1 - tx) + chance(x0 + 1, z, salt) * tx;
  return row(z0) * (1 - tz) + row(z0 + 1) * tz;
}

const pick = (from: readonly string[], x: number, z: number, salt: number): string => from[Math.floor(chance(x, z, salt) * from.length)]!;

/** Leave doors open, as characters walk through but cannot open them. */
const opened = (state: string): string => (/_door\[|_fence_gate\[/.test(state) ? state.replace('open=false', 'open=true') : state);

export function buildStage(recipe: StageRecipe, load: (stamp: string) => Volume, entryOf: (v: Volume) => Entry): BuiltStage {
  const [width, length] = recipe.size;
  const seed = recipe.seed ?? 1;
  const volume = createVolume(width, GROUND + SKY, length);
  const [cx, cz] = [Math.floor(width / 2), Math.floor(length / 2)];
  const column = (x: number, z: number) => x + cx + width * (z + cz);
  const inside = (x: number, z: number) => x >= -cx && z >= -cz && x < width - cx && z < length - cz;
  const put = (x: number, y: number, z: number, state: string) => setState(volume, x + cx, y + GROUND, z + cz, state);
  const get = (x: number, y: number, z: number) => stateAt(volume, x + cx, y + GROUND, z + cz);
  const notes: string[] = [];

  // --- The land: how far inside the shore each cell is (1 in the middle, 0 at the water, less in the sea) ---
  const shore = new Float32Array(width * length);
  const height = new Int16Array(width * length);
  const each = (visit: (x: number, z: number) => void) => {
    for (let z = -cz; z < length - cz; z++) for (let x = -cx; x < width - cx; x++) visit(x, z);
  };
  const { reach, ragged = 0.18 } = recipe.land;
  each((x, z) => {
    const out = Math.pow(Math.pow(Math.abs(x) / reach[0], 2.6) + Math.pow(Math.abs(z) / reach[1], 2.6), 1 / 2.6);
    shore[column(x, z)] = 1 - out + (wander(x, z, 9, seed) - 0.5) * ragged;
    let h = 0;
    for (const hill of recipe.hills ?? []) {
      const t = Math.min(1, Math.max(0, 1 - (Math.hypot(x - hill.at[0], z - hill.at[1]) - hill.top) / hill.radius));
      h = Math.max(h, hill.height * t * t * (3 - 2 * t) + (t > 0 && t < 1 ? wander(x, z, 5, seed + 7) - 0.5 : 0));
    }
    height[column(x, z)] = Math.round(h);
  });
  const isLand = (x: number, z: number) => inside(x, z) && shore[column(x, z)]! > 0;

  // --- What goes where: schematics turned to face the right way, on level ground ---
  const taken = new Uint8Array(width * length);
  const placed = recipe.stamps.map((spec) => place(spec, load(spec.stamp)));
  function place(spec: StageStamp, stamp: Volume) {
    const front = entryOf(stamp).door?.side ?? 'south';
    const turned = turnVolume(stamp, spec.faces ? SIDES.indexOf(spec.faces) - SIDES.indexOf(front) + 4 : 0);
    const x0 = Math.round(spec.at[0] - turned.width / 2), z0 = Math.round(spec.at[1] - turned.length / 2);
    const level = spec.water || !inside(...spec.at) ? 0 : height[column(...spec.at)]!;
    const entry: Entry = spec.water ? { sink: 0, door: null, rooms: 0 } : entryOf(turned);
    return { spec, turned, x0, z0, level, entry };
  }
  for (const { spec, turned, x0, z0, level } of placed) {
    const [x1, z1] = [x0 + turned.width - 1, z0 + turned.length - 1];
    if (!inside(x0, z0) || !inside(x1, z1)) notes.push(`${spec.stamp} reaches over the edge`);
    for (let z = z0 - APRON; z <= z1 + APRON; z++)
      for (let x = x0 - APRON; x <= x1 + APRON; x++) {
        if (!inside(x, z)) continue;
        const away = Math.max(x0 - x, x - x1, z0 - z, z - z1, 0);
        const at = column(x, z);
        if (away === 0) {
          if (taken[at] === 2 && !spec.water) notes.push(`${spec.stamp} overlaps another schematic at ${x}, ${z}`);
          taken[at] = 2;
        } else if (away <= 1 && !spec.water) taken[at] ||= 1;
        if (!spec.water) height[at] = Math.min(level + Math.max(0, away - 1), Math.max(level - Math.max(0, away - 1), height[at]!));
      }
  }

  // --- Ground ---
  const inPond = (x: number, z: number) => (recipe.ponds ?? []).some((p) => Math.hypot((x - p.at[0]) / p.reach[0], (z - p.at[1]) / p.reach[1]) + (wander(x, z, 4, seed + 3) - 0.5) * 0.35 < 1);
  const pond = new Uint8Array(width * length);
  each((x, z) => {
    const at = column(x, z);
    if (inPond(x, z) && taken[at] !== 2 && height[at] === 0 && isLand(x, z)) pond[at] = 1;
  });
  each((x, z) => {
    const at = column(x, z);
    const inland = shore[at]!;
    if (inland <= 0) {
      const bed = Math.max(-GROUND + 1, Math.round(-2 + inland * 16));
      for (let y = -GROUND; y < bed; y++) put(x, y, z, 'minecraft:sand');
      for (let y = bed; y < 0; y++) put(x, y, z, WATER);
      if (bed < -2 && chance(x, z, seed + 20) < 0.06) put(x, bed, z, 'minecraft:seagrass');
      taken[at] ||= 1;
      return;
    }
    const beach = inland < 0.1 && height[at]! <= 1;
    const top = height[at]!;
    const underwater = pond[at] === 1;
    for (let y = -GROUND; y < top; y++) put(x, y, z, beach ? 'minecraft:sand' : y < top - 4 ? 'minecraft:stone' : 'minecraft:dirt');
    if (underwater) {
      put(x, -1, z, WATER);
      const deep = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => inside(x + dx!, z + dz!) && pond[column(x + dx!, z + dz!)]);
      put(x, -2, z, deep ? WATER : 'minecraft:gravel');
      put(x, -3, z, 'minecraft:gravel');
      taken[at] ||= 1;
    } else if (!beach) put(x, top - 1, z, 'minecraft:grass_block[snowy=false]');
  });

  /** Swap the ground's top block, unless a schematic stands there or it is water. */
  const pave = (x: number, z: number, blocks: readonly string[]) => {
    if (!isLand(x, z) || pond[column(x, z)] || taken[column(x, z)] === 2) return;
    put(x, height[column(x, z)]! - 1, z, pick(blocks, x, z, seed + 5));
    taken[column(x, z)] = 1;
  };
  const line = (from: Place, to: Place, width: number, blocks: readonly string[]) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 2));
    for (let i = 0; i <= steps; i++) {
      const x = from[0] + ((to[0] - from[0]) * i) / steps, z = from[1] + ((to[1] - from[1]) * i) / steps;
      const half = (width - 1) / 2;
      for (let dz = -half; dz <= half; dz++) for (let dx = -half; dx <= half; dx++) pave(Math.round(x + dx), Math.round(z + dz), blocks);
    }
  };
  for (const path of recipe.paths ?? []) path.through.slice(1).forEach((to, i) => line(path.through[i]!, to, path.width, path.blocks ?? PATH));
  const paved = new Set<number>();
  for (const { at: [x, z], size: [w, l], blocks } of recipe.plazas ?? [])
    for (let dz = 0; dz < l; dz++)
      for (let dx = 0; dx < w; dx++) {
        const [px, pz] = [x - Math.floor(w / 2) + dx, z - Math.floor(l / 2) + dz];
        pave(px, pz, blocks);
        if (inside(px, pz)) paved.add(column(px, pz));
      }

  // --- Schematics, each with a path from its door to the nearest way ---
  const doors: BuiltStage['doors'] = [];
  for (const { spec, turned, x0, z0, level, entry } of placed) {
    const bottom = level + (spec.lift ?? 0) - entry.sink;
    for (let y = 0; y < turned.height; y++)
      for (let z = 0; z < turned.length; z++)
        for (let x = 0; x < turned.width; x++) {
          const state = opened(stateAt(turned, x, y, z));
          // Cellars stay empty.
          if (bottom + y < level && !spec.water && isEnclosed(turned, x, y, z)) put(x0 + x, bottom + y, z0 + z, AIR);
          if (isAir(state) || (spec.water && baseName(state) === 'water')) continue;
          const wet = baseName(get(x0 + x, bottom + y, z0 + z)) === 'water';
          put(x0 + x, bottom + y, z0 + z, state.replace(/waterlogged=\w+/, `waterlogged=${wet}`));
        }
    const { door } = entry;
    if (!door) continue;
    const [dx, dz] = OUT[door.side];
    let [x, z] = [x0 + door.x, z0 + door.z];
    while (x >= x0 && z >= z0 && x < x0 + turned.width && z < z0 + turned.length) [x, z] = [x + dx, z + dz];
    doors.push({ stamp: spec.stamp, x: x + cx, z: z + cz, inside: [x0 + door.x - dx + cx, z0 + door.z - dz + cz] });
    const way: Place[] = [];
    for (let i = 0; i < 14 && isLand(x + dx * i, z + dz * i); i++) {
      const [px, pz] = [x + dx * i, z + dz * i];
      if (!/grass_block|sand$/.test(get(px, height[column(px, pz)]! - 1, pz))) break;
      way.push([px, pz]);
    }
    if (way.length) line(way[0]!, way[way.length - 1]!, 1, PATH);
  }

  for (const [x, z] of recipe.lamps ?? []) {
    if (!isLand(x, z) || taken[column(x, z)] === 2) {
      notes.push(`No room for a lamp at ${x}, ${z}`);
      continue;
    }
    const y = height[column(x, z)]!;
    put(x, y, z, 'minecraft:cobblestone_wall[east=none,north=none,south=none,up=true,waterlogged=false,west=none]');
    for (const up of [1, 2]) put(x, y + up, z, 'minecraft:spruce_fence[east=false,north=false,south=false,waterlogged=false,west=false]');
    put(x, y + 3, z, 'minecraft:lantern[hanging=false,waterlogged=false]');
    taken[column(x, z)] = 2;
  }

  // --- Trees and small plants in the room that is left ---
  const { trees, plants } = recipe;
  for (let i = 0, tries = 0; trees && i < trees.count && tries < trees.count * 60; tries++) {
    const tree = turnVolume(load(pick(trees.stamps, tries, i, seed + 11)), Math.floor(chance(tries, i, seed + 12) * 4));
    const x = Math.floor(chance(tries, 1, seed + 13) * width) - cx, z = Math.floor(chance(tries, 2, seed + 13) * length) - cz;
    const [x0, z0] = [x - Math.floor(tree.width / 2), z - Math.floor(tree.length / 2)];
    let clear = inside(x0, z0) && inside(x0 + tree.width, z0 + tree.length) && shore[column(x, z)]! > 0.14 && Math.hypot(x, z) > CLEARING;
    // Branches may hang over a path, but not into a house.
    for (let dz = 0; clear && dz < tree.length; dz++)
      for (let dx = 0; clear && dx < tree.width; dx++) {
        const used = taken[column(x0 + dx, z0 + dz)]!;
        const middle = Math.hypot(x0 + dx - x, z0 + dz - z) < 2.5;
        if (used === 2 || (middle && used)) clear = false;
      }
    if (!clear) continue;
    const y = height[column(x, z)]!;
    for (let dy = 0; dy < tree.height; dy++)
      for (let dz = 0; dz < tree.length; dz++)
        for (let dx = 0; dx < tree.width; dx++) {
          const state = stateAt(tree, dx, dy, dz);
          if (isAir(state) || !isAir(get(x0 + dx, y + dy, z0 + dz))) continue;
          put(x0 + dx, y + dy, z0 + dz, state.replace('waterlogged=true', 'waterlogged=false'));
        }
    for (let dz = 0; dz < tree.length; dz++) for (let dx = 0; dx < tree.width; dx++) taken[column(x0 + dx, z0 + dz)] = 2;
    i++;
  }
  each((x, z) => {
    if (!plants || chance(x, z, seed + 15) > plants.share) return;
    const y = height[column(x, z)]!;
    if (get(x, y - 1, z).startsWith('minecraft:grass_block') && get(x, y, z) === AIR) put(x, y, z, pick(plants.blocks, x, z, seed + 16));
  });
  return { volume, doors, notes };
}
