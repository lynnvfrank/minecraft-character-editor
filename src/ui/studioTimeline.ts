/**
 * The timeline along the bottom of the dance studio (`#/studio`): the routine's steps, the intro's
 * camera shots and the backup dancers on one ruler, with a playhead to drag. All rules live in
 * controllers/studioTimelineController.ts; this draws its snapshot and turns drags into calls.
 */
import { formatSeconds, stepStart, type RoutineStep } from '../animation/studioRoutine';
import { dropIndex, rulerTicks } from '../animation/studioTimeline';
import type { IntroCameraKey } from '../domain/dailyIntro';
import type { GroupDanceSettings } from '../domain/groupDance';

/** What it needs from the controller (described by shape: ui can't import controllers). */
export type StudioTimelineApi = {
  getSnapshot: () => {
    steps: readonly RoutineStep[];
    selectedStep: number | null;
    shots: readonly IntroCameraKey[] | null;
    selectedShot: number | null;
    dancers: GroupDanceSettings;
    cast: readonly (string | null)[];
    time: number;
    total: number;
    playing: boolean;
    held: boolean;
    canSplit: boolean;
    canUndo: boolean;
    canRedo: boolean;
  };
  subscribe: (listener: () => void) => () => void;
  scrub: (t: number) => void;
  togglePlay: () => void;
  nudge: (frames: number) => void;
  selectStep: (index: number) => void;
  selectShot: (index: number) => void;
  beginGesture: (shot?: number | null) => void;
  endGesture: () => void;
  trimStep: (index: number, t: number, reach: number) => void;
  moveStep: (from: number, to: number) => void;
  moveShot: (t: number, reach: number) => void;
  setDelay: (sec: number) => void;
  split: () => void;
  addShot: () => void;
  reframeShot: () => void;
  removeSelected: () => void;
  undo: () => void;
  redo: () => void;
};

const MIN_PX_PER_SEC = 36;
const SNAP_PX = 7;
const DRAG_PX = 4;
/** Room after the end, so the last edge and shot can be grabbed. */
const END_PX = 22;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

/** A steady colour per clip, so the same move looks the same everywhere. */
function hueOf(name: string): number {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return Math.round((h * 137.508) % 360); // golden angle, so close numbers get far colours
}

type Drag =
  | { kind: 'scrub' }
  | { kind: 'step'; index: number; x: number; grab: number; moved: boolean; to: number }
  | { kind: 'trim'; index: number }
  | { kind: 'shot'; index: number; x: number; moved: boolean }
  | { kind: 'delay'; x: number; from: number };

