/**
 * Builds the worlds characters can walk around in, from schematics.
 *
 *   npm run worlds            every world
 *   npm run worlds -- harbor  only those whose name has "harbor" in it
 *
 * In `worlds/`:
 * - *.json is a stage recipe (src/domain/stage/recipe.ts): an island with schematics on it.
 * - *.schem and *.litematic are builds or places exported from the game, used just as they are.
 *
 * Each becomes public/worlds/<id>/, which the home view's world picker lists. A recipe's world is
 * also saved as a schematic, <id>.schem, that the game can load.
 *
 * Block shapes and pictures come from Schematic Stamp on this computer ($SCHEMATIC_STAMP, or the
 * folder next to this project). They are the game's, and many schematics were bought, so nothing
 * made here is ever committed: public/worlds/ is in .gitignore.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createCanvas, loadImage, type Image } from 'canvas';
import { buildLightVolume, type LightBox } from '../src/lib/lightVolume';
import { buildStage, GROUND, type BuiltStage } from '../src/domain/stage/build';
import type { StageRecipe } from '../src/domain/stage/recipe';
import { findEntry, type Entry } from '../src/lib/schematic/entry';
import { visibleFaces, waterSurface, isWater } from '../src/lib/schematic/mesh';
import type { Model } from '../src/lib/schematic/models';
import type { PackedList, PackedWorld } from '../src/lib/schematic/packed';
import { baseName, isAir, readVolume, writeSchem, type Volume } from '../src/lib/schematic/volume';
import { walkMap, type WalkMap } from '../src/lib/schematic/walk';

/** The folder holding the main checkout, also from a worktree. */
function besideProject(): string {
  const git = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();
  return path.resolve(git, '..', '..');
}

const STAMPS = process.env.SCHEMATIC_STAMP ?? path.join(besideProject(), 'schematic-stamp-public');
const ASSETS = path.join(STAMPS, 'web', 'public', 'mc-assets');
const LIBRARY = path.join(STAMPS, 'library');
const FROM = 'worlds';
const TO = path.join('public', 'worlds');
/** Minecraft 1.21.4, which every newer game can read. */
const DATA_VERSION = 4189;
/** A block picture in the stamp atlas with its border: 64 pixels and 16 on every side. */
const CELL = 96;

type BlockFile = { quads: (Model['quads'][number] & { shade: number })[]; states: Record<string, { opaque: boolean; quads: number[]; light?: number[] }> };

const blockFiles = new Map<string, BlockFile | null>();
function blockFile(name: string): BlockFile | null {
  let file = blockFiles.get(name);
  if (file === undefined) {
    const where = path.join(ASSETS, 'blocks', `${name.replace(':', '__')}.json`);
    file = fs.existsSync(where) ? (JSON.parse(fs.readFileSync(where, 'utf8')) as BlockFile) : null;
    blockFiles.set(name, file);
  }
  return file;
}

const settings = (state: string): Record<string, string> =>
  Object.fromEntries((state.split('[')[1]?.replace(']', '').split(',') ?? []).map((part) => part.split('=') as [string, string]));

/** The drawing that fits a state: the very same one, or the one sharing the most settings. */
function modelOf(state: string): Model | null {
  const file = blockFile(baseName(state));
  if (!file) return null;
  const wanted = settings(state);
  const score = (key: string) => Object.entries(settings(key)).reduce((n, [k, v]) => n + (wanted[k] === undefined ? 0 : wanted[k] === v ? 1 : -4), 0);
  const key = file.states[state] ? state : Object.keys(file.states).sort((a, b) => score(b) - score(a))[0];
  if (!key) return null;
  const found = file.states[key]!;
  const quads = found.quads.map((i) => file.quads[i]!);
  const ys = quads.flatMap((q) => q.verts.map((v) => v[1]));
  // Grass is not called opaque in the export, but lets no light through and fills its cell.
  const fills = (found.light?.[1] ?? 0) >= 15 && Math.max(...ys) === 1 && Math.min(...ys) === 0;
  return { opaque: found.opaque || fills, light: found.light?.[0] ?? 0, quads };
}

const stampPaths = new Map<string, string>();
function stampVolume(id: string): Volume {
  if (stampPaths.size === 0)
    for (const category of fs.readdirSync(LIBRARY, { withFileTypes: true }))
      if (category.isDirectory()) for (const stamp of fs.readdirSync(path.join(LIBRARY, category.name))) stampPaths.set(stamp, path.join(LIBRARY, category.name, stamp));
  const found = stampPaths.get(id) ?? [...stampPaths].find(([name]) => name.startsWith(id))?.[1];
  if (!found) throw new Error(`No schematic "${id}" in ${LIBRARY}`);
  return readFile(path.join(found, 'schematic.schem'));
}

