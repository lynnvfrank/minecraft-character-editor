/**
 * The character as Me plus what Me wears. Me is hair, eyes and skin, each taken from a skin and
 * optionally recolored; what is worn is a top, a bottom, shoes and accessories, each taken from a
 * skin. The Me tab shows Me in underwear, every other tab shows Me dressed.
 *
 * The creator has one canvas, which may also hold a skin that was opened or painted by hand.
 * Every skin this module writes is remembered with the choices that made it, so it can tell its
 * own skins from those, and undo and redo bring the choices back with the pixels.
 */
import { RESOLUTION_MULTIPLIER, SKIN_SIZE, WORK_SIZE } from '../skin';
import type { ArmModel } from '../skin/armModel';
import { creatorCanvasSlice, creatorModeSlice, creatorSkinLoadSlice } from '../state/creatorSlices';
import { dressMe, GARMENT_SLOTS, type GarmentSlot } from '../styler/dressMe';
import { recolorEyes } from '../styler/eyeColor';
import { eyeKeys, regionsFromTags, STYLE_PARTS, type StylePart, type TaggedSkin } from '../styler/mixParts';
import { styleSkin, type RGB } from '../styler/skinStyler';
import type { EditMode } from './api';
import type { DisposableScope } from './lifecycle';
import { sameSkin } from './shownSkins';
import { ensureStyleSource, onStyleSourcesChanged } from './styleSources';

/** The skin the app starts with: a stand-in until Me is shown, and where a first Me comes from. */
export const STARTER_SKIN_PATH = '/wardrobe/skins/2024_03_25_sasha-base--updated--22427415.png';

export type MePart = StylePart;
export const ME_PARTS = STYLE_PARTS;
export { GARMENT_SLOTS, type GarmentSlot };

export interface DressingState {
  /** The skin each part of Me comes from; null for none (no hair) or a plain default. */
  me: Record<MePart, string | null>;
  /** A color of your own for a part, as #rrggbb; null keeps the part's own color. */
  colors: Record<MePart, string | null>;
  /** The skin each worn piece comes from; null for nothing (underwear shows). */
  worn: Record<GarmentSlot, string | null>;
}

export type DressingPatch = {
  me?: Partial<DressingState['me']>;
  colors?: Partial<DressingState['colors']>;
  worn?: Partial<DressingState['worn']>;
};

/** Me in underwear, or Me wearing the pieces. */
export type DressingView = 'me' | 'dressed';
/** The Wardrobe tab shows outfits for Me, or whole skins as they are. */
export type WardrobeView = 'outfits' | 'lineup' | 'runway' | 'skins';
const WARDROBE_VIEWS: readonly WardrobeView[] = ['outfits', 'lineup', 'runway', 'skins'];

export type DressingDeps = {
  getSkinCanvas: () => HTMLCanvasElement;
  /** Put a skin on the canvas and refresh everything that shows it. */
  writeCanvas: (work: Uint8ClampedArray) => void;
  pushUndoLoad: (before: Uint8ClampedArray, after: Uint8ClampedArray) => void;
  updateUndoRedoButtons: () => void;
  getEditMode: () => EditMode;
  /** The arm width the user asked for; null on Auto. */
  getChosenArms: () => ArmModel | null;
};

const STORAGE_KEY = 'blockygotchi.dressing.v1';
const VIEW_KEY = 'blockygotchi.wardrobeView.v1';
const REMEMBERED_LOOKS = 40;

function emptyState(): DressingState {
  return {
    me: { hair: STARTER_SKIN_PATH, eyes: STARTER_SKIN_PATH, skin: STARTER_SKIN_PATH },
    colors: { hair: null, eyes: null, skin: null },
    worn: { top: null, bottom: null, shoes: null, accessory: null },
  };
}

const pathOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const colorOrNull = (v: unknown): string | null => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);

/** Read saved choices; anything missing or malformed falls back to the starting Me. */
export function parseDressingState(raw: string | null): DressingState {
  const state = emptyState();
  if (!raw) return state;
  try {
    const data = JSON.parse(raw) as Partial<Record<keyof DressingState, Record<string, unknown>>>;
    for (const part of ME_PARTS) {
      if (data.me && part in data.me) state.me[part] = pathOrNull(data.me[part]);
      state.colors[part] = colorOrNull(data.colors?.[part]);
    }
    for (const slot of GARMENT_SLOTS) state.worn[slot] = pathOrNull(data.worn?.[slot]);
  } catch {
    return emptyState();
  }
  return state;
}

