/**
 * Me tab › My Me's: save the skin you have now as a named Me (with its part tags), choose which
 * parts it keeps, and wear it in the Wardrobe so those parts stay while you swap the rest.
 */
import { convertArmLayout } from '../skin/armConvert';
import { detectArmModelFromRGBA, type ArmModel } from '../skin/armModel';
import { WORK_SIZE } from '../skin/coordinates';
import { cloneTagMap, tagColor, tagName, skinFingerprint, type SkinTag, type SkinTagMap } from '../styler/skinTags';
import {
  DEFAULT_LOCKS,
  lockableTags,
  applyLockedParts,
  nextMeName,
  parseLibrary,
  serializeLibrary,
  type MyMe,
  type MyMeLibrary,
} from '../styler/myMe';
import { createEl } from './dom';
import { creatorScope } from './lifecycle';
import { saveSkinTags } from './skinTagStore';

const STORAGE_KEY = 'blockygotchi.myMes.v1';

let library: MyMeLibrary = loadLibrary();
/** Pixels of the worn Me, decoded from its PNG. */
let wornPixels: { id: string; data: Uint8ClampedArray } | null = null;
const wornListeners = new Set<() => void>();

function loadLibrary(): MyMeLibrary {
  try {
    return parseLibrary(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { entries: [], activeId: null };
  }
}

/** False when the browser is out of room. */
function storeLibrary(): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, serializeLibrary(library));
    return true;
  } catch {
    return false;
  }
}

function wornMe(): MyMe | null {
  return library.entries.find((e) => e.id === library.activeId) ?? null;
}

/**
 * Wardrobe final pass: the worn Me's locked parts laid over the composed outfit, or null when
 * no Me is worn (or its pixels are still loading).
 */
export function applyWornMe(work: ImageData): ImageData | null {
  const me = wornMe();
  if (!me || !wornPixels || wornPixels.id !== me.id || me.locks.length === 0) return null;
  if (work.width !== WORK_SIZE || work.height !== WORK_SIZE) return null;
  const out = new ImageData(WORK_SIZE, WORK_SIZE);
  const fitted = fitWornMe(wornPixels, me, detectArmModelFromRGBA(work.data, WORK_SIZE));
  out.data.set(applyLockedParts(work.data, fitted.data, WORK_SIZE, fitted.tags, me.locks));
  return out;
}

/** The worn Me with its arms laid out like the outfit's, so locked skin lands on the right pixels. */
function fitWornMe(worn: { data: Uint8ClampedArray }, me: MyMe, to: ArmModel | null): { data: Uint8ClampedArray; tags: SkinTagMap } {
  const from = detectArmModelFromRGBA(worn.data, WORK_SIZE);
  if (!from || !to || from === to) return { data: worn.data, tags: me.tags };
  return {
    data: convertArmLayout(worn.data, from, to, { size: WORK_SIZE }),
    tags: { labels: convertArmLayout(me.tags.labels, from, to, { stride: 1 }) },
  };
}

/** Notified when the worn Me, or what it locks, changes. */
export function onWornMeChanged(fn: () => void): () => void {
  wornListeners.add(fn);
  return () => wornListeners.delete(fn);
}

async function decodeSkin(url: string): Promise<Uint8ClampedArray | null> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = WORK_SIZE;
    canvas.height = WORK_SIZE;
    const c2d = canvas.getContext('2d', { willReadFrequently: true });
    if (!c2d) return null;
    c2d.imageSmoothingEnabled = false;
    c2d.drawImage(img, 0, 0, WORK_SIZE, WORK_SIZE);
    return c2d.getImageData(0, 0, WORK_SIZE, WORK_SIZE).data;
  } catch {
    return null;
  }
}

/** Decode the worn Me (if needed) and tell the Wardrobe to recompose. */
async function refreshWorn(): Promise<void> {
  const me = wornMe();
  if (me && wornPixels?.id !== me.id) {
    const data = await decodeSkin(me.skin);
    if (wornMe()?.id !== me.id) return;
    wornPixels = data ? { id: me.id, data } : null;
  }
  wornListeners.forEach((fn) => fn());
}

