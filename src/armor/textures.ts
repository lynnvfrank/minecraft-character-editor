/**
 * Armor textures as the game builds them: trims are grayscale patterns recolored through a
 * palette (the "paletted permutations" atlas source), banner patterns on a shield are white
 * masks multiplied by a dye color. Everything is cached per combination.
 */
import * as THREE from 'three';
import { ARMOR_BASE_URL, DYE_COLORS, getShownArmorLook, type DyeId } from './catalog';
import { texturePath } from './looks';

const images = new Map<string, Promise<HTMLImageElement>>();
const textures = new Map<string, Promise<THREE.Texture>>();

function loadImage(path: string): Promise<HTMLImageElement> {
  let p = images.get(path);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Armor texture missing: ${path}`));
      img.src = ARMOR_BASE_URL + path;
    });
    images.set(path, p);
  }
  return p;
}

function pixels(img: HTMLImageElement): ImageData {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, img.width, img.height);
}

function pixelTexture(source: HTMLImageElement | HTMLCanvasElement): THREE.Texture {
  const tex = source instanceof HTMLCanvasElement ? new THREE.CanvasTexture(source) : new THREE.Texture(source);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

function cached(key: string, make: () => Promise<THREE.Texture>): Promise<THREE.Texture> {
  let p = textures.get(key);
  if (!p) {
    p = make();
    textures.set(key, p);
    p.catch(() => textures.delete(key));
  }
  return p;
}

/** A texture file from public/armor as it is, in the armor style being shown. */
export function armorTexture(file: string): Promise<THREE.Texture> {
  const path = texturePath(getShownArmorLook(), file);
  return cached(path, async () => pixelTexture(await loadImage(path)));
}

function canvasFrom(data: ImageData): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = data.width;
  c.height = data.height;
  c.getContext('2d')!.putImageData(data, 0, 0);
  return c;
}

/**
 * Recolor a grayscale image the way the game does: each pixel matching the n-th color of the key
 * palette takes the n-th color of `palette`; other pixels stay as they are.
 */
export function applyPalette(image: ImageData, key: ImageData, palette: ImageData): ImageData {
  const lookup = new Map<number, number>();
  for (let i = 0; i < key.width && i < palette.width; i++) {
    const o = i * 4;
    lookup.set((key.data[o]! << 16) | (key.data[o + 1]! << 8) | key.data[o + 2]!, o);
  }
  const out = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
  const d = out.data;
  for (let p = 0; p < d.length; p += 4) {
    if (d[p + 3] === 0) continue;
    const o = lookup.get((d[p]! << 16) | (d[p + 1]! << 8) | d[p + 2]!);
    if (o === undefined) continue;
    d[p] = palette.data[o]!;
    d[p + 1] = palette.data[o + 1]!;
    d[p + 2] = palette.data[o + 2]!;
  }
  return out;
}

/** Trim pattern texture (`leggings`: the leggings layer) in the colors of `palette`. */
export function trimTexture(asset: string, leggings: boolean, palette: string): Promise<THREE.Texture> {
  const path = texturePath(getShownArmorLook(), `trims/entity/${leggings ? 'humanoid_leggings' : 'humanoid'}/${asset}.png`);
  return cached(`${path}@${palette}`, async () => {
    const [img, key, pal] = await Promise.all([loadImage(path), loadImage('trims/palettes/key.png'), loadImage(`trims/palettes/${palette}.png`)]);
    return pixelTexture(canvasFrom(applyPalette(pixels(img), pixels(key), pixels(pal))));
  });
}

/** Multiply a white mask by a color and draw it over `out` (alpha blended). */
export function blendTinted(out: ImageData, mask: ImageData, hex: string): void {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const d = out.data;
  const m = mask.data;
  for (let p = 0; p < d.length && p < m.length; p += 4) {
    const a = m[p + 3]! / 255;
    if (a === 0) continue;
    const sr = (m[p]! * r) / 255;
    const sg = (m[p + 1]! * g) / 255;
    const sb = (m[p + 2]! * b) / 255;
    d[p] = sr * a + d[p]! * (1 - a);
    d[p + 1] = sg * a + d[p + 1]! * (1 - a);
    d[p + 2] = sb * a + d[p + 2]! * (1 - a);
    d[p + 3] = Math.max(d[p + 3]!, m[p + 3]!);
  }
}

/** Shield texture: plain wood, or a banner (base color plus an optional pattern) on the shield. */
export function shieldTexture(base: DyeId | null, pattern: string | null, patternColor: DyeId): Promise<THREE.Texture> {
  if (!base) return armorTexture('shield/shield_base_nopattern.png');
  return cached(`shield:${base}:${pattern ?? ''}:${patternColor}`, async () => {
    const [shield, baseMask, patternMask] = await Promise.all([
      loadImage('shield/shield_base.png'),
      loadImage('shield/base.png'),
      pattern ? loadImage(`shield/${pattern}.png`) : Promise.resolve(null),
    ]);
    const out = pixels(shield);
    blendTinted(out, pixels(baseMask), DYE_COLORS[base]);
    if (patternMask) blendTinted(out, pixels(patternMask), DYE_COLORS[patternColor]);
    return pixelTexture(canvasFrom(out));
  });
}

/** White where `texture` is opaque: lets the enchantment glint shine only on the armor itself. */
export function opacityMask(texture: THREE.Texture): THREE.Texture {
  const src = texture.image as HTMLImageElement | HTMLCanvasElement;
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height);
  for (let p = 0; p < data.data.length; p += 4) {
    const v = data.data[p + 3]! > 25 ? 255 : 0;
    data.data[p] = data.data[p + 1] = data.data[p + 2] = v;
    data.data[p + 3] = 255;
  }
  g.putImageData(data, 0, 0);
  const mask = pixelTexture(c);
  mask.colorSpace = THREE.NoColorSpace;
  return mask;
}

let glint: Promise<THREE.Texture> | null = null;

/** The shared, scrolling enchantment glint (see updateGlint). */
export function glintTexture(): Promise<THREE.Texture> {
  glint ??= loadImage('misc/enchanted_glint_armor.png').then((img) => {
    const tex = pixelTexture(img);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.repeat.set(0.16, 0.16);
    tex.rotation = THREE.MathUtils.degToRad(10);
    return tex;
  });
  return glint;
}

/** Scroll the glint like the game (default glint speed). */
export function updateGlint(nowMs: number): void {
  void glint?.then((tex) => {
    const l = nowMs * 4;
    tex.offset.set(-((l % 110000) / 110000), (l % 30000) / 30000);
  });
}
