/**
 * The choices on the right of the Me and Wardrobe tabs: one tile per skin, each drawn as Me with
 * that skin's hair, eyes, skin or clothes. Point at a tile to try it on, click to keep it.
 *
 * Only skins whose parts were marked by hand are offered unless asked otherwise: on the rest the
 * parts are a guess.
 */
import { detectArmModelFromRGBA } from '../skin/armModel';
import type { SkinEntry } from '../domain';
import { skinFaceAt } from '../skin/faces';
import { garmentSlotOf } from '../styler/dressMe';
import type { TaggedSkin } from '../styler/mixParts';
import { createEl } from './dom';
import type { DisposableScope } from './lifecycle';
import { getOutfitSkins, onOutfitSkinsChanged } from './skinGallery';
import { fetchLibraryTagStatus, onSkinTagsSaved, type LibraryTagStatus } from './skinTagStore';

/**
 * How much of Me a tile shows: the face, head and shoulders, head to toe, or close on what is
 * offered (the clothes from the neck down, the top, the bottom, the shoes, or the accessory
 * wherever it sits).
 */
export type TileShape = 'face' | 'bust' | 'body' | 'outfit' | 'top' | 'bottom' | 'shoes' | 'accessory';

type Crop = { x: number; y: number; width: number; height: number };

/** The part of the 16x32 front view each shape shows. */
const TILE_CROP: Record<TileShape, Crop> = {
  face: { x: 4, y: 0, width: 8, height: 8 },
  bust: { x: 0, y: 0, width: 16, height: 14 },
  body: { x: 0, y: 0, width: 16, height: 32 },
  outfit: { x: 0, y: 8, width: 16, height: 24 },
  top: { x: 0, y: 7, width: 16, height: 14 },
  bottom: { x: 2, y: 17, width: 12, height: 15 },
  shoes: { x: 3, y: 24, width: 10, height: 8 },
  accessory: { x: 0, y: 0, width: 16, height: 14 },
};

/** Source x and y on the base layer, then on the outer layer, size, and where it is drawn. */
type FrontPiece = readonly [number, number, number, number, number, number, number, number];

function frontPieces(arm: number): readonly FrontPiece[] {
  return [
    [4, 20, 4, 36, 4, 12, 4, 20],
    [20, 52, 4, 52, 4, 12, 8, 20],
    [20, 20, 20, 36, 8, 12, 4, 8],
    [44, 20, 44, 36, arm, 12, 4 - arm, 8],
    [36, 52, 52, 52, arm, 12, 12, 8],
    [8, 8, 40, 8, 8, 8, 4, 0],
  ];
}

const ACCESSORY_MARGIN = 2;
const ACCESSORY_MIN = 8;

/** A square around the accessories seen from the front; null when none show there. */
function accessoryCrop(skin: TaggedSkin, pieces: readonly FrontPiece[]): Crop | null {
  let x0 = 16, y0 = 32, x1 = -1, y1 = -1;
  for (const [bx, by, ox, oy, w, h, dx, dy] of pieces) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const worn = [[bx, by], [ox, oy]].some(([sx, sy]) => {
          const k = (sy! + y) * 64 + sx! + x;
          const face = skinFaceAt(sx! + x, sy! + y);
          return face != null && skin.pixels.data[k * 4 + 3]! >= 48 && garmentSlotOf(skin.tags.labels[k]!, face, k) === 'accessory';
        });
        if (!worn) continue;
        x0 = Math.min(x0, dx + x);
        x1 = Math.max(x1, dx + x);
        y0 = Math.min(y0, dy + y);
        y1 = Math.max(y1, dy + y);
      }
    }
  }
  if (x1 < 0) return null;
  const side = Math.min(16, Math.max(ACCESSORY_MIN, x1 - x0 + 1 + ACCESSORY_MARGIN * 2, y1 - y0 + 1 + ACCESSORY_MARGIN * 2));
  const clamp = (centre: number, limit: number) => Math.max(0, Math.min(limit - side, Math.round(centre - side / 2)));
  return { x: clamp((x0 + x1 + 1) / 2, 16), y: clamp((y0 + y1 + 1) / 2, 32), width: side, height: side };
}

