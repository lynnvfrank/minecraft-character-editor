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
import { creatorCanvasSlice, creatorModeSlice, creatorSkinLoadSlice } from '../state/creatorSlices';
import { creatorScope } from './lifecycle';
import {
  getEditedTagMap,
  getTagBrush,
  onTagEditingChanged,
  onTagStrokeEnd,
  setEditedTagMap,
  setTagBrush,
  onTagUnderPointerChanged,
  setTagFocusPreview,
} from './skinTagEditing';
import { libraryTagsPath, loadSkinTags, saveSkinTags } from './skinTagStore';

export interface PartsSectionDeps {
  /** Path of the skin last loaded into the creator (a library path, a data URL, or null). */
  getSkinPath: () => string | null;
  /** Hair settings from the My hair section, so detection matches the restyle. */
  getHairOptions: () => { tolerance: number; includeBodyHair: boolean; hairAdd: Set<number>; hairRemove: Set<number> };
  /** The skin on the editor canvas now, at 64x64 (for tagging from the 2D and 3D tabs). */
  getCanvasSkin: () => ImageData | null;
}

export interface PartsSection {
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
    button.addEventListener('click', () => {
      setTagBrush(getTagBrush() === tag ? null : tag);
      setTagFocusPreview(null);
    });
    button.addEventListener('mouseenter', () => setTagFocusPreview(tag === 'empty' ? null : tag));
    button.addEventListener('mouseleave', () => setTagFocusPreview(null));
    chips.set(tag, button);
    el.appendChild(button);
  }
  const brushLine = createEl('div', { className: 'creator-style-parts-brush', role: 'status' });
  const stopBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-parts-stop', title: 'Stop painting parts (Esc)' }, 'Stop');
  const brushText = createEl('span', { className: 'creator-style-parts-brush-text' });
  const underText = createEl('span', { className: 'creator-style-parts-under' });
  brushLine.append(createEl('span', { className: 'creator-style-parts-brush-texts' }, brushText, underText), stopBtn);
  const showUnder = (tag: SkinTag | null) => {
    underText.hidden = tag == null;
    if (tag) underText.textContent = `Under the mouse: ${tag === 'empty' ? 'not a part' : TAG_NAMES[tag]}`;
  };
  showUnder(null);
  creatorScope.track(onTagUnderPointerChanged(showUnder));
  stopBtn.addEventListener('click', () => setTagBrush(null));
  const sync = (enabled: boolean, counts: Record<SkinTag, number> | null, brush: SkinTag | null) => {
    for (const [tag, button] of chips) {
      button.setAttribute('aria-pressed', String(brush === tag));
      button.classList.toggle('active', brush === tag);
      button.disabled = !enabled;
      const n = counts?.[tag] ?? 0;
      button.title = tag === 'empty'
        ? 'Paint pixels as not part of anything'
        : `Point here to see the ${TAG_NAMES[tag].toLowerCase()} on the model${n ? ` (${n} pixels)` : ''}. Click to paint more pixels as ${TAG_NAMES[tag].toLowerCase()}.`;
    }
    brushLine.hidden = brush == null;
    if (brush) {
      brushLine.style.setProperty('--brush-color', brush === 'empty' ? 'transparent' : TAG_COLORS[brush]);
      brushText.textContent = brush === 'empty'
        ? 'Painting: Not a part. Drag on the model to clear pixels.'
        : `Painting: ${TAG_NAMES[brush]}. Drag on the model to mark pixels as ${TAG_NAMES[brush].toLowerCase()}.`;
    }
  };
  return { el, brushLine, sync };
}

function isBlank(skin: ImageData): boolean {
  for (let i = 3; i < skin.data.length; i += 4) if (skin.data[i] !== 0) return false;
  return true;
}

export function createPartsSection(deps: PartsSectionDeps): PartsSection {
  const status = createEl('p', { className: 'creator-style-hint creator-style-parts-status', role: 'status' });
  const detectBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: 'Guess the parts again from the skin (replaces your fixes)' }, 'Detect');
  const saveBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-primary', title: 'Keep these parts with this skin' }, 'Save');
  const hint = createEl('p', { className: 'creator-style-hint' }, 'Point at a part to see it light up on the model. Click one to fix it by painting.');
  const palette = buildPalette();
  const palette2d = buildPalette();
  const save2dBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-primary', title: 'Keep these parts with this skin' }, 'Save');
  const panel2d = createEl('div', { id: 'creator-parts-2d-panel', className: 'creator-canvas-overlays-panel creator-parts-2d-panel creator-mode-panel-hidden', role: 'region', 'aria-label': 'Parts' },
    createEl('div', { className: 'creator-layers-panel-title creator-panel-title' }, 'Parts'),
    createEl('p', { className: 'creator-style-hint creator-parts-2d-hint' }, 'Point at a part to see it. Click one to paint it.'),
    palette2d.el,
    palette2d.brushLine,
    createEl('div', { className: 'creator-style-actions' }, save2dBtn),
  );
  (document.getElementById('creator-upper-right-panels-root')?.parentElement ?? document.body).appendChild(panel2d);
  const body = createEl('div', { className: 'creator-style-parts' },
    createEl('div', { className: 'creator-style-actions' }, detectBtn, saveBtn),
    status,
    hint,
    palette.el,
    palette.brushLine,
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
    detectBtn.disabled = !base;
    saveBtn.disabled = !map || !unsaved;
    save2dBtn.disabled = saveBtn.disabled;
  };

  const detect = () => {
    if (!base) return;
    const hair = deps.getHairOptions();
    setEditedTagMap(detectSkinTags(base, hair));
    edited = false;
    unsaved = true;
    setStatus('Found the parts. Point at each one below to check it.');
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

  detectBtn.addEventListener('click', detect);
  saveBtn.addEventListener('click', () => void save());
  save2dBtn.addEventListener('click', () => void save());
  /** In the 2D and 3D tabs the parts follow the skin on the canvas (loaded or detected). */
  const followCanvas = () => {
    const skin = deps.getCanvasSkin();
    if (!skin || isBlank(skin)) return; // the skin hasn't loaded yet
    setBase(skin, unsaved && edited);
  };
  const inPartsTab = () => document.body.dataset.editMode === '2d' || document.body.dataset.editMode === '3d';
  // A skin opened (or the first one finished loading) while in the 2D/3D tab: find its parts.
  creatorScope.track(creatorSkinLoadSlice.subscribe(() => {
    if (inPartsTab()) followCanvas();
  }));
  creatorScope.track(creatorCanvasSlice.subscribe(() => {
    if (inPartsTab() && (!base || isBlank(base))) followCanvas();
  }));
  creatorScope.track(creatorModeSlice.subscribe((detail) => {
    // The brush carries between the Me, 2D and 3D tabs (they all paint parts), not elsewhere.
    if (detail.mode !== 'style' && detail.mode !== '2d' && detail.mode !== '3d') setTagBrush(null);
    if (detail.mode === '2d' || detail.mode === '3d') followCanvas();
  }));
  if (document.body.dataset.editMode === '2d' || document.body.dataset.editMode === '3d') followCanvas();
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
    body,
    setBase,
    saveIfChanged: async () => { if (unsaved) await save(); },
  };
}
