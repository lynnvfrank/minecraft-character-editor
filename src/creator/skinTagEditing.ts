/**
 * The tag map being edited in the creator, shared by the Me tab's Parts section (which detects,
 * loads and saves it), the 2D view (call-outs and a tag brush on the grid) and the 3D view
 * (the same brush on the model).
 */
import { TAG_SIZE, setTag, tagAt, tagColor, type SkinTag, type SkinTagMap } from '../styler/skinTags';
import { highlightTexels, traceOutlines, tracePixelOutlines } from '../styler/tagHighlight';
import { suggestExactPixels, suggestSimilarPixels } from '../styler/tagSuggest';
import { detectArmModelFromRGBA } from '../skin/armModel';
import { normalizeSkin, type SkinPixels } from '../styler/skinStyler';
import { requestSkinDisplayRedraw, setSkinDisplayDecorator } from '../viewer/skinDisplayOverlay';
import { clientToBlockyCell, noteBlockyOverlayPointer, setTemplateMuted } from './blockyEditor';

const DISPLAY_MODES = new Set(['style', '2d', '3d']);

let map: SkinTagMap | null = null;
let brush: SkinTag | null = null;
let preview: SkinTag | null = null;
let stroking = false;
const changeListeners = new Set<() => void>();
const strokeEndListeners = new Set<() => void>();

function emit(): void {
  changeListeners.forEach((fn) => fn());
  requestSkinDisplayRedraw();
}

export function getEditedTagMap(): SkinTagMap | null {
  return map;
}

export function setEditedTagMap(next: SkinTagMap | null): void {
  map = next;
  seeds.clear();
  painted.clear();
  lastStroke.clear();
  suggestion = null;
  undoStack.length = 0;
  redoStack.length = 0;
  strokeStart = null;
  if (!map) brush = null;
  emit();
}

/** A part is lit up (under the mouse or picked for painting). */
export function areTagsShown(): boolean {
  return getTagFocus() != null;
}

/** Label the brush paints, or null when the brush is off. Only in the Me, 2D and 3D tabs. */
export function getTagBrush(): SkinTag | null {
  return map && DISPLAY_MODES.has(document.body.dataset.editMode ?? '') ? brush : null;
}

export function setTagBrush(next: SkinTag | null): void {
  brush = next;
  refreshSuggestion();
  emit();
}

/** The skin the parts describe (64x64), so the brush can suggest similar pixels. */
let skin: SkinPixels | null = null;
/** Pixels painted with each part since these tags were loaded: the samples for suggestions. */
const seeds = new Map<SkinTag, Set<number>>();
/** The part each pixel was last painted as by hand: suggestions never take those back. */
const painted = new Map<number, SkinTag>();
/** Pixels the latest stroke touched, whether or not it changed them: the samples for exact color. */
const lastStroke = new Set<number>();
let suggestion: { tag: SkinTag; pixels: Set<number> } | null = null;
let slimArms = false;

const EXACT_COLOR_KEY = 'blockygotchi.partsExactColor.v1';

function loadExactColor(): boolean {
  try {
    return localStorage.getItem(EXACT_COLOR_KEY) === '1';
  } catch {
    return false;
  }
}

let exactColor = loadExactColor();

/** Suggest only pixels of exactly the color just painted, instead of similar colors and shades. */
export function isExactColor(): boolean {
  return exactColor;
}

export function setExactColor(on: boolean): void {
  exactColor = on;
  try {
    localStorage.setItem(EXACT_COLOR_KEY, on ? '1' : '0');
  } catch {
    // Storage full or blocked: the choice still holds until reload.
  }
  refreshSuggestion();
  emit();
}

export function setTagSkin(next: SkinPixels | null): void {
  skin = next ? normalizeSkin(next).image : null;
  slimArms = skin ? detectArmModelFromRGBA(skin.data, TAG_SIZE) === 'slim' : false;
  refreshSuggestion();
  emit();
}