/** A 64x64 skin seen from the front, both layers, cropped to the shape. */
export function drawSkinFront(canvas: HTMLCanvasElement, skin: TaggedSkin, shape: TileShape): void {
  const arm = detectArmModelFromRGBA(skin.pixels.data, 64) === 'slim' ? 3 : 4;
  const pieces = frontPieces(arm);
  const crop = (shape === 'accessory' ? accessoryCrop(skin, pieces) : null) ?? TILE_CROP[shape];
  const { width, height } = crop;
  canvas.width = width;
  canvas.height = height;
  const c2d = canvas.getContext('2d');
  if (!c2d) return;
  const sheet = document.createElement('canvas');
  sheet.width = 64;
  sheet.height = 64;
  const image = new ImageData(64, 64);
  image.data.set(skin.pixels.data);
  sheet.getContext('2d')?.putImageData(image, 0, 0);
  c2d.imageSmoothingEnabled = false;
  c2d.clearRect(0, 0, width, height);
  for (const [bx, by, ox, oy, w, h, dx, dy] of pieces) {
    c2d.drawImage(sheet, bx, by, w, h, dx - crop.x, dy - crop.y, w, h);
    c2d.drawImage(sheet, ox, oy, w, h, dx - crop.x, dy - crop.y, w, h);
  }
}

const UNMARKED_KEY = 'blockygotchi.showUnmarkedSkins.v1';
let showUnmarked = false;
try {
  showUnmarked = localStorage.getItem(UNMARKED_KEY) === 'true';
} catch {
  // storage blocked: only marked skins are offered
}
let markedStatus: LibraryTagStatus | null = null;
let markedLoading: Promise<void> | null = null;
const skinListListeners = new Set<() => void>();

function loadMarkedStatus(): Promise<void> {
  return (markedLoading ??= fetchLibraryTagStatus().then((status) => {
    markedStatus = status;
    skinListListeners.forEach((fn) => fn());
  }));
}

onSkinTagsSaved(() => {
  markedLoading = null;
  void loadMarkedStatus();
});

/**
 * Skins to offer. Until it is known which are marked (or when that can't be told, as in a build
 * without the dev server) every skin is offered.
 */
export function pickableSkins(): SkinEntry[] {
  void loadMarkedStatus();
  const all = getOutfitSkins();
  if (showUnmarked || !markedStatus || Object.keys(markedStatus).length === 0) return all;
  return all.filter((s) => markedStatus![s.path]?.edited || markedStatus![s.path]?.checked);
}

/** How many skins are left out because their parts aren't marked yet. */
export function unmarkedSkinCount(): number {
  if (!markedStatus || Object.keys(markedStatus).length === 0) return 0;
  return getOutfitSkins().filter((s) => !(markedStatus![s.path]?.edited || markedStatus![s.path]?.checked)).length;
}

export function skinLabel(path: string | null, none: string): string {
  if (!path) return none;
  return getOutfitSkins().find((s) => s.path === path)?.label ?? 'A skin';
}

export type ChoiceList = {
  /** Changes when the list is for something else, so the scroll position starts over. */
  key: string;
  title: string;
  shape: TileShape;
  /** The tile for nothing (no hair, take it off); left out when there must be a choice. */
  none: string | null;
  chosen: string | null;
  /** Me with this skin's part, or null when the skin has none to offer. */
  preview: (path: string | null) => Promise<TaggedSkin | null>;
  /** Show it without keeping it; undefined goes back to what was chosen. */
  tryOn: (path: string | null | undefined) => void;
  choose: (path: string | null) => void;
};

export type ChoicePanel = {
  /** What to offer; null empties the panel. Call again to redraw after Me changed. */
  show: (list: ChoiceList | null) => void;
};

