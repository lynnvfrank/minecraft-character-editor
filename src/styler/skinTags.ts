/**
 * Skin tag maps: what each pixel of a 64x64 skin sheet is (skin, hair, eyes, outfit, ...).
 *
 * Where a pixel sits on the sheet already says where it is drawn (head, arm, back, outer layer),
 * so a tag map is just one label per pixel. It is detected from the skin, corrected by hand,
 * and saved beside the skin as a small JSON file that is easy to read and diff: 64 rows of
 * 64 characters, one letter per label.
 */
import {
  type SkinPixels,
  colorDistance,
  detectEyeAnchor,
  detectSkinRegions,
  getPixel,
  medianSkinColor,
  normalizeSkin,
} from './skinStyler';
import { detectBackLegHair } from './backLegHair';

export const TAG_SIZE = 64;

/** Parts the app knows; detection finds these. Their order fixes their label numbers. */
export const SKIN_TAGS = ['empty', 'skin', 'hair', 'eyes', 'brows', 'mouth', 'outfit', 'shoes', 'accessory', 'feature'] as const;
export type BuiltInTag = (typeof SKIN_TAGS)[number];
/** A built-in part, or one someone named (`custom:<name>`, e.g. `custom:Flowers`). */
export type SkinTag = string;

/** Parts most skins have: always listed, even with no pixels yet. */
export const CORE_TAGS: readonly SkinTag[] = ['skin', 'hair', 'eyes', 'mouth', 'outfit'];

const CUSTOM_PREFIX = 'custom:';

/** One letter per built-in label in the saved rows (named parts get letters as they're saved). */
export const TAG_CODES: Record<BuiltInTag, string> = {
  empty: '.',
  skin: 's',
  hair: 'h',
  eyes: 'e',
  brows: 'b',
  mouth: 'm',
  outfit: 'o',
  shoes: 'f',
  accessory: 'a',
  feature: 'x',
};

export const TAG_NAMES: Record<BuiltInTag, string> = {
  empty: 'Empty',
  skin: 'Skin',
  hair: 'Hair',
  eyes: 'Eyes',
  brows: 'Brows',
  mouth: 'Mouth',
  outfit: 'Outfit',
  shoes: 'Shoes',
  accessory: 'Accessory',
  feature: 'Other feature',
};

/** Call-out colors for the overlays. */
export const TAG_COLORS: Record<BuiltInTag, string> = {
  empty: '#00000000',
  skin: '#f5b38a',
  hair: '#ff4fa3',
  eyes: '#2f7bff',
  brows: '#8a4dff',
  mouth: '#ff3b30',
  outfit: '#2fbf71',
  shoes: '#ffb020',
  accessory: '#00c2d1',
  feature: '#ffe14a',
};

/** Colors for named parts, picked from the name so a part keeps its color. */
const CUSTOM_COLORS = ['#e05cff', '#ff8a3d', '#3dd6a0', '#5c8cff', '#ff5c7a', '#b6e03d', '#3dc2ff', '#ffcf3d', '#c78bff', '#ff9ec7'];

/** Every part that has a label number in this session: the built-ins first, then named parts. */
const tagList: SkinTag[] = [...SKIN_TAGS];
const tagNumbers = new Map<SkinTag, number>(tagList.map((t, i) => [t, i]));

export function isBuiltInTag(tag: SkinTag): tag is BuiltInTag {
  return (SKIN_TAGS as readonly string[]).includes(tag);
}

/** The tag for a part named by a person: a built-in when the name matches one, else a named part. */
export function tagForName(name: string): SkinTag | null {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!clean) return null;
  const builtIn = SKIN_TAGS.find((t) => t !== 'empty' && TAG_NAMES[t].toLowerCase() === clean.toLowerCase());
  return builtIn ?? `${CUSTOM_PREFIX}${clean}`;
}

export function isCustomTag(tag: SkinTag): boolean {
  return tag.startsWith(CUSTOM_PREFIX);
}

