/**
 * Where a character can walk in a box of blocks: along the ground, up stairs and slabs, over
 * single-block steps of earth, and through open doors. Characters move on a flat grid, so each
 * column keeps one floor: the one reached first from the start.
 */
import { baseName, cellIndex, isAir, isInside, type Volume } from './volume';
import type { Models } from './models';

export type WalkMap = {
  /** Height of the floor in each column (x + width * z), measured from the bottom of the box. NaN where nobody gets. */
  floor: Float32Array;
  /** Which neighbours can be stepped to, as bits: 1 east, 2 south, 4 west, 8 north. */
  links: Uint8Array;
  /** 1 where there is open sky over the floor. */
  open: Uint8Array;
};

/** Space a standing character needs. */
const BODY = 1.8;
/** Without jumping, as in the game. */
const STEP = 0.6;
const JUMP = 1.01;

/** Nothing here stops a character. */
const PASSABLE = /(^|_)(grass|fern|flower|tulip|orchid|allium|bluet|daisy|poppy|dandelion|cornflower|lily_of_the_valley|lilac|peony|rose_bush|sunflower|sapling|torch|button|lever|sign|banner|rail|wire|pressure_plate|vine|vines|ladder|mushroom|roots|sprouts|petals|litter|bush|wheat|carrots|potatoes|beetroots|sugar_cane|tripwire|string|cobweb|fire|lichen|dripleaf_stem|eyeblossom|item_frame|hanging_moss|wildflowers|propagule)$|^(dead|sweet_berry|firefly)_bush$|_carpet$|^snow$/;
const SOLID_ANYWAY = /^(grass_block|flower_pot|mushroom_(block|stem))$/;
/** Ground people hop up a whole block on; furniture is not. */
const EARTH = /^(grass_block|dirt|coarse_dirt|rooted_dirt|podzol|dirt_path|farmland|sand|red_sand|gravel|stone|andesite|cobblestone|mossy_cobblestone|moss_block|snow_block|mud|packed_mud|clay|sandstone|stone_bricks|mossy_stone_bricks|cracked_stone_bricks)$/;
const WET = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass|lava)$/;

type Body = {
  /** Top and bottom of what is solid, or null when a character passes through. */
  solid: [bottom: number, top: number] | null;
  /** Can it be stood on? */
  footing: boolean;
  stairs: boolean;
  earth: boolean;
  /** Keeps the sky out. */
  roof: boolean;
};

const AIR_BODY: Body = { solid: null, footing: false, stairs: false, earth: false, roof: false };

export function bodyOf(state: string, models: Models): Body {
  const name = baseName(state);
  if (isAir(state)) return AIR_BODY;
  if (WET.test(name)) return { ...AIR_BODY, solid: null };
  if (PASSABLE.test(name) && !SOLID_ANYWAY.test(name)) return AIR_BODY;
  // Doors and gates are left open for whoever comes; an open trapdoor lies against a wall.
  if (/_door$|_fence_gate$/.test(name) || (/_trapdoor$/.test(name) && state.includes('open=true'))) return AIR_BODY;
  if (/_stairs$/.test(name)) {
    const upsideDown = state.includes('half=top');
    return { solid: [0, upsideDown ? 1 : 0.75], footing: true, stairs: !upsideDown, earth: false, roof: true };
  }
  if (/_(fence|wall)$|^nether_brick_fence$/.test(name)) return { solid: [0, 1.5], footing: false, stairs: false, earth: false, roof: false };
  const quads = models.get(state)?.quads ?? [];
  const heights = quads.flatMap((q) => q.verts.map((v) => v[1]));
  if (heights.length === 0) return AIR_BODY;
  const top = Math.min(1, Math.max(...heights));
  const leaves = /leaves$/.test(name);
  return { solid: [Math.max(0, Math.min(...heights)), top], footing: !leaves, stairs: false, earth: EARTH.test(name), roof: true };
}

const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

