/** A skin seen straight from the front, flat: which sheet pixels go where on a 16x32 picture. */
import { type BodyPart, type SkinLayerDepth, findSkinFace } from './faces';

export const FRONT_VIEW_SIZE = { width: 16, height: 32 };

export type FrontViewPiece = { x: number; y: number; width: number; height: number; toX: number; toY: number };

/** In drawing order: the body first, then the outer layer over it. */
export function frontViewPieces(slim: boolean): FrontViewPiece[] {
  // The character's right is on the left of the picture.
  const places: [BodyPart, number, number][] = [
    ['right leg', 4, 20],
    ['left leg', 8, 20],
    ['body', 4, 8],
    ['right arm', slim ? 1 : 0, 8],
    ['left arm', 12, 8],
    ['head', 4, 0],
  ];
  return (['base', 'outer'] as SkinLayerDepth[]).flatMap((layer) =>
    places.map(([part, toX, toY]) => {
      const { x, y, width, height } = findSkinFace(part, layer, 'front', slim);
      return { x, y, width, height, toX, toY };
    })
  );
}
