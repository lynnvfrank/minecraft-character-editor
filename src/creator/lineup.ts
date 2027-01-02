/**
 * The Wardrobe's stage, in two views. Both fill the screen with models wearing outfits from the
 * marked skins, so looks are compared instead of tried on one by one:
 *
 *  - Lineup: five models stand in a row, five outfits at a time.
 *  - Runway: models walk down one after another, and the looks keep coming.
 *
 * A liked look goes into the selection, which can be looked at on its own in either view and
 * emptied again. From there a look can be added to the wardrobe. A look can also be set aside
 * (it stops showing up). On the big screen a look is only liked or not; wearing it, whole or
 * one piece, is offered while the selection is being looked at. The models are copies of Me,
 * with or without hair, or with a blank head.
 *
 * This module holds which outfits are on stage and what was liked; the models themselves are put
 * in the scene by `controllers/lineupController.ts`.
 */
import type { TaggedSkin } from '../styler/mixParts';
import { countGarment } from '../styler/dressMe';
import { pickableSkins } from './choicePanel';
import { composeDressing, getDressingState, getWardrobeView, mergeDressing, onDressingChanged, wholeOutfit } from './dressing';
import { ensureStyleSource } from './styleSources';

/** Models in the lineup's row. */
export const LINEUP_SIZE = 5;
/** Models loaded for the stage: the runway has more out at a time than the lineup. */
export const STAGE_MODEL_COUNT = 8;

/** A skin needs at least this much marked clothing to be worth a place. */
const MIN_OUTFIT_PIXELS = 12;

const FLAGGED_KEY = 'blockygotchi.flaggedOutfits.v1';
const SET_ASIDE_KEY = 'blockygotchi.setAsideOutfits.v1';
const WARDROBE_KEY = 'blockygotchi.wardrobeOutfits.v1';
const MODELS_KEY = 'blockygotchi.stageModels.v1';

export type StageMode = 'lineup' | 'runway';

/** Who wears the outfits: Me, Me without hair, or a plain head (no hair, stand-in eyes) in many skin tones. */
export type StageModels = 'me' | 'bald' | 'blank';
export const STAGE_MODELS: Record<StageModels, string> = {
  me: 'Me',
  bald: 'Me, no hair',
  blank: 'Plain heads, many skin tones',
};
const BLANK_TONES = ['#f6d7c3', '#e8b896', '#c98f68', '#a56a45', '#7a4a2e', '#4f2f1f'] as const;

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
    // storage blocked: the choice holds until the page is closed
  }
}

export function parseFlagged(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? [...new Set(parsed.filter((p): p is string => typeof p === 'string'))] : [];
  } catch {
    return [];
  }
}

/** The outfits of one lineup: `size` in a row starting at `start`, going round at the end. */
export function lineupSlice(outfits: readonly string[], start: number, size: number): string[] {
  if (outfits.length <= size) return [...outfits];
  const first = ((start % outfits.length) + outfits.length) % outfits.length;
  return Array.from({ length: size }, (_, i) => outfits[(first + i) % outfits.length]!);
}

let liked = parseFlagged(readStorage(FLAGGED_KEY));
let setAside = parseFlagged(readStorage(SET_ASIDE_KEY));
/** Looks from the selection that were added to the wardrobe for good. */
let inWardrobe = parseFlagged(readStorage(WARDROBE_KEY));
let onlyLiked = false;
let models: StageModels = (Object.keys(STAGE_MODELS) as StageModels[]).find((m) => m === readStorage(MODELS_KEY)) ?? 'me';
let start = 0;
let selected: string | null = null;
/** Runway: the next outfit to come out, the ones out now, and the one at the front. */
let runwayCursor = 0;
let runwayOn: string[] = [];
let featured: string | null = null;
let paused = false;
/** Goes up when the models have to be dressed again (Me changed, or who the models are). */
let lookVersion = 0;
/** Skins with enough marked clothing, in library order; null until they were looked through. */
let outfits: string[] | null = null;
let outfitsToken = 0;
let finding = false;
/** The list of skins the outfits were found in; it fills in a moment after the page opens. */
let foundIn = '';
const skinListKey = (skins: readonly { path: string }[]) => `${skins.length}:${skins[0]?.path ?? ''}:${skins[skins.length - 1]?.path ?? ''}`;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

