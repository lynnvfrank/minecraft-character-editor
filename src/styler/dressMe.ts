/**
 * Dressing: a character is a Me (skin, hair and eyes, each taken from a skin) wearing pieces
 * (a top, a bottom, shoes and accessories, each taken from a skin). Every source skin has part
 * tags (skinTags.ts), so a piece is exactly the pixels tagged as that piece.
 *
 * For each pixel the drawn face wins, then hair, then what is worn; whatever is left on the body
 * itself is Me's bare skin, with plain underwear where no top or bottom is worn.
 */
import { detectArmModelFromRGBA, type ArmModel } from '../skin/armModel';
import { skinFaceAt, skinFaces, type SkinFace } from '../skin/faces';
import { fitArms, skinToneOf, stylePartOf, type StylePart, type TaggedSkin } from './mixParts';
import { createTagMap, isCustomTag, tagIndex, tagOfIndex } from './skinTags';
import type { RGB } from './skinStyler';

export const GARMENT_SLOTS = ['top', 'bottom', 'shoes', 'accessory'] as const;
/** What can be worn. A top is the outfit on the head, body and arms; a bottom the outfit on the legs. */
export type GarmentSlot = (typeof GARMENT_SLOTS)[number];

export type MeSources = Record<StylePart, TaggedSkin | null>;
export type WornSources = Partial<Record<GarmentSlot, TaggedSkin | null>>;

export interface DressOptions {
  /** Arm width of the result; when left out, that of Me's skin. */
  arms?: ArmModel | null;
  /** Skin tone for a Me with no skin to take it from. */
  tone?: RGB | null;
}

const SIZE = 64;
const EMPTY = tagIndex('empty');
const SKIN = tagIndex('skin');
const HAIR = tagIndex('hair');
const OUTFIT = tagIndex('outfit');
const SHOES = tagIndex('shoes');
const ACCESSORY = tagIndex('accessory');
const FEATURE = tagIndex('feature');
const DEFAULT_TONE: RGB = [198, 141, 113];
const UNDERWEAR: RGB = [244, 241, 236];
const UNDERWEAR_EDGE: RGB = [221, 216, 208];
/** Rows of the body the undershirt covers, and the rows below it that belong to the shorts. */
const UNDERSHIRT_ROWS = [1, 5] as const;
const SHORTS_BODY_ROWS = [10, 11] as const;
const SHORTS_LEG_ROWS = [0, 2] as const;

const isLeg = (face: SkinFace) => face.part === 'right leg' || face.part === 'left leg';

/** Which slot a pixel is worn in; null when it isn't something worn. */
export function garmentSlotOf(label: number, face: SkinFace, k: number): GarmentSlot | null {
  if (label === SHOES) return 'shoes';
  if (label === OUTFIT) return isLeg(face) ? 'bottom' : 'top';
  if (label === ACCESSORY || isCustomTag(tagOfIndex(label))) return 'accessory';
  // An unnamed feature off the face (a tail, a patch) is carried like an accessory.
  if (label === FEATURE && stylePartOf(label, face, k) === null) return 'accessory';
  return null;
}

/** How many pixels of a slot a skin has, to leave out skins that have none to offer. */
export function countGarment(skin: TaggedSkin, slot: GarmentSlot): number {
  let n = 0;
  for (let k = 0; k < SIZE * SIZE; k++) {
    const face = skinFaceAt(k % SIZE, Math.floor(k / SIZE));
    if (face && skin.pixels.data[k * 4 + 3]! >= 48 && garmentSlotOf(skin.tags.labels[k]!, face, k) === slot) n++;
  }
  return n;
}

/**
 * A skin as it would look without its own hair below the head: each pixel its hair covers
 * becomes what sits beside it in the same row (the dress carries on under the hair), or what is
 * above or below when the hair fills the row. Hair on the head is left alone.
 */
