/**
 * A stage to walk on: an island with hills, beaches and paths, and the schematics that stand on it.
 * Places are in blocks from the middle of the island, x to the east and z to the south. Recipes are
 * the JSON files in `worlds/`; scripts/build-worlds.ts builds them.
 */
import type { Side } from '../../lib/schematic/entry';

export type { Side };
export type Place = readonly [x: number, z: number];

export type StageRecipe = {
  name: string;
  /** Width and length of the whole box, sea included. */
  size: readonly [number, number];
  /** How far the land reaches from the middle, and how ragged its shore is. */
  land: { reach: Place; ragged?: number };
  hills?: readonly { at: Place; top: number; radius: number; height: number }[];
  ponds?: readonly { at: Place; reach: Place }[];
  /** Paved squares. */
  plazas?: readonly { at: Place; size: Place; blocks: readonly string[] }[];
  paths?: readonly { through: readonly Place[]; width: number; blocks?: readonly string[] }[];
  /** Lamp posts. */
  lamps?: readonly Place[];
  stamps: readonly StageStamp[];
  /** Trees put wherever there is room. */
  trees?: { stamps: readonly string[]; count: number };
  /** Small plants on the grass; `share` of the cells get one. */
  plants?: { blocks: readonly string[]; share: number };
  seed?: number;
};

export type StageStamp = {
  /** Its id in Schematic Stamp's library, or the start of one. */
  stamp: string;
  /** Where its middle goes. */
  at: Place;
  /** The way its front door looks; without a door, the way its south side does. */
  faces?: Side;
  /** Blocks up (or down) from where it would stand by itself: with its door at the ground, or its bottom at the sea. */
  lift?: number;
  /** Stands on the sea bed or floats: the land is left as it is. */
  water?: boolean;
};