function refreshSuggestion(): void {
  const tag = brush;
  const samples = exactColor ? lastStroke : tag ? seeds.get(tag) : null;
  if (!map || !skin || !tag || tag === 'empty' || !samples?.size) {
    suggestion = null;
    return;
  }
  const blocked = new Set([...painted].filter(([, t]) => t !== tag).map(([i]) => i));
  const pixels = exactColor
    ? suggestExactPixels(skin, map, tag, samples, blocked)
    : suggestSimilarPixels(skin, map, tag, samples, blocked, slimArms);
  suggestion = pixels.length ? { tag, pixels: new Set(pixels) } : null;
}

/** Pixels the brush proposes adding to the part being painted (shown faintly until accepted). */
export function getTagSuggestion(): { tag: SkinTag; pixels: ReadonlySet<number> } | null {
  return suggestion && !stroking && suggestion.tag === getTagBrush() ? suggestion : null;
}

/** Add the suggested pixels to the part, as one step that undo takes back. */
export function acceptTagSuggestion(): boolean {
  const current = getTagSuggestion();
  if (!map || !current) return false;
  const before = new Uint8Array(map.labels);
  for (const i of current.pixels) setTag(map, i % TAG_SIZE, Math.floor(i / TAG_SIZE), current.tag);
  undoStack.push({ before, after: new Uint8Array(map.labels) });
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
  refreshSuggestion();
  emit();
  strokeEndListeners.forEach((fn) => fn());
  return true;
}

export function onTagEditingChanged(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/** Part of the skin pixel under the mouse while painting; null when the mouse is off the skin. */
let underPointer: SkinTag | null = null;
const pointerListeners = new Set<(tag: SkinTag | null) => void>();

/** The mouse is over skin pixel (x, y), or off the skin (null). */
export function noteTagUnderPointer(pixel: { x: number; y: number } | null): void {
  const tag = pixel && map ? tagAt(map, pixel.x, pixel.y) : null;
  if (tag === underPointer) return;
  underPointer = tag;
  pointerListeners.forEach((fn) => fn(tag));
}

export function onTagUnderPointerChanged(fn: (tag: SkinTag | null) => void): () => void {
  pointerListeners.add(fn);
  return () => pointerListeners.delete(fn);
}

/** A brush stroke finished; the map changed by hand. */
export function onTagStrokeEnd(fn: () => void): () => void {
  strokeEndListeners.add(fn);
  return () => strokeEndListeners.delete(fn);
}

/** One brush stroke: the labels before and after. */
type TagStep = { before: Uint8Array; after: Uint8Array };
const UNDO_LIMIT = 100;
const undoStack: TagStep[] = [];
const redoStack: TagStep[] = [];
let strokeStart: Uint8Array | null = null;

/** Undo and redo step through part strokes while a part is picked for painting. */
export function isTagUndoActive(): boolean {
  return getTagBrush() != null;
}

export function tagUndoDepth(): { undo: number; redo: number } {
  return { undo: undoStack.length, redo: redoStack.length };
}

function applyTagStep(labels: Uint8Array): void {
  if (!map) return;
  map.labels.set(labels);
  refreshSuggestion();
  emit();
  strokeEndListeners.forEach((fn) => fn());
}

export function undoTagStroke(): boolean {
  const step = undoStack.pop();
  if (!step) return false;
  redoStack.push(step);
  applyTagStep(step.before);
  return true;
}

export function redoTagStroke(): boolean {
  const step = redoStack.pop();
  if (!step) return false;
  undoStack.push(step);
  applyTagStep(step.after);
  return true;
}

/** Paint the brush label onto one 64x64 skin pixel. */
export function tagBrushPaint(skinX: number, skinY: number): void {
  const label = getTagBrush();
  if (!map || !label) return;
  if (!stroking) {
    strokeStart = new Uint8Array(map.labels);
    lastStroke.clear();
  }
  stroking = true;
  lastStroke.add(skinY * TAG_SIZE + skinX);
  if (setTag(map, skinX, skinY, label)) {
    // Only pixels the stroke changed are samples: brushing over the part already there says nothing new.
    const i = skinY * TAG_SIZE + skinX;
    painted.set(i, label);
    if (!seeds.has(label)) seeds.set(label, new Set());
    seeds.get(label)!.add(i);
    emit();
  }
  noteTagUnderPointer({ x: skinX, y: skinY });
}

export function tagBrushEnd(): void {
  if (!stroking) return;
  stroking = false;
  if (map && strokeStart && !strokeStart.every((v, i) => v === map!.labels[i])) {
    undoStack.push({ before: strokeStart, after: new Uint8Array(map.labels) });
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    redoStack.length = 0;
  }
  strokeStart = null;
  refreshSuggestion();
  emit();
  strokeEndListeners.forEach((fn) => fn());
}

/** The part being looked at: the chip under the mouse, else the brush label. */
export function getTagFocus(): SkinTag | null {
  return map ? preview ?? getTagBrush() : null;
}

/** Hovering a part chip shows that part's outline before it's picked. */
export function setTagFocusPreview(next: SkinTag | null): void {
  if (preview === next) return;
  preview = next;
  emit();
}

/** The 3D model shows the outlines (display only; the skin canvas is never changed). */
setSkinDisplayDecorator((data, size) => {
  const focus = getTagFocus();
  if (!map || !focus || !DISPLAY_MODES.has(document.body.dataset.editMode ?? '')) return null;
  const suggested = getTagSuggestion();
  if (suggested?.tag !== focus) return highlightTexels(data, size, map, focus);
  const hex = tagColor(focus).replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return highlightTexels(data, size, map, focus, suggested.pixels, rgb);
});

const SVG_NS = 'http://www.w3.org/2000/svg';

/** The outline layer over the 2D grid, in skin pixel coordinates (one unit per cell). */
function outlineLayer(grid: HTMLElement): SVGSVGElement {
  let svg = grid.querySelector<SVGSVGElement>(':scope > svg.creator-tag-outlines');
  if (!svg) {
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.classList.add('creator-tag-outlines');
    svg.setAttribute('viewBox', `0 0 ${TAG_SIZE} ${TAG_SIZE}`);
    svg.setAttribute('aria-hidden', 'true');
    for (const cls of ['suggest', 'halo', 'line']) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.classList.add(`creator-tag-outlines-${cls}`);
      path.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(path);
    }
    grid.append(svg);
  }
  return svg;
}

