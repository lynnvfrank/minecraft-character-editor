/**
 * The Me tab: who you are before you get dressed. Hair, eyes and skin each come from a skin in
 * the library and can take a color of your own. Clothes are picked in the Wardrobe.
 */
import { creatorModeSlice } from '../state/creatorSlices';
import { countStylePart, type TaggedSkin } from '../styler/mixParts';
import { EDIT_MODE_STYLE, EDIT_MODE_WARDROBE, type EditMode } from './api';
import { createChoicePanel, skinLabel, type ChoiceList } from './choicePanel';
import { createEl } from './dom';
import {
  applyDressing,
  composeDressing,
  getDressingState,
  isShowingMe,
  mergeDressing,
  onDressingChanged,
  setWardrobeView,
  showMe,
  tryDressing,
  wholeMe,
  type DressingPatch,
  type MePart,
} from './dressing';
import type { DisposableScope } from './lifecycle';
import { MODE_TRANSITION_MS } from './modePanels';
import { ensureStyleSource } from './styleSources';

/** The rows of the Me tab; the open one sets what the choices on the right are for. */
export type MeSection = 'whole' | MePart;

/** A skin with fewer pixels than this of a part has none to offer. */
const MIN_PIXELS = 4;

const SECTIONS: Record<MeSection, { title: string; hint: string; choices: string; none: string | null; unset: string }> = {
  whole: { title: 'Start from a skin', hint: 'Take hair, eyes and skin from one skin', choices: 'Start from a skin', none: null, unset: '' },
  hair: { title: 'Hair', hint: 'Pick a hairstyle, and its color', choices: 'Hairstyles', none: 'No hair', unset: 'No hair' },
  eyes: { title: 'Eyes', hint: 'Pick your eyes, and their color', choices: 'Eyes', none: null, unset: 'None picked' },
  skin: { title: 'Skin', hint: 'Pick your skin, and its tone', choices: 'Skin', none: null, unset: 'Plain' },
};

const COLORS: Record<MePart, readonly string[]> = {
  hair: ['#1c1411', '#3b2417', '#6b4226', '#8b4a2b', '#b5651d', '#d9a441', '#f0dca0', '#d8d8dc', '#e8607a', '#f2a0c8', '#7a4fd0', '#3f7fe0', '#2fa88a'],
  eyes: ['#5a3a22', '#8a6a2a', '#4f8a3c', '#2f9a9a', '#3a78d8', '#7a8a9a', '#8a55c8', '#c8506a'],
  skin: ['#f6dcc8', '#f0c8a8', '#e0ac8a', '#c98d68', '#a8704c', '#855436', '#5f3a24', '#3f2718'],
};

let openSection: MeSection | null = 'hair';
const focusListeners = new Set<(section: MeSection | null) => void>();

/** The open row while in the Me tab, for framing the camera. */
export function getMeFocus(): MeSection | null {
  return document.body.dataset.editMode === EDIT_MODE_STYLE ? openSection : null;
}

/** Notified when a row of the Me tab opens or closes, and when the tab is entered. */
export function onMeFocusChanged(fn: (section: MeSection | null) => void): () => void {
  focusListeners.add(fn);
  return () => focusListeners.delete(fn);
}

export type MePanelDeps = {
  setEditMode: (mode: EditMode) => void;
};