async function findOutfits(): Promise<void> {
  const token = ++outfitsToken;
  finding = true;
  const skins = pickableSkins();
  foundIn = skinListKey(skins);
  const found: string[] = [];
  for (const skin of skins) {
    const source = await ensureStyleSource(skin.path);
    if (token !== outfitsToken) return;
    if (source && countGarment(source, 'top') + countGarment(source, 'bottom') >= MIN_OUTFIT_PIXELS) found.push(skin.path);
  }
  outfits = found;
  finding = false;
  notify();
}

/** Look through the skins again (the list of marked skins changed). */
export function refreshLineupOutfits(): void {
  void findOutfits();
}

/** The outfits to go through: not the ones set aside, and only the liked ones when asked. */
export function stagePool(all: readonly string[], likedPaths: readonly string[], setAsidePaths: readonly string[], likedOnly: boolean): string[] {
  return all.filter((p) => (likedOnly ? likedPaths.includes(p) : !setAsidePaths.includes(p)));
}

function pool(): string[] {
  return stagePool(outfits ?? [], liked, setAside, onlyLiked);
}

/**
 * The lineup goes through the looks still to be decided: a liked look has gone to the selection,
 * so it does not come round again (the selection shows it).
 */
function lineupPool(): string[] {
  const all = pool();
  return onlyLiked ? all : all.filter((p) => !liked.includes(p));
}

/**
 * The row after the looks to choose from changed: everybody keeps their place, and only a look
 * that has gone (liked, or not for me) is replaced, by the next one not yet in the row.
 */
export function refillRow(row: readonly string[], all: readonly string[], size: number): string[] {
  const next = row.filter((p) => all.includes(p));
  const kept = new Set(next);
  const spare = all.filter((p) => !kept.has(p));
  const last = Math.max(-1, ...next.map((p) => all.indexOf(p)));
  const ahead = [...spare.filter((p) => all.indexOf(p) > last), ...spare.filter((p) => all.indexOf(p) < last)];
  const out = row.flatMap((p) => (all.includes(p) ? [p] : ahead.length ? [ahead.shift()!] : []));
  while (out.length < size && ahead.length) out.push(ahead.shift()!);
  return out;
}

let row: string[] = [];
let rowFor = '';

function lineupRow(): string[] {
  const all = lineupPool();
  const key = `${start}|${onlyLiked}`;
  row = key === rowFor ? refillRow(row, all, LINEUP_SIZE) : lineupSlice(all, start, LINEUP_SIZE);
  rowFor = key;
  return row;
}

/** The stage view that is on screen, if one is. */
export function getStageMode(): StageMode | null {
  if (document.body.dataset.route !== 'creator' || document.body.dataset.editMode !== 'wardrobe') return null;
  const view = getWardrobeView();
  return view === 'lineup' || view === 'runway' ? view : null;
}

export type Lineup = {
  mode: StageMode | null;
  /** The outfits on stage: the row left to right, or the models on the runway. */
  paths: string[];
  /** The look the buttons act on: the one clicked, or on the runway the one at the front. */
  selected: string | null;
  /** The model the pointer chose (not the runway's front model standing in for one). */
  pointedAt: string | null;
  liked: readonly string[];
  setAside: readonly string[];
  inWardrobe: readonly string[];
  onlyLiked: boolean;
  models: StageModels;
  paused: boolean;
  /** How many outfits there are to go through, and whether they were found yet. */
  total: number;
  ready: boolean;
  lookVersion: number;
};

export function getLineup(): Lineup {
  if (!finding && skinListKey(pickableSkins()) !== foundIn) void findOutfits();
  const mode = getStageMode();
  const paths = mode === 'runway' ? runwayOn : lineupRow();
  const picked = selected && paths.includes(selected) ? selected : null;
  return {
    mode,
    paths,
    pointedAt: picked,
    selected: picked ?? (mode === 'runway' && featured && paths.includes(featured) ? featured : null),
    liked,
    setAside,
    inWardrobe,
    onlyLiked,
    models,
    paused,
    total: mode === 'runway' ? pool().length : lineupPool().length,
    ready: outfits != null,
    lookVersion,
  };
}

export function onLineupChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Bring on the next (1) or previous (-1) five outfits. */
export function stepLineup(direction: 1 | -1): void {
  // From where the row is now: looks that were decided have left the list, so it has moved up.
  const all = lineupPool();
  const at = row.length ? all.indexOf(row[0]!) : -1;
  start = (at >= 0 ? at : start) + direction * LINEUP_SIZE;
  selected = null;
  notify();
}

