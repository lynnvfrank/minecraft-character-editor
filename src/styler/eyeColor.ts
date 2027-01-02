/**
 * Eye color: recolor only the iris. Whites, lashes, brows and the mouth keep their colors.
 */
import { detectEyeAnchor, getPixel, medianSkinColor, recolorHair, rgbToHsv, type RGB, type SkinPixels } from './skinStyler';

/** Iris colors have at least this much color; whites and greys have less. */
const MIN_SATURATION = 0.12;
/** Darker than this is lash or outline. */
const MIN_VALUE = 0.1;
/** Grey eyes: brighter than a lash, darker than the white of the eye. */
const GREY_VALUES = [0.15, 0.8] as const;
/** This far around the color wheel from the skin can't be eye shadow or blush. */
const HUE_APART = 0.08;
/** Tinted lashes are darker than this share of the iris's brightness; a shaded iris isn't. */
const LASH_DARKNESS = 0.5;
/** The two middle columns of the face, on the head and (32 to the right) the hat. */
const NOSE_COLUMNS = new Set([11, 12]);

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 1;
  return Math.min(d, 1 - d);
}

/** Leaves out a top row much darker than the rows under it: tinted lashes, not iris. */
function withoutLashes(image: SkinPixels, iris: number[]): number[] {
  const rowOf = (k: number) => Math.floor(k / 64);
  const brightest = (keys: number[]) => Math.max(...keys.map((k) => Math.max(...getPixel(image, k % 64, rowOf(k)).slice(0, 3))));
  const top = Math.min(...iris.map(rowOf));
  const lashes = iris.filter((k) => rowOf(k) === top);
  const below = iris.filter((k) => rowOf(k) !== top);
  if (!below.length || brightest(lashes) >= brightest(below) * LASH_DARKNESS) return iris;
  return withoutLashes(image, below);
}

/**
 * The iris among the pixels drawn as eyes (keys are y * 64 + x). When some are clearly not a skin
 * color, only those count, so eye shadow keeps its color; brown eyes have none, so all count.
 * Grey eyes have no colored pixels, so their mid greys count. Solid black or white eyes have none.
 */
export function irisPixels(image: SkinPixels, eyes: Iterable<number>): Set<number> {
  const skinColor = medianSkinColor(image, new Set());
  const row = detectEyeAnchor(image, skinColor);
  const [skinHue] = rgbToHsv(skinColor[0] / 255, skinColor[1] / 255, skinColor[2] / 255);
  const colored: number[] = [];
  const unlikeSkin: number[] = [];
  const grey: number[] = [];
  for (const k of eyes) {
    const y = Math.floor(k / 64);
    if (y < row - 2 || y > row + 1) continue;
    const [r, g, b, a] = getPixel(image, k % 64, y);
    if (a < 48) continue;
    const [hue, saturation, value] = rgbToHsv(r / 255, g / 255, b / 255);
    if (saturation < MIN_SATURATION) {
      if (value >= GREY_VALUES[0] && value <= GREY_VALUES[1]) grey.push(k);
      continue;
    }
    if (value < MIN_VALUE) continue;
    colored.push(k);
    if (hueDistance(hue, skinHue) > HUE_APART) unlikeSkin.push(k);
  }
  const iris = unlikeSkin.length ? unlikeSkin : colored.length ? colored : grey;
  // The bridge of the nose sits between the eyes; it only counts when nothing else does.
  const besideNose = iris.filter((k) => !NOSE_COLUMNS.has(k % 64 % 32));
  return new Set(withoutLashes(image, besideNose.length ? besideNose : iris));
}

/** The skin with its iris in `color`, keeping the shading; unchanged when no iris is found. */
export function recolorEyes(image: SkinPixels, color: RGB, eyes: Iterable<number>): { image: SkinPixels; iris: Set<number> } {
  const iris = irisPixels(image, eyes);
  if (!iris.size) return { image, iris };
  const result = recolorHair(image, color, {
    hairMask: iris,
    colorReferenceMask: iris,
    colorizeNeutrals: true,
    neutralSaturationFloor: 0.7,
  });
  return { image: result.image, iris };
}
