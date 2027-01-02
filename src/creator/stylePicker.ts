/**
 * Me tab › the style picker on the right: every skin in the library shown as just its hair, its
 * eyes or its bare skin. Point at one to try it on, click to keep it.
 */
import { countStylePart, type StylePart } from '../styler/mixParts';
import { createEl } from './dom';
import type { DisposableScope } from './lifecycle';
import { getOutfitSkins, onOutfitSkinsChanged } from './skinGallery';
import { drawCutout, ensureStyleSource, onStyleSourcesChanged } from './styleSources';

export const STYLE_PART_NAMES: Record<StylePart, { title: string; own: string }> = {
  hair: { title: 'Hairstyles', own: "This skin's own hair" },
  eyes: { title: 'Eyes', own: "This skin's own eyes" },
  skin: { title: 'Skin', own: "This skin's own skin" },
};

/** A skin with fewer pixels than this of a part has no style of it to offer. */
const MIN_PIXELS = 4;

export type StylePickerDeps = {
  getChosen: (part: StylePart) => string | null;
  /** Show a style without keeping it; undefined goes back to the chosen one. */
  tryOn: (part: StylePart, path: string | null | undefined) => void;
  choose: (part: StylePart, path: string | null) => void;
};

export type StylePicker = {
  /** Which part's styles to show; null when none is being edited. */
  show: (part: StylePart | null) => void;
  /** The chosen style changed. */
  sync: () => void;
};

/** What to call a style: its skin's name. */
export function styleName(part: StylePart, path: string | null): string {
  if (!path) return STYLE_PART_NAMES[part].own;
  return getOutfitSkins().find((s) => s.path === path)?.label ?? 'Another skin';
}

export function createStylePicker(scope: DisposableScope, deps: StylePickerDeps): StylePicker {
  let part: StylePart | null = null;
  let filled: StylePart | null = null;

  const title = createEl('div', { className: 'creator-panel-title' });
  const grid = createEl('div', { className: 'creator-mix-grid', role: 'listbox' });
  const panel = createEl('div', { id: 'creator-mix-panel', className: 'creator-mix-panel', role: 'region', 'aria-label': 'Styles from other skins' }, title, grid);
  document.getElementById('creator-mix-panel')?.remove();
  document.getElementById('creator-right-panels-group')?.prepend(panel);

  /** Reading a skin takes a few milliseconds, so tiles are drawn only as they scroll into view. */
  const visible = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      visible.unobserve(entry.target);
      void draw(entry.target as HTMLElement);
    }
  }, { root: grid, rootMargin: '150px' });

  async function draw(tile: HTMLElement): Promise<void> {
    const forPart = tile.dataset.part as StylePart;
    const skin = await ensureStyleSource(tile.dataset.path!);
    if (!skin || countStylePart(skin, forPart) < MIN_PIXELS) tile.hidden = true;
    else drawCutout(tile.querySelector('canvas')!, skin, forPart);
  }

  function makeTile(forPart: StylePart, path: string | null, label: string): HTMLElement {
    const tile = createEl('button', {
      type: 'button',
      className: 'creator-mix-tile',
      role: 'option',
      title: label,
      'aria-label': label,
      'data-part': forPart,
      'data-path': path ?? '',
    }, path ? createEl('canvas', { 'aria-hidden': 'true' }) : createEl('span', {}, 'Own'));
    if (path) visible.observe(tile);
    return tile;
  }

  function fill(): void {
    if (!part) return;
    visible.disconnect();
    filled = part;
    title.textContent = STYLE_PART_NAMES[part].title;
    grid.dataset.part = part;
    grid.setAttribute('aria-label', STYLE_PART_NAMES[part].title);
    grid.replaceChildren(
      makeTile(part, null, STYLE_PART_NAMES[part].own),
      ...getOutfitSkins().map((s) => makeTile(part!, s.path, s.label)),
    );
    grid.scrollTop = 0;
    sync();
  }

  function sync(): void {
    if (!part || filled !== part) return;
    const chosen = deps.getChosen(part) ?? '';
    grid.querySelectorAll<HTMLElement>('.creator-mix-tile').forEach((tile) => {
      const on = tile.dataset.path === chosen;
      tile.classList.toggle('active', on);
      tile.setAttribute('aria-selected', String(on));
    });
  }

  const tileOf = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('.creator-mix-tile');
  const tryOn = (e: Event) => {
    const tile = tileOf(e);
    if (tile && part) deps.tryOn(part, tile.dataset.path || null);
  };
  const stopTrying = () => {
    if (part) deps.tryOn(part, undefined);
  };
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
    if (tile && part) deps.choose(part, tile.dataset.path || null);
  });

  scope.track(onOutfitSkinsChanged(fill));
  scope.track(onStyleSourcesChanged(fill));
  scope.track(() => {
    visible.disconnect();
    panel.remove();
  });

  return {
    show(next) {
      if (part && part !== next) stopTrying();
      part = next;
      if (part && filled !== part) fill();
    },
    sync,
  };
}
