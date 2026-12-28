/**
 * Part autocomplete: from the pixels someone painted as a part, suggest the touching pixels that
 * look like more of it (the same colors, or lighter and darker shades of them, as artists add
 * highlights and shadows). More varied samples widen what counts as similar.
 */
import { type RGBA, type SkinPixels, colorDistance } from './skinStyler';
import { TAG_SIZE, tagIndex, type SkinTag, type SkinTagMap } from './skinTags';
import { surfaceNeighbors } from './skinSurface';

/**
 * How generous the matching is. Tuned against the 76 wardrobe skins with hair down the back
 * (detection's back hair hidden, then suggested from one pixel on the back of the head): these
 * defaults recover about two thirds of it and cut wrong pixels by over two thirds versus no
 * own-part rule. Skins whose hair and clothes share colors still leak; it's only a suggestion.
 */
export interface SuggestTuning {
  /** Closest a color must be to a sample with only one or two samples. */
  baseTolerance: number;
  /** Never reach further than this, however varied the samples are. */
  maxTolerance: number;
  /** A shade may be this much darker or lighter than the sample it matches. */
  shadeRatio: number;
  /** A shade matches within this share of the tolerance. */
  shadeShare: number;
  /** A pixel the part can't reach starts a new patch within this share of the tolerance. */
  jumpShare: number;
  /** Each step may change color by at most this much (stops at edges, like hair against clothes); 0 = no limit. */
  stepLimit: number;
  /**
   * A pixel already in another part only moves when it is this many times closer to a sample than
   * to that part's typical color (so real skin stays skin, while missed hair marked as skin moves).
   */
  ownPartMargin: number;
}

export const DEFAULT_TUNING: SuggestTuning = {
  baseTolerance: 24,
  maxTolerance: 60,
  shadeRatio: 1.9,
  shadeShare: 0.75,
  jumpShare: 0.6,
  stepLimit: 0, // a limit cut leaks a little more, but also cut off strong shadows
  ownPartMargin: 1,
};
/** Most pixels one suggestion adds. */
const MAX_SUGGESTED = 1500;

function luminance(c: RGBA): number {
  return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
}

/** How far apart two colors are once the lighter or darker one is brought to the other's brightness. */
function shadeDistance(a: RGBA, b: RGBA, shadeRatio: number): number {
  const la = luminance(a);
  const lb = luminance(b);
  if (la < 12 || lb < 12) return Infinity;
  const ratio = la / lb;
  if (ratio > shadeRatio || ratio < 1 / shadeRatio) return Infinity;
  const scaled: RGBA = [
    Math.min(255, b[0] * ratio),
    Math.min(255, b[1] * ratio),
    Math.min(255, b[2] * ratio),
    b[3],
  ];
  return colorDistance(a, scaled);
}

/** How close counts as similar: wider when the samples already span a range of colors. */
export function suggestTolerance(samples: readonly RGBA[], tuning: SuggestTuning = DEFAULT_TUNING): number {
  let spread = 0;
  for (const s of samples) {
    let nearest = Infinity;
    for (const t of samples) if (t !== s) nearest = Math.min(nearest, colorDistance(s, t));
    if (Number.isFinite(nearest)) spread = Math.max(spread, nearest);
  }
  return Math.min(tuning.maxTolerance, tuning.baseTolerance + spread * 0.5);
}

function pixelAt(skin: SkinPixels, index: number): RGBA {
  const o = index * 4;
  return [skin.data[o]!, skin.data[o + 1]!, skin.data[o + 2]!, skin.data[o + 3]!];
}

/**
 * Pixels (y * 64 + x) to add to `tag`: reached from the `seeds` through touching pixels, opaque,
 * not already the part, not in `blocked` (pixels someone deliberately painted as something else),
 * and similar to a seed's color or a shade of it. Growth follows the model, not the sheet: hair
 * runs from the back of the head down the back, over the shoulders onto the arms, and across each
 * box's folded edges (see skinSurface). A close match on a part it can't reach starts a new patch.
 */
