/**
 * Translates between this app's skin tags and the marks Daily Dress saves.
 *
 * Both label the same 64x64 sheet. Daily Dress has fewer labels and saves only the pixels
 * that differ from its own automatic guess, as `{ "x,y": category }`.
 */
import { type SkinTag, type SkinTagMap, TAG_SIZE, cloneTagMap, setTag, tagAt } from './skinTags';

export type DailyDressCategory = 'hair' | 'skin' | 'outfit' | 'accessory' | 'eyes' | 'ignore';
export type DailyDressCorrections = Record<string, DailyDressCategory>;

/**
 * One letter per pixel in Daily Dress's automatic guess; `.` is a see-through pixel. Its guess can
 * put a pixel in two categories (`?`), which only an explicit correction settles.
 */
const AUTO_CODES: Record<string, DailyDressCategory | 'several'> = {
  h: 'hair',
  s: 'skin',
  o: 'outfit',
  a: 'accessory',
  e: 'eyes',
  x: 'ignore',
  '?': 'several',
};

const CATEGORY_OF_TAG: Partial<Record<SkinTag, DailyDressCategory>> = {
  skin: 'skin',
  hair: 'hair',
  eyes: 'eyes',
  outfit: 'outfit',
  shoes: 'outfit',
  accessory: 'accessory',
};

/**
 * Pixels as a browser canvas returns them, which rounds the color of partly see-through pixels.
 * Tags are fingerprinted from canvas pixels, so pixels read straight from a PNG need this first.
 */
export function asCanvasPixels(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  for (let i = 0; i < out.length; i += 4) {
    const alpha = out[i + 3]!;
    for (let c = i; c < i + 3; c++) out[c] = alpha ? Math.round((Math.round((out[c]! * alpha) / 255) * 255) / alpha) : 0;
  }
  return out;
}

/** Parts Daily Dress has no label for (brows, mouth, named parts) are left un-recolored there. */
export function categoryForTag(tag: SkinTag): DailyDressCategory | null {
  return tag === 'empty' ? null : (CATEGORY_OF_TAG[tag] ?? 'ignore');
}

/** The corrections that turn Daily Dress's automatic guess into these tags. */
export function correctionsFromTags(map: SkinTagMap, autoRows: readonly string[]): DailyDressCorrections {
  const corrections: DailyDressCorrections = {};
  for (let y = 0; y < TAG_SIZE; y++)
    for (let x = 0; x < TAG_SIZE; x++) {
      const auto = AUTO_CODES[autoRows[y]?.[x] ?? '.'];
      const category = categoryForTag(tagAt(map, x, y));
      if (auto && category && auto !== category) corrections[`${x},${y}`] = category;
    }
  return corrections;
}

/** Tags with Daily Dress's corrections applied; finer labels that already agree (shoes, brows) stay. */
export function applyDailyDressCorrections(map: SkinTagMap, corrections: DailyDressCorrections): SkinTagMap {
  const out = cloneTagMap(map);
  for (const [key, category] of Object.entries(corrections)) {
    const [x, y] = key.split(',').map(Number) as [number, number];
    const current = tagAt(out, x, y);
    if (current === 'empty' || categoryForTag(current) === category) continue;
    setTag(out, x, y, category === 'ignore' ? 'feature' : category);
  }
  return out;
}