/** The label number for a part, giving a named part one the first time it's seen. */
export function tagIndex(tag: SkinTag): number {
  const known = tagNumbers.get(tag);
  if (known != null) return known;
  if (!isCustomTag(tag) || tagList.length >= 255) return 0;
  tagList.push(tag);
  tagNumbers.set(tag, tagList.length - 1);
  return tagList.length - 1;
}

export function tagOfIndex(index: number): SkinTag {
  return tagList[index] ?? 'empty';
}

export function tagName(tag: SkinTag): string {
  if (isBuiltInTag(tag)) return TAG_NAMES[tag];
  return isCustomTag(tag) ? tag.slice(CUSTOM_PREFIX.length) : tag;
}

export function tagColor(tag: SkinTag): string {
  if (isBuiltInTag(tag)) return TAG_COLORS[tag];
  let h = 0;
  for (const ch of tag) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  return CUSTOM_COLORS[Math.abs(h) % CUSTOM_COLORS.length]!;
}

export interface SkinTagMap {
  /** A label number (see `tagIndex`) for each pixel, row by row (y * 64 + x). */
  readonly labels: Uint8Array;
}

export function createTagMap(): SkinTagMap {
  return { labels: new Uint8Array(TAG_SIZE * TAG_SIZE) };
}

export function cloneTagMap(map: SkinTagMap): SkinTagMap {
  return { labels: new Uint8Array(map.labels) };
}

export function tagAt(map: SkinTagMap, x: number, y: number): SkinTag {
  return tagOfIndex(map.labels[y * TAG_SIZE + x]!);
}

export function setTag(map: SkinTagMap, x: number, y: number, tag: SkinTag): boolean {
  if (x < 0 || y < 0 || x >= TAG_SIZE || y >= TAG_SIZE) return false;
  const i = y * TAG_SIZE + x;
  const value = tagIndex(tag);
  if (map.labels[i] === value) return false;
  map.labels[i] = value;
  return true;
}

/** Pixels per part; parts with no pixels are left out. */
export function countTags(map: SkinTagMap): Map<SkinTag, number> {
  const byNumber = new Map<number, number>();
  for (const v of map.labels) byNumber.set(v, (byNumber.get(v) ?? 0) + 1);
  return new Map([...byNumber].map(([v, n]) => [tagOfIndex(v), n]));
}

