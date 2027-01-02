/** A skin, or some of its layers, seen flat from the front: which sheet pixels go where. */
import { type BodyPart, type SkinFace, type SkinLayerDepth, findSkinFace, skinFaces } from './faces';
import type { LayerKey } from './layout';

export const FRONT_VIEW_SIZE = { width: 16, height: 32 };

export type FrontViewPiece = { x: number; y: number; width: number; height: number; toX: number; toY: number };
export type PartView = { width: number; height: number; pieces: FrontViewPiece[] };

const LAYER_OF: Record<BodyPart, Record<SkinLayerDepth, LayerKey>> = {
  head: { base: 'head', outer: 'hat' },
  body: { base: 'body', outer: 'jacket' },
  'right arm': { base: 'arms', outer: 'sleeves' },
  'left arm': { base: 'arms', outer: 'sleeves' },
  'right leg': { base: 'legs', outer: 'pants' },
  'left leg': { base: 'legs', outer: 'pants' },
};

/** In drawing order: the body first, then the outer layer over it. */
function viewPieces(slim: boolean, side: 'front' | 'back', layers?: readonly LayerKey[]): FrontViewPiece[] {
  // From the front, the character's right is on the left of the picture.
  const [first, second] = side === 'front' ? (['right', 'left'] as const) : (['left', 'right'] as const);
  const places: [BodyPart, number, number][] = [
    [`${first} leg`, 4, 20],
    [`${second} leg`, 8, 20],
    ['body', 4, 8],
    [`${first} arm`, slim ? 1 : 0, 8],
    [`${second} arm`, 12, 8],
    ['head', 4, 0],
  ];
  return (['base', 'outer'] as SkinLayerDepth[]).flatMap((layer) =>
    places
      .filter(([part]) => !layers || layers.includes(LAYER_OF[part][layer]))
      .map(([part, toX, toY]) => {
        const { x, y, width, height } = findSkinFace(part, layer, side, slim);
        return { x, y, width, height, toX, toY };
      })
  );
}

export function frontViewPieces(slim: boolean): FrontViewPiece[] {
  return viewPieces(slim, 'front');
}

function inARow(faces: readonly SkinFace[]): FrontViewPiece[] {
  let toX = 0;
  return faces.map(({ x, y, width, height }) => {
    const piece = { x, y, width, height, toX, toY: 0 };
    toX += width;
    return piece;
  });
}

/**
 * The picture of some layers of a skin, cut to their size. Pieces with nothing on the front are
 * seen from the back, or as their painted faces side by side; null means the skin has nothing at all on those layers.
 */
export function partView(rgba: Uint8ClampedArray, sheetWidth: number, slim: boolean, layers: readonly LayerKey[]): PartView | null {
  const scale = sheetWidth / 64;
  const painted = (r: Pick<SkinFace, 'x' | 'y' | 'width' | 'height'>): boolean => {
    for (let y = r.y * scale; y < (r.y + r.height) * scale; y++)
      for (let x = r.x * scale; x < (r.x + r.width) * scale; x++) if (rgba[(y * sheetWidth + x) * 4 + 3]! > 0) return true;
    return false;
  };
  const faces = skinFaces(slim).filter((f) => layers.includes(LAYER_OF[f.part][f.layer]) && painted(f));
  if (faces.length === 0) return null;
  const front = viewPieces(slim, 'front', layers);
  const back = viewPieces(slim, 'back', layers);
  const pieces = front.some(painted) ? front : back.some(painted) ? back : inARow(faces);
  const left = Math.min(...pieces.map((p) => p.toX));
  const top = Math.min(...pieces.map((p) => p.toY));
  return {
    width: Math.max(...pieces.map((p) => p.toX + p.width)) - left,
    height: Math.max(...pieces.map((p) => p.toY + p.height)) - top,
    pieces: pieces.map((p) => ({ ...p, toX: p.toX - left, toY: p.toY - top })),
  };
}