export function mergeDressing(state: DressingState, patch: DressingPatch | null): DressingState {
  return {
    me: { ...state.me, ...patch?.me },
    colors: { ...state.colors, ...patch?.colors },
    worn: { ...state.worn, ...patch?.worn },
  };
}

const sameState = (a: DressingState, b: DressingState) => JSON.stringify(a) === JSON.stringify(b);

function hexToRgb(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A 64x64 skin at the canvas's working resolution. */
function toWorkSize(skin: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(WORK_SIZE * WORK_SIZE * 4);
  for (let y = 0; y < WORK_SIZE; y++) {
    const row = Math.floor(y / RESOLUTION_MULTIPLIER) * SKIN_SIZE;
    for (let x = 0; x < WORK_SIZE; x++) {
      const from = (row + Math.floor(x / RESOLUTION_MULTIPLIER)) * 4;
      out.set(skin.subarray(from, from + 4), (y * WORK_SIZE + x) * 4);
    }
  }
  return out;
}

let state = parseDressingState(readStorage(STORAGE_KEY));
let wardrobeView: WardrobeView = WARDROBE_VIEWS.find((v) => v === readStorage(VIEW_KEY)) ?? 'outfits';
let deps: DressingDeps | null = null;
let dressedOfMe: { me: Uint8ClampedArray; dressed: Uint8ClampedArray; state: DressingState } | null = null;
const listeners = new Set<() => void>();
/** Skins this module put on the canvas, newest first, with the choices that made them. */
let looks: { pixels: Uint8ClampedArray; state: DressingState; view: DressingView }[] = [];
/** The canvas as it was before something was pointed at to try on. */
let beforeTry: Uint8ClampedArray | null = null;
let renderToken = 0;
let writing = false;
let settled: Promise<void> = Promise.resolve();
/** Skins opened this visit; the first one, when it is the starter, is only a stand-in for Me. */
let skinsLoaded = 0;
let standIn: Uint8ClampedArray | null = null;

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage full or blocked: the choices still hold until the page is closed.
  }
}

const notify = () => listeners.forEach((fn) => fn());

export function getDressingState(): DressingState {
  return state;
}

/** Notified when the choices change, and when the canvas changes hands (ours or not). */
export function onDressingChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getWardrobeView(): WardrobeView {
  return wardrobeView;
}

export function setWardrobeView(next: WardrobeView): void {
  if (next === wardrobeView) return;
  wardrobeView = next;
  writeStorage(VIEW_KEY, next);
  document.body.dataset.wardrobeView = next;
  notify();
}

/** Tabs where the character is put together from Me and the pieces. */
function isDressingMode(mode: EditMode): boolean {
  return mode === 'style' || (mode === 'wardrobe' && wardrobeView !== 'skins');
}

const viewFor = (mode: EditMode): DressingView => (mode === 'style' ? 'me' : 'dressed');

function canvasPixels(): Uint8ClampedArray | null {
  const c2d = deps?.getSkinCanvas().getContext('2d', { willReadFrequently: true });
  return c2d ? c2d.getImageData(0, 0, WORK_SIZE, WORK_SIZE).data : null;
}

function lookOnCanvas(): (typeof looks)[number] | null {
  const now = canvasPixels();
  return (now && looks.find((l) => sameSkin(l.pixels, now))) ?? null;
}

/** The canvas shows Me (dressed or not), or the starter skin standing in for Me. */
export function isShowingMe(): boolean {
  if (lookOnCanvas()) return true;
  const now = canvasPixels();
  return now != null && standIn != null && sameSkin(now, standIn);
}

/**
 * Me in the given choices, as a 64x64 skin with its tags; null when Me's skins can't be read.
 * Pieces whose skin can't be read are left off.
 */
