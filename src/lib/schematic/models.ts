/** The shapes blocks are drawn with, as Schematic Stamp's exporter writes them (one file a block, `mc-assets/blocks`). */

export type Quad = {
  /** Four corners within the block's unit cube, counter-clockwise from outside. */
  verts: [number, number, number][];
  uvs: [number, number][];
  tint: [number, number, number];
  /** Not drawn when the neighbour on this side hides it. */
  cull?: string;
  /** Light the face shows whatever falls on it, 0 to 15. */
  glow?: number;
};

export type Model = {
  opaque: boolean;
  /** Light given off, 0 to 15. */
  light: number;
  quads: Quad[];
};

export type Models = ReadonlyMap<string, Model>;
