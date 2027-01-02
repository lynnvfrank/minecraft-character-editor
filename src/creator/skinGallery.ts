/**
 * Skin gallery: load from path, outfits panel (the editor's skins or the Daily Dress library, with
 * a search), save/download, keyboard nav.
 * Handles loadSkinFromPath, setupCreatorSkinGallery, renderOutfitsPanel,
 * saveCurrentSkinToOutfits, downloadCurrentSkin, bindOutfitsKeyboardNav.
 */

import type { SkinEntry } from '../domain';
import type { CreatorState } from '../state';
import type { WardrobeApi } from './wardrobe';
import { searchSkins } from '../domain/skinSearch';
import { type SkinThumbnails, createSkinThumbnails } from './skinThumbnails';
import { extractColorsFromSkin } from './swatches';
import { creatorCanvasSlice, creatorSkinLoadSlice } from '../state/creatorSlices';
import { getOutfitsStore } from '../state/outfitsStore';
import { outfitSaveMessage } from '../domain/outfits';
import { APP_EVENTS, publish } from '../events/appEvents';
import { getResolvedArmModel } from './armModelPanel';

export type SkinGalleryDeps = {
  getSkinCanvas: () => HTMLCanvasElement;
  state: CreatorState;
  setCreatorCanvasPopulated: (v: boolean) => void;
  setCreatorCurrentSkinPath: (path: string | null) => void;
  wardrobeApi: WardrobeApi;
  applyColorToUI: (hex: string, addToSwatchList?: boolean, markAsUserSelected?: boolean) => void;
  updateAllUndoRedoButtons: () => void;
  renderToDisplay: () => void;
  exportTo64x64DataURL: () => string;
  getCapture3DThumbnail: () => ((size: number) => Promise<string | null>) | null;
  loadSkinToCanvas: (
    path: string,
    canvas: HTMLCanvasElement,
    capture: (c: HTMLCanvasElement) => Uint8ClampedArray
  ) => Promise<{ beforeData: Uint8ClampedArray; afterData: Uint8ClampedArray } | null>;
  captureCanvasForUndo: (canvas: HTMLCanvasElement) => Uint8ClampedArray;
  pushUndoLoad: (beforeData: Uint8ClampedArray, afterData: Uint8ClampedArray) => void;
  swatchMax: number;
  getWardrobeBaseSkinPath: () => string | null;
};

let manifestOutfitSkins: SkinEntry[] = [];
let dailyDressSkins: SkinEntry[] = [];
type SkinSource = 'editor' | 'daily-dress';
let shownSource: SkinSource = 'editor';
let search = '';
let thumbnails: SkinThumbnails | null = null;
/** 3D thumbnails made this visit, by outfit id. Not stored: after a reload the skin image is shown. */
const outfitPreviews = new Map<string, string>();

/** The user's kept outfits (state/outfitsStore.ts, persisted) as gallery entries. */
function savedOutfitSkins(): SkinEntry[] {
  return getOutfitsStore()
    .list()
    .map((o) => ({ path: o.dataUrl, label: o.label, preview: outfitPreviews.get(o.id) ?? o.dataUrl }));
}

export type SkinGalleryApi = {
  loadSkinFromPath: (path: string) => Promise<void>;
  setupCreatorSkinGallery: (skins: SkinEntry[]) => void;
  /** The Daily Dress library; with none, the choice between the two isn't shown. */
  setDailyDressSkins: (skins: SkinEntry[]) => void;
  renderOutfitsPanel: () => void;
  saveCurrentSkinToOutfits: () => Promise<void>;
  downloadCurrentSkin: () => void;
  bindOutfitsKeyboardNav: (container: HTMLElement) => void;
};

