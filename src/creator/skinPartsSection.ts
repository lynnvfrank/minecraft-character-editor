/**
 * Me tab › Parts: detect what each pixel of the base skin is (skin, hair, eyes, outfit, ...),
 * show it as colored call-outs, fix it with a brush, and save it with the skin.
 */
import {
  SKIN_TAGS,
  TAG_COLORS,
  TAG_NAMES,
  countTags,
  detectSkinTags,
  skinFingerprint,
  type SkinTag,
} from '../styler/skinTags';
import { createEl } from './dom';
import { creatorScope } from './lifecycle';
import {
  areTagsShown,
  getEditedTagMap,
  getTagBrush,
  onTagEditingChanged,
  onTagStrokeEnd,
  setEditedTagMap,
  setTagBrush,
  setTagsShown,
} from './skinTagEditing';
import { libraryTagsPath, loadSkinTags, saveSkinTags } from './skinTagStore';

export interface PartsSectionDeps {
  /** Path of the skin last loaded into the creator (a library path, a data URL, or null). */
  getSkinPath: () => string | null;
  /** Hair settings from the My hair section, so detection matches the restyle. */
  getHairOptions: () => { tolerance: number; includeBodyHair: boolean; hairAdd: Set<number>; hairRemove: Set<number> };
}

export interface PartsSection {
  /** Header switch: show the call-outs. */
  toggle: HTMLInputElement;
  body: HTMLElement;
  /** The Me tab captured a (new) base skin. `carry` keeps the current tags (e.g. after Apply). */
  setBase: (base: ImageData, carry?: boolean) => void;
  /** Save now if there are unsaved changes (when the look is locked in). */
  saveIfChanged: () => Promise<void>;
}

/** Brush choices: every label, with Empty as the eraser. */
const BRUSH_TAGS: readonly SkinTag[] = [...SKIN_TAGS.filter((t) => t !== 'empty'), 'empty'];

async function fingerprintOfUrl(url: string): Promise<string | null> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const c2d = canvas.getContext('2d');
    if (!c2d) return null;
    c2d.drawImage(img, 0, 0);
    return skinFingerprint(c2d.getImageData(0, 0, canvas.width, canvas.height));
  } catch {
    return null;
  }
}

/** One button per label; the pressed one is what the brush paints. Counts are in the tooltips. */
function buildPalette() {
  const chips = new Map<SkinTag, HTMLButtonElement>();
  const el = createEl('div', { className: 'creator-style-parts-palette', role: 'group', 'aria-label': 'Paint a part' });
  for (const tag of BRUSH_TAGS) {
    const swatch = createEl('span', { className: 'creator-style-parts-swatch', 'aria-hidden': 'true' });
    swatch.style.background = tag === 'empty' ? 'transparent' : TAG_COLORS[tag];
    const button = createEl('button', {
      type: 'button',
      className: 'creator-tools-panel-btn creator-style-parts-chip',
      'aria-pressed': 'false',
    }, swatch, createEl('span', {}, tag === 'empty' ? 'Not a part' : TAG_NAMES[tag]));
    button.addEventListener('click', () => setTagBrush(getTagBrush() === tag ? null : tag));
    chips.set(tag, button);
    el.appendChild(button);
  }
  const sync = (enabled: boolean, counts: Record<SkinTag, number> | null, brush: SkinTag | null) => {
    for (const [tag, button] of chips) {
      button.setAttribute('aria-pressed', String(brush === tag));
      button.classList.toggle('active', brush === tag);
      button.disabled = !enabled;
      const n = counts?.[tag] ?? 0;
      button.title = tag === 'empty'
        ? 'Paint pixels as not part of the skin (erase a tag)'
        : `Paint pixels as ${TAG_NAMES[tag].toLowerCase()}${n ? ` (${n} now)` : ''}`;
    }
  };
  return { el, sync };
}