/**
 * Show the part being looked at on the 2D grid: its colors stay, a faint grid of lines in the
 * part's color marks each of its pixels, and one smooth line runs around each connected shape.
 */
function paintGridCallouts(grid: HTMLElement): void {
  const focus = getTagFocus();
  const on = focus != null && map != null;
  grid.toggleAttribute('data-skin-tags', on);
  setTemplateMuted(on);
  grid.toggleAttribute('data-tag-brush', getTagBrush() != null);
  if (focus) grid.style.setProperty('--tag-color', tagColor(focus));
  grid.querySelectorAll<HTMLElement>('.creator-blocky-cell').forEach((cell) => {
    const inPart = on && map != null && focus != null && tagAt(map, Number(cell.dataset.cx), Number(cell.dataset.cy)) === focus;
    cell.toggleAttribute('data-tag-mesh', inPart);
  });
  const d = on && map && focus
    ? traceOutlines(map, focus).map((loop) => `M${loop.map(([x, y]) => `${x} ${y}`).join('L')}Z`).join('')
    : '';
  const suggested = getTagSuggestion();
  const showSuggest = on && suggested?.tag === focus;
  const toPath = (loops: ReturnType<typeof traceOutlines>) => loops.map((loop) => `M${loop.map(([x, y]) => `${x} ${y}`).join('L')}Z`).join('');
  const svg = outlineLayer(grid);
  svg.querySelector('.creator-tag-outlines-halo')!.setAttribute('d', d);
  svg.querySelector('.creator-tag-outlines-line')!.setAttribute('d', d);
  svg.querySelector('.creator-tag-outlines-suggest')!.setAttribute('d', showSuggest ? toPath(tracePixelOutlines(suggested!.pixels)) : '');
  grid.querySelectorAll<HTMLElement>('.creator-blocky-cell').forEach((cell) => {
    const proposed = showSuggest && suggested!.pixels.has(Number(cell.dataset.cy) * TAG_SIZE + Number(cell.dataset.cx));
    cell.toggleAttribute('data-tag-suggest', proposed);
  });
}

