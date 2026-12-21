/**
 * Minecraft entity-model box UVs, as the game lays them out (ModelPart.Cube).
 *
 * A box of size w×h×d with texture offset (u, v) unwraps into a net:
 *   row 1 (d tall):  [d gap][top w][bottom w]
 *   row 2 (h tall):  [side −x d][front w][side +x d][back w]
 * A mirrored box (left arm, left leg, right elytra wing) swaps the two sides and flips every
 * face horizontally.
 */

export type Rect = { x: number; y: number; w: number; h: number };
export type BoxFace = 'top' | 'bottom' | 'west' | 'front' | 'east' | 'back';
export const BOX_FACES: readonly BoxFace[] = ['top', 'bottom', 'west', 'front', 'east', 'back'];

export type BoxNet = { u: number; v: number; w: number; h: number; d: number };

/** Texture rectangle of each face of a box net (pixels, origin top-left). */
export function netCells(net: BoxNet): Record<BoxFace, Rect> {
  const { u, v, w, h, d } = net;
  return {
    top: { x: u + d, y: v, w, h: d },
    bottom: { x: u + d + w, y: v, w, h: d },
    west: { x: u, y: v + d, w: d, h },
    front: { x: u + d, y: v + d, w, h },
    east: { x: u + d + w, y: v + d, w: d, h },
    back: { x: u + 2 * d + w, y: v + d, w, h },
  };
}

const MIRRORED_FACE: Record<BoxFace, BoxFace> = {
  top: 'top',
  bottom: 'bottom',
  west: 'east',
  front: 'front',
  east: 'west',
  back: 'back',
};

/** The face of `net` whose rectangle holds pixel (x, y), or null. */
export function faceAt(net: BoxNet, x: number, y: number): BoxFace | null {
  const cells = netCells(net);
  for (const face of BOX_FACES) {
    const c = cells[face];
    if (x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h) return face;
  }
  return null;
}

/**
 * Move a texture point from one box net to the same spot of the same face on another
 * (for example from the skin's arm to the armor texture's arm). `face` is the source face; with
 * `mirror` the point lands on the mirrored face, flipped horizontally, as the game draws
 * left limbs. `inset` (pixels) keeps the point that far inside the target face, so a face's edge
 * never samples the neighbouring face's texels.
 */
export function remapNetPoint(
  from: BoxNet,
  to: BoxNet,
  face: BoxFace,
  x: number,
  y: number,
  mirror: boolean,
  inset = 0
): [number, number] {
  const src = netCells(from)[face];
  const dstFace = mirror ? MIRRORED_FACE[face] : face;
  const dst = netCells(to)[dstFace];
  let fu = src.w > 0 ? (x - src.x) / src.w : 0;
  const fv = src.h > 0 ? (y - src.y) / src.h : 0;
  if (mirror) fu = 1 - fu;
  const clamp = (v: number, size: number) => (size > 2 * inset ? Math.min(Math.max(v, inset / size), 1 - inset / size) : 0.5);
  return [dst.x + clamp(fu, dst.w) * dst.w, dst.y + clamp(fv, dst.h) * dst.h];
}

/** How far inside each face armor UVs stay (pixels): keeps box edges from picking up a neighbour's texels. */
export const FACE_UV_INSET = 0.02;

export type BoxQuad = {
  face: BoxFace;
  /** Corner positions in model pixels (Minecraft model space: +x player's left, +y down, +z back). */
  corners: [number, number, number][];
  /** Texture pixel of each corner. */
  uvs: [number, number][];
};

/**
 * The six quads of a Minecraft model box, exactly as ModelPart.Cube builds them: `origin` and
 * `size` in model pixels, grown by `inflate` on every side (the texture keeps the original size),
 * texture offset (u, v).
 */
export function boxQuads(
  origin: readonly [number, number, number],
  size: readonly [number, number, number],
  tex: readonly [number, number],
  inflate = 0,
  mirror = false
): BoxQuad[] {
  const [w, h, d] = size;
  let minX = origin[0] - inflate;
  const minY = origin[1] - inflate;
  const minZ = origin[2] - inflate;
  let maxX = origin[0] + w + inflate;
  const maxY = origin[1] + h + inflate;
  const maxZ = origin[2] + d + inflate;
  if (mirror) [minX, maxX] = [maxX, minX];

  const v7: [number, number, number] = [minX, minY, minZ];
  const v0: [number, number, number] = [maxX, minY, minZ];
  const v1: [number, number, number] = [maxX, maxY, minZ];
  const v2: [number, number, number] = [minX, maxY, minZ];
  const v3: [number, number, number] = [minX, minY, maxZ];
  const v4: [number, number, number] = [maxX, minY, maxZ];
  const v5: [number, number, number] = [maxX, maxY, maxZ];
  const v6: [number, number, number] = [minX, maxY, maxZ];

  const [u, v] = tex;
  const u0 = u;
  const u1 = u + d;
  const u2 = u + d + w;
  const u22 = u + d + w + w;
  const u3 = u + d + w + d;
  const u4 = u + d + w + d + w;
  const vt0 = v;
  const vt1 = v + d;
  const vt2 = v + d + h;

  const quad = (
    face: BoxFace,
    corners: [number, number, number][],
    ua: number,
    va: number,
    ub: number,
    vb: number
  ): BoxQuad => {
    const uvs: [number, number][] = [
      [ub, va],
      [ua, va],
      [ua, vb],
      [ub, vb],
    ];
    if (mirror) {
      corners.reverse();
      uvs.reverse();
    }
    return { face, corners, uvs };
  };

  // Model space has +y down, so the game's DOWN face (at minY) is the visual top.
  const quads = [
    quad('top', [v4, v3, v7, v0], u1, vt0, u2, vt1),
    quad('bottom', [v1, v2, v6, v5], u2, vt1, u22, vt0),
    quad('west', [v7, v3, v6, v2], u0, vt1, u1, vt2),
    quad('front', [v0, v7, v2, v1], u1, vt1, u2, vt2),
    quad('east', [v4, v0, v1, v5], u2, vt1, u3, vt2),
    quad('back', [v3, v4, v5, v6], u3, vt1, u4, vt2),
  ];
  // With the x extents swapped the game's east/west names land on the other side.
  if (mirror) for (const q of quads) q.face = MIRRORED_FACE[q.face];
  return quads;
}
