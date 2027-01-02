/**
 * The Wardrobe tab's outfits: what Me wears. A whole outfit, or a top, a bottom, shoes and
 * accessories on their own, each taken from a skin whose parts were marked. A switch at the top
 * goes to the whole skins as they are (the older way to mix skins by body part).
 */
import { creatorModeSlice } from '../state/creatorSlices';
import { countGarment } from '../styler/dressMe';
import type { TaggedSkin } from '../styler/mixParts';
import { EDIT_MODE_STYLE, EDIT_MODE_WARDROBE, type EditMode } from './api';
import { createChoicePanel, skinLabel, type ChoiceList } from './choicePanel';
import { createEl } from './dom';
import {
  applyDressing,
  composeDressing,
  getDressingState,
  getWardrobeView,
  isShowingMe,
  mergeDressing,
  onDressingChanged,
  setWardrobeView,
  showMe,
  tryDressing,
  wholeOutfit,
  GARMENT_SLOTS,
  type DressingPatch,
  type GarmentSlot,
  type WardrobeView,
} from './dressing';
import type { DisposableScope } from './lifecycle';
import { buildLineupPanel } from './lineupPanel';
import { ensureStyleSource } from './styleSources';

/** The rows of the outfits panel: everything a skin wears, or one kind of piece. */
export type OutfitSection = 'outfit' | GarmentSlot;

const MIN_PIXELS = 4;

const SECTIONS: Record<OutfitSection, { title: string; hint: string; choices: string; none: string }> = {
  outfit: { title: 'Whole outfit', hint: 'Wear everything one skin wears', choices: 'Outfits', none: 'Nothing (underwear)' },
  top: { title: 'Top', hint: 'What is worn on the body and arms', choices: 'Tops', none: 'No top' },
  bottom: { title: 'Bottom', hint: 'What is worn on the legs', choices: 'Bottoms', none: 'No bottom' },
  shoes: { title: 'Shoes', hint: 'Shoes and boots', choices: 'Shoes', none: 'No shoes' },
  accessory: { title: 'Accessories', hint: 'Bows, flowers, bags and other extras', choices: 'Accessories', none: 'No accessories' },
};
const SECTION_ORDER: readonly OutfitSection[] = ['outfit', 'top', 'bottom', 'shoes', 'accessory'];

const VIEWS: Record<WardrobeView, { label: string; title: string }> = {
  outfits: { label: 'Outfits', title: 'Dress Me in tops, bottoms, shoes and accessories from marked skins' },
  lineup: { label: 'Lineup', title: 'Five models side by side, five outfits at a time' },
  runway: { label: 'Runway', title: 'Models walk down one after another; the looks keep coming' },
  skins: { label: 'Whole skins', title: 'Wear a skin as it is, or mix skins by body part' },
};

let openSection: OutfitSection = 'outfit';
const focusListeners = new Set<(section: OutfitSection) => void>();

/** The row that is open: the camera moves in on that part of the model. */
export function getOutfitFocus(): OutfitSection {
  return openSection;
}

export function onOutfitFocusChanged(fn: (section: OutfitSection) => void): () => void {
  focusListeners.add(fn);
  return () => focusListeners.delete(fn);
}

export type OutfitsPanelDeps = {
  getEditMode: () => EditMode;
  setEditMode: (mode: EditMode) => void;
  /** The Wardrobe's view was switched while the tab is open. */
  onViewChanged: (view: WardrobeView) => void;
};

