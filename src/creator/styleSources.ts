/**
 * Skins that hair, eyes or skin can be taken from: loaded once, read exactly as the creator
 * reads a skin (so saved parts are found by fingerprint), with their part tags.
 */
import { RESOLUTION_MULTIPLIER, SKIN_SIZE, WORK_SIZE } from '../skin/coordinates';
import { skinFaceAt } from '../skin/faces';
import { skinToneOf, stylePartOf, type StylePart, type TaggedSkin } from '../styler/mixParts';
import { detectSkinTags, skinFingerprint, type DetectTagsOptions, type SkinTagMap } from '../styler/skinTags';
import { fetchLibraryTagStatus, loadSkinTags, onSkinTagsSaved, type LibraryTagStatus } from './skinTagStore';

/** Sample the working canvas down to a 64x64 skin (top-left pixel of each block). */
export function toSkinSize(work: Uint8ClampedArray): ImageData {
  const out = new ImageData(SKIN_SIZE, SKIN_SIZE);
  for (let y = 0; y < SKIN_SIZE; y++) {
    for (let x = 0; x < SKIN_SIZE; x++) {
      const src = (y * RESOLUTION_MULTIPLIER * WORK_SIZE + x * RESOLUTION_MULTIPLIER) * 4;
      out.data.set(work.subarray(src, src + 4), (y * SKIN_SIZE + x) * 4);
    }
  }
  return out;
}

const sources = new Map<string, TaggedSkin | null>();
const loading = new Map<string, Promise<TaggedSkin | null>>();
/** Tags the user made or saved, by fingerprint: these beat detection. */
const knownTags = new Map<string, SkinTagMap>();
const changeListeners = new Set<() => void>();
let libraryStatus: Promise<LibraryTagStatus> | null = null;

/** Notified when a skin's tags change, so what was taken from it can be redrawn. */
export function onStyleSourcesChanged(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/** Use these tags for a skin from now on (e.g. parts being painted but not saved yet). */
export function rememberSkinTags(fingerprint: string, tags: SkinTagMap): void {
  knownTags.set(fingerprint, { labels: tags.labels.slice() });
}

onSkinTagsSaved((fingerprint, tags) => {
  rememberSkinTags(fingerprint, tags);
  let changed = false;
  for (const [path, source] of sources) {
    if (!source || skinFingerprint(source.pixels) !== fingerprint) continue;
    sources.set(path, { pixels: source.pixels, tags: knownTags.get(fingerprint)! });
    changed = true;
  }
  if (changed) changeListeners.forEach((fn) => fn());
});

/** What each pixel of a skin is: the user's own tags when known, else detected. */
export function tagsForSkin(skin: ImageData, options: DetectTagsOptions): SkinTagMap {
  return knownTags.get(skinFingerprint(skin)) ?? detectSkinTags(skin, { ...options, includeBodyHair: true });
}

function loadImage(path: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = path.startsWith('data:') || path.startsWith('/') ? path : `/${path}`;
  });
}

async function readSource(path: string): Promise<TaggedSkin | null> {
  const img = await loadImage(path);
  if (!img || !img.width || !img.height) return null;
  const canvas = document.createElement('canvas');
  canvas.width = WORK_SIZE;
  canvas.height = WORK_SIZE;
  const c2d = canvas.getContext('2d', { willReadFrequently: true });
  if (!c2d) return null;
  c2d.imageSmoothingEnabled = false;
  const height = img.height < img.width ? (WORK_SIZE * img.height) / img.width : WORK_SIZE;
  c2d.drawImage(img, 0, 0, img.width, img.height, 0, 0, WORK_SIZE, height);
  const pixels = toSkinSize(c2d.getImageData(0, 0, WORK_SIZE, WORK_SIZE).data);
  const fingerprint = skinFingerprint(pixels);
  if (!knownTags.has(fingerprint)) {
    // Only ask for a tags file that exists: most of the library has none.
    const status = await (libraryStatus ??= fetchLibraryTagStatus());
    const saved = await loadSkinTags(fingerprint, status[path] ? path : null);
    if (saved && !saved.stale) rememberSkinTags(fingerprint, saved.map);
  }
  return { pixels, tags: tagsForSkin(pixels, {}) };
}

/** Load a skin to take parts from; null when it can't be read. */
export function ensureStyleSource(path: string): Promise<TaggedSkin | null> {
  if (sources.has(path)) return Promise.resolve(sources.get(path)!);
  let pending = loading.get(path);
  if (!pending) {
    pending = readSource(path).then((source) => {
      sources.set(path, source);
      loading.delete(path);
      return source;
    });
    loading.set(path, pending);
  }
  return pending;
}

/** A skin that has already loaded, or null. */
export function getStyleSource(path: string | null): TaggedSkin | null {
  return (path && sources.get(path)) || null;
}

/** Front of the head and shoulders on the sheet: base x and y, size, and the row it's drawn at. */
const HEAD_FRONT = { x: 8, y: 8, outerX: 40, outerY: 8, w: 8, h: 8, at: 0 };
const SHOULDERS = { x: 20, y: 20, outerX: 20, outerY: 36, w: 8, h: 5, at: 8 };
const PLAIN_HEAD = [205, 205, 210, 110] as const;
const PLAIN_FACE = [226, 196, 172, 255] as const;

export function cutoutSize(part: StylePart): { width: number; height: number } {
  return { width: 8, height: part === 'eyes' ? 8 : 13 };
}

/** One part of a skin on its own, from the front: hair on a faint head, eyes on a plain face. */
export function drawCutout(canvas: HTMLCanvasElement, skin: TaggedSkin, part: StylePart): void {
  const { width, height } = cutoutSize(part);
  canvas.width = width;
  canvas.height = height;
  const c2d = canvas.getContext('2d');
  if (!c2d) return;
  const tone = part === 'skin' ? skinToneOf(skin) : null;
  const plain = part === 'hair' ? PLAIN_HEAD : tone ? ([...tone, 255] as const) : PLAIN_FACE;
  const css = (c: ArrayLike<number>) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c[3]! / 255})`;
  c2d.fillStyle = css(plain);
  c2d.fillRect(0, 0, width, height);
  for (const r of part === 'eyes' ? [HEAD_FRONT] : [HEAD_FRONT, SHOULDERS]) {
    for (const [left, top] of [[r.x, r.y], [r.outerX, r.outerY]] as const) {
      for (let y = 0; y < r.h; y++) {
        for (let x = 0; x < r.w; x++) {
          const k = (top + y) * SKIN_SIZE + left + x;
          const face = skinFaceAt(left + x, top + y);
          if (!face || stylePartOf(skin.tags.labels[k]!, face, k) !== part) continue;
          c2d.fillStyle = css(skin.pixels.data.subarray(k * 4, k * 4 + 4));
          c2d.fillRect(x, r.at + y, 1, 1);
        }
      }
    }
  }
}