/** Stable id for a skin's pixels (64x64 after normalizing), so saved tags can tell when the skin changed. */
export function skinFingerprint(skin: SkinPixels): string {
  const { image } = normalizeSkin(skin);
  let h = 0x811c9dc5;
  const d = image.data;
  for (let i = 0; i < d.length; i++) {
    h ^= d[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36).padStart(7, '0');
}

export interface SkinTagsFile {
  format: 'blockygotchi-skin-tags';
  version: 1;
  /** `skinFingerprint` of the skin these tags were made for. */
  fingerprint: string;
  /** True once someone corrected the detected tags by hand. */
  edited: boolean;
  /** True once someone looked over every part and marked the skin as checked. */
  checked?: boolean;
  /** What each letter in `rows` means: a built-in part, or `custom:<name>`. */
  legend: Record<string, SkinTag>;
  /** 64 rows of 64 letters, top row first. */
  rows: string[];
}

/** Letters for named parts in saved rows. */
const CUSTOM_CODES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789cdgijklnpqrtuvwyz';

export function serializeTags(map: SkinTagMap, fingerprint: string, edited: boolean, checked = false): SkinTagsFile {
  const codes = new Map<SkinTag, string>(SKIN_TAGS.map((t) => [t, TAG_CODES[t]]));
  const spare = [...CUSTOM_CODES].filter((c) => ![...codes.values()].includes(c));
  const codeFor = (tag: SkinTag) => {
    let code = codes.get(tag);
    if (code == null) {
      code = spare.shift() ?? TAG_CODES.empty;
      codes.set(tag, code);
    }
    return code;
  };
  const rows: string[] = [];
  for (let y = 0; y < TAG_SIZE; y++) {
    let row = '';
    for (let x = 0; x < TAG_SIZE; x++) row += codeFor(tagAt(map, x, y));
    rows.push(row);
  }
  const legend = Object.fromEntries([...codes].map(([t, c]) => [c, t])) as Record<string, SkinTag>;
  return { format: 'blockygotchi-skin-tags', version: 1, fingerprint, edited, ...(checked ? { checked } : {}), legend, rows };
}

/** Read a saved tags file; null if it isn't one. Unknown letters read as empty. */
export function parseTags(data: unknown): { map: SkinTagMap; fingerprint: string; edited: boolean; checked: boolean } | null {
  if (!data || typeof data !== 'object') return null;
  const file = data as Partial<SkinTagsFile>;
  if (file.format !== 'blockygotchi-skin-tags' || file.version !== 1 || typeof file.fingerprint !== 'string') return null;
  if (!Array.isArray(file.rows) || file.rows.length !== TAG_SIZE) return null;
  const legend = file.legend && typeof file.legend === 'object' ? file.legend : {};
  const byCode = new Map<string, number>();
  for (const [code, tag] of Object.entries(legend)) {
    if (typeof tag !== 'string') continue;
    const index = isBuiltInTag(tag) || isCustomTag(tag) ? tagIndex(tag) : -1;
    if (index >= 0) byCode.set(code, index);
  }
  const map = createTagMap();
  for (let y = 0; y < TAG_SIZE; y++) {
    const row = file.rows[y];
    if (typeof row !== 'string' || row.length !== TAG_SIZE) return null;
    for (let x = 0; x < TAG_SIZE; x++) map.labels[y * TAG_SIZE + x] = byCode.get(row[x]!) ?? 0;
  }
  return { map, fingerprint: file.fingerprint, edited: file.edited === true, checked: file.checked === true };
}

/** A box on the sheet: [x0, y0, x1, y1), end exclusive. */
type Rect = readonly [number, number, number, number];

/** Front of the face on the base and hat layers. */
const FACE_FRONTS: readonly Rect[] = [
  [8, 8, 16, 16],
  [40, 8, 48, 16],
];

/** Each leg's four sides and its sole, base and outer layer, for finding shoes. */
const LEGS: readonly { sides: Rect; sole: Rect }[] = [
  { sides: [0, 20, 16, 32], sole: [8, 16, 12, 20] },
  { sides: [0, 36, 16, 48], sole: [8, 32, 12, 36] },
  { sides: [16, 52, 32, 64], sole: [24, 48, 28, 52] },
  { sides: [0, 52, 16, 64], sole: [8, 48, 12, 52] },
];

/** A shoe is at least this different from the rest of the leg. */
const SHOE_CONTRAST = 40;
/** A row above the sole counts as boot when this share of it matches the shoe. */
const BOOT_ROW_SHARE = 0.75;
const BOOT_COLOR_MATCH = 30;
/** Face pixels this far from the skin color are drawn features (eyes, brows, mouth). */
const FACE_FEATURE_CONTRAST = 24;

export interface DetectTagsOptions {
  /** Hair detection tolerance, as in the Me tab. */
  tolerance?: number;
  includeBodyHair?: boolean;
  hairAdd?: Iterable<number> | null;
  hairRemove?: Iterable<number> | null;
}

/**
 * First guess at a skin's tags, from the same detectors the Me tab styles with, plus
 * placement: face pixels unlike the skin are eyes (eye row and the two above), brows above
 * them or mouth below; hair on the back of the body carries on down the back of the legs;
 * outfit at the bottom of a leg that differs from the rest is shoes.
 */
export function detectSkinTags(skin: SkinPixels, options: DetectTagsOptions = {}): SkinTagMap {
  const { image } = normalizeSkin(skin);
  const regions = detectSkinRegions(image, {
    tolerance: options.tolerance ?? 42,
    includeBodyHair: options.includeBodyHair ?? true,
    hairAdd: options.hairAdd,
    hairRemove: options.hairRemove,
  });
  const map = createTagMap();
  for (let y = 0; y < TAG_SIZE; y++)
    for (let x = 0; x < TAG_SIZE; x++) {
      if (!opaque(image, x, y)) continue;
      const k = y * TAG_SIZE + x;
      const tag: SkinTag = regions.hair.has(k)
        ? 'hair'
        : regions.accessory.has(k)
          ? 'accessory'
          : regions.skin.has(k)
            ? 'skin'
            : regions.outfit.has(k)
              ? 'outfit'
              : 'feature';
      setTag(map, x, y, tag);
    }

  const skinColor = medianSkinColor(image, regions.hair);
  const eyeRow = detectEyeAnchor(image, skinColor);
  for (const [x0, y0, x1, y1] of FACE_FRONTS)
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        if (!opaque(image, x, y) || regions.hair.has(y * TAG_SIZE + x)) continue;
        if (colorDistance(getPixel(image, x, y), skinColor) < FACE_FEATURE_CONTRAST) continue;
        setTag(map, x, y, y > eyeRow ? 'mouth' : y >= eyeRow - 2 ? 'eyes' : 'brows');
      }

  const tagOfKey = (k: number) => tagAt(map, k % TAG_SIZE, Math.floor(k / TAG_SIZE));
  const legHair = detectBackLegHair(
    image,
    (k) => tagOfKey(k) === 'hair',
    (k) => tagOfKey(k) === 'outfit' || tagOfKey(k) === 'feature',
  );
  for (const k of legHair) setTag(map, k % TAG_SIZE, Math.floor(k / TAG_SIZE), 'hair');

  for (const leg of LEGS) tagShoes(image, map, leg);
  return map;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function medianColor(image: SkinPixels, pixels: readonly [number, number][]): [number, number, number] {
  const channel = (c: number) => median(pixels.map(([x, y]) => getPixel(image, x, y)[c]!));
  return [channel(0), channel(1), channel(2)];
}

function outfitPixels(map: SkinTagMap, [x0, y0, x1, y1]: Rect): [number, number][] {
  const out: [number, number][] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (tagAt(map, x, y) === 'outfit') out.push([x, y]);
  return out;
}

function tagShoes(image: SkinPixels, map: SkinTagMap, leg: { sides: Rect; sole: Rect }): void {
  const [x0, y0, x1, y1] = leg.sides;
  const shoe = [...outfitPixels(map, [x0, y1 - 2, x1, y1]), ...outfitPixels(map, leg.sole)];
  if (!shoe.length) return;
  const shoeColor = medianColor(image, shoe);
  let top = y1 - 2;
  for (let y = y1 - 3; y >= y0; y--) {
    const row = outfitPixels(map, [x0, y, x1, y + 1]);
    const matching = row.filter(([x, yy]) => colorDistance(getPixel(image, x, yy), shoeColor) <= BOOT_COLOR_MATCH);
    if (matching.length < (x1 - x0) * BOOT_ROW_SHARE) break;
    top = y;
  }
  // The same color all the way up the leg is trousers or tights, not shoes.
  if (top === y0) return;
  const rest: [number, number][] = [];
  for (let y = y0; y < top; y++) for (let x = x0; x < x1; x++) if (opaque(image, x, y)) rest.push([x, y]);
  if (rest.length && colorDistance(medianColor(image, rest), shoeColor) < SHOE_CONTRAST) return;
  for (const [x, y] of [...outfitPixels(map, [x0, top, x1, y1]), ...outfitPixels(map, leg.sole)]) {
    if (colorDistance(getPixel(image, x, y), shoeColor) <= BOOT_COLOR_MATCH) setTag(map, x, y, 'shoes');
  }
}

function opaque(image: SkinPixels, x: number, y: number): boolean {
  return getPixel(image, x, y)[3] >= 48;
}