export function buildMePanel(deps: MePanelDeps, scope: DisposableScope): void {
  const host = document.getElementById('creator-upper-left-panels');
  if (!host) return;
  document.getElementById('creator-style-panel')?.remove();
  const choices = createChoicePanel(scope, 'creator-me-choices', 'Choices for Me');

  const cards = new Map<MeSection, { card: HTMLElement; header: HTMLElement; name: HTMLElement; chip: HTMLElement | null }>();
  const colorButtons = new Map<MePart, { natural: HTMLButtonElement; own: HTMLInputElement; swatches: HTMLButtonElement[] }>();

  const patchFor = (section: MeSection, path: string | null): DressingPatch =>
    section === 'whole' ? (path ? wholeMe(path) : {}) : { me: { [section]: path } };

  /** Me with one skin's part, or null when that skin has none of it. */
  async function preview(section: MeSection, path: string | null): Promise<TaggedSkin | null> {
    if (path) {
      const source = await ensureStyleSource(path);
      if (!source) return null;
      const needs: MePart[] = section === 'whole' ? ['hair', 'eyes', 'skin'] : [section];
      if (needs.some((part) => countStylePart(source, part) < MIN_PIXELS)) return null;
    }
    return composeDressing(mergeDressing(getDressingState(), patchFor(section, path)), 'me');
  }

  function listFor(section: MeSection): ChoiceList {
    const info = SECTIONS[section];
    const state = getDressingState();
    return {
      key: `me:${section}`,
      title: info.choices,
      shape: section === 'eyes' ? 'face' : 'bust',
      none: info.none,
      chosen: section === 'whole' ? null : state.me[section],
      preview: (path) => preview(section, path),
      tryOn: (path) => tryDressing(path === undefined ? null : patchFor(section, path)),
      choose: (path) => applyDressing(patchFor(section, path)),
    };
  }

  function colorRow(part: MePart): HTMLElement {
    const set = (color: string | null) => applyDressing({ colors: { [part]: color } });
    const natural = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-me-natural', title: 'Keep the color it was drawn in' }, 'As drawn');
    natural.addEventListener('click', () => set(null));
    const swatches = COLORS[part].map((hex) => {
      const swatch = createEl('button', { type: 'button', className: 'creator-me-swatch', 'data-color': hex, title: hex, 'aria-label': `Color ${hex}` });
      swatch.style.backgroundColor = hex;
      swatch.addEventListener('pointerenter', () => tryDressing({ colors: { [part]: hex } }));
      swatch.addEventListener('pointerleave', () => tryDressing(null));
      swatch.addEventListener('click', () => set(hex));
      return swatch;
    });
    const own = createEl('input', { type: 'color', className: 'creator-me-own-color', title: 'Any other color', 'aria-label': `Any other ${part} color` });
    own.addEventListener('input', () => tryDressing({ colors: { [part]: own.value } }));
    own.addEventListener('change', () => set(own.value));
    colorButtons.set(part, { natural, own, swatches });
    return createEl('div', { className: 'creator-me-colors', role: 'group', 'aria-label': `${SECTIONS[part].title} color` }, natural, ...swatches, own);
  }

  function sectionCard(section: MeSection): HTMLElement {
    const info = SECTIONS[section];
    const name = createEl('span', { className: 'creator-me-name' });
    const chip = section === 'whole' ? null : createEl('span', { className: 'creator-style-chip', 'aria-hidden': 'true' });
    const header = createEl('div', { className: 'creator-style-card-header', role: 'button', tabindex: '0', 'aria-expanded': 'false', title: info.hint },
      createEl('span', { className: 'creator-layers-panel-title creator-panel-title creator-style-card-title' }, info.title),
      name,
      ...(chip ? [chip] : []),
      createEl('span', { className: 'creator-style-card-caret', 'aria-hidden': 'true' }, '▸'),
    );
    const body = section === 'whole'
      ? createEl('p', { className: 'creator-style-hint' }, 'Pick a skin on the right to take all three from it. You can still change each one below.')
      : colorRow(section);
    const card = createEl('section', { className: 'creator-style-card', 'data-section': section, 'aria-label': info.title },
      header,
      createEl('div', { className: 'creator-style-card-body' }, body),
    );
    const toggle = () => open(openSection === section ? null : section);
    header.addEventListener('click', toggle);
    header.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      toggle();
    });
    cards.set(section, { card, header, name, chip });
    return card;
  }

  const notMe = createEl('div', { className: 'creator-me-not-me', role: 'status' },
    createEl('p', { className: 'creator-style-hint' }, 'The model is wearing a skin that was opened or painted by hand, not Me.'),
  );
  const backToMe = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-primary', title: 'Show Me again (Ctrl+Z brings the other skin back)' }, 'Back to Me');
  backToMe.addEventListener('click', showMe);
  notMe.appendChild(backToMe);

  const toWardrobe = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-primary creator-me-next', title: 'Pick what Me wears' }, 'Get dressed in the Wardrobe →');
  toWardrobe.addEventListener('click', () => {
    setWardrobeView('outfits');
    deps.setEditMode(EDIT_MODE_WARDROBE);
  });

  const intro = createEl('section', { className: 'creator-style-card creator-style-intro-card', 'aria-label': 'Me' },
    createEl('div', { className: 'creator-layers-panel-title creator-panel-title' }, 'Me'),
    createEl('p', { className: 'creator-style-intro' }, 'This is you before you get dressed. Pick your hair, eyes and skin; point at a choice to try it on.'),
    notMe,
    toWardrobe,
  );

  const panel = createEl('div', { id: 'creator-style-panel', className: 'creator-style-panel', role: 'region', 'aria-label': 'Me' },
    intro,
    sectionCard('whole'),
    sectionCard('hair'),
    sectionCard('eyes'),
    sectionCard('skin'),
  );
  host.appendChild(panel);

  function sync(): void {
    const state = getDressingState();
    notMe.hidden = isShowingMe();
    for (const [section, els] of cards) {
      const isOpen = section === openSection;
      els.card.classList.toggle('open', isOpen);
      els.header.setAttribute('aria-expanded', String(isOpen));
      if (section === 'whole') continue;
      els.name.textContent = skinLabel(state.me[section], SECTIONS[section].unset);
      els.name.title = els.name.textContent;
      const color = state.colors[section];
      if (els.chip) {
        els.chip.hidden = !color;
        els.chip.style.backgroundColor = color ?? '';
      }
      const buttons = colorButtons.get(section)!;
      buttons.natural.classList.toggle('active', !color);
      buttons.natural.setAttribute('aria-pressed', String(!color));
      for (const swatch of buttons.swatches) swatch.classList.toggle('active', swatch.dataset.color === color);
      if (color) buttons.own.value = color;
    }
    if (document.body.dataset.editMode === EDIT_MODE_STYLE) choices?.show(openSection ? listFor(openSection) : null);
  }

  function open(section: MeSection | null): void {
    tryDressing(null);
    openSection = section;
    document.body.dataset.meFocus = section ?? 'none';
    sync();
    focusListeners.forEach((fn) => fn(getMeFocus()));
  }

  // Keep and Save sit at the bottom of the left column: stop above them and scroll inside.
  const lower = document.getElementById('creator-lower-left-panels');
  const fitHeight = (): void => {
    if (!lower || panel.classList.contains('creator-mode-panel-hidden')) return;
    const limit = lower.getBoundingClientRect().top - 8 - panel.getBoundingClientRect().top;
    panel.style.maxHeight = limit > 120 ? `${Math.floor(limit)}px` : '';
  };
  const fitObserver = new ResizeObserver(fitHeight);
  for (const el of [document.body, host, lower]) if (el) fitObserver.observe(el);

  scope.track(onDressingChanged(sync));
  scope.track(creatorModeSlice.subscribe((detail) => {
    if (detail.mode !== EDIT_MODE_STYLE) return;
    sync();
    focusListeners.forEach((fn) => fn(getMeFocus()));
    // The panel slides in, and the ones above it slide out, before its place is settled.
    window.setTimeout(fitHeight, MODE_TRANSITION_MS * 2 + 80);
  }));
  scope.track(() => {
    fitObserver.disconnect();
    panel.remove();
  });
  window.setTimeout(fitHeight, MODE_TRANSITION_MS * 2 + 80);
  document.body.dataset.meFocus = openSection ?? 'none';
  sync();
}
