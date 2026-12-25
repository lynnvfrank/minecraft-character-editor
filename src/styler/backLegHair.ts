/**
 * Hair long enough to reach the legs. On the model, hair that runs down the back of the body
 * carries on down the back of the legs, and only there: the front and sides of the legs show
 * the outfit. Each leg's back sits right under one half of the back of the body. The back of
 * the body is drawn from the character's left to right, so its first half sits over the left
 * leg and its second half over the right leg.
 */
import { findSkinFace, type SkinFace, type SkinLayerDepth } from '../skin/faces';
import { colorDistance, getPixel, type RGB, type SkinPixels } from './skinStyler';

/** A leg pixel this close to a hair color on the back of the body is the same hair. */
const HAIR_COLOR_MATCH = 30;
/** A row where this share of the front of the leg is hair-colored is trousers, not hair. */
const TROUSERS_ROW_SHARE = 0.5;
const LAYERS: readonly SkinLayerDepth[] = ['base', 'outer'];
const LEGS = ['right leg', 'left leg'] as const;

function opaque(image: SkinPixels, x: number, y: number): boolean {
  return getPixel(image, x, y)[3] >= 48;
}

function rgb(image: SkinPixels, x: number, y: number): RGB {
  const [r, g, b] = getPixel(image, x, y);
  return [r, g, b];
}

function matchesHair(color: RGB, hairColors: readonly RGB[]): boolean {
  return hairColors.some((hair) => colorDistance(color, hair) <= HAIR_COLOR_MATCH);
}

/** The color the front of the leg shows at one spot: the outer layer if drawn, else the base. */
function shownColor(image: SkinPixels, base: SkinFace, outer: SkinFace, column: number, row: number): RGB | null {
  if (opaque(image, outer.x + column, outer.y + row)) return rgb(image, outer.x + column, outer.y + row);
  if (opaque(image, base.x + column, base.y + row)) return rgb(image, base.x + column, base.y + row);
  return null;
}

/**
 * Sheet keys (y * 64 + x) on the back of the legs that continue the hair on the back of the
 * body. `isHair` says which pixels are hair already; `canBeHair` which leg pixels may become hair.
 */
export function detectBackLegHair(
  image: SkinPixels,
  isHair: (key: number) => boolean,
  canBeHair: (key: number) => boolean,
): Set<number> {
  const found = new Set<number>();
  const bodyBacks = LAYERS.map((layer) => findSkinFace('body', layer, 'back'));
  const hairColors: RGB[] = [];
  for (const back of bodyBacks)
    for (let y = back.y; y < back.y + back.height; y++)
      for (let x = back.x; x < back.x + back.width; x++) if (isHair(y * 64 + x)) hairColors.push(rgb(image, x, y));
  if (!hairColors.length) return found;

  for (const leg of LEGS) {
    const backs = LAYERS.map((layer) => findSkinFace(leg, layer, 'back'));
    const [frontBase, frontOuter] = LAYERS.map((layer) => findSkinFace(leg, layer, 'front'));
    const width = backs[0]!.width;
    const height = backs[0]!.height;
    const bodyOffset = leg === 'left leg' ? 0 : bodyBacks[0]!.width / 2;
    const hairAt = (layer: number, column: number, row: number) => {
      const face = backs[layer]!;
      return found.has((face.y + row) * 64 + face.x + column);
    };
    /** Hair in the bottom two rows of the back of the body, right above this leg column. */
    const bodyHairAbove = (column: number) =>
      bodyBacks.some((back) => {
        for (let y = back.y + back.height - 2; y < back.y + back.height; y++)
          for (let dx = -1; dx <= 1; dx++) {
            const bodyColumn = bodyOffset + column + dx;
            if (bodyColumn < 0 || bodyColumn >= back.width) continue;
            if (isHair(y * 64 + back.x + bodyColumn)) return true;
          }
        return false;
      });

    for (let row = 0; row < height; row++) {
      let frontShown = 0;
      let frontHairColored = 0;
      for (let column = 0; column < frontBase!.width; column++) {
        const color = shownColor(image, frontBase!, frontOuter!, column, row);
        if (!color) continue;
        frontShown++;
        if (matchesHair(color, hairColors)) frontHairColored++;
      }
      if (frontShown && frontHairColored >= frontShown * TROUSERS_ROW_SHARE) break;

      let grew = true;
      let rowHasHair = false;
      while (grew) {
        grew = false;
        for (let layer = 0; layer < backs.length; layer++) {
          const face = backs[layer]!;
          for (let column = 0; column < width; column++) {
            const x = face.x + column;
            const y = face.y + row;
            const key = y * 64 + x;
            if (found.has(key) || !opaque(image, x, y) || !canBeHair(key)) continue;
            if (!matchesHair(rgb(image, x, y), hairColors)) continue;
            const joined =
              (row === 0 && bodyHairAbove(column)) ||
              [-1, 0, 1].some((dx) => row > 0 && column + dx >= 0 && column + dx < width && LAYERS.some((_, other) => hairAt(other, column + dx, row - 1))) ||
              hairAt(1 - layer, column, row) ||
              (column > 0 && hairAt(layer, column - 1, row)) ||
              (column < width - 1 && hairAt(layer, column + 1, row));
            if (!joined) continue;
            found.add(key);
            grew = true;
            rowHasHair = true;
          }
        }
      }
      if (!rowHasHair) break;
    }
  }
  return found;
}
