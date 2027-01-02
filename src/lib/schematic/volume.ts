/**
 * A box of blocks, read from the files the game's building mods save (.schem versions 2 and 3, and
 * .litematic) and written back as .schem. Blocks are numbers into a palette of states such as
 * `minecraft:oak_stairs[facing=east,half=bottom]`. X runs fastest, then Z, then Y.
 */
import { readNbt, writeNbt, type NbtCompound, type NbtValue } from './nbt';

export type Volume = { width: number; height: number; length: number; blocks: Uint16Array; palette: string[] };

export const AIR = 'minecraft:air';

export function createVolume(width: number, height: number, length: number): Volume {
  return { width, height, length, blocks: new Uint16Array(width * height * length), palette: [AIR] };
}

export const cellIndex = (v: Volume, x: number, y: number, z: number): number => x + v.width * (z + v.length * y);

export const isInside = (v: Volume, x: number, y: number, z: number): boolean =>
  x >= 0 && y >= 0 && z >= 0 && x < v.width && y < v.height && z < v.length;

/** The block here, or air outside the box. */
export const stateAt = (v: Volume, x: number, y: number, z: number): string =>
  isInside(v, x, y, z) ? v.palette[v.blocks[cellIndex(v, x, y, z)]!] ?? AIR : AIR;

/** Put a block here; outside the box nothing happens. */
export function setState(v: Volume, x: number, y: number, z: number, state: string): void {
  if (!isInside(v, x, y, z)) return;
  let index = v.palette.indexOf(state);
  if (index < 0) index = v.palette.push(state) - 1;
  v.blocks[cellIndex(v, x, y, z)] = index;
}

/** Block name without its settings or `minecraft:`. */
export const baseName = (state: string): string => state.split('[', 1)[0]!.replace(/^minecraft:/, '');

export const isAir = (state: string): boolean => /^(air|cave_air|void_air|structure_void|barrier|light|moving_piston)$/.test(baseName(state));

const isCompound = (value: NbtValue | undefined): value is NbtCompound =>
  !!value && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value);

function compoundAt(from: NbtCompound, name: string): NbtCompound {
  const value = from[name];
  if (!isCompound(value)) throw new Error(`Not a schematic: no ${name}`);
  return value;
}

/** Most blocks a file may hold, so that a damaged size cannot take all the memory. */
const MAX_BLOCKS = 32_000_000;

function sized(width: number, height: number, length: number): Volume {
  const count = width * height * length;
  if (!(width > 0 && height > 0 && length > 0) || count > MAX_BLOCKS) throw new Error(`Unusable size ${width}×${height}×${length}`);
  return createVolume(width, height, length);
}

function readSchem(root: NbtCompound): Volume {
  // Version 3 keeps the blocks in a part of their own.
  const held = isCompound(root.Blocks) ? root.Blocks : root;
  const out = sized(Number(root.Width) & 0xffff, Number(root.Height) & 0xffff, Number(root.Length) & 0xffff);
  out.palette = [];
  for (const [state, index] of Object.entries(compoundAt(held, 'Palette'))) out.palette[Number(index)] = state;
  const data = held.Data ?? held.BlockData;
  if (!(data instanceof Uint8Array)) throw new Error('Not a schematic: no blocks');
  let at = 0;
  for (let i = 0; i < out.blocks.length; i++) {
    let number = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = data[at++];
      if (byte === undefined) throw new Error('The schematic ends too soon');
      number |= (byte & 0x7f) << shift;
      if (byte < 0x80) break;
    }
    out.blocks[i] = number;
  }
  return out;
}

function litematicState(entry: NbtValue): string {
  if (!isCompound(entry)) return AIR;
  const props = isCompound(entry.Properties) ? Object.entries(entry.Properties).map(([k, v]) => `${k}=${String(v)}`).sort() : [];
  return String(entry.Name) + (props.length ? `[${props.join(',')}]` : '');
}