/** Explore from the floor nearest to (x, z), `near` its height when given. */
export function walkMap(v: Volume, models: Models, start: { x: number; z: number; near?: number }): WalkMap {
  const columns = v.width * v.length;
  const bodies = v.palette.map((state) => bodyOf(state, models));
  const wet = v.palette.map((state) => WET.test(baseName(state)));
  const at = (x: number, y: number, z: number): Body => (isInside(v, x, y, z) ? bodies[v.blocks[cellIndex(v, x, y, z)]!]! : AIR_BODY);

  /** Floors in a column, lowest first: the block stood on and the height of its top. */
  const floorsOf = (x: number, z: number): { height: number; body: Body }[] => {
    const out: { height: number; body: Body }[] = [];
    for (let y = 0; y < v.height; y++) {
      const body = at(x, y, z);
      if (!body.solid || !body.footing) continue;
      const height = y + body.solid[1];
      let fits = true;
      for (let above = y + 1; above < height + BODY; above++) {
        const over = at(x, above, z).solid;
        if (over && above + over[0] < height + BODY) fits = false;
        if (isInside(v, x, above, z) && wet[v.blocks[cellIndex(v, x, above, z)]!]) fits = false;
      }
      if (fits) out.push({ height, body });
    }
    return out;
  };
  const known = new Map<number, ReturnType<typeof floorsOf>>();
  const floors = (x: number, z: number) => {
    const key = x + v.width * z;
    let list = known.get(key);
    if (!list) known.set(key, (list = floorsOf(x, z)));
    return list;
  };
  type Floor = { height: number; body: Body };
  const canStep = (a: Floor, b: Floor): boolean => {
    const rise = Math.abs(a.height - b.height);
    if (rise <= STEP) return true;
    const higher = a.height > b.height ? a : b;
    return rise <= JUMP && (a.body.stairs || b.body.stairs || higher.body.earth);
  };

  const chosen = new Array<Floor | undefined>(columns);
  const queue: number[] = [];
  const begin = nearestStart(v, start, floors);
  if (begin) {
    chosen[begin.column] = begin.floor;
    queue.push(begin.column);
  }
  for (let i = 0; i < queue.length; i++) {
    const column = queue[i]!;
    const x = column % v.width, z = Math.floor(column / v.width);
    for (const [dx, dz] of SIDES) {
      const nx = x + dx, nz = z + dz;
      const next = nx + v.width * nz;
      if (nx < 0 || nz < 0 || nx >= v.width || nz >= v.length || chosen[next]) continue;
      const floor = floors(nx, nz)
        .filter((f) => canStep(chosen[column]!, f))
        .sort((a, b) => Math.abs(a.height - chosen[column]!.height) - Math.abs(b.height - chosen[column]!.height))[0];
      if (!floor) continue;
      chosen[next] = floor;
      queue.push(next);
    }
  }

  const floor = new Float32Array(columns).fill(NaN);
  const links = new Uint8Array(columns);
  const open = new Uint8Array(columns);
  for (const column of queue) {
    const x = column % v.width, z = Math.floor(column / v.width);
    const here = chosen[column]!;
    floor[column] = here.height;
    SIDES.forEach(([dx, dz], side) => {
      const nx = x + dx, nz = z + dz;
      const there = nx >= 0 && nz >= 0 && nx < v.width && nz < v.length ? chosen[nx + v.width * nz] : undefined;
      if (there && canStep(here, there)) links[column]! |= 1 << side;
    });
    open[column] = 1;
    for (let y = Math.ceil(here.height); y < v.height; y++) if (at(x, y, z).roof) open[column] = 0;
  }
  return { floor, links, open };
}

function nearestStart<F extends { height: number }>(v: Volume, start: { x: number; z: number; near?: number }, floors: (x: number, z: number) => F[]) {
  for (let ring = 0; ring < Math.max(v.width, v.length); ring++)
    for (let dz = -ring; dz <= ring; dz++)
      for (let dx = -ring; dx <= ring; dx++) {
        const x = start.x + dx, z = start.z + dz;
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring || x < 0 || z < 0 || x >= v.width || z >= v.length) continue;
        const found = floors(x, z);
        if (found.length === 0) continue;
        const { near } = start;
        // Without a height to go by, the lowest floor: higher ones are mostly roofs.
        const floor = near === undefined ? found[0]! : found.reduce((a, b) => (Math.abs(b.height - near) < Math.abs(a.height - near) ? b : a));
        return { column: x + v.width * z, floor };
      }
  return null;
}
