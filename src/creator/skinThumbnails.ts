/** Small front views of skins that have no preview picture, drawn when they scroll into view. */
import { detectArmModelFromRGBA } from '../skin/armModel';
import { FRONT_VIEW_SIZE, frontViewPieces } from '../skin/frontView';

/** Finished thumbnails by skin path, so searching doesn't draw them again. */
const drawn = new Map<string, HTMLCanvasElement>();

async function draw(path: string): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = path;
  await img.decode();
  const sheet = document.createElement('canvas');
  sheet.width = img.width;
  sheet.height = img.height;
  const from = sheet.getContext('2d', { willReadFrequently: true })!;
  from.drawImage(img, 0, 0);
  const slim = detectArmModelFromRGBA(from.getImageData(0, 0, img.width, img.height).data, img.width, img.height) === 'slim';
  const scale = img.width / 64;
  const out = document.createElement('canvas');
  out.width = FRONT_VIEW_SIZE.width * scale;
  out.height = FRONT_VIEW_SIZE.height * scale;
  const to = out.getContext('2d')!;
  for (const p of frontViewPieces(slim)) {
    const [x, y, w, h, toX, toY] = [p.x, p.y, p.width, p.height, p.toX, p.toY].map((v) => v * scale) as [number, number, number, number, number, number];
    to.drawImage(sheet, x, y, w, h, toX, toY, w, h);
  }
  return out;
}

export type SkinThumbnails = { watch: (button: HTMLElement, path: string) => void; clear: () => void };

/** Draws into each watched button once it is near the visible part of `scroller`. */
export function createSkinThumbnails(scroller: HTMLElement): SkinThumbnails {
  const paths = new WeakMap<Element, string>();
  const show = async (button: Element, path: string) => {
    try {
      const canvas = drawn.get(path) ?? (await draw(path));
      drawn.set(path, canvas);
      button.replaceChildren(canvas);
    } catch {
      button.classList.add('creator-skin-missing');
    }
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        const path = paths.get(target);
        if (!isIntersecting || !path) continue;
        observer.unobserve(target);
        void show(target, path);
      }
    },
    { root: scroller, rootMargin: '300px 0px' }
  );
  return {
    watch(button, path) {
      paths.set(button, path);
      observer.observe(button);
    },
    clear: () => observer.disconnect(),
  };
}