export async function composeDressing(from: DressingState, view: DressingView): Promise<TaggedSkin | null> {
  const paths = [...ME_PARTS.map((p) => from.me[p]), ...(view === 'dressed' ? GARMENT_SLOTS.map((s) => from.worn[s]) : [])];
  const loaded = new Map<string, TaggedSkin | null>();
  await Promise.all([...new Set(paths)].filter((p): p is string => p != null).map(async (p) => loaded.set(p, await ensureStyleSource(p))));
  const source = (path: string | null) => (path ? loaded.get(path) ?? null : null);
  const me = { hair: source(from.me.hair), eyes: source(from.me.eyes), skin: source(from.me.skin) };
  const worn = view === 'dressed'
    ? Object.fromEntries(GARMENT_SLOTS.map((slot) => [slot, source(from.worn[slot])]))
    : {};
  let skin = dressMe(me, worn, { arms: deps?.getChosenArms() ?? null });
  const { hair, eyes, skin: tone } = from.colors;
  if (hair || tone) {
    const styled = styleSkin(skin.pixels, {
      regions: regionsFromTags(skin),
      targetHairColor: hair ? hexToRgb(hair) : null,
      targetSkinColor: tone ? hexToRgb(tone) : null,
      includeBodyHair: true,
    });
    skin = { pixels: styled.image, tags: skin.tags };
  }
  if (eyes) skin = { pixels: recolorEyes(skin.pixels, hexToRgb(eyes), eyeKeys(skin.tags)).image, tags: skin.tags };
  return skin;
}

/** Put Me on the canvas; with `undoFrom`, as one undo step from those pixels. */
function render(from: DressingState, view: DressingView, undoFrom: Uint8ClampedArray | null = null): Promise<void> {
  const token = ++renderToken;
  settled = (async () => {
    const skin = await composeDressing(from, view).catch((err) => {
      console.error('[dressing] could not put Me together', err);
      return null;
    });
    if (!skin || token !== renderToken || !deps) return;
    const work = toWorkSize(skin.pixels.data);
    // Me is only undressed on the Me tab: have the dressed skin ready for saving and for leaving.
    const dressed = view === 'me' ? await composeDressing(from, 'dressed').catch(() => null) : null;
    if (token !== renderToken || !deps) return;
    if (dressed) dressedOfMe = { me: work, dressed: toWorkSize(dressed.pixels.data), state: mergeDressing(from, null) };
    looks = [{ pixels: work, state: mergeDressing(from, null), view }, ...looks.filter((l) => !sameSkin(l.pixels, work))].slice(0, REMEMBERED_LOOKS);
    const current = canvasPixels();
    if (!current || !sameSkin(current, work)) {
      writing = true;
      try {
        deps.writeCanvas(work);
      } finally {
        writing = false;
      }
    }
    // Pointing at a choice may already have put it on: keeping it is still a step to undo.
    if (undoFrom && !sameSkin(undoFrom, work)) {
      deps.pushUndoLoad(undoFrom, work);
      deps.updateUndoRedoButtons();
    }
  })();
  return settled;
}

/** Me dressed, while the canvas shows Me before getting dressed; null when it shows anything else. */
export function dressedPixelsNow(): Uint8ClampedArray | null {
  const now = canvasPixels();
  return now && dressedOfMe && sameSkin(now, dressedOfMe.me) ? dressedOfMe.dressed : null;
}

/** Leaving the creator from the Me tab: the character goes out dressed. */
export function dressBeforeLeaving(): void {
  const dressed = dressedPixelsNow();
  if (!dressed || !dressedOfMe || !deps) return;
  looks = [{ pixels: dressed, state: dressedOfMe.state, view: 'dressed' as const }, ...looks.filter((l) => !sameSkin(l.pixels, dressed))].slice(0, REMEMBERED_LOOKS);
  writing = true;
  try {
    deps.writeCanvas(dressed);
  } finally {
    writing = false;
  }
}

/** Resolves once the skin being put together has reached the canvas. */
export function dressingSettled(): Promise<void> {
  return settled;
}