export function createPartsSection(deps: PartsSectionDeps): PartsSection {
  const toggle = createEl('input', { type: 'checkbox', id: 'creator-style-parts-on', 'aria-label': 'Show the parts on the skin' });
  const status = createEl('p', { className: 'creator-style-hint creator-style-parts-status', role: 'status' });
  const detectBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: 'Guess the parts again from the skin (replaces your fixes)' }, 'Detect');
  const saveBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-primary', title: 'Keep these parts with this skin' }, 'Save');
  const hint = createEl('p', { className: 'creator-style-hint' }, 'Pick a part, then paint on the model or in the 2D tab. Right-drag turns the model.');
  const palette = buildPalette();
  const palette2d = buildPalette();
  const hide2dBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: 'Hide the part colors' }, 'Hide');
  const save2dBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-primary', title: 'Keep these parts with this skin' }, 'Save');
  const panel2d = createEl('div', { id: 'creator-parts-2d-panel', className: 'creator-canvas-overlays-panel creator-parts-2d-panel creator-mode-panel-hidden', role: 'region', 'aria-label': 'Parts' },
    createEl('div', { className: 'creator-layers-panel-title creator-panel-title' }, 'Parts'),
    palette2d.el,
    createEl('div', { className: 'creator-style-actions' }, hide2dBtn, save2dBtn),
  );
  (document.getElementById('creator-upper-right-panels-root')?.parentElement ?? document.body).appendChild(panel2d);
  const body = createEl('div', { className: 'creator-style-parts' },
    createEl('div', { className: 'creator-style-actions' }, detectBtn, saveBtn),
    status,
    palette.el,
    hint,
  );

  let base: ImageData | null = null;
  let fingerprint: string | null = null;
  let edited = false;
  let unsaved = false;
  let loadToken = 0;

  const setStatus = (text: string) => { status.textContent = text; };

  const sync = () => {
    const map = getEditedTagMap();
    const counts = map ? countTags(map) : null;
    const brush = getTagBrush();
    palette.sync(map != null, counts, brush);
    palette2d.sync(map != null, counts, brush);
    panel2d.dataset.partsShown = String(areTagsShown());
    toggle.checked = areTagsShown();
    toggle.disabled = !map;
    detectBtn.disabled = !base;
    saveBtn.disabled = !map || !unsaved;
    save2dBtn.disabled = saveBtn.disabled;
    hint.hidden = brush == null;
  };

  const detect = () => {
    if (!base) return;
    const hair = deps.getHairOptions();
    setEditedTagMap(detectSkinTags(base, hair));
    edited = false;
    unsaved = true;
    setStatus('Detected. Turn on the switch to check them, fix any with a part below, then Save.');
    sync();
  };

  /** The library file only describes the library skin, not a Wardrobe mix or a restyle of it. */
  const libraryPathFor = async (fp: string): Promise<string | null> => {
    const path = deps.getSkinPath();
    if (!libraryTagsPath(path)) return null;
    return (await fingerprintOfUrl(path!)) === fp ? path : null;
  };

  const save = async () => {
    const map = getEditedTagMap();
    if (!map || !fingerprint) return;
    const fp = fingerprint;
    const where = await saveSkinTags(map, fp, edited, await libraryPathFor(fp));
    if (fp !== fingerprint) return;
    unsaved = false;
    const file = libraryTagsPath(deps.getSkinPath())?.split('/').pop();
    setStatus(where === 'library' && file ? `Saved with the skin as ${file}.` : 'Saved in this browser.');
    sync();
  };

  const setBase = (next: ImageData, carry = false) => {
    base = next;
    const fp = skinFingerprint(next);
    if (fp === fingerprint) return;
    fingerprint = fp;
    if (carry && getEditedTagMap()) {
      unsaved = true;
      setStatus('Parts kept for the applied look. Save to keep them with it.');
      sync();
      return;
    }
    const token = ++loadToken;
    setStatus('Looking for saved parts…');
    void loadSkinTags(fp, deps.getSkinPath()).then((saved) => {
      if (token !== loadToken) return;
      if (saved && !saved.stale) {
        setEditedTagMap(saved.map);
        edited = saved.edited;
        unsaved = false;
        setStatus(saved.source === 'library' ? 'Parts loaded from the file saved with this skin.' : 'Parts loaded from this browser.');
        sync();
        return;
      }
      detect();
      if (saved?.stale) setStatus('The saved parts were for an older version of this skin, so they were detected again. Save to replace them.');
    });
  };

  toggle.addEventListener('click', (e) => e.stopPropagation());
  toggle.addEventListener('change', () => setTagsShown(toggle.checked));
  detectBtn.addEventListener('click', detect);
  saveBtn.addEventListener('click', () => void save());
  save2dBtn.addEventListener('click', () => void save());
  hide2dBtn.addEventListener('click', () => setTagsShown(false));
  creatorScope.track(onTagEditingChanged(sync));
  creatorScope.track(onTagStrokeEnd(() => {
    edited = true;
    unsaved = true;
    setStatus('Changed. Save to keep these parts with the skin.');
    sync();
  }));
  creatorScope.track(() => {
    setTagBrush(null);
    setEditedTagMap(null);
    panel2d.remove();
  });
  sync();

  return {
    toggle,
    body,
    setBase,
    saveIfChanged: async () => { if (unsaved) await save(); },
  };
}