export function buildOutfitsPanel(deps: OutfitsPanelDeps, scope: DisposableScope): void {
  const host = document.getElementById('creator-upper-left-panels');
  if (!host) return;
  document.getElementById('creator-wardrobe-view-panel')?.remove();
  document.getElementById('creator-outfits-panel')?.remove();
  buildLineupPanel(scope);
  const choices = createChoicePanel(scope, 'creator-outfit-choices', 'Choices for what Me wears');

  const viewButtons = (Object.keys(VIEWS) as WardrobeView[]).map((view) => {
    const button = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-wardrobe-view-btn', 'data-view': view, title: VIEWS[view].title }, VIEWS[view].label);
    button.addEventListener('click', () => {
      if (getWardrobeView() === view) return;
      tryDressing(null);
      setWardrobeView(view);
      deps.onViewChanged(view);
    });
    return button;
  });
  const viewPanel = createEl('div', { id: 'creator-wardrobe-view-panel', className: 'creator-wardrobe-view-panel creator-mode-panel-hidden', role: 'group', 'aria-label': 'Wardrobe view' }, ...viewButtons);

  const patchFor = (section: OutfitSection, path: string | null): DressingPatch =>
    section === 'outfit' ? wholeOutfit(path) : { worn: { [section]: path } };

  /** Me wearing one skin's piece, or null when that skin has none of it. */
  async function preview(section: OutfitSection, path: string | null): Promise<TaggedSkin | null> {
    if (path) {
      const source = await ensureStyleSource(path);
      if (!source) return null;
      const pixels = section === 'outfit'
        ? countGarment(source, 'top') + countGarment(source, 'bottom')
        : countGarment(source, section);
      if (pixels < MIN_PIXELS) return null;
    }
    // A picture shows the piece by itself on Me, so what else is worn does not get in the way.
    // Long hair hangs over the chest, so pictures of tops and whole outfits leave it off.
    const hairOff = section === 'outfit' || section === 'top' ? { me: { hair: null } } : null;
    const alone = mergeDressing(mergeDressing(mergeDressing(getDressingState(), wholeOutfit(null)), patchFor(section, path)), hairOff);
    return composeDressing(alone, 'dressed');
  }

  /** The skin every piece comes from, when they all come from one. */
  function wholeOutfitPath(): string | null {
    const { worn } = getDressingState();
    return GARMENT_SLOTS.every((slot) => worn[slot] === worn.top) ? worn.top : null;
  }

  function listFor(section: OutfitSection): ChoiceList {
    const info = SECTIONS[section];
    return {
      key: `wear:${section}`,
      title: info.choices,
      shape: section,
      none: info.none,
      chosen: section === 'outfit' ? wholeOutfitPath() : getDressingState().worn[section],
      preview: (path) => preview(section, path),
      tryOn: (path) => tryDressing(path === undefined ? null : patchFor(section, path)),
      choose: (path) => applyDressing(patchFor(section, path)),
    };
  }

  const rows = new Map<OutfitSection, { row: HTMLElement; name: HTMLElement; off: HTMLButtonElement }>();
  const rowFor = (section: OutfitSection): HTMLElement => {
    const info = SECTIONS[section];
    const name = createEl('span', { className: 'creator-outfit-name' });
    const off = createEl('button', { type: 'button', className: 'creator-outfit-off', title: 'Take it off', 'aria-label': `Take off: ${info.title}` }, '✕');
    off.addEventListener('click', (e) => {
      e.stopPropagation();
      applyDressing(patchFor(section, null));
    });
    const row = createEl('div', { className: `creator-outfit-row${section === 'outfit' ? '' : ' creator-outfit-row-piece'}`, role: 'button', tabindex: '0', title: info.hint, 'aria-pressed': 'false' },
      createEl('span', { className: 'creator-outfit-title' }, info.title),
      name,
      off,
    );
    const select = () => {
      tryDressing(null);
      openSection = section;
      sync();
      focusListeners.forEach((fn) => fn(section));
    };
    row.addEventListener('click', select);
    row.addEventListener('keydown', (e) => {
      if (e.target !== row || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      select();
    });
    rows.set(section, { row, name, off });
    return row;
  };

  const notMe = createEl('div', { className: 'creator-me-not-me', role: 'status' },
    createEl('p', { className: 'creator-style-hint' }, 'The model is wearing a skin that was opened or painted by hand, not Me.'),
  );
  const backToMe = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-primary', title: 'Show Me again (Ctrl+Z brings the other skin back)' }, 'Back to Me');
  backToMe.addEventListener('click', showMe);
  notMe.appendChild(backToMe);

  const changeMe = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-outfit-change-me', title: 'Change your hair, eyes or skin' }, '← Change Me');
  changeMe.addEventListener('click', () => deps.setEditMode(EDIT_MODE_STYLE));

  const panel = createEl('div', { id: 'creator-outfits-panel', className: 'creator-outfits-panel creator-style-card creator-mode-panel-hidden', role: 'region', 'aria-label': 'What Me wears' },
    createEl('div', { className: 'creator-layers-panel-title creator-panel-title' }, 'Me is wearing'),
    notMe,
    ...SECTION_ORDER.map(rowFor),
    changeMe,
  );

  const anchor = document.getElementById('creator-mode-panel');
  if (anchor?.parentElement === host) anchor.insertAdjacentElement('afterend', viewPanel);
  else host.prepend(viewPanel);
  viewPanel.insertAdjacentElement('afterend', panel);

  function sync(): void {
    const view = getWardrobeView();
    for (const button of viewButtons) {
      const on = button.dataset.view === view;
      button.classList.toggle('active', on);
      button.setAttribute('aria-pressed', String(on));
    }
    const { worn } = getDressingState();
    const whole = wholeOutfitPath();
    notMe.hidden = isShowingMe();
    for (const [section, els] of rows) {
      const path = section === 'outfit' ? whole : worn[section];
      const wearsAny = GARMENT_SLOTS.some((slot) => worn[slot] != null);
      els.name.textContent = section === 'outfit' && !whole && wearsAny ? 'Mixed' : skinLabel(path, section === 'outfit' ? 'Underwear' : 'None');
      els.name.title = els.name.textContent;
      els.off.hidden = section === 'outfit' ? !wearsAny : !path;
      els.row.classList.toggle('active', section === openSection);
      els.row.setAttribute('aria-pressed', String(section === openSection));
    }
    const showing = deps.getEditMode() === EDIT_MODE_WARDROBE && view === 'outfits';
    if (showing) choices?.show(listFor(openSection));
  }

  scope.track(onDressingChanged(sync));
  scope.track(creatorModeSlice.subscribe((detail) => {
    if (detail.mode === EDIT_MODE_WARDROBE) sync();
  }));
  scope.track(() => {
    viewPanel.remove();
    panel.remove();
  });
  sync();
}