/** All of a .litematic's regions, each where it belongs. */
function readLitematic(root: NbtCompound): Volume {
  const regions = Object.values(compoundAt(root, 'Regions')).filter(isCompound).map((region) => {
    const size = ['x', 'y', 'z'].map((axis) => Number(compoundAt(region, 'Size')[axis]));
    // A region may be measured backwards from its corner.
    const from = ['x', 'y', 'z'].map((axis, i) => Number(compoundAt(region, 'Position')[axis]) + (size[i]! < 0 ? size[i]! + 1 : 0));
    return { region, from, size: size.map(Math.abs) };
  });
  const min = [0, 1, 2].map((i) => Math.min(...regions.map((r) => r.from[i]!)));
  const max = [0, 1, 2].map((i) => Math.max(...regions.map((r) => r.from[i]! + r.size[i]!)));
  const out = sized(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
  for (const { region, from, size } of regions) {
    const palette = (Array.isArray(region.BlockStatePalette) ? region.BlockStatePalette : []).map(litematicState);
    const longs = region.BlockStates;
    if (!(longs instanceof BigInt64Array)) continue;
    const words = new Uint32Array(longs.length * 2);
    longs.forEach((long, i) => {
      words[i * 2] = Number(BigInt.asUintN(32, long));
      words[i * 2 + 1] = Number(BigInt.asUintN(32, long >> 32n));
    });
    const bits = Math.max(2, 32 - Math.clz32(palette.length - 1));
    const [w, h, l] = size as [number, number, number];
    for (let i = 0; i < w * h * l; i++) {
      const bit = i * bits;
      const word = Math.floor(bit / 32);
      const shift = bit % 32;
      let number = words[word]! >>> shift;
      if (shift + bits > 32) number |= words[word + 1]! << (32 - shift);
      const state = palette[number & ((1 << bits) - 1)] ?? AIR;
      if (isAir(state)) continue;
      const [x, y, z] = [i % w, Math.floor(i / (w * l)), Math.floor(i / w) % l];
      setState(out, x + from[0]! - min[0]!, y + from[1]! - min[1]!, z + from[2]! - min[2]!, state);
    }
  }
  return out;
}

/** Blocks from an unzipped .schem or .litematic file. */
export function readVolume(bytes: Uint8Array): Volume {
  const root = readNbt(bytes);
  const inner = isCompound(root.Schematic) ? root.Schematic : root;
  return isCompound(inner.Regions) ? readLitematic(inner) : readSchem(inner);
}

/** A version 2 .schem, still to be gzipped. `dataVersion` says which game version the blocks are from. */
export function writeSchem(v: Volume, dataVersion: number): Uint8Array {
  const data: number[] = [];
  for (let number of v.blocks) {
    for (; number >= 0x80; number >>>= 7) data.push((number & 0x7f) | 0x80);
    data.push(number);
  }
  return writeNbt('Schematic', {
    Version: { int: 2 },
    DataVersion: { int: dataVersion },
    Width: { short: v.width },
    Height: { short: v.height },
    Length: { short: v.length },
    Offset: { ints: [0, 0, 0] },
    PaletteMax: { int: v.palette.length },
    Palette: { compound: Object.fromEntries(v.palette.map((state, i) => [state, { int: i }])) },
    BlockData: { bytes: Uint8Array.from(data) },
  });
}

const CLOCKWISE: Record<string, string> = { south: 'west', west: 'north', north: 'east', east: 'south' };
/** Rail shapes name their ends in this order. */
const RAILS: Record<string, string> = {
  west_east: 'east_west', south_north: 'north_south', west_south: 'south_west', east_south: 'south_east', west_north: 'north_west', east_north: 'north_east',
};

/** A block state after a quarter turn, clockwise as seen from above. */
export function turnState(state: string): string {
  const open = state.indexOf('[');
  if (open < 0) return state;
  const props = state.slice(open + 1, -1).split(',').map((part) => part.split('=') as [string, string]);
  const had = new Map(props);
  const turned = props.map(([key, value]) => {
    // What was on the side that now looks this way.
    const from = Object.keys(CLOCKWISE).find((side) => CLOCKWISE[side] === key);
    if (from) return [key, had.get(from) ?? value];
    if (key === 'axis' && value !== 'y') return [key, value === 'x' ? 'z' : 'x'];
    if (key === 'rotation') return [key, String((Number(value) + 4) % 16)];
    if (key === 'facing' || key === 'orientation' || key === 'shape') {
      const way = value.replace(/south|west|north|east/g, (side) => CLOCKWISE[side]!);
      return [key, key === 'shape' ? RAILS[way] ?? way : way];
    }
    return [key, value];
  });
  return `${state.slice(0, open)}[${turned.map(([key, value]) => `${key}=${value}`).join(',')}]`;
}

/** The whole box after some quarter turns, clockwise as seen from above. */
export function turnVolume(v: Volume, turns: number): Volume {
  if ((turns & 3) === 0) return v;
  const out: Volume = { ...createVolume(v.length, v.height, v.width), palette: v.palette.map(turnState) };
  for (let y = 0; y < v.height; y++)
    for (let z = 0; z < v.length; z++)
      for (let x = 0; x < v.width; x++) out.blocks[cellIndex(out, v.length - 1 - z, y, x)] = v.blocks[cellIndex(v, x, y, z)]!;
  return turnVolume(out, (turns & 3) - 1);
}
