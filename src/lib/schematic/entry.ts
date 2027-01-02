/**
 * How deep a build belongs in the ground. Many stand on foundations meant for a slope, or come with
 * a slice of the earth they stood on, so that on level ground nobody could walk in.
 */
import { baseName, cellIndex, createVolume, isAir, setState, stateAt, type Volume } from './volume';
import { walkMap } from './walk';
import type { Models } from './models';

export type Side = 'south' | 'west' | 'north' | 'east';

export type Entry = {
  /** Layers that go below the ground. */
  sink: number;
  /** The way in: a front door's cell and the side it is on. */
  door: { x: number; z: number; side: Side } | null;
  /** Floor under a roof that can be reached from outside. */
  rooms: number;
};

const GRASS = 'minecraft:grass_block[snowy=false]';
/** Ground around the build while trying. */
const MARGIN = 3;

type Door = { x: number; y: number; z: number; side: Side; out: number };

function doorsOf(v: Volume): Door[] {
  const doors: Door[] = [];
  v.blocks.forEach((number, i) => {
    const state = v.palette[number]!;
    if (!/_door\[/.test(state) || !state.includes('half=lower')) return;
    const x = i % v.width, z = Math.floor(i / v.width) % v.length, y = Math.floor(i / (v.width * v.length));
    const across = /facing=(east|west)/.test(state);
    // How near the outside: -1 and 1 are the build's two sides.
    const way = across ? ((x + 0.5) / v.width) * 2 - 1 : ((z + 0.5) / v.length) * 2 - 1;
    doors.push({ x, y, z, side: across ? (way > 0 ? 'east' : 'west') : way > 0 ? 'south' : 'north', out: Math.abs(way) });
  });
  return doors.sort((a, b) => b.out - a.out);
}

export function findEntry(v: Volume, models: Models): Entry {
  const doors = doorsOf(v);
  let rooms = 0;
  const deepest = doors.length ? Math.max(...doors.map((d) => d.y)) : earthLayers(v);
  for (let sink = earthLayers(v); sink <= deepest; sink++) {
    const around = createVolume(v.width + 2 * MARGIN, v.height + 1, v.length + 2 * MARGIN);
    const ground = sink; // layer whose top is the ground, once everything is moved up by one
    for (let z = 0; z < around.length; z++)
      for (let x = 0; x < around.width; x++)
        for (let y = 0; y < around.height; y++) {
          const state = stateAt(v, x - MARGIN, y - 1, z - MARGIN);
          if (!isAir(state)) setState(around, x, y, z, state);
          else if (y <= ground && !(y > 0 && isEnclosed(v, x - MARGIN, y - 1, z - MARGIN))) setState(around, x, y, z, GRASS);
        }
    const walk = walkMap(around, models, { x: 0, z: 0, near: ground + 1 });
    const floorAt = (x: number, z: number) => walk.floor[x + MARGIN + around.width * (z + MARGIN)]!;
    const door = doors.find((d) => Math.abs(floorAt(d.x, d.z) - (d.y + 1)) < 0.6);
    rooms = walk.floor.reduce((n, height, i) => n + (Number.isNaN(height) || walk.open[i] ? 0 : 1), 0);
    if (door) return { sink, door, rooms };
  }
  return { sink: earthLayers(v), door: null, rooms };
}

/** Layers at the bottom that are the ground a build was cut out with. */
function earthLayers(v: Volume): number {
  for (let y = Math.min(3, v.height) - 1; y >= 0; y--) {
    let grass = 0;
    for (let z = 0; z < v.length; z++) for (let x = 0; x < v.width; x++) if (baseName(stateAt(v, x, y, z)) === 'grass_block') grass++;
    if (grass > (v.width * v.length) / 3) return y + 1;
  }
  return 0;
}

const outsides = new WeakMap<Volume, Uint8Array>();
/** Is this empty cell shut in by the build, so that the ground around it stays out? */
export function isEnclosed(v: Volume, x: number, y: number, z: number): boolean {
  let outside = outsides.get(v);
  if (!outside) outsides.set(v, (outside = findOutside(v)));
  return x >= 0 && z >= 0 && x < v.width && z < v.length && y < v.height && y >= 0 && isAir(stateAt(v, x, y, z)) && !outside[cellIndex(v, x, y, z)];
}

/** Empty cells connected to the open air, not counting ways through the top or bottom. */
function findOutside(v: Volume): Uint8Array {
  const outside = new Uint8Array(v.blocks.length);
  const queue: [number, number, number][] = [];
  const visit = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= v.width || y >= v.height || z >= v.length) return;
    const at = cellIndex(v, x, y, z);
    if (outside[at] || !isAir(v.palette[v.blocks[at]!]!)) return;
    outside[at] = 1;
    queue.push([x, y, z]);
  };
  for (let y = 0; y < v.height; y++) {
    for (let x = 0; x < v.width; x++) for (const z of [0, v.length - 1]) visit(x, y, z);
    for (let z = 0; z < v.length; z++) for (const x of [0, v.width - 1]) visit(x, y, z);
  }
  // Level by level: a cellar is not outside because there is a way up from it.
  for (let i = 0; i < queue.length; i++) {
    const [x, y, z] = queue[i]!;
    visit(x + 1, y, z);
    visit(x - 1, y, z);
    visit(x, y, z + 1);
    visit(x, y, z - 1);
  }
  return outside;
}