const volumes = new Map<string, Volume>();
function readFile(file: string): Volume {
  let volume = volumes.get(file);
  if (!volume) volumes.set(file, (volume = readVolume(zlib.gunzipSync(fs.readFileSync(file)))));
  return volume;
}

let sheets: Promise<Image[]> | null = null;
function atlasSheets(): Promise<Image[]> {
  const mips = (JSON.parse(fs.readFileSync(path.join(ASSETS, 'states.json'), 'utf8')) as { mips?: string[] }).mips ?? [];
  return (sheets ??= Promise.all(['atlas.png', ...mips].map((name) => loadImage(path.join(ASSETS, name)))));
}

/** How far from the start visitors come from. */
const GATE_REACH = 32;

const entries = new Map<Volume, Entry>();
function entryOf(v: Volume): Entry {
  let entry = entries.get(v);
  if (!entry) entries.set(v, (entry = findEntry(v, modelsFor([...v.palette, 'minecraft:grass_block[snowy=false]']).models)));
  return entry;
}

function modelsFor(palette: readonly string[]) {
  const models = new Map<string, Model>();
  const missing = new Set<string>();
  for (const state of palette) {
    if (isAir(state)) continue;
    const model = modelOf(state);
    if (model) models.set(state, model);
    else missing.add(baseName(state));
  }
  return { models, missing };
}

/** Where visitors come and go when there are no front doors: a few places well apart. */
function findGates(walk: WalkMap, v: Volume, spawn: [number, number]): [number, number][] {
  const cells: [number, number][] = [];
  walk.floor.forEach((height, i) => {
    const cell: [number, number] = [(i % v.width) + 0.5 - v.width / 2, Math.floor(i / v.width) + 0.5 - v.length / 2];
    if (!Number.isNaN(height) && walk.open[i] && Math.hypot(cell[0] - spawn[0], cell[1] - spawn[1]) < GATE_REACH) cells.push(cell);
  });
  const gates: [number, number][] = [];
  const away = (p: [number, number], from: [number, number][]) => Math.min(...from.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])));
  while (gates.length < 5 && cells.length) {
    const next = cells.reduce((a, b) => (away(b, [spawn, ...gates]) > away(a, [spawn, ...gates]) ? b : a));
    if (gates.length && away(next, gates) < 8) break;
    gates.push(next);
  }
  return gates;
}