export function createSkinGalleryApi(deps: SkinGalleryDeps): SkinGalleryApi {
  const {
    getSkinCanvas,
    state,
    setCreatorCanvasPopulated,
    setCreatorCurrentSkinPath,
    wardrobeApi,
    applyColorToUI,
    updateAllUndoRedoButtons,
    renderToDisplay,
    exportTo64x64DataURL,
    getCapture3DThumbnail,
    loadSkinToCanvas,
    captureCanvasForUndo,
    pushUndoLoad,
    swatchMax,
  } = deps;

  async function loadSkinFromPath(path: string): Promise<void> {
    const canvas = getSkinCanvas();
    const result = await loadSkinToCanvas(path, canvas, captureCanvasForUndo);
    if (!result) return;
    setCreatorCurrentSkinPath(path);
    setCreatorCanvasPopulated(true);
    const { beforeData, afterData } = result;
    state.redoStack = [];
    pushUndoLoad(beforeData, afterData);
    state.skinSwatchColors = extractColorsFromSkin(canvas, swatchMax);
    if (!state.userHasSelectedColor && state.skinSwatchColors.length > 0) {
      applyColorToUI(state.skinSwatchColors[0]!, false, false);
    }
    creatorSkinLoadSlice.notify({ path });
    creatorCanvasSlice.notify();
    renderToDisplay();
    updateAllUndoRedoButtons();

    if (state.editMode === 'wardrobe' && !wardrobeApi.hasWardrobeLibrarySelection()) {
      wardrobeApi.captureWardrobeBaseFromCurrentCanvas(path);
    }
    wardrobeApi.syncWardrobeLibraryActiveStates();
  }

  function renderOutfitsPanel(): void {
    const container = document.getElementById('creator-skin-selector');
    if (!container) return;
    const editorSkins = [...manifestOutfitSkins, ...savedOutfitSkins()];
    const shown = searchSkins(shownSource === 'editor' ? editorSkins : dailyDressSkins, search);
    renderSources(editorSkins.length);
    bindSearch(container);
    const none = document.getElementById('creator-skin-none');
    if (none) {
      none.hidden = shown.length > 0;
      none.textContent = shown.length > 0 ? '' : `No skins match “${search.trim()}”.`;
    }
    thumbnails?.clear();
    thumbnails = createSkinThumbnails(container);
    container.innerHTML = '';
    shown.forEach((skin, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'skin-preview creator-skin-preview creator-wardrobe-library-item';
      btn.dataset.path = skin.path;
      btn.dataset.index = String(index);
      btn.setAttribute('aria-label', `Load skin: ${skin.label}`);
      btn.title = skin.label;
      if (shownSource === 'daily-dress') {
        thumbnails!.watch(btn, skin.path);
      } else {
        const img = document.createElement('img');
        img.src = skin.preview ?? skin.path;
        img.alt = skin.label;
        img.loading = 'lazy';
        btn.appendChild(img);
      }
      btn.addEventListener('click', () => {
        if (state.editMode === 'wardrobe') {
          void wardrobeApi.selectWardrobeOutfit(skin.path);
          return;
        }
        void loadSkinFromPath(skin.path);
      });
      container.appendChild(btn);
    });
    wardrobeApi.syncWardrobeLibraryActiveStates();
    bindOutfitsKeyboardNav(container);
  }

  function renderSources(editorCount: number): void {
    const row = document.getElementById('creator-skin-sources');
    if (!row) return;
    row.hidden = dailyDressSkins.length === 0;
    const choices: [SkinSource, string, number][] = [
      ['editor', 'Editor', editorCount],
      ['daily-dress', 'Daily Dress', dailyDressSkins.length],
    ];
    if (row.childElementCount === 0) {
      for (const [source] of choices) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'creator-arm-model-btn';
        btn.addEventListener('click', () => {
          if (shownSource === source) return;
          shownSource = source;
          renderOutfitsPanel();
          document.getElementById('creator-skin-selector')?.scrollTo(0, 0);
        });
        row.appendChild(btn);
      }
    }
    choices.forEach(([source, label, count], i) => {
      const btn = row.children[i] as HTMLButtonElement;
      btn.textContent = `${label} (${count})`;
      btn.classList.toggle('active', source === shownSource);
      btn.setAttribute('aria-pressed', String(source === shownSource));
    });
  }

  function bindSearch(container: HTMLElement): void {
    const input = document.getElementById('creator-skin-search') as HTMLInputElement | null;
    if (!input || input.dataset.bound === '1') return;
    input.dataset.bound = '1';
    input.addEventListener('input', () => {
      search = input.value;
      renderOutfitsPanel();
      container.scrollTo(0, 0);
    });
  }

  function bindOutfitsKeyboardNav(container: HTMLElement): void {
    if (container.dataset.outfitsNavBound === '1') return;
    container.dataset.outfitsNavBound = '1';

    container.addEventListener('keydown', (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || !target.classList.contains('creator-skin-preview')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const buttons = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.creator-skin-preview')
      );
      if (buttons.length === 0) return;

      const currentIndex = buttons.indexOf(target as HTMLButtonElement);
      if (currentIndex === -1) return;

      const cols = 4;
      let nextIndex = currentIndex;

      if (e.key === 'ArrowRight') {
        if (currentIndex < buttons.length - 1) {
          nextIndex = currentIndex + 1;
          e.preventDefault();
          e.stopPropagation();
        }
      } else if (e.key === 'ArrowLeft') {
        if (currentIndex > 0) {
          nextIndex = currentIndex - 1;
          e.preventDefault();
          e.stopPropagation();
        }
      } else if (e.key === 'ArrowDown') {
        const candidate = currentIndex + cols;
        if (candidate < buttons.length) {
          nextIndex = candidate;
          e.preventDefault();
          e.stopPropagation();
        }
      } else if (e.key === 'ArrowUp') {
        const candidate = currentIndex - cols;
        if (candidate >= 0) {
          nextIndex = candidate;
          e.preventDefault();
          e.stopPropagation();
        }
      } else if (e.key === ' ') {
        const wardrobePanel = document.getElementById('creator-wardrobe-parts-panel');
        if (wardrobePanel) {
          const activeBtn = wardrobePanel.querySelector<HTMLButtonElement>(
            '.creator-wardrobe-parts-btn.active'
          );
          (activeBtn ?? wardrobePanel.querySelector<HTMLButtonElement>('.creator-wardrobe-parts-btn'))
            ?.focus();
          e.preventDefault();
          e.stopPropagation();
        }
      }

      if (nextIndex !== currentIndex) {
        const nextBtn = buttons[nextIndex];
        if (nextBtn) {
          nextBtn.focus();
          nextBtn.click();
        }
      }
    });
  }

  function setupCreatorSkinGallery(skins: SkinEntry[]): void {
    manifestOutfitSkins = skins;
    renderOutfitsPanel();
  }

  function setDailyDressSkins(skins: SkinEntry[]): void {
    dailyDressSkins = skins;
    if (skins.length === 0) shownSource = 'editor';
    renderOutfitsPanel();
  }

  async function saveCurrentSkinToOutfits(): Promise<void> {
    const dataUrl = exportTo64x64DataURL();
    if (!dataUrl) return;
    const capture = getCapture3DThumbnail();
    const preview = capture ? await capture(128) : null;
    const result = getOutfitsStore().add({ dataUrl, armModel: getResolvedArmModel() ?? 'classic' });
    publish(APP_EVENTS['app:creator:world-status'], { message: outfitSaveMessage(result.outcome, result.persisted) });
    if (!result.outfit) return;
    if (preview && result.outcome === 'added') outfitPreviews.set(result.outfit.id, preview);
    requestAnimationFrame(() => renderOutfitsPanel());
  }

  function downloadCurrentSkin(): void {
    const dataUrl = exportTo64x64DataURL();
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `skin-${Date.now()}.png`;
    a.click();
  }

  return {
    loadSkinFromPath,
    setupCreatorSkinGallery,
    setDailyDressSkins,
    renderOutfitsPanel,
    saveCurrentSkinToOutfits,
    downloadCurrentSkin,
    bindOutfitsKeyboardNav,
  };
}