export function withoutBodyHair(skin: TaggedSkin, slim = false): TaggedSkin {
  const data = new Uint8ClampedArray(skin.pixels.data);
  const labels = new Uint8Array(skin.tags.labels);
  const source = skin.tags.labels;
  const copy = (from: number, to: number) => {
    data.set(skin.pixels.data.subarray(from * 4, from * 4 + 4), to * 4);
    labels[to] = source[from]!;
  };
  for (const face of skinFaces(slim)) {
    if (face.part === 'head') continue;
    for (let y = face.y; y < face.y + face.height; y++) {
      for (let x = face.x; x < face.x + face.width; x++) {
        const k = y * SIZE + x;
        if (source[k] !== HAIR) continue;
        const beside = nearestUncovered(source, face, x, y, 1, 0) ?? nearestUncovered(source, face, x, y, 0, 1);
        if (beside != null) copy(beside, k);
        else {
          data.fill(0, k * 4, k * 4 + 4);
          labels[k] = EMPTY;
        }
      }
    }
  }
  return { pixels: { width: SIZE, height: SIZE, data }, tags: { labels } };
}

/** The closest pixel that isn't hair along one line through (x, y), inside the face. */
function nearestUncovered(labels: Uint8Array, face: SkinFace, x: number, y: number, dx: number, dy: number): number | null {
  const reach = Math.max(face.width, face.height);
  for (let step = 1; step < reach; step++) {
    for (const sign of [-1, 1]) {
      const nx = x + dx * step * sign;
      const ny = y + dy * step * sign;
      if (nx < face.x || ny < face.y || nx >= face.x + face.width || ny >= face.y + face.height) continue;
      const k = ny * SIZE + nx;
      if (labels[k] !== HAIR) return k;
    }
  }
  return null;
}

/** Plain underwear on the base layer: an undershirt (top) and shorts (bottom). Null elsewhere. */
function underwearAt(face: SkinFace, x: number, y: number): { slot: 'top' | 'bottom'; color: RGB } | null {
  if (face.layer !== 'base' || face.side === 'top' || face.side === 'bottom') return null;
  const row = y - face.y;
  if (face.part === 'body') {
    if (row >= UNDERSHIRT_ROWS[0] && row <= UNDERSHIRT_ROWS[1]) {
      return { slot: 'top', color: row === UNDERSHIRT_ROWS[1] ? UNDERWEAR_EDGE : UNDERWEAR };
    }
    const strap = (face.side === 'front' || face.side === 'back') && row === 0 && (x - face.x === 1 || x - face.x === face.width - 2);
    if (strap) return { slot: 'top', color: UNDERWEAR };
    if (row >= SHORTS_BODY_ROWS[0] && row <= SHORTS_BODY_ROWS[1]) return { slot: 'bottom', color: UNDERWEAR };
    return null;
  }
  if (isLeg(face) && row >= SHORTS_LEG_ROWS[0] && row <= SHORTS_LEG_ROWS[1]) {
    return { slot: 'bottom', color: row === SHORTS_LEG_ROWS[1] ? UNDERWEAR_EDGE : UNDERWEAR };
  }
  return null;
}

/** For each outer-layer pixel, the base-layer pixel right under it; -1 elsewhere. */
function baseUnderOuter(slim: boolean): Int32Array {
  const under = new Int32Array(SIZE * SIZE).fill(-1);
  const faces = skinFaces(slim);
  for (const outer of faces) {
    if (outer.layer !== 'outer') continue;
    const base = faces.find((f) => f.layer === 'base' && f.part === outer.part && f.side === outer.side)!;
    for (let y = 0; y < outer.height; y++)
      for (let x = 0; x < outer.width; x++) under[(outer.y + y) * SIZE + outer.x + x] = (base.y + y) * SIZE + base.x + x;
  }
  return under;
}

/**
 * Some skins paint bare skin on the outer layer over something drawn underneath (socks under a
 * bare leg). What is hidden that way was never seen on the skin, so it isn't worn.
 */
function withoutHiddenPieces(skin: TaggedSkin, under: Int32Array): TaggedSkin {
  const labels = new Uint8Array(skin.tags.labels);
  for (let k = 0; k < SIZE * SIZE; k++) {
    const base = under[k]!;
    if (base >= 0 && skin.tags.labels[k] === SKIN && skin.pixels.data[k * 4 + 3]! >= 128) labels[base] = SKIN;
  }
  return { pixels: skin.pixels, tags: { labels } };
}

function median(values: number[]): number {
  return values.sort((a, b) => a - b)[values.length >> 1]!;
}

