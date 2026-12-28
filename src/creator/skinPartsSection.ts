/**
 * Me tab › Parts: detect what each pixel of the base skin is (skin, hair, eyes, outfit, ...),
 * show it as colored call-outs, fix it with a brush, and save it with the skin.
 */
import {
  CORE_TAGS,
  countTags,
  isCustomTag,
  tagColor,
  tagForName,
  tagName,
  detectSkinTags,
  skinFingerprint,
  type SkinTag,
} from '../styler/skinTags';
import { createEl } from './dom';
import { creatorCanvasSlice, creatorModeSlice, creatorSkinLoadSlice } from '../state/creatorSlices';
import { creatorScope } from './lifecycle';
import {
  acceptTagSuggestion,
  getEditedTagMap,
  getTagSuggestion,
  isExactColor,
  setTagSkin,
  getTagBrush,
  onTagEditingChanged,
  onTagStrokeEnd,
  setEditedTagMap,
  setExactColor,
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

const CUSTOM_PARTS_KEY = 'blockygotchi.customParts.v1';

/** The skin check page's handle on the parts of the skin on the canvas. */
export interface PartsCheck {
  /** Path of the skin these parts belong to, once its saved parts have loaded (or been detected). */
  readonly skinPath: string | null;
  readonly checked: boolean;
  /** Someone fixed parts by hand since the last save. */
  readonly hasEdits: boolean;
  /** Mark the parts checked (or not) and save them with the skin. */
  setChecked: (checked: boolean) => Promise<void>;
  /** Save if parts were fixed by hand since the last save (not for parts only detected). */
  saveIfEdited: () => Promise<void>;
}

let partsCheck: PartsCheck | null = null;
const partsCheckListeners = new Set<() => void>();

export function getPartsCheck(): PartsCheck | null {
  return partsCheck;
}

/** Notified when the parts load for another skin, are saved, or are marked checked. */
export function onPartsCheckChanged(fn: () => void): () => void {
  partsCheckListeners.add(fn);
  return () => partsCheckListeners.delete(fn);
}

const notifyPartsCheck = () => partsCheckListeners.forEach((fn) => fn());

/** Ideas for the Add a part field; any other name works too. */
const PART_SUGGESTIONS = [
  'Brows', 'Shoes', 'Accessory', 'Flowers', 'Freckles', 'Blush', 'Makeup', 'Glasses', 'Earrings',
  'Necklace', 'Bow', 'Hat', 'Headband', 'Beard', 'Scar', 'Tattoo', 'Gloves', 'Belt', 'Socks',
  'Ears', 'Horns', 'Wings', 'Tail',
];

/** Parts someone added: listed on every skin until removed. */
function loadAddedParts(): SkinTag[] {
  try {
    const list = JSON.parse(localStorage.getItem(CUSTOM_PARTS_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

const addedParts: SkinTag[] = loadAddedParts();
const addedPartsListeners = new Set<() => void>();

function setAddedParts(next: SkinTag[]): void {
  addedParts.splice(0, addedParts.length, ...next);
  try {
    localStorage.setItem(CUSTOM_PARTS_KEY, JSON.stringify(addedParts));
  } catch {
    // Storage full or blocked: the list still works until reload.
  }
  addedPartsListeners.forEach((fn) => fn());
}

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

let paletteCount = 0;

/**
 * The parts as one list, biggest first, each with its color and pixel count; the pressed one is
 * what the brush paints. The core parts are always listed; any other part shows once it has
 * pixels or someone adds it. Erase (no part) stays last.
 */
function buildPalette() {
  const listId = `creator-parts-suggestions-${++paletteCount}`;
  const el = createEl('div', { className: 'creator-style-parts-palette' });
  const list = createEl('div', { className: 'creator-style-parts-list', role: 'group', 'aria-label': 'Paint a part' });
  const addInput = createEl('input', {
    type: 'text',
    className: 'creator-style-parts-add-input',
    placeholder: 'Add a part…',
    'aria-label': 'Add a part',
    maxLength: '24',
  }) as HTMLInputElement;
  addInput.setAttribute('list', listId);
  const suggestions = createEl('datalist', { id: listId });
  const addBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-parts-add-btn', title: 'Add this part and start painting it' }, 'Add');
  const addRow = createEl('div', { className: 'creator-style-parts-add' }, addInput, addBtn, suggestions);
  const exactBtn = createEl('button', {
    type: 'button',
    className: 'creator-tools-panel-btn creator-style-parts-exact',
    role: 'switch',
    title: 'On: suggest every pixel of exactly the color you paint, anywhere on the skin. Off: suggest similar colors and shades nearby.',
  }, createEl('span', {}, 'Exact color'), createEl('span', { className: 'creator-style-parts-exact-track', 'aria-hidden': 'true' }));
  exactBtn.addEventListener('click', () => setExactColor(!isExactColor()));
  el.append(list, exactBtn);

  const brushLine = createEl('div', { className: 'creator-style-parts-brush', role: 'status' });
  const stopBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-style-parts-stop', title: 'Stop painting parts (Esc)' }, 'Stop');
  const brushText = createEl('span', { className: 'creator-style-parts-brush-text' });
  const underText = createEl('span', { className: 'creator-style-parts-under' });
  brushLine.append(createEl('span', { className: 'creator-style-parts-brush-texts' }, brushText, underText), stopBtn);
  const showUnder = (tag: SkinTag | null) => {
    underText.hidden = tag == null;
    if (tag) underText.textContent = `Under the mouse: ${tag === 'empty' ? 'no part' : tagName(tag)}`;
  };
  showUnder(null);
  creatorScope.track(onTagUnderPointerChanged(showUnder));
  stopBtn.addEventListener('click', () => setTagBrush(null));

  type Suggest = { tag: SkinTag; count: number } | null;
  let last: { enabled: boolean; counts: Map<SkinTag, number> | null; brush: SkinTag | null; suggest: Suggest } = { enabled: false, counts: null, brush: null, suggest: null };

  const row = (tag: SkinTag, n: number, enabled: boolean, brush: SkinTag | null) => {
    const erase = tag === 'empty';
    const swatch = createEl('span', { className: 'creator-style-parts-swatch', 'aria-hidden': 'true' });
    swatch.style.background = erase ? 'transparent' : tagColor(tag);
    const name = erase ? 'Erase (no part)' : tagName(tag);
    const button = createEl('button', {
      type: 'button',
      className: 'creator-tools-panel-btn creator-style-parts-chip',
      'aria-pressed': String(brush === tag),
      title: erase
        ? 'Paint pixels as no part'
        : `Point here to see the ${name.toLowerCase()} on the model. Click to paint more pixels as ${name.toLowerCase()}.`,
    }, swatch, createEl('span', { className: 'creator-style-parts-name' }, name));
    if (!erase) button.append(createEl('span', { className: 'creator-style-parts-count', title: `${n} pixels` }, String(n)));
    button.classList.toggle('active', brush === tag);
    button.classList.toggle('creator-style-parts-erase', erase);
    button.disabled = !enabled;
    button.addEventListener('click', () => {
      setTagBrush(getTagBrush() === tag ? null : tag);
      setTagFocusPreview(null);
    });
    button.addEventListener('mouseenter', () => setTagFocusPreview(erase ? null : tag));
    button.addEventListener('mouseleave', () => setTagFocusPreview(null));
    if (isCustomTag(tag) && addedParts.includes(tag) && n === 0) {
      const remove = createEl('button', { type: 'button', className: 'creator-style-parts-remove', title: `Take ${name} off the list`, 'aria-label': `Remove ${name}` }, '×');
      remove.addEventListener('click', (e) => {
        e.stopPropagation();
        if (getTagBrush() === tag) setTagBrush(null);
        setAddedParts(addedParts.filter((t) => t !== tag));
      });
      return createEl('div', { className: 'creator-style-parts-row' }, button, remove);
    }
    const suggest = last.suggest;
    if (suggest && suggest.tag === tag) {
      const accept = createEl('button', {
        type: 'button',
        className: 'creator-tools-panel-btn creator-style-parts-suggest',
        title: `Add ${suggest.count} ${isExactColor() ? 'matching' : 'similar'} pixel${suggest.count === 1 ? '' : 's'} to ${name.toLowerCase()} (Tab). Undo takes them back.`,
      }, `+${suggest.count}`);
      accept.style.setProperty('--suggest-color', tagColor(tag));
      accept.addEventListener('click', () => acceptTagSuggestion());
      return createEl('div', { className: 'creator-style-parts-row' }, button, accept);
    }
    return createEl('div', { className: 'creator-style-parts-row' }, button);
  };

  let renderedKey = '';
  const render = () => {
    const { enabled, counts, brush } = last;
    // Rebuilding the rows under the mouse would swallow a click, so only rebuild when they change.
    const key = JSON.stringify([enabled, brush, last.suggest, isExactColor(), addedParts, counts ? [...counts] : null]);
    if (key === renderedKey) return;
    renderedKey = key;
    const listed = new Set<SkinTag>([...CORE_TAGS, ...addedParts, ...(counts?.keys() ?? [])]);
    if (brush) listed.add(brush);
    listed.delete('empty');
    const order = [...CORE_TAGS, ...addedParts];
    const ranked = [...listed].sort((a, b) =>
      (counts?.get(b) ?? 0) - (counts?.get(a) ?? 0)
      || (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    list.replaceChildren(...ranked.map((t) => row(t, counts?.get(t) ?? 0, enabled, brush)), row('empty', 0, enabled, brush));
    suggestions.replaceChildren(...PART_SUGGESTIONS
      .filter((name) => !listed.has(tagForName(name) ?? ''))
      .map((name) => createEl('option', { value: name })));
    exactBtn.setAttribute('aria-checked', String(isExactColor()));
    exactBtn.disabled = !enabled;
    addInput.disabled = !enabled;
    addBtn.disabled = !enabled;
    brushLine.hidden = brush == null;
    if (brush) {
      brushLine.style.setProperty('--brush-color', brush === 'empty' ? 'transparent' : tagColor(brush));
      brushText.textContent = brush === 'empty'
        ? 'Erasing parts. Drag on the model to clear pixels.'
        : `Painting: ${tagName(brush)}. Drag on the model to mark pixels as ${tagName(brush).toLowerCase()}.`;
    }
  };

  const add = () => {
    const tag = tagForName(addInput.value);
    if (!tag) return;
    addInput.value = '';
    if (!CORE_TAGS.includes(tag) && !addedParts.includes(tag)) setAddedParts([...addedParts, tag]);
    setTagBrush(tag);
  };
  addBtn.addEventListener('click', add);
  addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add();
    }
    e.stopPropagation(); // typing a name mustn't trigger the editor's tool shortcuts
  });
  addedPartsListeners.add(render);
  creatorScope.track(() => addedPartsListeners.delete(render));

  const sync = (enabled: boolean, counts: Map<SkinTag, number> | null, brush: SkinTag | null, suggest: Suggest) => {
    last = { enabled, counts, brush, suggest };
    render();
  };
  return { el, brushLine, addRow, sync };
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
    palette2d.addRow,
    createEl('div', { className: 'creator-style-actions' }, save2dBtn),
    createEl('a', { href: '#/skins', className: 'creator-style-hint creator-parts-check-link', title: 'Go through the wardrobe skins one by one and fix their parts' }, 'Check the wardrobe skins →'),
  );
  (document.getElementById('creator-upper-right-panels-root')?.parentElement ?? document.body).appendChild(panel2d);
  const body = createEl('div', { className: 'creator-style-parts' },
    status,
    hint,
    palette.el,
    palette.brushLine,
    palette.addRow,
    createEl('div', { className: 'creator-style-actions' }, detectBtn, saveBtn),
  );

  let base: ImageData | null = null;
  let fingerprint: string | null = null;
  let edited = false;
  let checked = false;
  /** Set once this skin's parts have loaded or been detected. */
  let loadedPath: string | null = null;
  /** Fixed by hand since the last save. */
  let editedSinceSave = false;
  /** The parts as last saved (or loaded) for this skin; null when they've never been saved. */
  let savedLabels: Uint8Array | null = null;
  let loadToken = 0;

  /** Pixels whose part differs from the saved parts; null when nothing is saved yet. */
  const changedPixels = (): number | null => {
    const map = getEditedTagMap();
    if (!map || !savedLabels) return null;
    let n = 0;
    for (let i = 0; i < map.labels.length; i++) if (map.labels[i] !== savedLabels[i]) n++;
    return n;
  };
  const isDirty = () => getEditedTagMap() != null && changedPixels() !== 0;
  const markSaved = () => {
    const map = getEditedTagMap();
    savedLabels = map ? new Uint8Array(map.labels) : null;
  };

  const setStatus = (text: string) => { status.textContent = text; };

  const sync = () => {
    const map = getEditedTagMap();
    const counts = map ? countTags(map) : null;
    const brush = getTagBrush();
    const suggested = getTagSuggestion();
    const suggest = suggested ? { tag: suggested.tag, count: suggested.pixels.size } : null;
    palette.sync(map != null, counts, brush, suggest);
    palette2d.sync(map != null, counts, brush, suggest);
    detectBtn.disabled = !base;
    const changed = changedPixels();
    const dirty = isDirty();
    const label = !map ? 'Save'
      : changed == null ? 'Save · not saved yet'
        : changed === 0 ? 'All saved'
          : `Save · ${changed} pixel${changed === 1 ? '' : 's'} changed`;
    const title = !map ? 'Nothing to save yet'
      : changed == null ? 'These parts haven\'t been saved with this skin yet'
        : changed === 0 ? 'Nothing has changed since the last save'
          : 'Keep these parts with this skin';
    for (const btn of [saveBtn, save2dBtn]) {
      btn.disabled = !dirty;
      btn.textContent = label;
      btn.title = title;
      btn.classList.toggle('creator-style-parts-save-dirty', dirty);
    }
  };

  const detect = () => {
    if (!base) return;
    const hair = deps.getHairOptions();
    setEditedTagMap(detectSkinTags(base, hair));
    edited = false;
    checked = false;
    editedSinceSave = false;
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
    const where = await saveSkinTags(map, fp, edited, await libraryPathFor(fp), checked);
    if (fp !== fingerprint) return;
    markSaved();
    editedSinceSave = false;
    notifyPartsCheck();
    const file = libraryTagsPath(deps.getSkinPath())?.split('/').pop();
    setStatus(where === 'library' && file ? `Saved with the skin as ${file}.` : 'Saved in this browser.');
    sync();
  };

  const setBase = (next: ImageData, carry = false) => {
    base = next;
    setTagSkin(next);
    const fp = skinFingerprint(next);
    if (fp === fingerprint) return;
    fingerprint = fp;
    loadedPath = null;
    notifyPartsCheck();
    if (carry && getEditedTagMap()) {
      savedLabels = null;
      setStatus('Parts kept for the applied look. Save to keep them with it.');
      sync();
      return;
    }
    const token = ++loadToken;
    setStatus('Looking for saved parts…');
    void loadSkinTags(fp, deps.getSkinPath()).then((saved) => {
      if (token !== loadToken) return;
      loadedPath = deps.getSkinPath();
      if (saved && !saved.stale) {
        setEditedTagMap(saved.map);
        edited = saved.edited;
        checked = saved.checked;
        editedSinceSave = false;
        markSaved();
        notifyPartsCheck();
        setStatus(saved.source === 'library' ? 'Parts loaded from the file saved with this skin.' : 'Parts loaded from this browser.');
        sync();
        return;
      }
      savedLabels = null;
      detect();
      notifyPartsCheck();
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
    setBase(skin, isDirty() && edited);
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
    editedSinceSave = true;
    notifyPartsCheck();
    setStatus(isDirty() ? 'Changed. Save to keep these parts with the skin.' : 'Back to the saved parts.');
    sync();
  }));
  partsCheck = {
    get skinPath() { return loadedPath; },
    get checked() { return checked; },
    get hasEdits() { return editedSinceSave && isDirty(); },
    setChecked: async (next) => {
      if (!getEditedTagMap()) return;
      checked = next;
      await save();
      if (next) setStatus('Checked, and saved with the skin.');
    },
    saveIfEdited: async () => { if (editedSinceSave && isDirty()) await save(); },
  };
  creatorScope.track(() => {
    setTagBrush(null);
    setEditedTagMap(null);
    panel2d.remove();
    partsCheck = null;
  });
  sync();

  return {
    body,
    setBase,
    saveIfChanged: async () => { if (isDirty()) await save(); },
  };
}
