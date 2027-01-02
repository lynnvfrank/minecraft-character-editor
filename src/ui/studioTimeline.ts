/**
 * The timeline along the bottom of the dance studio (`#/studio`): the dance's moves, camera
 * shots, backup dancers, music and backdrop on one ruler, with a playhead to drag. Choosing something
 * here makes the right panel about it, and things from the library are dropped here. All rules live in
 * controllers/studioTimelineController.ts; this draws its snapshot and turns drags into calls.
 */
import { formatSeconds, stepStart, type RoutineStep } from '../animation/studioRoutine';
import { canMixInto, dropPlace, rulerTicks, type DropPlace } from '../animation/studioTimeline';
import { onStudioDrag, type StudioItem } from '../lib/studioDrag';
import type { StudioFocus } from '../lib/studioSections';
import type { IntroCameraKey, SlowMoment } from '../domain/dailyIntro';
import type { GroupDanceSettings } from '../domain/groupDance';

/** What it needs from the controller (described by shape: ui can't import controllers). */
export type StudioTimelineApi = {
  getSnapshot: () => {
    steps: readonly RoutineStep[];
    selectedStep: number | null;
    shots: readonly IntroCameraKey[] | null;
    selectedShot: number | null;
    slow: readonly SlowMoment[] | null;
    selectedSlow: number | null;
    focus: StudioFocus | null;
    music: boolean;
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
  selectTrack: (track: Exclude<StudioFocus, 'move'>) => void;
  beginGesture: (shot?: number | null) => void;
  endGesture: () => void;
  trimStep: (index: number, t: number, reach: number) => void;
  moveStep: (from: number, to: number) => void;
  moveShot: (t: number, reach: number) => void;
  mixStep: (from: number, into: number) => void;
  setDancerTime: (edge: 'enterSec' | 'leaveSec', t: number, reach: number) => void;
  addSlow: () => void;
  selectSlow: (index: number) => void;
  dragSlow: (index: number, edge: 'start' | 'end' | 'both', t: number, reach: number) => void;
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
/** What the ruler shows before there is a dance. */
const EMPTY_SEC = 4;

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
  | { kind: 'step'; index: number; x: number; grab: number; moved: boolean; to: DropPlace }
  | { kind: 'trim'; index: number }
  | { kind: 'shot'; index: number; x: number; moved: boolean }
  | { kind: 'slow'; index: number; edge: 'start' | 'end' | 'both'; x: number; grab: number; moved: boolean }
  | { kind: 'dancers'; edge: 'enterSec' | 'leaveSec' };

export function createStudioTimeline(deps: {
  mount: HTMLElement | null;
  timeline: StudioTimelineApi;
  isOnStage: () => boolean;
  labelFor: (clip: string) => string;
  skinLabel: (path: string | null) => string | null;
  /** The music's and the backdrop's names, and the backdrop as a CSS background. */
  describe: () => { music: string; backdrop: string; backdropCss: string };
  /** Hear about changes to those. */
  subscribeDescribe: (listener: () => void) => void;
  /** A move dropped here goes before move `before`, or mixes into move `into`. */
  dropMove: (clip: string, place: DropPlace) => void;
  /** Anything else dropped at `t`; `reach` is how close it snaps, in seconds. */
  dropItem: (kind: Exclude<StudioItem['kind'], 'move'>, id: string, t: number, reach: number) => void;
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
  playBtn.classList.add('studio-btn--save');
  const clock = el('span', 'studio-timeline-clock');
  clock.id = 'studio-timeline-clock';
  const splitBtn = tool('split', 'Split', 'Cut the move at the playhead in two (S)', () => timeline.split());
  const addShotBtn = tool('add-shot', 'Add shot', 'Add the view you have now as a camera shot at the playhead', () => timeline.addShot());
  const addSlowBtn = tool('add-slow', 'Slow down', 'Slow the dance down for a moment at the playhead', () => timeline.addSlow());
  const reframeBtn = tool('reframe', 'Use view', 'Change the selected shot to the view you have now', () => timeline.reframeShot());
  const removeBtn = tool('remove', 'Remove', 'Remove what is chosen (Delete)', () => timeline.removeSelected());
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
  bar.append(playBtn, clock, splitBtn, addShotBtn, addSlowBtn, reframeBtn, removeBtn, undoBtn, redoBtn, foldBtn);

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
  root.append(bar, body);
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

  const focusOf: Record<string, Exclude<StudioFocus, 'move'> | undefined> = { shots: 'camera', slow: 'slow', dancers: 'dancers', music: 'music', backdrop: 'backdrop' };

  /** Something that lasts from `from` to `to` on a track of its own. */
  function trackBar(track: Exclude<StudioFocus, 'move'>, from: number, to: number, text: string, chosen: boolean): HTMLElement {
    const b = el('div', `studio-timeline-bar-block ${track}`);
    b.style.left = `${from * scale}px`;
    b.style.width = `${Math.max(0, to - from) * scale}px`;
    b.dataset.track = track;
    b.title = text;
    b.classList.toggle('selected', chosen);
    b.append(el('span', 'studio-timeline-label', text));
    return b;
  }

  function row(name: string, className: string, children: readonly HTMLElement[]): HTMLElement {
    const focus = focusOf[className];
    const label = el(focus ? 'button' : 'div', `studio-timeline-name ${className}`, name);
    if (focus && label instanceof HTMLButtonElement) {
      label.type = 'button';
      label.title = `Change the ${name.toLowerCase()}`;
      label.addEventListener('click', () => timeline.selectTrack(focus));
    }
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
    const span = s.total || EMPTY_SEC;
    if (!drag && room > 0) scale = Math.max(MIN_PX_PER_SEC, room / Math.max(1, span));
    const info = deps.describe();
    const cast = Array.from({ length: s.dancers.count }, (_, i) => deps.skinLabel(s.cast[i] ?? null) ?? `Backup ${i + 1}`);
    const key = JSON.stringify([s.steps, s.selectedStep, s.shots, s.selectedShot, s.slow, s.selectedSlow, s.focus, s.music, s.dancers, cast, info, scale]);
    if (key === drawn) return;
    drawn = key;
    canvas.style.width = `${Math.floor(span * scale + END_PX)}px`;
    names.replaceChildren();

    const ticks = rulerTicks(span, scale).map((t) => {
      const mark = el('span', 'studio-timeline-tick', formatSeconds(t));
      mark.style.left = `${t * scale}px`;
      return mark;
    });
    const steps = s.steps.map((step, i) => {
      const b = block(step, stepStart(s.steps, i), 'studio-timeline-step');
      b.classList.toggle('selected', i === s.selectedStep && s.focus === 'move');
      b.dataset.step = String(i);
      const edge = el('div', 'studio-timeline-edge');
      edge.dataset.edge = String(i);
      b.append(edge);
      return b;
    });
    const shots = (s.shots ?? []).map((shot, i) => {
      const d = el('div', 'studio-timeline-shot');
      d.style.left = `${Math.min(shot.t, span) * scale}px`;
      d.classList.toggle('selected', i === s.selectedShot);
      d.classList.toggle('late', shot.t > s.total);
      d.classList.toggle('through', !!shot.through && i > 0 && i < s.shots!.length - 1);
      d.classList.toggle('cut', shot.ease === 'cut' && i > 0);
      d.dataset.shot = String(i);
      d.title = `Shot ${i + 1} · ${formatSeconds(shot.t)}${shot.t > s.total ? ' (after the end)' : ''}`;
      return d;
    });
    if (!steps.length) steps.push(el('div', 'studio-timeline-start', 'Drag a move here to start your dance'));
    const all = [row('', 'ruler', ticks), row('Moves', 'steps', steps), row('Camera', 'shots', shots)];
    if (s.slow?.length) {
      const bars = s.slow.map((m, i) => {
        const from = Math.min(m.at, span);
        const b = trackBar('slow', from, Math.min(m.at + m.length, span), `Slow · ${formatSeconds(m.length)}`, i === s.selectedSlow);
        b.dataset.slow = String(i);
        for (const edge of ['start', 'end'] as const) {
          const grip = el('div', `studio-timeline-edge ${edge}`);
          grip.dataset.slowEdge = edge;
          b.append(grip);
        }
        b.classList.toggle('late', m.at >= s.total);
        return b;
      });
      all.push(row('Slow', 'slow', bars));
    }
    if (s.dancers.count > 0) {
      const { enterSec = 0, leaveSec = span } = s.dancers;
      const friends = trackBar('dancers', enterSec, Math.min(span, leaveSec), cast.join(' + '), s.focus === 'dancers');
      for (const edge of ['enterSec', 'leaveSec'] as const) {
        const grip = el('div', `studio-timeline-edge ${edge}`);
        grip.dataset.stay = edge;
        grip.title = edge === 'enterSec' ? 'Drag to when they appear' : 'Drag to when they leave';
        friends.append(grip);
      }
      friends.classList.toggle('arrives', enterSec > 0);
      friends.classList.toggle('leaves', leaveSec < span);
      all.push(row('Dancers', 'dancers', [friends]));
    }
    if (s.music) all.push(row('Music', 'music', [trackBar('music', 0, span, `♪ ${info.music}`, s.focus === 'music')]));
    const scenery = trackBar('backdrop', 0, span, info.backdrop, s.focus === 'backdrop');
    if (info.backdropCss) scenery.style.background = info.backdropCss;
    all.push(row('Backdrop', 'backdrop', [scenery]));
    for (const label of names.children) label.classList.toggle('selected', !!s.focus && focusOf[[...label.classList].find((c) => focusOf[c]) ?? ''] === s.focus);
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
    addSlowBtn.hidden = !s.slow;
    addSlowBtn.disabled = none;
    reframeBtn.hidden = s.selectedShot === null;
    removeBtn.disabled = s.focus === null || s.focus === 'backdrop' || (s.focus === 'camera' && s.selectedShot === null);
    undoBtn.disabled = !s.canUndo;
    redoBtn.disabled = !s.canRedo;
    if (root.classList.contains('folded')) return;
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
    if (e.button !== 0 || drag) return;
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
    const stay = hit('stay');
    const track = hit('track');
    const slow = hit('slow');
    if (slow !== undefined) timeline.selectSlow(Number(slow));
    else if (track !== undefined) timeline.selectTrack(track as Exclude<StudioFocus, 'move'>);
    if (track !== undefined && stay === undefined && slow === undefined) return;
    if (slow !== undefined) {
      const index = Number(slow);
      const at = (timeline.getSnapshot().slow?.[index]?.at ?? 0) * scale;
      drag = { kind: 'slow', index, edge: (target.dataset.slowEdge as 'start' | 'end' | undefined) ?? 'both', x, grab: x - at, moved: false };
    } else if (edge !== undefined) drag = { kind: 'trim', index: Number(edge) };
    else if (step !== undefined) {
      const index = Number(step);
      drag = { kind: 'step', index, x, grab: x - stepStart(timeline.getSnapshot().steps, index) * scale, moved: false, to: { before: index } };
    } else if (shot !== undefined) drag = { kind: 'shot', index: Number(shot), x, moved: false };
    else if (stay !== undefined) drag = { kind: 'dancers', edge: stay as 'enterSec' | 'leaveSec' };
    else drag = { kind: 'scrub' };
    if (drag.kind === 'trim' || drag.kind === 'dancers') timeline.beginGesture();
    if (drag.kind === 'scrub') timeline.scrub(x / scale);
    scroller.setPointerCapture(e.pointerId);
  });

  scroller.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const x = xOf(e);
    const reach = e.altKey ? 0 : SNAP_PX / scale;
    if (drag.kind === 'scrub') timeline.scrub(x / scale);
    else if (drag.kind === 'trim') timeline.trimStep(drag.index, x / scale, reach);
    else if (drag.kind === 'dancers') timeline.setDancerTime(drag.edge, x / scale, reach);
    else if (drag.kind === 'slow') {
      if (!drag.moved && Math.abs(x - drag.x) < DRAG_PX) return;
      if (!drag.moved) timeline.beginGesture();
      drag.moved = true;
      timeline.dragSlow(drag.index, drag.edge, (drag.edge === 'both' ? x - drag.grab : x) / scale, reach);
    } else if (drag.kind === 'shot') {
      if (!drag.moved && Math.abs(x - drag.x) < DRAG_PX) return;
      if (!drag.moved) timeline.beginGesture(drag.index);
      drag.moved = true;
      timeline.moveShot(x / scale, reach);
    } else {
      if (!drag.moved && Math.abs(x - drag.x) < DRAG_PX) return;
      drag.moved = true;
      const { steps } = timeline.getSnapshot();
      const moving = steps[drag.index];
      const clips = moving?.type === 'blend' ? moving.layers.map((l) => l.name) : [];
      drag.to = dropPlace(steps, drag.index, x / scale, (i) => canMixInto(steps[i], clips));
      const block = rows.querySelector<HTMLElement>(`[data-step="${drag.index}"]`);
      block?.classList.add('dragging');
      if (block) block.style.left = `${x - drag.grab}px`;
      // Counted without the dragged step, so past its own place the gap is one further on.
      const gap = 'into' in drag.to ? -1 : drag.to.before;
      if ('before' in drag.to && gap === drag.index) showPlace(null);
      else showPlace('into' in drag.to ? drag.to : { before: gap > drag.index ? gap + 1 : gap });
    }
  });

  function endDrag(keep: boolean): void {
    const was = drag;
    if (!was) return;
    drag = null;
    showPlace(null);
    drawn = '';
    if (was.kind === 'step' && keep) {
      const { to } = was;
      if (!was.moved) timeline.selectStep(was.index);
      else if ('into' in to) timeline.mixStep(was.index, to.into);
      else timeline.moveStep(was.index, to.before);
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

  /** Mark where a drop would go: a line between moves, or the move it would mix into. */
  function showPlace(place: DropPlace | null): void {
    dropMark.hidden = !place || 'into' in place;
    for (const b of rows.querySelectorAll<HTMLElement>('[data-step]')) b.classList.toggle('mixing', !!place && 'into' in place && b.dataset.step === String(place.into));
    if (place && 'before' in place) dropMark.style.left = `${stepStart(timeline.getSnapshot().steps, place.before) * scale}px`;
  }

  onStudioDrag(({ item, x, y, phase }) => {
    const box = root.getBoundingClientRect();
    const over = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    const { steps, total } = timeline.getSnapshot();
    const t = (x - canvas.getBoundingClientRect().left) / scale;
    const place = dropPlace(steps, -1, t, (i) => canMixInto(steps[i], [item.id]));
    root.classList.toggle('awaiting', phase === 'over');
    root.classList.toggle('over', phase === 'over' && over);
    if (phase !== 'over' || !over) showPlace(null);
    else if (item.kind === 'move') showPlace(place);
    else {
      dropMark.hidden = item.kind === 'music';
      dropMark.style.left = `${Math.min(Math.max(0, t), total) * scale}px`;
    }
    if (phase !== 'drop' || !over) return;
    if (item.kind === 'move') deps.dropMove(item.id, place);
    else deps.dropItem(item.kind, item.id, t, SNAP_PX / scale);
  });

  // The right panel ends above the timeline, whatever its height.
  new ResizeObserver(() => document.body.style.setProperty('--studio-timeline-height', `${root.offsetHeight}px`)).observe(root);
  timeline.subscribe(render);
  deps.subscribeDescribe(render);
  new ResizeObserver(render).observe(scroller);
  render();
  return { render };
}
