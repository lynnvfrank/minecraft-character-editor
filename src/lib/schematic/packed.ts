/**
 * A world ready to draw and walk, as scripts/build-worlds.ts packs it: `world.json` (this), one
 * `world.bin` with every list in it, and the pictures of its blocks.
 */
export type PackedWorld = {
  id: string;
  name: string;
  /** Size in blocks; the middle of the world is the middle of the box. */
  width: number;
  height: number;
  length: number;
  /** How far the box's bottom is below y = 0. */
  below: number;
  /** Where the first character stands. */
  spawn: [x: number, z: number];
  /** Blocks that give light. */
  lamps: [x: number, y: number, z: number][];
  /** Where visitors come and go. */
  gates: [x: number, z: number][];
  /** Open water all around, at this height. */
  sea: number | null;
  vertices: number;
  /** Indices of the faces that are not see-through; the rest are drawn after them. */
  solidIndices: number;
  indices: number;
  waters: number;
  light: { size: [number, number, number]; min: [number, number, number] };
  /** Largest first: the picture and its smaller copies. */
  atlas: string[];
  /** Where each list starts in world.bin. */
  lists: Record<PackedList, { at: number; length: number }>;
};

/**
 * position, normal, uv, color (the last is light given off), index: the faces.
 * water: x, y and z of every water surface. light: the light volume (lib/lightVolume.ts).
 * floor, links, open: the walk map (walk.ts), heights measured from y = 0.
 */
export type PackedList = 'position' | 'normal' | 'uv' | 'color' | 'index' | 'water' | 'light' | 'floor' | 'links' | 'open';

export type LoadedWorld = { world: PackedWorld; buffer: ArrayBuffer; atlas: ImageBitmap[] };

const KINDS = {
  position: Float32Array, normal: Int8Array, uv: Uint16Array, color: Uint8Array, index: Uint32Array,
  water: Float32Array, light: Uint8Array, floor: Float32Array, links: Uint8Array, open: Uint8Array,
} satisfies Record<PackedList, unknown>;

/** One of the lists in world.bin. */
export function listOf<K extends PackedList>({ world, buffer }: Pick<LoadedWorld, 'world' | 'buffer'>, name: K): InstanceType<(typeof KINDS)[K]> {
  const { at, length } = world.lists[name];
  return new KINDS[name](buffer, at, length) as InstanceType<(typeof KINDS)[K]>;
}
