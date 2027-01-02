import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNavGrid, findPath } from '../gridPath';
import { findEntry } from './entry';
import { floorHeight } from './ground';
import { visibleFaces } from './mesh';
import type { Model, Models } from './models';
import { createVolume, readVolume, setState, stateAt, turnState, turnVolume, writeSchem, type Volume } from './volume';
import { walkMap } from './walk';

const box = (top: number, opaque = top === 1): Model => ({
  opaque,
  light: 0,
  quads: [
    { verts: [[0, top, 1], [1, top, 1], [1, top, 0], [0, top, 0]], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], tint: [1, 1, 1], ...(top === 1 && { cull: 'up' }) },
    { verts: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], tint: [1, 1, 1], cull: 'down' },
  ],
});
const STONE = 'minecraft:oak_planks', GRASS = 'minecraft:grass_block[snowy=false]', STAIRS = 'minecraft:oak_stairs[facing=east,half=bottom]';
const DOOR = 'minecraft:oak_door[facing=east,half=lower,open=true]';
const models: Models = new Map([[STONE, box(1)], [GRASS, box(1)], ['minecraft:oak_slab[type=bottom]', box(0.5)], [STAIRS, box(1, false)]]);

/** A box whose bottom layer is `state`. */
function floorOf(state: string, width: number, height: number, length: number): Volume {
  const v = createVolume(width, height, length);
  for (let x = 0; x < width; x++) for (let z = 0; z < length; z++) setState(v, x, 0, z, state);
  return v;
}

function gridOf(v: Volume, start = { x: 0, z: 0 }) {
  const walk = walkMap(v, models, start);
  const nav = createNavGrid(v.width, v.length, 0, 0);
  nav.links = walk.links;
  walk.floor.forEach((h, i) => (nav.blocked[i] = Number.isNaN(h) ? 1 : 0));
  return { walk, nav };
}

describe('schematics', () => {
  it('come back the same after writing and reading', () => {
    const v = createVolume(5, 3, 4);
    for (let i = 0; i < 200; i++) setState(v, i % 5, i % 3, i % 4, `minecraft:test[n=${i}]`); // enough for two-byte numbers
    const back = readVolume(writeSchem(v, 4189));
    assert.deepEqual([back.width, back.height, back.length], [5, 3, 4]);
    for (let y = 0; y < 3; y++) for (let z = 0; z < 4; z++) for (let x = 0; x < 5; x++) assert.equal(stateAt(back, x, y, z), stateAt(v, x, y, z));
  });

  it('turn clockwise, blocks and all', () => {
    assert.equal(turnState('minecraft:oak_stairs[facing=north,half=top]'), 'minecraft:oak_stairs[facing=east,half=top]');
    assert.equal(turnState('minecraft:oak_log[axis=x]'), 'minecraft:oak_log[axis=z]');
    assert.equal(turnState('minecraft:oak_fence[east=true,north=false,south=false,west=false]'), 'minecraft:oak_fence[east=false,north=false,south=true,west=false]');
    const v = createVolume(3, 1, 2);
    setState(v, 2, 0, 0, STONE); // north-east corner
    const turned = turnVolume(v, 1);
    assert.deepEqual([turned.width, turned.length], [2, 3]);
    assert.equal(stateAt(turned, 1, 0, 2), STONE); // now south-east
    assert.deepEqual(turnVolume(v, 4), v);
  });

  it('leave out the faces between solid blocks', () => {
    const v = floorOf(STONE, 1, 3, 1);
    setState(v, 0, 1, 0, STONE);
    assert.deepEqual(visibleFaces(v, models).map((f) => [f.y, f.quad.cull]), [[0, 'down'], [1, 'up']]);
  });
});

describe('walking in schematics', () => {
  it('climbs stairs, and hops onto earth but not onto planks', () => {
    const hop = (state: string) => {
      const v = floorOf(GRASS, 3, 5, 1);
      setState(v, 1, 1, 0, state);
      return walkMap(v, models, { x: 0, z: 0 }).floor[1];
    };
    assert.equal(hop(GRASS), 2);
    assert.equal(hop(STAIRS), 1.75);
    assert.ok(Number.isNaN(hop(STONE)));
  });

  it('needs headroom, goes through doors and stays out of water', () => {
    const v = floorOf(GRASS, 5, 4, 1);
    setState(v, 1, 1, 0, DOOR);
    setState(v, 3, 2, 0, STONE); // a beam at head height
    assert.deepEqual([...walkMap(v, models, { x: 0, z: 0 }).floor].map((h) => (Number.isNaN(h) ? null : h)), [1, 1, 1, null, null]);
    setState(v, 1, 1, 0, 'minecraft:water[level=0]');
    assert.ok(Number.isNaN(walkMap(v, models, { x: 0, z: 0 }).floor[1]));
  });

  it('goes around a ledge, even between places that can both be walked to', () => {
    // A platform two blocks up with stairs at its far end only.
    const v = floorOf(GRASS, 6, 6, 3);
    for (let x = 0; x < 4; x++) for (const y of [1, 2]) setState(v, x, y, 0, STONE);
    setState(v, 4, 1, 0, STONE);
    setState(v, 4, 2, 0, STAIRS);
    setState(v, 5, 1, 0, STAIRS);
    const { walk, nav } = gridOf(v, { x: 0, z: 2 });
    assert.equal(walk.floor[0], 3);
    const path = findPath(nav, { x: 0.5, z: 1.5 }, { x: 0.5, z: 0.5 }, { radius: 0.3 })!;
    assert.ok(path.some((p) => p.x > 5), 'by way of the stairs');
  });

  it('ramps the height between steps', () => {
    const v = floorOf(GRASS, 3, 5, 1);
    setState(v, 2, 1, 0, GRASS);
    const { walk, nav } = gridOf(v);
    const at = (x: number) => floorHeight(nav, walk.floor, { x, z: 0.5 })!;
    assert.equal(at(0.5), 1);
    assert.ok(Math.abs(at(2) - 1.5) < 1e-6);
    assert.equal(at(2.5), 2);
    for (let x = 0.1; x < 2.9; x += 0.05) assert.ok(Math.abs(at(x + 0.05) - at(x)) <= 0.11);
    assert.equal(floorHeight(nav, walk.floor, { x: 9, z: 0 }), undefined);
  });
});

describe('where a build meets the ground', () => {
  const house = (doorAt: number): Volume => {
    const v = createVolume(5, doorAt + 4, 5);
    for (let y = 0; y < v.height; y++)
      for (let z = 0; z < 5; z++) for (let x = 0; x < 5; x++) if (y === doorAt - 1 || x % 4 === 0 || z % 4 === 0) setState(v, x, y, z, STONE);
    setState(v, 4, doorAt, 2, DOOR);
    setState(v, 4, doorAt + 1, 2, DOOR.replace('lower', 'upper'));
    return v;
  };
  it('sinks a house until its door can be walked through', () => {
    const entry = findEntry(house(3), models);
    assert.equal(entry.sink, 3);
    assert.equal(entry.door?.side, 'east');
  });
  it('leaves a house with its own steps where it is', () => {
    const v = createVolume(6, 5, 5);
    const h = house(1);
    for (let y = 0; y < 5; y++) for (let z = 0; z < 5; z++) for (let x = 0; x < 5; x++) setState(v, x, y, z, stateAt(h, x, y, z));
    setState(v, 5, 0, 2, STAIRS);
    assert.equal(findEntry(v, models).sink, 0);
  });
});
