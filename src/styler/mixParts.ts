/**
 * Mix and match: put one skin's hair, another's eyes and another's skin on an outfit, using each
 * skin's part tags (skinTags.ts). The outfit's own version of a swapped part is taken off first,
 * so its hair or face never shows through.
 */
import { detectArmModelFromRGBA } from '../skin/armModel';
import { convertArmLayout } from '../skin/armConvert';
import { skinFaceAt, type SkinFace } from '../skin/faces';
import { createTagMap, tagIndex, type SkinTagMap } from './skinTags';
import type { RGB, SkinPixels, SkinRegions } from './skinStyler';

export const STYLE_PARTS = ['hair', 'eyes', 'skin'] as const;
/** What can come from another skin. "Eyes" is the whole drawn face: eyes, brows and mouth. */
export type StylePart = (typeof STYLE_PARTS)[number];

/** A 64x64 skin and what each of its pixels is. */
export interface TaggedSkin {
  pixels: SkinPixels;
  tags: SkinTagMap;
}

export type StyleSources = Partial<Record<StylePart, TaggedSkin | null>>;

const EMPTY = tagIndex('empty');
const SKIN = tagIndex('skin');
const HAIR = tagIndex('hair');
const FEATURE = tagIndex('feature');
const FACE_DRAWING = new Set([tagIndex('eyes'), tagIndex('brows'), tagIndex('mouth')]);

/** The top rows of the face are forehead: flowers and clips there belong to the hair, not the eyes. */
const FOREHEAD_ROWS = 2;

/** Which swappable part a pixel belongs to; null for the outfit (and anything else worn). */
export function stylePartOf(label: number, face: SkinFace, k: number): StylePart | null {
  if (label === HAIR) return 'hair';
  if (label === SKIN) return 'skin';
  const onFace = face.part === 'head' && face.side === 'front' && Math.floor(k / 64) >= face.y + FOREHEAD_ROWS;
  if (onFace && (FACE_DRAWING.has(label) || label === FEATURE)) return 'eyes';
  return null;
}

/** How many pixels of a part a skin has, to leave out skins that have none to offer. */
export function countStylePart(skin: TaggedSkin, part: StylePart): number {
  let n = 0;
  for (let k = 0; k < 64 * 64; k++) {
    const face = skinFaceAt(k % 64, Math.floor(k / 64));
    if (face && alpha(skin, k) >= 48 && stylePartOf(skin.tags.labels[k]!, face, k) === part) n++;
  }
  return n;
}

/** The skin's arms laid out like `slim` arms or classic ones, tags included. */
function fitArms(skin: TaggedSkin, to: 'slim' | 'classic'): TaggedSkin {
  const from = detectArmModelFromRGBA(skin.pixels.data, 64);
  if (!from || from === to) return skin;
  return {
    pixels: { width: 64, height: 64, data: convertArmLayout(skin.pixels.data, from, to) },
    tags: { labels: convertArmLayout(skin.tags.labels, from, to, { stride: 1 }) },
  };
}

function alpha(skin: TaggedSkin, k: number): number {
  return skin.pixels.data[k * 4 + 3]!;
}

function median(values: number[]): number {
  return values.sort((a, b) => a - b)[values.length >> 1]!;
}

/** The usual color of a skin's bare skin, or null when it shows none. */
export function skinToneOf(skin: TaggedSkin): RGB | null {
  const channels: [number[], number[], number[]] = [[], [], []];
  for (let k = 0; k < 64 * 64; k++) {
    if (skin.tags.labels[k] !== SKIN || alpha(skin, k) < 128) continue;
    for (const c of [0, 1, 2] as const) channels[c].push(skin.pixels.data[k * 4 + c]!);
  }
  if (!channels[0].length) return null;
  return [median(channels[0]), median(channels[1]), median(channels[2])];
}

const luminance = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * The outfit with the given parts swapped in, and the tags of the result. For each pixel, the
 * drawn face wins, then hair, then the outfit; whatever is left on the body itself is bare skin.
 */
export function mixParts(outfit: TaggedSkin, styles: StyleSources): TaggedSkin {
  if (!STYLE_PARTS.some((p) => styles[p])) return outfit;
  const arms = detectArmModelFromRGBA(outfit.pixels.data, 64) ?? 'classic';
  const sources = Object.fromEntries(STYLE_PARTS.map((p) => [p, styles[p] ? fitArms(styles[p]!, arms) : outfit])) as Record<StylePart, TaggedSkin>;
  const data = new Uint8ClampedArray(outfit.pixels.data);
  const tags = createTagMap();

  const tone = skinToneOf(sources.skin) ?? skinToneOf(outfit) ?? [198, 141, 113];
  const outfitTone = skinToneOf(outfit);
  const outfitLight = outfitTone ? luminance(...outfitTone) : 0;

  for (let k = 0; k < 64 * 64; k++) {
    const face = skinFaceAt(k % 64, Math.floor(k / 64), arms === 'slim');
    if (!face) continue;
    const take = (from: TaggedSkin) => {
      data.set(from.pixels.data.subarray(k * 4, k * 4 + 4), k * 4);
      tags.labels[k] = from.tags.labels[k]!;
    };
    const has = (part: StylePart) => alpha(sources[part], k) > 0 && stylePartOf(sources[part].tags.labels[k]!, face, k) === part;
    const own = outfit.tags.labels[k]!;
    if (has('eyes')) take(sources.eyes);
    else if (has('hair')) take(sources.hair);
    else if (own !== EMPTY && alpha(outfit, k) > 0 && stylePartOf(own, face, k) === null) take(outfit);
    else if (has('skin')) take(sources.skin);
    else if (face.layer === 'outer') data.fill(0, k * 4, k * 4 + 4);
    else {
      // Bare skin the source doesn't show: its usual tone, shaded like the skin that was here.
      const i = k * 4;
      const d = outfit.pixels.data;
      const shade = own === SKIN && outfitLight > 0
        ? Math.min(1.4, Math.max(0.6, luminance(d[i]!, d[i + 1]!, d[i + 2]!) / outfitLight))
        : 1;
      data.set([tone[0] * shade, tone[1] * shade, tone[2] * shade, 255], i);
      tags.labels[k] = SKIN;
    }
  }
  return { pixels: { width: 64, height: 64, data }, tags };
}

/** The styler's masks read straight from tags, in place of its own detection. */
export function regionsFromTags(skin: TaggedSkin): SkinRegions {
  const regions: SkinRegions = { hair: new Set(), headHair: new Set(), skin: new Set(), accessory: new Set(), outfit: new Set() };
  const accessory = tagIndex('accessory');
  for (let k = 0; k < 64 * 64; k++) {
    if (alpha(skin, k) < 48) continue;
    const label = skin.tags.labels[k]!;
    if (label === EMPTY || label === FEATURE || FACE_DRAWING.has(label)) continue;
    if (label === HAIR) {
      regions.hair.add(k);
      if (k < 16 * 64) regions.headHair.add(k);
    } else if (label === SKIN) regions.skin.add(k);
    else if (label === accessory) regions.accessory.add(k);
    else regions.outfit.add(k);
  }
  return regions;
}

/** Keys of the pixels tagged as eyes on the front of the head. */
export function eyeKeys(tags: SkinTagMap): number[] {
  const eyes = tagIndex('eyes');
  const out: number[] = [];
  for (let k = 0; k < 16 * 64; k++) if (tags.labels[k] === eyes) out.push(k);
  return out;
}