export function suggestSimilarPixels(
  skin: SkinPixels,
  map: SkinTagMap,
  tag: SkinTag,
  seeds: Iterable<number>,
  blocked: ReadonlySet<number> = new Set(),
  slim = false,
  tuning: SuggestTuning = DEFAULT_TUNING,
): number[] {
  if (skin.width !== TAG_SIZE || skin.height !== TAG_SIZE) return [];
  const label = tagIndex(tag);
  const start = [...seeds].filter((i) => map.labels[i] === label && skin.data[i * 4 + 3]! > 0);
  if (!start.length) return [];
  const unique = new Map<string, RGBA>();
  for (const i of start) {
    const c = pixelAt(skin, i);
    unique.set(c.join(','), c);
  }
  const samples = [...unique.values()];
  const tolerance = suggestTolerance(samples, tuning);
  const similar = (c: RGBA) => samples.some((s) =>
    colorDistance(c, s) <= tolerance || shadeDistance(c, s, tuning.shadeRatio) <= tolerance * tuning.shadeShare);

  const typicalColors = new Map<number, RGBA | null>();
  /** The median color of a part's pixels. */
  const typicalColor = (own: number): RGBA | null => {
    if (typicalColors.has(own)) return typicalColors.get(own)!;
    const channels: number[][] = [[], [], []];
    for (let i = 0; i < map.labels.length; i++) {
      if (map.labels[i] !== own || skin.data[i * 4 + 3] === 0) continue;
      for (let c = 0; c < 3; c++) channels[c]!.push(skin.data[i * 4 + c]!);
    }
    const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;
    const color: RGBA | null = channels[0]!.length ? [median(channels[0]!), median(channels[1]!), median(channels[2]!), 255] : null;
    typicalColors.set(own, color);
    return color;
  };
  const seen = new Uint8Array(TAG_SIZE * TAG_SIZE);
  const queue = [...start];
  for (const i of start) seen[i] = 1;
  const added: number[] = [];
  const touching = surfaceNeighbors(slim);
  const close = (c: RGBA) => samples.some((s) => colorDistance(c, s) <= tolerance * tuning.jumpShare);
  const jump = () => {
    for (let n = 0; n < seen.length; n++) {
      if (seen[n] || skin.data[n * 4 + 3] === 0 || map.labels[n] === label || blocked.has(n)) continue;
      if (!close(pixelAt(skin, n))) continue;
      seen[n] = 1;
      added.push(n);
      queue.push(n);
      return true;
    }
    return false;
  };
  while ((queue.length || jump()) && added.length < MAX_SUGGESTED) {
    const i = queue.shift()!;
    for (const n of touching[i]!) {
      if (seen[n]) continue;
      seen[n] = 1;
      if (skin.data[n * 4 + 3] === 0) continue;
      if (map.labels[n] === label) {
        queue.push(n);
        continue;
      }
      if (blocked.has(n)) continue;
      const color = pixelAt(skin, n);
      if (!similar(color)) continue;
      const own = map.labels[n]!;
      if (own !== 0 && tuning.ownPartMargin > 0) {
        const typical = typicalColor(own);
        const toSample = Math.min(...samples.map((s) => colorDistance(color, s)));
        if (typical && toSample * tuning.ownPartMargin >= colorDistance(color, typical)) continue;
      }
      if (tuning.stepLimit && colorDistance(color, pixelAt(skin, i)) > tuning.stepLimit) continue;
      added.push(n);
      queue.push(n);
    }
  }
  return added;
}

/**
 * Pixels (y * 64 + x) to add to `tag` because they are exactly the color of one of the `seeds`,
 * anywhere on the skin and on both layers. For skins where hair and clothes have similar colors,
 * which `suggestSimilarPixels` can't tell apart.
 */
export function suggestExactPixels(
  skin: SkinPixels,
  map: SkinTagMap,
  tag: SkinTag,
  seeds: Iterable<number>,
  blocked: ReadonlySet<number> = new Set(),
): number[] {
  if (skin.width !== TAG_SIZE || skin.height !== TAG_SIZE) return [];
  const label = tagIndex(tag);
  const visible = (i: number) => skin.data[i * 4 + 3]! > 0;
  const colorKey = (i: number) => (skin.data[i * 4]! << 16) | (skin.data[i * 4 + 1]! << 8) | skin.data[i * 4 + 2]!;
  const colors = new Set([...seeds].filter((i) => map.labels[i] === label && visible(i)).map(colorKey));
  const added: number[] = [];
  for (let i = 0; i < map.labels.length; i++) {
    if (map.labels[i] !== label && visible(i) && !blocked.has(i) && colors.has(colorKey(i))) added.push(i);
  }
  return added;
}
