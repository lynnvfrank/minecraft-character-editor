/**
 * The tag map being edited in the creator, shared by the Me tab's Parts section (which detects,
 * loads and saves it), the 2D view (call-outs and a tag brush on the grid) and the 3D view
 * (the same brush on the model).
 */
import { SKIN_TAGS, TAG_COLORS, setTag, tagAt, type SkinTag, type SkinTagMap } from '../styler/skinTags';
import { RESOLUTION_MULTIPLIER, SKIN_SIZE, WORK_SIZE } from '../skin/coordinates';
import { clientToBlockyCell } from './blockyEditor';

let map: SkinTagMap | null = null;
let showing = false;
let brush: SkinTag | null = null;
let stroking = false;
const changeListeners = new Set<() => void>();
const strokeEndListeners = new Set<() => void>();

function emit(): void {
  changeListeners.forEach((fn) => fn());
}

export function getEditedTagMap(): SkinTagMap | null {
  return map;
}

export function setEditedTagMap(next: SkinTagMap | null): void {
  map = next;
  if (!map) brush = null;
  emit();
}

/** Call-outs on (also on while the brush is). */
export function areTagsShown(): boolean {
  return map != null && (showing || brush != null);
}

export function setTagsShown(on: boolean): void {
  showing = on;
  if (!on) brush = null;
  emit();
}

/** Label the brush paints, or null when the brush is off. Only in the Me and 2D tabs. */
export function getTagBrush(): SkinTag | null {
  const mode = document.body.dataset.editMode;
  return map && (mode === 'style' || mode === '2d') ? brush : null;
}

export function setTagBrush(next: SkinTag | null): void {
  brush = next;
  emit();
}

export function onTagEditingChanged(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/** A brush stroke finished; the map changed by hand. */
export function onTagStrokeEnd(fn: () => void): () => void {
  strokeEndListeners.add(fn);
  return () => strokeEndListeners.delete(fn);
}

/** Paint the brush label onto one 64x64 skin pixel. */
export function tagBrushPaint(skinX: number, skinY: number): void {
  const label = getTagBrush();
  if (!map || !label) return;
  stroking = true;
  if (setTag(map, skinX, skinY, label)) emit();
}

export function tagBrushEnd(): void {
  if (!stroking) return;
  stroking = false;
  strokeEndListeners.forEach((fn) => fn());
}

const TINT_MIX = 0.55;

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const TAG_RGB = SKIN_TAGS.map((t) => hexToRgb(TAG_COLORS[t]));

/** Working-res skin pixels tinted with each pixel's label color (for showing tags on the model). */
export function tintWithTags(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  if (!map) return out;
  for (let y = 0; y < WORK_SIZE; y++)
    for (let x = 0; x < WORK_SIZE; x++) {
      const label = map.labels[Math.floor(y / RESOLUTION_MULTIPLIER) * SKIN_SIZE + Math.floor(x / RESOLUTION_MULTIPLIER)]!;
      const o = (y * WORK_SIZE + x) * 4;
      if (label === 0 || out[o + 3] === 0) continue;
      const rgb = TAG_RGB[label]!;
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(out[o + c]! * (1 - TINT_MIX) + rgb[c]! * TINT_MIX);
    }
  return out;
}

/** Mark each 2D grid cell with its label so the stylesheet can draw the call-outs. */
function paintGridCallouts(grid: HTMLElement): void {
  const on = areTagsShown();
  grid.toggleAttribute('data-skin-tags', on);
  grid.toggleAttribute('data-tag-brush', getTagBrush() != null);
  grid.querySelectorAll<HTMLElement>('.creator-blocky-cell').forEach((cell) => {
    const tag = on && map ? tagAt(map, Number(cell.dataset.cx), Number(cell.dataset.cy)) : 'empty';
    if (tag === 'empty') {
      if (cell.dataset.tag) delete cell.dataset.tag;
      return;
    }
    if (cell.dataset.tag === tag) return;
    cell.dataset.tag = tag;
    cell.style.setProperty('--skin-tag-color', TAG_COLORS[tag]);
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
      paintAt(e);
    } else if (getTagBrush() && document.body.dataset.editMode === '2d' && grid.contains(e.target as Node)) {
      e.stopImmediatePropagation();
    }
  };
  const onUp = (e: MouseEvent) => {
    if (!down) return;
    e.stopImmediatePropagation();
    down = false;
    tagBrushEnd();
  };
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('mouseup', onUp, true);
  refresh();
  return () => {
    observer.disconnect();
    offChange();
    cancelAnimationFrame(frame);
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
  };
}