async function pack(id: string, name: string, v: Volume, ground: number | null, doors: BuiltStage['doors'] = []): Promise<WalkMap> {
  const sea = ground === null ? null : ground - 0.11;
  const { models, missing } = modelsFor(v.palette);
  if (missing.size) console.warn(`  no drawing for ${[...missing].join(', ')}`);

  // --- Walking ---
  const middle = { x: Math.floor(v.width / 2), z: Math.floor(v.length / 2) };
  const walk = walkMap(v, models, { ...middle, ...(ground !== null && { near: ground }) });
  let start = middle.x + v.width * middle.z;
  const fromMiddle = (i: number) => Math.hypot((i % v.width) - middle.x, Math.floor(i / v.width) - middle.z);
  if (Number.isNaN(walk.floor[start]!)) walk.floor.forEach((h, i) => { if (!Number.isNaN(h) && (Number.isNaN(walk.floor[start]!) || fromMiddle(i) < fromMiddle(start))) start = i; });
  const below = Number.isNaN(walk.floor[start]!) ? 0 : walk.floor[start]!;
  const spawn: [number, number] = [(start % v.width) + 0.5 - v.width / 2, Math.floor(start / v.width) + 0.5 - v.length / 2];

  // --- Faces, with only the block pictures they use ---
  const faces = visibleFaces(v, models, (_x, y, _z, side) => sea !== null && (side === 'down' || y < ground!)).sort((a, b) => Number(a.clear) - Number(b.clear));
  const source = await atlasSheets();
  const across = source[0]!.width / CELL, down = source[0]!.height / CELL;
  const cells = new Map<number, number>();
  const cellOf = (uvs: [number, number][]) => {
    const u = uvs.reduce((s, p) => s + p[0], 0) / uvs.length, w = uvs.reduce((s, p) => s + p[1], 0) / uvs.length;
    return Math.floor(u * across) + across * Math.floor(w * down);
  };
  for (const { quad } of faces) if (!cells.has(cellOf(quad.uvs))) cells.set(cellOf(quad.uvs), cells.size);
  const side = Math.max(1, Math.ceil(Math.sqrt(cells.size)));

  const lamps: [number, number, number][] = [];
  const boxes: LightBox[] = [];
  for (let i = 0; i < v.blocks.length; i++) {
    const state = v.palette[v.blocks[i]!]!;
    if (isAir(state)) continue;
    const [x, y, z] = [i % v.width, Math.floor(i / (v.width * v.length)), Math.floor(i / v.width) % v.length];
    const model = models.get(state);
    const box = { x: x + 0.5, y: y + 0.5, z: z + 0.5, sx: 1, sy: 1, sz: 1 };
    if (model && model.light >= 9) {
      lamps.push([x + 0.5 - v.width / 2, y + 0.5 - below, z + 0.5 - v.length / 2]);
      boxes.push({ ...box, kind: 'lamp' });
    } else if (model?.opaque) boxes.push({ ...box, kind: 'solid' });
    else if (/leaves$/.test(baseName(state))) boxes.push({ ...box, kind: 'thin' });
    else if (/_(stairs|slab)$|dirt_path|farmland/.test(baseName(state))) boxes.push({ ...box, sx: 0.5, sz: 0.5, kind: 'solid', tight: true });
  }
  // The corners, so that the light covers the whole box.
  boxes.push({ x: 0.5, y: 0.5, z: 0.5, sx: 1, sy: 1, sz: 1, kind: 'clear' }, { x: v.width - 0.5, y: v.height - 0.5, z: v.length - 0.5, sx: 1, sy: 1, sz: 1, kind: 'clear' });
  const light = buildLightVolume(boxes);

  const vertices = faces.length * 4;
  const position = new Float32Array(vertices * 3);
  const normal = new Int8Array(vertices * 4);
  const uv = new Uint16Array(vertices * 2);
  const color = new Uint8Array(vertices * 4);
  const index = new Uint32Array(faces.length * 6);
  faces.forEach(({ x, y, z, quad }, f) => {
    const [a, b, c] = quad.verts;
    const u = [0, 1, 2].map((k) => b![k]! - a![k]!), w = [0, 1, 2].map((k) => c![k]! - a![k]!);
    const cross = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const size = Math.hypot(...cross) || 1;
    const straight = cross.some((n) => Math.abs(n / size) > 0.99);
    // Crossed plants are lit like the ground they grow on, or one side of each would be black.
    const facing = straight ? cross.map((n) => Math.round((n / size) * 127)) : [0, 127, 0];
    const cell = cellOf(quad.uvs);
    const to = cells.get(cell)!;
    const shift = [(to % side) - (cell % across), Math.floor(to / side) - Math.floor(cell / across)];
    quad.verts.forEach((vert, k) => {
      const at = f * 4 + k;
      position.set([x + vert[0] - v.width / 2, y + vert[1] - below, z + vert[2] - v.length / 2], at * 3);
      normal.set(facing, at * 4);
      uv.set([((quad.uvs[k]![0] * across + shift[0]!) / side) * 65535, ((quad.uvs[k]![1] * down + shift[1]!) / side) * 65535], at * 2);
      // Tints are mixed in as the game does, before the picture is turned to light.
      color.set([...quad.tint.map((t) => Math.round(255 * Math.pow(t, 2.2))), Math.round(((quad.glow ?? 0) / 15) * 255)], at * 4);
    });
    index.set([0, 1, 2, 0, 2, 3].map((k) => f * 4 + k), f * 6);
  });
  // A glowing block shines all over when its faces don't say which of them do.
  faces.forEach(({ x, y, z }, f) => {
    const model = models.get(v.palette[v.blocks[x + v.width * (z + v.length * y)]!]!);
    if (model && model.light >= 9) for (let k = 0; k < 4; k++) color[(f * 4 + k) * 4 + 3] = Math.round((model.light / 15) * 255);
  });

  const waters = waterSurface(v, models);
  const water = new Float32Array(waters.flatMap(({ x, y, z }) => [x - v.width / 2, y + 0.89 - below, z - v.length / 2]));

  const lists: Record<PackedList, Float32Array | Int8Array | Uint8Array | Uint16Array | Uint32Array> = {
    position, normal, uv, color, index, water, light: light.data, floor: walk.floor.map((h) => h - below), links: walk.links, open: walk.open,
  };
  const places = {} as PackedWorld['lists'];
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const [key, list] of Object.entries(lists) as [PackedList, Uint8Array][]) {
    const bytes = new Uint8Array(list.buffer, list.byteOffset, list.byteLength);
    places[key] = { at, length: list.length };
    parts.push(bytes, new Uint8Array((4 - (bytes.length % 4)) % 4));
    at += bytes.length + ((4 - (bytes.length % 4)) % 4);
  }

  // Residents come out of their houses, as far as one can walk into them.
  const homes = doors
    .map(({ x, z, inside }) => (Number.isNaN(walk.floor[inside[0] + v.width * inside[1]]!) ? [x, z] as const : inside))
    .filter(([x, z]) => !Number.isNaN(walk.floor[x + v.width * z]!))
    .map(([x, z]): [number, number] => [x + 0.5 - v.width / 2, z + 0.5 - v.length / 2]);

  const world: PackedWorld = {
    id, name, width: v.width, height: v.height, length: v.length, below, spawn, lamps,
    gates: homes.length ? homes : findGates(walk, v, spawn),
    sea: sea === null ? null : sea - below,
    vertices,
    solidIndices: faces.filter((f) => !f.clear).length * 6,
    indices: index.length,
    waters: waters.length,
    light: { size: light.size, min: [light.min[0] - v.width / 2, light.min[1] - below, light.min[2] - v.length / 2] },
    atlas: source.map((_, i) => `atlas_${i}.png`),
    lists: places,
  };
  const to = path.join(TO, id);
  fs.mkdirSync(to, { recursive: true });
  source.forEach((sheet, i) => {
    const cell = CELL >> i;
    const canvas = createCanvas(side * cell, side * cell);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    for (const [from, place] of cells)
      ctx.drawImage(sheet, (from % across) * cell, Math.floor(from / across) * cell, cell, cell, (place % side) * cell, Math.floor(place / side) * cell, cell, cell);
    fs.writeFileSync(path.join(to, `atlas_${i}.png`), canvas.toBuffer('image/png'));
  });
  fs.writeFileSync(path.join(to, 'world.bin'), Buffer.concat(parts));
  fs.writeFileSync(path.join(to, 'world.json'), JSON.stringify(world));
  const walked = walk.floor.filter((h) => !Number.isNaN(h)).length;
  console.log(`  ${v.width}×${v.height}×${v.length}, ${faces.length} faces, ${cells.size} block pictures, ${lamps.length} lamps, ${walked} places to stand, ${world.gates.length} gates, ${v.palette.some(isWater) ? `${waters.length} of water` : 'no water'}`);
  return walk;
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function main(): Promise<void> {
  if (!fs.existsSync(path.join(ASSETS, 'blocks'))) {
    console.log(`No block drawings at ${ASSETS}. Set SCHEMATIC_STAMP to the Schematic Stamp folder.`);
    return;
  }
  const only = process.argv[2]?.toLowerCase();
  const files = fs.readdirSync(FROM).filter((file) => /\.(json|schem|litematic)$/.test(file)).sort();
  for (const file of files) {
    const id = slug(file.replace(/\.\w+$/, ''));
    if (only && !file.toLowerCase().includes(only)) continue;
    const began = Date.now();
    console.log(file);
    if (file.endsWith('.json')) {
      const recipe = JSON.parse(fs.readFileSync(path.join(FROM, file), 'utf8')) as StageRecipe;
      const { volume, doors, notes } = buildStage(recipe, stampVolume, entryOf);
      for (const { stamp, water } of recipe.stamps) {
        const { sink, door, rooms } = entryOf(stampVolume(stamp));
        if (!water) console.log(`  ${stamp} ${sink} deep, ${door ? `door on the ${door.side}` : 'no door'}, ${rooms} indoors`);
      }
      const walk = await pack(id, recipe.name, volume, GROUND, doors);
      for (const door of doors) if (Number.isNaN(walk.floor[door.inside[0] + volume.width * door.inside[1]]!)) notes.push(`nobody can walk into ${door.stamp}`);
      notes.forEach((note) => console.warn(`  ! ${note}`));
      fs.writeFileSync(path.join(TO, id, `${id}.schem`), zlib.gzipSync(writeSchem(volume, DATA_VERSION)));
    } else await pack(id, file.replace(/\.\w+$/, '').replace(/[-_]+/g, ' '), readFile(path.join(FROM, file)), null);
    console.log(`  ${((Date.now() - began) / 1000).toFixed(1)} s`);
  }
  // Every world there is, also those built before.
  const worlds = fs.readdirSync(TO).filter((id) => fs.existsSync(path.join(TO, id, 'world.json')))
    .map((id) => ({ id, name: (JSON.parse(fs.readFileSync(path.join(TO, id, 'world.json'), 'utf8')) as PackedWorld).name }));
  fs.writeFileSync(path.join(TO, 'index.json'), JSON.stringify(worlds, null, 2));
}

void main();
