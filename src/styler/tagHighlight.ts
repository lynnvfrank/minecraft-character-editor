/**
 * How part tags are shown over a skin without hiding its colors: the part being looked at (the
 * one being painted, or the button under the mouse) keeps its colors and everything else fades
 * to pale gray. The 2D view draws it as colored grid lines instead (creator/skinTagEditing.ts).
 */
import { TAG_SIZE, tagIndex, type SkinTag, type SkinTagMap } from './skinTags';

export const EDGE_TOP = 1;
export const EDGE_RIGHT = 2;
export const EDGE_BOTTOM = 4;
export const EDGE_LEFT = 8;

const SIDES: readonly [number, number, number][] = [
  [EDGE_TOP, 0, -1],
  [EDGE_RIGHT, 1, 0],
  [EDGE_BOTTOM, 0, 1],
  [EDGE_LEFT, -1, 0],
];

/** The label of a skin pixel; -1 off the skin, which is no label, not even that of unmarked pixels (0). */
function labelAt(map: SkinTagMap, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= TAG_SIZE || y >= TAG_SIZE) return -1;
  return map.labels[y * TAG_SIZE + x]!;
}

/** Which sides of a focused skin pixel (x, y) face anything else; 0 for other pixels. */
export function tagEdges(map: SkinTagMap, x: number, y: number, focus: SkinTag): number {
  const focusLabel = tagIndex(focus);
  if (labelAt(map, x, y) !== focusLabel) return 0;
  let edges = 0;
  for (const [bit, dx, dy] of SIDES) if (labelAt(map, x + dx, y + dy) !== focusLabel) edges |= bit;
  return edges;
}

/**
 * Other parts fade to a pale, near-white gray: never darker (which looks like shadow), and pale
 * enough that even a black part being painted stands out against them.
 */
const FADE_COLOR = 0.1;
const FADE_GRAY = 0.3;
const FADE_WHITE = 0.6 * 255;
/** How strongly a suggested pixel takes the part's color. */
const SUGGEST_WASH = 0.45;

/**
 * The skin as shown while looking at one part, at working resolution `size` (a multiple of
 * 64): that part keeps its colors, everything else fades to pale gray. Returns a new buffer;
 * transparent texels stay transparent. With no focus the skin is returned unchanged. Skin pixels
 * in `suggested` (y * 64 + x) are washed with `suggestColor` (the part's color), so a proposed
 * addition to the part shows faintly.
 */
export function highlightTexels(
  data: Uint8ClampedArray,
  size: number,
  map: SkinTagMap,
  focus: SkinTag | null,
  suggested: ReadonlySet<number> = new Set(),
  suggestColor: readonly [number, number, number] = [63, 140, 255],
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  if (!focus) return out;
  const scale = size / TAG_SIZE;
  const focusLabel = tagIndex(focus);
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / scale) * TAG_SIZE;
    for (let x = 0; x < size; x++) {
      const pixel = row + Math.floor(x / scale);
      if (map.labels[pixel] === focusLabel) continue;
      const o = (y * size + x) * 4;
      if (out[o + 3] === 0) continue;
      const lum = 0.3 * out[o]! + 0.59 * out[o + 1]! + 0.11 * out[o + 2]!;
      const wash = suggested.has(pixel) ? SUGGEST_WASH : 0;
      for (let c = 0; c < 3; c++) {
        const faded = out[o + c]! * FADE_COLOR + lum * FADE_GRAY + FADE_WHITE;
        out[o + c] = Math.round(faded + (suggestColor[c]! - faded) * wash);
      }
    }
  }
  return out;
}

/** A closed outline: the corners of a shape's edge, in skin pixel coordinates. */
export type Outline = readonly (readonly [number, number])[];

/**
 * Trace the edge of every connected shape of the focused part (pixels touching side by side) as
 * closed loops, one per outer edge and one per hole. Each loop runs clockwise around its shape and
 * keeps only its corners, so it can be drawn as a single smooth line.
 */
export function traceOutlines(map: SkinTagMap, focus: SkinTag): Outline[] {
  const focusLabel = tagIndex(focus);
  return traceShapes((x, y) => labelAt(map, x, y) === focusLabel);
}

/** Outlines of a set of skin pixels (y * 64 + x), like `traceOutlines`. */
export function tracePixelOutlines(pixels: ReadonlySet<number>): Outline[] {
  return traceShapes((x, y) => x >= 0 && y >= 0 && x < TAG_SIZE && y < TAG_SIZE && pixels.has(y * TAG_SIZE + x));
}

function traceShapes(inside: (x: number, y: number) => boolean): Outline[] {
  const key = (x: number, y: number) => y * (TAG_SIZE + 1) + x;
  /** Unit edges with the part on their right, keyed by where they start. */
  const from = new Map<number, [number, number][]>();
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const k = key(x0, y0);
    const list = from.get(k);
    if (list) list.push([x1, y1]);
    else from.set(k, [[x1, y1]]);
  };
  for (let y = 0; y < TAG_SIZE; y++) {
    for (let x = 0; x < TAG_SIZE; x++) {
      if (!inside(x, y)) continue;
      if (!inside(x, y - 1)) add(x, y, x + 1, y);
      if (!inside(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!inside(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!inside(x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const outlines: Outline[] = [];
  for (const [startKey, starts] of from) {
    while (starts.length) {
      const sx = startKey % (TAG_SIZE + 1);
      const sy = Math.floor(startKey / (TAG_SIZE + 1));
      const points: [number, number][] = [[sx, sy]];
      let [px, py] = [sx, sy];
      let [nx, ny] = starts.pop()!;
      while (nx !== sx || ny !== sy) {
        const dx = nx - px;
        const dy = ny - py;
        points.push([nx, ny]);
        const options = from.get(key(nx, ny))!;
        // Where two shapes touch only at a corner, turn right to stay on this shape's edge.
        let pick = options.findIndex(([ox, oy]) => ox - nx === -dy && oy - ny === dx);
        if (pick < 0) pick = options.findIndex(([ox, oy]) => ox - nx === dx && oy - ny === dy);
        if (pick < 0) pick = 0;
        const [next] = options.splice(pick, 1);
        [px, py] = [nx, ny];
        [nx, ny] = next!;
      }
      outlines.push(cornersOnly(points));
    }
  }
  return outlines;
}

function cornersOnly(points: [number, number][]): Outline {
  const n = points.length;
  return points.filter((p, i) => {
    const a = points[(i + n - 1) % n]!;
    const b = points[(i + 1) % n]!;
    return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]);
  });
}