export function selectLineupModel(path: string | null): void {
  if (path === selected) return;
  selected = path;
  notify();
}

/** Runway: the outfit for the next model to come out, or null when there is none to show. */
export function nextRunwayOutfit(): string | null {
  // Like the lineup, the runway shows the looks still to be decided; when all are, the liked ones walk.
  const undecided = lineupPool();
  const all = undecided.length ? undecided : pool();
  if (all.length === 0) return null;
  // With few outfits the same one may be out twice; it is never sent out right behind itself.
  for (let tries = 0; tries < all.length; tries++) {
    const path = all[runwayCursor++ % all.length]!;
    if (all.length === 1 || path !== runwayOn[runwayOn.length - 1]) return path;
  }
  return null;
}

/** Runway: which outfits are out now, oldest first, and which is at the front. */
export function setRunwayState(on: readonly string[], front: string | null): void {
  if (front === featured && on.length === runwayOn.length && on.every((p, i) => p === runwayOn[i])) return;
  runwayOn = [...on];
  featured = front;
  notify();
}

export function setRunwayPaused(next: boolean): void {
  if (next === paused) return;
  paused = next;
  notify();
}

function save(): void {
  writeStorage(FLAGGED_KEY, JSON.stringify(liked));
  writeStorage(SET_ASIDE_KEY, JSON.stringify(setAside));
  writeStorage(WARDROBE_KEY, JSON.stringify(inWardrobe));
}

/** Like a look, or take the like back. A liked look is no longer set aside. */
export function toggleLiked(path: string): void {
  liked = liked.includes(path) ? liked.filter((p) => p !== path) : [...liked, path];
  setAside = setAside.filter((p) => p !== path);
  if (onlyLiked && liked.length === 0) onlyLiked = false;
  save();
  notify();
}

/** Not for me: the look stops showing up (and is no longer liked). */
export function setLookAside(path: string): void {
  if (!setAside.includes(path)) setAside = [...setAside, path];
  liked = liked.filter((p) => p !== path);
  if (selected === path) selected = null;
  if (onlyLiked && liked.length === 0) onlyLiked = false;
  save();
  notify();
}

/** Empty the selection: nothing is liked any more. What is in the wardrobe stays there. */
export function emptySelection(): void {
  if (liked.length === 0) return;
  liked = [];
  onlyLiked = false;
  start = 0;
  save();
  notify();
}

/** Start over: every look is shown again, none liked and none set aside. */
export function startOver(): void {
  if (liked.length === 0 && setAside.length === 0) return;
  liked = [];
  setAside = [];
  onlyLiked = false;
  start = 0;
  save();
  notify();
}

/** Add a look to the wardrobe, or take it out again. */
export function toggleInWardrobe(path: string): void {
  inWardrobe = inWardrobe.includes(path) ? inWardrobe.filter((p) => p !== path) : [...inWardrobe, path];
  save();
  notify();
}

/** Show every look again that was set aside. */
export function bringBackSetAside(): void {
  if (setAside.length === 0) return;
  setAside = [];
  save();
  notify();
}

export function setOnlyLiked(next: boolean): void {
  if (next === onlyLiked) return;
  onlyLiked = next;
  start = 0;
  runwayCursor = 0;
  selected = null;
  notify();
}

export function setStageModels(next: StageModels): void {
  if (next === models) return;
  models = next;
  writeStorage(MODELS_KEY, next);
  lookVersion++;
  notify();
}

/**
 * What a model on stage looks like in everything a skin wears. `turn` says which model it is
 * (its place in the row, or its number on the runway), so blank heads take turns with the skin tones.
 */
export function composeLineupSkin(path: string, turn = 0): Promise<TaggedSkin | null> {
  const state = mergeDressing(getDressingState(), wholeOutfit(path));
  if (models === 'me') return composeDressing(state, 'dressed');
  if (models === 'bald') return composeDressing(mergeDressing(state, { me: { hair: null } }), 'dressed');
  const tone = BLANK_TONES[((turn % BLANK_TONES.length) + BLANK_TONES.length) % BLANK_TONES.length]!;
  return composeDressing(mergeDressing(state, { me: { hair: null, eyes: null }, colors: { skin: tone } }), 'dressed');
}

// Me changed (hair, a color): the models are Me too, so they are dressed again.
onDressingChanged(() => {
  lookVersion++;
  notify();
});