export function createStudioTimeline(deps: {
  mount: HTMLElement | null;
  timeline: StudioTimelineApi;
  isOnStage: () => boolean;
  labelFor: (clip: string) => string;
  skinLabel: (path: string | null) => string | null;
}) {
  const { timeline } = deps;
  const root = el('section', 'studio-timeline');
  root.id = 'studio-timeline';
  root.setAttribute('aria-label', 'Timeline');

  const tool = (id: string, text: string, title: string, onClick: () => void) => {
    const b = el('button', 'studio-btn', text);
    b.type = 'button';
    b.id = `studio-timeline-${id}`;
    b.title = title;
    b.addEventListener('click', onClick);
    return b;
  };
  const playBtn = tool('play', '▶ Play', 'Play from the playhead (Space)', () => timeline.togglePlay());
  const clock = el('span', 'studio-timeline-clock');
  clock.id = 'studio-timeline-clock';
  const splitBtn = tool('split', 'Split', 'Cut the step at the playhead in two (S)', () => timeline.split());
  const addShotBtn = tool('add-shot', 'Add shot', 'Add the view you have now as a camera shot at the playhead', () => timeline.addShot());
  const reframeBtn = tool('reframe', 'Use view', 'Change the selected shot to the view you have now', () => timeline.reframeShot());
  const removeBtn = tool('remove', 'Remove', 'Remove the selected step or shot (Delete)', () => timeline.removeSelected());
  const undoBtn = tool('undo', 'Undo', 'Undo (Ctrl+Z)', () => timeline.undo());
  const redoBtn = tool('redo', 'Redo', 'Redo (Ctrl+Shift+Z)', () => timeline.redo());
  const foldBtn = tool('fold', '▾', 'Hide the timeline', () => {
    const folded = root.classList.toggle('folded');
    foldBtn.textContent = folded ? '▴' : '▾';
    foldBtn.title = folded ? 'Show the timeline' : 'Hide the timeline';
    foldBtn.setAttribute('aria-expanded', String(!folded));
    render();
  });
  foldBtn.classList.add('studio-btn--icon');
  foldBtn.setAttribute('aria-label', 'Timeline');
  foldBtn.setAttribute('aria-expanded', 'true');
  const bar = el('div', 'studio-timeline-bar');
  bar.append(playBtn, clock, splitBtn, addShotBtn, reframeBtn, removeBtn, undoBtn, redoBtn, foldBtn);

  const names = el('div', 'studio-timeline-names');
  const scroller = el('div', 'studio-timeline-scroll');
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'slider');
  scroller.setAttribute('aria-label', 'Playhead');
  scroller.setAttribute('aria-valuemin', '0');
  const canvas = el('div', 'studio-timeline-canvas');
  const rows = el('div');
  const playhead = el('div', 'studio-timeline-playhead');
  const dropMark = el('div', 'studio-timeline-drop');
  dropMark.hidden = true;
  canvas.append(rows, dropMark, playhead);
  scroller.append(canvas);
  const body = el('div', 'studio-timeline-body');
  body.append(names, scroller);
  const empty = el('p', 'studio-hint studio-timeline-empty', 'Open an intro or add a step to see it here.');
  root.append(bar, body, empty);
  (deps.mount?.parentElement ?? document.body).append(root);

  let drag: Drag | null = null;
  let scale = MIN_PX_PER_SEC;

  function block(step: RoutineStep, start: number, className: string): HTMLElement {
    const b = el('div', className);
    b.style.left = `${start * scale}px`;
    b.style.width = `${step.duration * scale}px`;
    if (step.type === 'blend') {
      const main = [...step.layers].sort((x, y) => y.weight - x.weight)[0];
      b.style.setProperty('--hue', String(hueOf(main?.name ?? '')));
      const text = step.layers.map((l) => deps.labelFor(l.name)).join(' + ');
      b.append(el('span', 'studio-timeline-label', text));
      b.title = `${text} · ${formatSeconds(step.duration)}`;
    } else {
      b.classList.add('pause');
      b.append(el('span', 'studio-timeline-label', 'Pause'));
      b.title = `Pause · ${formatSeconds(step.duration)}`;
    }
    return b;
  }

  function row(name: string, className: string, children: readonly HTMLElement[]): HTMLElement {
    const label = el('div', `studio-timeline-name ${className}`, name);
    label.title = name;
    names.append(label);
    const r = el('div', `studio-timeline-row ${className}`);
    r.append(...children);
    return r;
  }

  let drawn = '';
  /** Redraw the rows when something in them changed; the playhead alone moves on every frame. */
  function drawRows(s: ReturnType<StudioTimelineApi['getSnapshot']>): void {
    const room = scroller.clientWidth - canvas.offsetLeft - END_PX;
    // The scale stays put during a drag, or the edge would run away from the pointer.
    if (!drag && room > 0) scale = Math.max(MIN_PX_PER_SEC, room / Math.max(1, s.total));
    const cast = Array.from({ length: s.dancers.count }, (_, i) => deps.skinLabel(s.cast[i] ?? null) ?? `Backup ${i + 1}`);
    const key = JSON.stringify([s.steps, s.selectedStep, s.shots, s.selectedShot, s.dancers, cast, scale]);
    if (key === drawn) return;
    drawn = key;
    canvas.style.width = `${Math.floor(s.total * scale + END_PX)}px`;
    names.replaceChildren();

    const ticks = rulerTicks(s.total, scale).map((t) => {
      const mark = el('span', 'studio-timeline-tick', formatSeconds(t));
      mark.style.left = `${t * scale}px`;
      return mark;
    });
    const steps = s.steps.map((step, i) => {
      const b = block(step, stepStart(s.steps, i), 'studio-timeline-step');
      b.classList.toggle('selected', i === s.selectedStep && s.selectedShot === null);
      b.dataset.step = String(i);
      const edge = el('div', 'studio-timeline-edge');
      edge.dataset.edge = String(i);
      b.append(edge);
      return b;
    });
    const shots = (s.shots ?? []).map((shot, i) => {
      const d = el('div', 'studio-timeline-shot');
      d.style.left = `${Math.min(shot.t, s.total) * scale}px`;
      d.classList.toggle('selected', i === s.selectedShot);
      d.classList.toggle('late', shot.t > s.total);
      d.dataset.shot = String(i);
      d.title = `Shot ${i + 1} · ${formatSeconds(shot.t)}${shot.t > s.total ? ' (after the end)' : ''}`;
      return d;
    });
    const all = [row('', 'ruler', ticks), row('Steps', 'steps', steps)];
    if (s.shots) all.push(row('Camera', 'shots', shots));
    all.push(...cast.map((name) =>
      row(name, 'backup', s.steps.map((step, i) => {
        const b = block(step, stepStart(s.steps, i) + s.dancers.offsetSec, 'studio-timeline-copy');
        b.dataset.delay = '';
        b.title = `${name} · ${s.dancers.offsetSec ? `${formatSeconds(s.dancers.offsetSec)} behind` : 'in step'} (drag to change)`;
        return b;
      }))
    ));
    rows.replaceChildren(...all);
  }

  function render(): void {
    if (!deps.isOnStage()) return;
    const s = timeline.getSnapshot();
    const none = s.steps.length === 0;
    root.classList.toggle('empty', none);
    playBtn.textContent = s.playing ? '⏸ Pause' : '▶ Play';
    playBtn.disabled = none;
    clock.textContent = `${s.time.toFixed(2)} / ${formatSeconds(s.total)}`;
    splitBtn.disabled = !s.canSplit;
    addShotBtn.hidden = !s.shots;
    addShotBtn.disabled = none;
    reframeBtn.hidden = s.selectedShot === null;
    removeBtn.disabled = s.selectedShot === null && s.selectedStep === null;
    undoBtn.disabled = !s.canUndo;
    redoBtn.disabled = !s.canRedo;
    if (none || root.classList.contains('folded')) return;
    drawRows(s);
    const x = s.time * scale;
    playhead.style.transform = `translateX(${x}px)`;
    playhead.classList.toggle('live', !s.held && !s.playing);
    scroller.setAttribute('aria-valuemax', String(s.total));
    scroller.setAttribute('aria-valuenow', s.time.toFixed(2));
    scroller.setAttribute('aria-valuetext', `${s.time.toFixed(2)} seconds`);
    if (s.playing && (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - END_PX)) scroller.scrollLeft = Math.max(0, x - 40);
  }

  const xOf = (e: PointerEvent) => e.clientX - canvas.getBoundingClientRect().left;

  scroller.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag || !timeline.getSnapshot().steps.length) return;
    // The scrollbar is part of the element but not of the timeline.
    if (e.clientY > scroller.getBoundingClientRect().top + scroller.clientHeight) return;
    e.preventDefault();
    scroller.focus({ preventScroll: true });
    const target = e.target as HTMLElement;
    const x = xOf(e);
    const hit = (name: string) => target.closest<HTMLElement>(`[data-${name}]`)?.dataset[name];
    const edge = hit('edge');
    const step = hit('step');
    const shot = hit('shot');
    if (edge !== undefined) drag = { kind: 'trim', index: Number(edge) };
    else if (step !== undefined) {
      const index = Number(step);
      drag = { kind: 'step', index, x, grab: x - stepStart(timeline.getSnapshot().steps, index) * scale, moved: false, to: index };
    } else if (shot !== undefined) drag = { kind: 'shot', index: Number(shot), x, moved: false };
    else if (hit('delay') !== undefined) drag = { kind: 'delay', x, from: timeline.getSnapshot().dancers.offsetSec };
    else drag = { kind: 'scrub' };
    if (drag.kind === 'trim' || drag.kind === 'delay') timeline.beginGesture();
    if (drag.kind === 'scrub') timeline.scrub(x / scale);
    scroller.setPointerCapture(e.pointerId);
  });

  scroller.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const x = xOf(e);
    const reach = e.altKey ? 0 : SNAP_PX / scale;
    if (drag.kind === 'scrub') timeline.scrub(x / scale);
    else if (drag.kind === 'trim') timeline.trimStep(drag.index, x / scale, reach);
    else if (drag.kind === 'delay') timeline.setDelay(drag.from + (x - drag.x) / scale);
    else if (drag.kind === 'shot') {
      if (!drag.moved && Math.abs(x - drag.x) < DRAG_PX) return;
      if (!drag.moved) timeline.beginGesture(drag.index);
      drag.moved = true;
      timeline.moveShot(x / scale, reach);
    } else {
      if (!drag.moved && Math.abs(x - drag.x) < DRAG_PX) return;
      drag.moved = true;
      const { steps } = timeline.getSnapshot();
      drag.to = dropIndex(steps, drag.index, x / scale);
      const block = rows.querySelector<HTMLElement>(`[data-step="${drag.index}"]`);
      block?.classList.add('dragging');
      if (block) block.style.left = `${x - drag.grab}px`;
      // Counted without the dragged step, so past its own place the gap is one further on.
      dropMark.hidden = drag.to === drag.index;
      dropMark.style.left = `${stepStart(steps, drag.to > drag.index ? drag.to + 1 : drag.to) * scale}px`;
    }
  });

  function endDrag(keep: boolean): void {
    const was = drag;
    if (!was) return;
    drag = null;
    dropMark.hidden = true;
    drawn = '';
    if (was.kind === 'step' && keep) {
      if (was.moved) timeline.moveStep(was.index, was.to);
      else timeline.selectStep(was.index);
    } else if (was.kind === 'shot' && !was.moved) {
      if (keep) timeline.selectShot(was.index);
    } else if (was.kind !== 'step' && was.kind !== 'scrub') timeline.endGesture();
    render();
  }
  scroller.addEventListener('pointerup', () => endDrag(true));
  scroller.addEventListener('pointercancel', () => endDrag(false));
  scroller.addEventListener('lostpointercapture', () => endDrag(false));

  scroller.addEventListener('keydown', (e) => {
    const { total } = timeline.getSnapshot();
    const sideways: Record<string, () => void> = {
      ArrowLeft: () => timeline.nudge(e.shiftKey ? -8 : -1),
      ArrowRight: () => timeline.nudge(e.shiftKey ? 8 : 1),
      Home: () => timeline.scrub(0),
      End: () => timeline.scrub(total),
    };
    const act = sideways[e.key];
    if (!act || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    act();
  });

  document.addEventListener('keydown', (e) => {
    if (!deps.isOnStage() || e.altKey || drag || document.querySelector('.about-overlay:not([hidden])')) return;
    const at = e.target instanceof HTMLElement ? e.target : null;
    if (at && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))) return;
    const key = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    let act: (() => void) | null = null;
    if (ctrl) {
      if (key === 'z') act = e.shiftKey ? timeline.redo : timeline.undo;
      else if (key === 'y') act = timeline.redo;
    } else if (!e.repeat) {
      if (key === ' ' && at?.tagName !== 'BUTTON') act = timeline.togglePlay;
      else if (key === 's') act = timeline.split;
      else if (key === 'delete' && (at === document.body || root.contains(at))) act = timeline.removeSelected;
    }
    if (!act) return;
    e.preventDefault();
    act();
  });

  timeline.subscribe(render);
  new ResizeObserver(render).observe(scroller);
  render();
  return { render };
}