/** Point at something to see it on; null puts back what was there. */
export function tryDressing(patch: DressingPatch | null): void {
  if (!deps) return;
  if (!patch) {
    if (!beforeTry) return;
    renderToken++;
    const back = beforeTry;
    beforeTry = null;
    const current = canvasPixels();
    if (back && current && !sameSkin(back, current)) {
      writing = true;
      try {
        deps.writeCanvas(back);
      } finally {
        writing = false;
      }
    }
    return;
  }
  beforeTry ??= canvasPixels()?.slice() ?? null;
  void render(mergeDressing(state, patch), viewFor(deps.getEditMode()));
}

/** Keep a choice: it is saved, shown, and can be undone. */
export function applyDressing(patch: DressingPatch): void {
  if (!deps) return;
  const before = beforeTry ?? canvasPixels()?.slice() ?? null;
  beforeTry = null;
  state = mergeDressing(state, patch);
  writeStorage(STORAGE_KEY, JSON.stringify(state));
  notify();
  void render(state, viewFor(deps.getEditMode()), before).then(notify);
}

/** Put Me together again as shown now (the arm width changed). */
export function redressMe(): void {
  if (!deps) return;
  const look = lookOnCanvas();
  void render(look?.state ?? state, look?.view ?? viewFor(deps.getEditMode())).then(notify);
}

/** Take the canvas back from a skin that was opened or painted (undoable). */
export function showMe(): void {
  applyDressing({});
}

/** Everything a skin wears, as one patch; pieces it doesn't have are taken off. */
export function wholeOutfit(path: string | null): DressingPatch {
  return { worn: { top: path, bottom: path, shoes: path, accessory: path } };
}

/** All of Me from one skin, in its own colors. */
export function wholeMe(path: string): DressingPatch {
  return { me: { hair: path, eyes: path, skin: path }, colors: { hair: null, eyes: null, skin: null } };
}

/** Wire the module to the creator for this visit. */
export function initDressing(next: DressingDeps, scope: DisposableScope): void {
  deps = next;
  document.body.dataset.wardrobeView = wardrobeView;

  /** Show the view that belongs to the tab, when the canvas is Me's to show. */
  const showForMode = (mode: EditMode): void => {
    const look = lookOnCanvas();
    const want = viewFor(mode);
    if (look) {
      if (look.view !== want) void render(look.state, want).then(notify);
    } else if (isDressingMode(mode) && isShowingMe()) void render(state, want).then(notify);
  };

  scope.track(creatorModeSlice.subscribe((detail) => {
    tryDressing(null);
    // Leaving the Me tab dresses Me again, wherever it leads; other tabs only show Me when asked.
    if (isDressingMode(detail.mode) || detail.previousMode === 'style') showForMode(detail.mode);
    notify();
  }));

  scope.track(creatorSkinLoadSlice.subscribe((detail) => {
    if (writing || typeof detail?.path !== 'string') return;
    skinsLoaded++;
    standIn = skinsLoaded === 1 && detail.path === STARTER_SKIN_PATH ? canvasPixels()?.slice() ?? null : null;
    beforeTry = null;
    showForMode(next.getEditMode());
    notify();
  }));

  // Undo and redo change the canvas under us: take back the choices that made what is shown.
  let wasMe = isShowingMe();
  scope.track(creatorCanvasSlice.subscribe(() => {
    const mode = next.getEditMode();
    if (writing) return;
    // The pointer may still rest on a choice: what was tried is gone, so there is nothing to put back.
    if (beforeTry) {
      beforeTry = null;
      renderToken++;
    }
    if (!isDressingMode(mode)) return;
    const look = lookOnCanvas();
    const isMe = look != null || isShowingMe();
    const changed = look != null && !sameState(look.state, state);
    if (changed) {
      state = mergeDressing(look.state, null);
      writeStorage(STORAGE_KEY, JSON.stringify(state));
    }
    if (look && look.view !== viewFor(mode)) void render(look.state, viewFor(mode));
    if (changed || isMe !== wasMe) notify();
    wasMe = isMe;
  }));

  // Parts of a skin Me uses were marked again: put Me together again from them.
  scope.track(onStyleSourcesChanged(() => {
    const look = lookOnCanvas();
    if (look) void render(look.state, look.view).then(notify);
  }));

  scope.track(() => {
    deps = null;
    beforeTry = null;
    renderToken++;
  });
  showForMode(next.getEditMode());
}