export function createChoicePanel(scope: DisposableScope, id: string, label: string): ChoicePanel | null {
  const host = document.getElementById('creator-upper-right-panels-root')?.parentElement;
  if (!host) return null;
  let list: ChoiceList | null = null;
  let shownKey: string | null = null;
  let drawToken = 0;

  const title = createEl('div', { className: 'creator-panel-title' });
  const grid = createEl('div', { className: 'creator-choice-grid', role: 'listbox' });
  const unmarked = createEl('input', { type: 'checkbox', id: `${id}-unmarked` });
  unmarked.checked = showUnmarked;
  const unmarkedText = createEl('span');
  const unmarkedRow = createEl('label', { className: 'creator-choice-unmarked', for: unmarked.id, title: 'On skins that were not marked by hand the parts are a guess, so pieces may come out wrong' }, unmarked, unmarkedText);
  const empty = createEl('p', { className: 'creator-style-hint' }, 'Pick a row on the left to see the choices.');
  const panel = createEl('div', { id, className: 'creator-choice-panel creator-mode-panel-hidden', role: 'region', 'aria-label': label }, title, empty, grid, unmarkedRow);
  document.getElementById(id)?.remove();
  host.appendChild(panel);

  /** Putting Me together takes a few milliseconds a tile, so tiles are drawn as they scroll into view. */
  const visible = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      visible.unobserve(entry.target);
      void draw(entry.target as HTMLElement, drawToken);
    }
  }, { root: grid, rootMargin: '200px' });

  async function draw(tile: HTMLElement, token: number): Promise<void> {
    if (!list) return;
    const shape = list.shape;
    const skin = await list.preview(tile.dataset.path || null);
    if (token !== drawToken) return;
    if (!skin) tile.hidden = true;
    else drawSkinFront(tile.querySelector('canvas')!, skin, shape);
  }

  function makeTile(path: string | null, name: string): HTMLElement {
    const tile = createEl('button', {
      type: 'button',
      className: 'creator-choice-tile',
      role: 'option',
      title: name,
      'aria-label': name,
      'data-path': path ?? '',
    }, createEl('canvas', { 'aria-hidden': 'true' }));
    visible.observe(tile);
    return tile;
  }

  function fill(): void {
    visible.disconnect();
    drawToken++;
    const hidden = unmarkedSkinCount();
    unmarkedRow.hidden = hidden === 0;
    unmarkedText.textContent = ` Also show the ${hidden} skin${hidden === 1 ? '' : 's'} not marked yet`;
    empty.hidden = list != null;
    grid.hidden = list == null;
    if (!list) {
      title.textContent = label;
      grid.replaceChildren();
      shownKey = null;
      return;
    }
    const scroll = shownKey === list.key ? grid.scrollTop : 0;
    shownKey = list.key;
    title.textContent = list.title;
    grid.dataset.shape = list.shape;
    grid.setAttribute('aria-label', list.title);
    grid.replaceChildren(
      ...(list.none != null ? [makeTile(null, list.none)] : []),
      ...pickableSkins().map((s) => makeTile(s.path, s.label)),
    );
    grid.scrollTop = scroll;
    const chosen = list.chosen ?? '';
    grid.querySelectorAll<HTMLElement>('.creator-choice-tile').forEach((tile) => {
      const on = tile.dataset.path === chosen;
      tile.classList.toggle('active', on);
      tile.setAttribute('aria-selected', String(on));
    });
  }

  const tileOf = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('.creator-choice-tile');
  const tryOn = (e: Event) => {
    const tile = tileOf(e);
    if (tile) list?.tryOn(tile.dataset.path || null);
  };
  const stopTrying = () => list?.tryOn(undefined);
  grid.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'touch') tryOn(e);
  });
  grid.addEventListener('pointerleave', stopTrying);
  grid.addEventListener('focusin', (e) => {
    if ((e.target as HTMLElement).matches(':focus-visible')) tryOn(e);
  });
  grid.addEventListener('focusout', (e) => {
    if (!grid.contains(e.relatedTarget as Node | null)) stopTrying();
  });
  grid.addEventListener('click', (e) => {
    const tile = tileOf(e);
    if (tile) list?.choose(tile.dataset.path || null);
  });
  unmarked.addEventListener('change', () => {
    showUnmarked = unmarked.checked;
    try {
      localStorage.setItem(UNMARKED_KEY, String(showUnmarked));
    } catch {
      // storage blocked: the choice holds until the page is closed
    }
    skinListListeners.forEach((fn) => fn());
  });

  const onSkinList = () => {
    unmarked.checked = showUnmarked;
    fill();
  };
  skinListListeners.add(onSkinList);
  scope.track(() => skinListListeners.delete(onSkinList));
  scope.track(onOutfitSkinsChanged(fill));
  scope.track(() => {
    visible.disconnect();
    panel.remove();
  });
  fill();

  return {
    show(next) {
      if (list && next?.key !== list.key) stopTrying();
      list = next;
      fill();
    },
  };
}
