/**
 * Every face of every box on the 64×64 skin sheet, by name: the top, bottom, right, front, left
 * and back of the head, the hat, the body, the jacket, each arm and sleeve, and each leg and
 * pants leg. Right and left are the character's own right and left, so the right leg is drawn on
 * the left of the sheet. Names are spelled out in full ("Back of the right pants"), never
 * shortened to letters.
 */

/** The six body parts, each a box on the model. */
export const BODY_PARTS = ['head', 'body', 'right arm', 'left arm', 'right leg', 'left leg'] as const;
export type BodyPart = (typeof BODY_PARTS)[number];

/** The base layer is the body itself; the outer layer sits just over it and may be see-through. */
export type SkinLayerDepth = 'base' | 'outer';

/** What each part's outer layer is called. */
export const OUTER_PIECE: Record<BodyPart, string> = {
  head: 'hat',
  body: 'jacket',
  'right arm': 'right sleeve',
  'left arm': 'left sleeve',
  'right leg': 'right pants',
  'left leg': 'left pants',
};

/** The six sides of a box, as the character sees them. */
export const FACE_SIDES = ['top', 'bottom', 'right', 'front', 'left', 'back'] as const;
export type FaceSide = (typeof FACE_SIDES)[number];

export interface SkinFace {
  part: BodyPart;
  layer: SkinLayerDepth;
  /** The part on the base layer, or its outer piece ("hat", "right pants"). */
  piece: string;
  side: FaceSide;
  /** Pixel rectangle on the sheet: x and y of the top-left pixel, width and height. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Full name, e.g. "Back of the right leg". */
  name: string;
}

interface BoxLayout {
  part: BodyPart;
  layer: SkinLayerDepth;
  /** Top-left corner of the box's area on the sheet. */
  left: number;
  top: number;
  width: number;
  height: number;
  depth: number;
}

function boxLayouts(slim: boolean): BoxLayout[] {
  const armWidth = slim ? 3 : 4;
  const box = (part: BodyPart, layer: SkinLayerDepth, left: number, top: number, width: number, height: number, depth: number): BoxLayout => ({
    part,
    layer,
    left,
    top,
    width,
    height,
    depth,
  });
  return [
    box('head', 'base', 0, 0, 8, 8, 8),
    box('head', 'outer', 32, 0, 8, 8, 8),
    box('body', 'base', 16, 16, 8, 12, 4),
    box('body', 'outer', 16, 32, 8, 12, 4),
    box('right arm', 'base', 40, 16, armWidth, 12, 4),
    box('right arm', 'outer', 40, 32, armWidth, 12, 4),
    box('left arm', 'base', 32, 48, armWidth, 12, 4),
    box('left arm', 'outer', 48, 48, armWidth, 12, 4),
    box('right leg', 'base', 0, 16, 4, 12, 4),
    box('right leg', 'outer', 0, 32, 4, 12, 4),
    box('left leg', 'base', 16, 48, 4, 12, 4),
    box('left leg', 'outer', 0, 48, 4, 12, 4),
  ];
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Back of the right leg", "Top of the hat". */
export function faceName(piece: string, side: FaceSide): string {
  return `${capitalize(side)} of the ${piece}`;
}

/**
 * The standard box layout: the top and bottom sit in a row above, then the right, front, left
 * and back run side by side below them.
 */
function facesOfBox(box: BoxLayout): SkinFace[] {
  const { left, top, width, height, depth } = box;
  const piece = box.layer === 'base' ? box.part : OUTER_PIECE[box.part];
  const face = (side: FaceSide, x: number, y: number, faceWidth: number, faceHeight: number): SkinFace => ({
    part: box.part,
    layer: box.layer,
    piece,
    side,
    x,
    y,
    width: faceWidth,
    height: faceHeight,
    name: faceName(piece, side),
  });
  return [
    face('top', left + depth, top, width, depth),
    face('bottom', left + depth + width, top, width, depth),
    face('right', left, top + depth, depth, height),
    face('front', left + depth, top + depth, width, height),
    face('left', left + depth + width, top + depth, depth, height),
    face('back', left + 2 * depth + width, top + depth, width, height),
  ];
}

const facesCache = new Map<boolean, readonly SkinFace[]>();
const faceGridCache = new Map<boolean, readonly (SkinFace | null)[]>();

/** All 72 faces of the sheet. Slim arms are 3 pixels wide instead of 4. */
export function skinFaces(slim = false): readonly SkinFace[] {
  const known = facesCache.get(slim);
  if (known) return known;
  const faces = boxLayouts(slim).flatMap(facesOfBox);
  facesCache.set(slim, faces);
  return faces;
}

function faceGrid(slim: boolean): readonly (SkinFace | null)[] {
  const known = faceGridCache.get(slim);
  if (known) return known;
  const grid: (SkinFace | null)[] = new Array(64 * 64).fill(null);
  for (const face of skinFaces(slim))
    for (let y = face.y; y < face.y + face.height; y++)
      for (let x = face.x; x < face.x + face.width; x++) grid[y * 64 + x] = face;
  faceGridCache.set(slim, grid);
  return grid;
}

/** The face a sheet pixel belongs to, or null for the unused areas between faces. */
export function skinFaceAt(x: number, y: number, slim = false): SkinFace | null {
  if (x < 0 || y < 0 || x >= 64 || y >= 64) return null;
  return faceGrid(slim)[Math.floor(y) * 64 + Math.floor(x)] ?? null;
}

/** Find one face by part, layer and side. */
export function findSkinFace(part: BodyPart, layer: SkinLayerDepth, side: FaceSide, slim = false): SkinFace {
  const face = skinFaces(slim).find((f) => f.part === part && f.layer === layer && f.side === side);
  if (!face) throw new Error(`No ${side} face for the ${layer} layer of the ${part}`);
  return face;
}

/** The sheet keys (y * 64 + x) of every pixel in a face. */
export function faceKeys(face: SkinFace): number[] {
  const keys: number[] = [];
  for (let y = face.y; y < face.y + face.height; y++)
    for (let x = face.x; x < face.x + face.width; x++) keys.push(y * 64 + x);
  return keys;
}