/**
 * Call-outs and the tag brush on the 2D grid. The grid is rebuilt when the 2D layout changes,
 * so the labels are re-applied whenever its cells are replaced.
 */
export function installGridTagging(): () => void {
  const grid = document.getElementById('creator-blocky-grid');
  if (!grid) return () => {};
  let frame = 0;
  const refresh = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => paintGridCallouts(grid));
  };
  const observer = new MutationObserver(refresh);
  observer.observe(grid, { childList: true });
  const offChange = onTagEditingChanged(refresh);

  let down = false;
  let last: { x: number; y: number } | null = null;
  /** The cell the brush would paint: outlined so it's clear where a click lands. */
  let hoverCell: HTMLElement | null = null;
  const markHoverCell = (e: MouseEvent | null) => {
    const hit = e ? clientToBlockyCell(e.clientX, e.clientY) : null;
    const el = hit
      ? grid.querySelector<HTMLElement>(`.creator-blocky-cell[data-cx="${hit.cx}"][data-cy="${hit.cy}"]:not(.creator-blocky-cell--outside)`)
      : null;
    if (el === hoverCell) return;
    hoverCell?.removeAttribute('data-tag-hover');
    hoverCell = el;
    hoverCell?.setAttribute('data-tag-hover', '');
  };
  const paintPoint = (x: number, y: number) => {
    const cell = clientToBlockyCell(x, y);
    if (cell) tagBrushPaint(cell.cx, cell.cy);
  };
  /** Paint along the segment since the last event, so a fast drag leaves no gaps. */
  const paintAt = (e: MouseEvent) => {
    const to = { x: e.clientX, y: e.clientY };
    const from = last ?? to;
    const cellSize = grid.querySelector('.creator-blocky-cell')?.getBoundingClientRect().width || 4;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (cellSize / 2)));
    for (let i = 1; i <= steps; i++) paintPoint(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
    last = to;
  };
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0 || document.body.dataset.editMode !== '2d' || !getTagBrush()) return;
    if (!grid.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    down = true;
    last = null;
    paintAt(e);
  };
  /** While the tag brush is on, the grid's own color tools (and their hover preview) stay out. */
  const onMove = (e: MouseEvent) => {
    if (down) {
      e.stopImmediatePropagation();
      noteBlockyOverlayPointer(e.clientX, e.clientY);
      paintAt(e);
      markHoverCell(e);
    } else if (getTagBrush() && document.body.dataset.editMode === '2d' && grid.contains(e.target as Node)) {
      e.stopImmediatePropagation();
      noteBlockyOverlayPointer(e.clientX, e.clientY);
      const cell = clientToBlockyCell(e.clientX, e.clientY);
      noteTagUnderPointer(cell ? { x: cell.cx, y: cell.cy } : null);
      markHoverCell(e);
    } else if (document.body.dataset.editMode === '2d') {
      noteTagUnderPointer(null);
      markHoverCell(null);
    }
  };
  const onUp = (e: MouseEvent) => {
    if (!down) return;
    e.stopImmediatePropagation();
    down = false;
    tagBrushEnd();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && brush) setTagBrush(null);
  };
  /** Tab accepts a suggestion while one shows (ahead of Tab's usual switch to the next mode). */
  const onTab = (e: KeyboardEvent) => {
    const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable="true"]');
    if (e.key !== 'Tab' || typing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !getTagSuggestion()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    acceptTagSuggestion();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keydown', onTab, true);
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('mouseup', onUp, true);
  refresh();
  return () => {
    observer.disconnect();
    offChange();
    cancelAnimationFrame(frame);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keydown', onTab, true);
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
  };
}
