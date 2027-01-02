/** Small flat views of skins and of pieces of them, drawn when they scroll into view. */
import { detectArmModelFromRGBA } from '../skin/armModel';
import { FRONT_VIEW_SIZE, type PartView, frontViewPieces, partView } from '../skin/frontView';
import type { LayerKey } from '../skin/layout';

/** Finished thumbnails, so searching doesn't draw them again; null where a skin lacks the piece. */
const drawn = new Map<string, HTMLCanvasElement | null>();

const keyOf = (path: string, layers?: readonly LayerKey[]): string => `${layers?.join('+') ?? ''}|${path}`;

/** True once a piece has been looked at and found to have nothing painted on it. */
export function isKnownEmptyPiece(path: string, layers: readonly LayerKey[]): boolean {
  return drawn.get(keyOf(path, layers)) === null;
}

async function draw(path: string, layers?: readonly LayerKey[]): Promise<HTMLCanvasElement | null> {
  const img = new Image();
  img.src = path;
  await img.decode();
  const sheet = document.createElement('canvas');
  sheet.width = img.width;
  sheet.height = img.height;
  const from = sheet.getContext('2d', { willReadFrequently: true })!;
  from.drawImage(img, 0, 0);
  const { data } = from.getImageData(0, 0, img.width, img.height);
  const slim = detectArmModelFromRGBA(data, img.width, img.height) === 'slim';
  const view: PartView | null = layers
    ? partView(data, img.width, slim, layers)
    : { ...FRONT_VIEW_SIZE, pieces: frontViewPieces(slim) };
  if (!view) return null;
  const scale = img.width / 64;
  const out = document.createElement('canvas');
  out.width = view.width * scale;
  out.height = view.height * scale;
  const to = out.getContext('2d')!;
  for (const p of view.pieces) {
    const [x, y, w, h, toX, toY] = [p.x, p.y, p.width, p.height, p.toX, p.toY].map((v) => v * scale) as [number, number, number, number, number, number];
    to.drawImage(sheet, x, y, w, h, toX, toY, w, h);
  }
  return out;
}

type Watched = { path: string; layers?: readonly LayerKey[]; onEmpty?: () => void };
export type SkinThumbnails = { watch: (button: HTMLElement, skin: Watched) => void; clear: () => void };

/** Draws into each watched button once it is near the visible part of `scroller`. */
export function createSkinThumbnails(scroller: HTMLElement): SkinThumbnails {
  const watched = new WeakMap<Element, Watched>();
  const show = async (button: Element, { path, layers, onEmpty }: Watched) => {
    const key = keyOf(path, layers);
    try {
      const known = drawn.get(key);
      const canvas = known === undefined ? await draw(path, layers) : known;
      drawn.set(key, canvas);
      if (canvas) button.replaceChildren(canvas);
      else onEmpty?.();
    } catch {
      button.classList.add('creator-skin-missing');
    }
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        const skin = watched.get(target);
        if (!isIntersecting || !skin) continue;
        observer.unobserve(target);
        void show(target, skin);
      }
    },
    { root: scroller, rootMargin: '300px 0px' }
  );
  return {
    watch(button, skin) {
      watched.set(button, skin);
      observer.observe(button);
    },
    clear: () => observer.disconnect(),
  };
}