/** The usual skin color on each face of a skin, so filled-in skin keeps that face's shading. */
function faceTones(skin: TaggedSkin | null, slim: boolean): Map<SkinFace, RGB> {
  const tones = new Map<SkinFace, RGB>();
  if (!skin) return tones;
  for (const face of skinFaces(slim)) {
    if (face.layer !== 'base') continue;
    const channels: [number[], number[], number[]] = [[], [], []];
    for (let y = face.y; y < face.y + face.height; y++) {
      for (let x = face.x; x < face.x + face.width; x++) {
        const k = y * SIZE + x;
        if (skin.tags.labels[k] !== SKIN || skin.pixels.data[k * 4 + 3]! < 128) continue;
        for (const c of [0, 1, 2] as const) channels[c].push(skin.pixels.data[k * 4 + c]!);
      }
    }
    if (channels[0].length >= 4) tones.set(face, [median(channels[0]), median(channels[1]), median(channels[2])]);
  }
  return tones;
}

/** Me wearing the given pieces, and the tags of the result. */
export function dressMe(me: MeSources, worn: WornSources = {}, options: DressOptions = {}): TaggedSkin {
  const arms: ArmModel = options.arms
    ?? (me.skin ? detectArmModelFromRGBA(me.skin.pixels.data, SIZE) : null)
    ?? 'classic';
  const slim = arms === 'slim';
  const fit = (skin: TaggedSkin | null | undefined) => (skin ? fitArms(skin, arms) : null);
  const sources: MeSources = { hair: fit(me.hair), eyes: fit(me.eyes), skin: fit(me.skin) };
  const under = baseUnderOuter(slim);
  const garments = new Map<TaggedSkin, TaggedSkin>();
  const pieces = Object.fromEntries(GARMENT_SLOTS.map((slot) => {
    const raw = worn[slot];
    if (!raw) return [slot, null];
    if (!garments.has(raw)) garments.set(raw, withoutHiddenPieces(withoutBodyHair(fit(raw)!, slim), under));
    return [slot, garments.get(raw)!];
  })) as Record<GarmentSlot, TaggedSkin | null>;

  const tone = (sources.skin && skinToneOf(sources.skin)) ?? options.tone ?? DEFAULT_TONE;
  const tones = faceTones(sources.skin, slim);
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  const tags = createTagMap();

  for (let k = 0; k < SIZE * SIZE; k++) {
    const x = k % SIZE;
    const y = Math.floor(k / SIZE);
    const face = skinFaceAt(x, y, slim);
    if (!face) continue;
    const take = (from: TaggedSkin) => {
      data.set(from.pixels.data.subarray(k * 4, k * 4 + 4), k * 4);
      tags.labels[k] = from.tags.labels[k]!;
    };
    const paint = (color: RGB, label: number) => {
      data.set([color[0], color[1], color[2], 255], k * 4);
      tags.labels[k] = label;
    };
    const has = (part: StylePart) => {
      const from = sources[part];
      return from != null && from.pixels.data[k * 4 + 3]! > 0 && stylePartOf(from.tags.labels[k]!, face, k) === part;
    };
    const hairAt = (at: number) => {
      const from = sources.hair;
      return from != null && at >= 0 && from.pixels.data[at * 4 + 3]! > 0 && from.tags.labels[at] === HAIR;
    };
    // Hair drawn on the body itself would be hidden by a jacket or sleeve over it: the hair stays on top.
    const overHair = face.layer === 'outer' && hairAt(under[k]!);
    const wears = (slot: GarmentSlot) => {
      const from = pieces[slot];
      if (overHair && !(slot === 'accessory' && face.part === 'head')) return false;
      return from != null && from.pixels.data[k * 4 + 3]! > 0 && garmentSlotOf(from.tags.labels[k]!, face, k) === slot;
    };
    const underwear = underwearAt(face, x, y);

    if (has('eyes')) take(sources.eyes!);
    // Clips, bows and hats sit in the hair; a bag or a scarf goes under it.
    else if (face.part === 'head' && wears('accessory')) take(pieces.accessory!);
    else if (has('hair')) take(sources.hair!);
    else if (wears('accessory')) take(pieces.accessory!);
    else if (wears('shoes')) take(pieces.shoes!);
    else if (wears('top')) take(pieces.top!);
    else if (wears('bottom')) take(pieces.bottom!);
    else if (face.layer === 'outer') continue;
    else if (underwear && !pieces[underwear.slot]) paint(underwear.color, OUTFIT);
    else if (has('skin')) take(sources.skin!);
    else paint(tones.get(face) ?? tone, SKIN);
  }
  return { pixels: { width: SIZE, height: SIZE, data }, tags };
}
