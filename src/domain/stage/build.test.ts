import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { baseName, createVolume, setState, stateAt } from '../../lib/schematic/volume';
import { buildStage, GROUND } from './build';
import type { StageRecipe } from './recipe';

const hut = createVolume(3, 3, 3);
for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) if (x !== 1 || z !== 1) setState(hut, x, y, z, 'minecraft:oak_planks');

const recipe: StageRecipe = {
  name: 'Test',
  size: [60, 50],
  land: { reach: [22, 18] },
  hills: [{ at: [-10, -8], top: 4, radius: 8, height: 4 }],
  plazas: [{ at: [0, 0], size: [5, 5], blocks: ['minecraft:stone_bricks'] }],
  stamps: [{ stamp: 'hut', at: [-10, -8] }, { stamp: 'hut', at: [10, 6] }],
  trees: { stamps: ['tree'], count: 5 },
};
const build = (r: StageRecipe) => buildStage(r, () => hut, () => ({ sink: 0, door: null, rooms: 0 }));

describe('stages', () => {
  const { volume, notes } = build(recipe);
  const at = (x: number, y: number, z: number) => baseName(stateAt(volume, x + 30, y + GROUND, z + 25));

  it('are islands: paved in the middle, sea on every side', () => {
    assert.equal(at(0, -1, 0), 'stone_bricks');
    assert.equal(at(0, 0, 0), 'air');
    for (const [x, z] of [[-30, 0], [29, 0], [0, -25], [0, 24]] as const) assert.equal(at(x, -1, z), 'water');
    assert.deepEqual(notes, []);
  });

  it('put builds on level ground, on the hill and off it', () => {
    assert.equal(at(-11, 4, -9), 'oak_planks');
    assert.equal(at(-11, 3, -9), 'grass_block');
    assert.equal(at(9, 0, 5), 'oak_planks');
  });

  it('come out the same every time', () => {
    assert.deepEqual(build(recipe).volume.blocks, volume.blocks);
  });

  it('say when builds overlap', () => {
    assert.ok(build({ ...recipe, stamps: [...recipe.stamps, { stamp: 'hut', at: [11, 6] }] }).notes[0]!.includes('overlaps'));
  });
});