function encodeSkin(work: Uint8ClampedArray): string {
  const canvas = document.createElement('canvas');
  canvas.width = WORK_SIZE;
  canvas.height = WORK_SIZE;
  const c2d = canvas.getContext('2d');
  if (!c2d) throw new Error('No 2D canvas');
  const img = c2d.createImageData(WORK_SIZE, WORK_SIZE);
  img.data.set(work);
  c2d.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

/** Small face picture (head front plus hat layer) for the list. */
function faceThumb(skinUrl: string): HTMLCanvasElement {
  const canvas = createEl('canvas', { className: 'creator-me-thumb', width: '8', height: '8', 'aria-hidden': 'true' });
  const img = new Image();
  img.onload = () => {
    const c2d = canvas.getContext('2d');
    if (!c2d) return;
    const s = img.naturalWidth / 64;
    c2d.imageSmoothingEnabled = false;
    c2d.drawImage(img, 8 * s, 8 * s, 8 * s, 8 * s, 0, 0, 8, 8);
    c2d.drawImage(img, 40 * s, 8 * s, 8 * s, 8 * s, 0, 0, 8, 8);
  };
  img.src = skinUrl;
  return canvas;
}

export interface MyMesDeps {
  /** The skin as shown in the Me tab now (working resolution, no overlays), or null. */
  getCurrentSkin: () => Uint8ClampedArray | null;
  /** Part tags of that skin (detected if none were made yet), or null. */
  getCurrentTags: () => SkinTagMap | null;
  /** Put a Me's skin on the editor canvas (undoable). */
  openSkin: (work: Uint8ClampedArray) => void;
}

export interface MyMesSection {
  body: HTMLElement;
}

export function createMyMesSection(deps: MyMesDeps): MyMesSection {
  const nameInput = createEl('input', {
    type: 'text',
    className: 'creator-me-name',
    maxlength: '40',
    'aria-label': 'Name for the new Me',
    placeholder: nextMeName(library.entries),
  });
  const makeBtn = createEl('button', {
    type: 'button',
    className: 'creator-tools-panel-btn creator-style-primary',
    title: 'Save the skin you have now as a new Me, with its parts',
  }, 'Make it me');
  const status = createEl('p', { className: 'creator-style-hint', role: 'status' });
  const list = createEl('div', { className: 'creator-me-list', role: 'list', 'aria-label': 'My Me\'s' });
  const details = createEl('div', { className: 'creator-me-details' });
  const body = createEl('div', { className: 'creator-me-section' },
    createEl('div', { className: 'creator-me-make' }, nameInput, makeBtn),
    status,
    list,
    details,
  );

  let selectedId: string | null = library.activeId ?? library.entries[0]?.id ?? null;
  const setStatus = (text: string) => { status.textContent = text; };
  const selected = () => library.entries.find((e) => e.id === selectedId) ?? null;

  const persist = (): boolean => {
    if (storeLibrary()) return true;
    setStatus('This browser is out of room for more Me\'s. Delete one to make space.');
    return false;
  };

  const render = () => {
    nameInput.placeholder = nextMeName(library.entries);
    list.replaceChildren(...library.entries.map((e) => {
      const worn = e.id === library.activeId;
      const row = createEl('button', {
        type: 'button',
        role: 'listitem',
        className: 'creator-me-row',
        'aria-current': e.id === selectedId ? 'true' : 'false',
        title: worn ? `${e.name} (worn in the Wardrobe)` : e.name,
      }, faceThumb(e.skin), createEl('span', { className: 'creator-me-row-name' }, e.name),
      ...(worn ? [createEl('span', { className: 'creator-me-worn-badge' }, 'Worn')] : []));
      row.classList.toggle('selected', e.id === selectedId);
      row.addEventListener('click', () => {
        selectedId = e.id;
        render();
      });
      return row;
    }));
    renderDetails();
  };

  const renderDetails = () => {
    const me = selected();
    if (!me) {
      details.replaceChildren(createEl('p', { className: 'creator-style-hint' },
        library.entries.length ? '' : 'Put together a look you like, then make it yours. Each Me keeps its own parts.'));
      return;
    }
    const wear = createEl('input', { type: 'checkbox', id: 'creator-me-wear' });
    wear.checked = me.id === library.activeId;
    wear.addEventListener('change', () => {
      library.activeId = wear.checked ? me.id : null;
      persist();
      setStatus(wear.checked
        ? `Wearing ${me.name}. Outfits you pick in the Wardrobe keep its locked parts.`
        : 'Not wearing a Me. The Wardrobe shows outfits as they are.');
      render();
      void refreshWorn();
    });
    const chips = lockableTags(me.tags).map((tag: SkinTag) => {
      const on = me.locks.includes(tag);
      const swatch = createEl('span', { className: 'creator-style-parts-swatch', 'aria-hidden': 'true' });
      swatch.style.background = tagColor(tag);
      const chip = createEl('button', {
        type: 'button',
        className: 'creator-tools-panel-btn creator-style-parts-chip creator-me-lock',
        'aria-pressed': String(on),
        title: on ? `${tagName(tag)} stays from ${me.name}` : `${tagName(tag)} comes from the Wardrobe`,
      }, swatch, createEl('span', {}, tagName(tag)), createEl('span', { className: 'creator-me-lock-mark', 'aria-hidden': 'true' }, on ? '🔒' : ''));
      chip.classList.toggle('active', on);
      chip.addEventListener('click', () => {
        me.locks = on ? me.locks.filter((t) => t !== tag) : [...me.locks, tag];
        me.updated = Date.now();
        persist();
        renderDetails();
        if (me.id === library.activeId) void refreshWorn();
      });
      return chip;
    });
    const openBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: `Put ${me.name} on the editor to change it` }, 'Open');
    openBtn.addEventListener('click', () => void open(me));
    const updateBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: `Replace ${me.name} with the skin you have now (keeps its name and locks)` }, 'Update');
    updateBtn.addEventListener('click', () => update(me));
    const renameBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: 'Rename' }, 'Rename');
    renameBtn.addEventListener('click', () => rename(me));
    const deleteBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: `Delete ${me.name}` }, 'Delete');
    deleteBtn.addEventListener('click', () => remove(me, deleteBtn));
    details.replaceChildren(
      createEl('label', { for: wear.id, className: 'creator-style-row creator-style-lock' }, wear, ` Wear ${me.name} in the Wardrobe`),
      createEl('p', { className: 'creator-style-hint creator-me-locks-hint' }, 'Locked parts stay; the rest comes from the Wardrobe.'),
      createEl('div', { className: 'creator-style-parts-palette', role: 'group', 'aria-label': `Parts ${me.name} keeps` }, ...chips),
      createEl('div', { className: 'creator-me-actions' }, openBtn, updateBtn, renameBtn, deleteBtn),
    );
  };

  /** The skin and tags as they are now; tags are also saved for that skin so they reload with it. */
  const capture = (): { skin: string; tags: SkinTagMap; pixels: Uint8ClampedArray } | null => {
    const pixels = deps.getCurrentSkin();
    const tags = deps.getCurrentTags();
    if (!pixels || !tags) {
      setStatus('Open a skin first (pick one in the Wardrobe).');
      return null;
    }
    return { skin: encodeSkin(pixels), tags: cloneTagMap(tags), pixels };
  };

  const rememberTags = (pixels: Uint8ClampedArray, tags: SkinTagMap) => {
    const small = new ImageData(64, 64);
    const scale = WORK_SIZE / 64;
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) small.data.set(pixels.subarray(((y * scale) * WORK_SIZE + x * scale) * 4, ((y * scale) * WORK_SIZE + x * scale) * 4 + 4), (y * 64 + x) * 4);
    void saveSkinTags(tags, skinFingerprint(small), true, null);
  };

  const make = () => {
    const shot = capture();
    if (!shot) return;
    const now = Date.now();
    const name = nameInput.value.trim() || nextMeName(library.entries);
    const me: MyMe = {
      id: `me-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      created: now,
      updated: now,
      skin: shot.skin,
      tags: shot.tags,
      locks: [...DEFAULT_LOCKS],
    };
    library.entries.push(me);
    if (!persist()) {
      library.entries.pop();
      return;
    }
    rememberTags(shot.pixels, shot.tags);
    nameInput.value = '';
    selectedId = me.id;
    setStatus(`Made ${name}. Pick the parts it keeps, then wear it in the Wardrobe.`);
    render();
  };

  const update = (me: MyMe) => {
    const shot = capture();
    if (!shot) return;
    const before = { skin: me.skin, tags: me.tags, updated: me.updated };
    Object.assign(me, { skin: shot.skin, tags: shot.tags, updated: Date.now() });
    if (!persist()) {
      Object.assign(me, before);
      return;
    }
    rememberTags(shot.pixels, shot.tags);
    if (wornPixels?.id === me.id) wornPixels = null;
    setStatus(`Updated ${me.name} to the skin you have now.`);
    render();
    if (me.id === library.activeId) void refreshWorn();
  };

  const open = async (me: MyMe) => {
    const data = await decodeSkin(me.skin);
    if (!data) {
      setStatus(`Couldn't read ${me.name}'s skin.`);
      return;
    }
    deps.openSkin(data);
    setStatus(`${me.name} is on the editor. Change it, then Update to keep the changes.`);
  };

  const rename = (me: MyMe) => {
    const input = createEl('input', { type: 'text', className: 'creator-me-name', maxlength: '40', 'aria-label': `New name for ${me.name}` });
    input.value = me.name;
    const done = (keep: boolean) => {
      const name = input.value.trim();
      if (keep && name && name !== me.name) {
        me.name = name;
        me.updated = Date.now();
        persist();
      }
      render();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') done(true);
      if (e.key === 'Escape') done(false);
    });
    input.addEventListener('blur', () => done(true));
    details.querySelector('.creator-me-actions')?.replaceChildren(input);
    input.focus();
    input.select();
  };

  /** Two clicks: the first turns the button into a confirm. */
  const remove = (me: MyMe, button: HTMLButtonElement) => {
    if (button.dataset.confirm !== 'true') {
      button.dataset.confirm = 'true';
      button.textContent = 'Sure?';
      button.title = `Click again to delete ${me.name} for good`;
      window.setTimeout(() => {
        if (!button.isConnected) return;
        button.dataset.confirm = 'false';
        button.textContent = 'Delete';
      }, 3000);
      return;
    }
    library.entries = library.entries.filter((e) => e.id !== me.id);
    const wasWorn = library.activeId === me.id;
    if (wasWorn) library.activeId = null;
    persist();
    selectedId = library.entries[0]?.id ?? null;
    setStatus(`Deleted ${me.name}.`);
    render();
    if (wasWorn) void refreshWorn();
  };

  makeBtn.addEventListener('click', make);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') make();
  });
  creatorScope.track(() => {
    wornPixels = null;
  });
  render();
  void refreshWorn();
  return { body };
}
