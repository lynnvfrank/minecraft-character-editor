/**
 * The dance studio's two panels (`#/studio`) and the dance being made in them. The left panel is for
 * building: the intro, the library of things to put on the timeline, and My combos. The right panel
 * shows what is chosen on the timeline (studioInspector.ts); its "move" section is made here, because
 * this owns the dance: a list of steps, each one move or a mix of several.
 *
 * Step rules live in `animation/studioRoutine.ts`. Created once at startup and shown only on the
 * studio route via CSS, so its listeners don't stack up on re-entry.
 */
import { describeBlend, type StudioMix } from '../animation/studioMix';
import type { SavedSequence, SavedSequenceStep } from '../domain/sequences';
import {
  addPause,
  addStep,
  addStepLayer,
  blendStepToMix,
  clampStepDuration,
  DEFAULT_STEP_SEC,
  formatSeconds,
  hasBlend,
  MAX_STEP_SEC,
  MIN_STEP_SEC,
  moveStep,
  removeStep,
  removeStepLayer,
  selectionAfterMove,
  setStepDuration,
  setStepLayer,
  stepStart,
  toSavedSteps,
  type RoutineStep,
} from '../animation/studioRoutine';
import { rescaleRoutine, snapRoutine } from '../animation/routineBeat';
import { MAX_MIXED } from '../animation/studioTimeline';
import { beatLengthsFor, beatsToSeconds, formatBeats, nearestBeatLength } from '../lib/beatClock';
import { MOVEMENT_CLIPS, moveEmoji, moveLabel } from './moveInfo';
import { createCollapsibleSection, mountStudioSection } from './collapsibleSection';
import { createStudioLibrary } from './studioLibrary';
import { shareCombo } from './shareComboUi';

export type AnimationEntry = { key: string; label: string };

/** What the panel needs from the studio controller (described by shape: ui can't import controllers). */
export type StudioPanelApi = {
  getSnapshot: () => { mix: StudioMix; routineTime: number | null; routineHeld: boolean };
  subscribe: (listener: () => void) => () => void;
  setMix: (mix: StudioMix) => void;
  /** Play nothing: the character idles. */
  reset: () => void;
  stopRoutine: () => void;
  /** Seconds a clip lasts, or 0 before the character is there. */
  clipLength: (name: string) => number;
};

export type StudioPanelDeps = {
  studio: StudioPanelApi;
  savedSequences: {
    list: () => readonly SavedSequence[];
    add: (label: string, steps: SavedSequenceStep[]) => SavedSequence;
    remove: (id: string) => void;
    subscribe: (listener: () => void) => () => void;
  };
  /** With "Snap to beat" on, step lengths are in beats. */
  beat: { get: () => { snap: boolean; bpm: number }; subscribe: (listener: () => void) => () => void };
};

/** A long clip added to a dance starts out this short; its length can be changed. */
const LONGEST_NEW_MOVE_SEC = 3;
/** The library's entry for standing still, which is not a clip. */
const PAUSE = 'pause:';

const pct = (w: number) => `${Math.round(w * 100)}%`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

function button(text: string, title: string, onClick: () => void, className = 'studio-btn'): HTMLButtonElement {
  const b = el('button', className, text);
  b.type = 'button';
  b.title = title;
  if (className.includes('--icon')) b.setAttribute('aria-label', title);
  b.addEventListener('click', onClick);
  return b;
}

export function createStudioPanel(deps: StudioPanelDeps) {
  const { studio, beat } = deps;
  const panel = (id: string, className: string, title: string) => {
    const root = el('aside', className);
    root.id = id;
    root.setAttribute('aria-label', title);
    const header = el('div', 'studio-header');
    header.append(el('h2', 'studio-title', title));
    root.append(header);
    return root;
  };
  const left = panel('studio-panel-left', 'studio-panel studio-panel--left', 'Dance studio');
  const root = panel('studio-panel', 'studio-panel', 'Details');
  (document.getElementById('app-lower-left-panels')?.parentElement ?? document.body).append(left, root);

  const labels = new Map<string, string>();
  const labelFor = (key: string) => labels.get(key) ?? moveLabel(key);

  // --- The dance ---
  let draft: readonly RoutineStep[] = [];
  let selected: number | null = null;
  const routineListeners = new Set<() => void>();
  const selectListeners = new Set<() => void>();
  const listen = (to: Set<() => void>) => (listener: () => void) => {
    to.add(listener);
    return () => to.delete(listener);
  };

  /** Every change to the dance goes through here: it ends a running preview and redraws. */
  function setDraft(next: readonly RoutineStep[], nextSelected: number | null): void {
    const changed = next !== draft;
    // Standing still on the timeline, it stays there: the timeline shows the changed dance.
    if (changed && !studio.getSnapshot().routineHeld) studio.stopRoutine();
    draft = next;
    const wasSelected = selected;
    selected = nextSelected != null && nextSelected < draft.length ? nextSelected : null;
    renderMove();
    saved.refresh();
    if (selected !== wasSelected) selectListeners.forEach((fn) => fn());
    if (changed) routineListeners.forEach((fn) => fn());
  }

  /** Choose a step and keep doing it on stage. */
  function pickStep(i: number): void {
    const s = draft[i];
    if (!s) return;
    if (s.type === 'blend') studio.setMix(blendStepToMix(s));
    else studio.stopRoutine();
    setDraft(draft, i);
  }

  const bpm = () => beat.get().bpm;
  const snapped = () => beat.get().snap;

  /** Put a move into the dance at its own length: before step `at`, or on the end. */
  function addMove(key: string, at = draft.length): void {
    let added: readonly RoutineStep[];
    if (key === PAUSE) added = addPause([]);
    else if (labels.has(key)) {
      const own = Math.min(studio.clipLength(key) || DEFAULT_STEP_SEC, LONGEST_NEW_MOVE_SEC);
      added = addStep([], { type: 'blend', layers: [{ name: key, weight: 1, at: 0 }] }, Math.round(own * 20) / 20);
    } else return;
    if (snapped()) added = snapRoutine(added, bpm());
    setDraft([...draft.slice(0, at), ...added, ...draft.slice(at)], null);
    pickStep(at);
  }
  /** Mix a move into step `i`, so both play at once. */
  function mixIn(key: string, i: number): void {
    setDraft(addStepLayer(draft, i, key), null);
    pickStep(i);
  }

  // --- The chosen move (right panel) ---
  const moveSection = createCollapsibleSection({ id: 'routine', title: 'Move', className: 'studio-routine' });
  const mover = moveSection.body;
  mover.id = 'studio-step-editor';

  function clipSelect(current: string, label: string): HTMLSelectElement {
    const sel = el('select', 'studio-select');
    sel.title = label;
    sel.setAttribute('aria-label', label);
    const keys = [...labels.keys()].filter((k) => k === current || !MOVEMENT_CLIPS.test(k));
    keys.sort((x, y) => labelFor(x).localeCompare(labelFor(y)));
    sel.append(...keys.map((k) => new Option(`${moveEmoji(k)} ${labelFor(k)}`, k)));
    sel.value = current;
    return sel;
  }

  function lengthControl(i: number, sec: number): HTMLElement {
    const row = el('label', 'studio-row studio-intros-field');
    row.append(el('span', 'studio-dancers-label', 'Lasts'));
    const set = (to: number) => setDraft(setStepDuration(draft, i, to), selected);
    if (snapped()) {
      const sel = el('select', 'studio-select');
      for (const b of beatLengthsFor(bpm(), MIN_STEP_SEC, MAX_STEP_SEC)) sel.append(new Option(formatBeats(b), String(b)));
      sel.value = String(nearestBeatLength(sec, bpm(), MIN_STEP_SEC, MAX_STEP_SEC));
      sel.addEventListener('change', () => set(beatsToSeconds(Number(sel.value), bpm())));
      row.append(sel);
    } else {
      const n = el('input', 'studio-input studio-input--num');
      n.type = 'number';
      n.id = 'studio-step-length';
      Object.assign(n, { min: String(MIN_STEP_SEC), max: String(MAX_STEP_SEC), step: '0.25', value: String(sec) });
      n.addEventListener('change', () => set(clampStepDuration(Number(n.value || NaN), sec)));
      row.append(n, el('span', 'studio-unit', 'seconds'));
    }
    return row;
  }

  /** A slider that shows its effect on stage while it is dragged, and changes the dance when let go. */
  function slider(text: string, value: number, max: number, show: (v: number) => string, edit: (v: number) => readonly RoutineStep[], onDrag?: (step: RoutineStep) => void): HTMLElement {
    const row = el('div', 'studio-row');
    const r = el('input', 'studio-range');
    r.type = 'range';
    Object.assign(r, { min: '0', max: String(max), step: '0.01', value: String(value) });
    r.setAttribute('aria-label', text);
    const val = el('span', 'studio-value', show(value));
    r.addEventListener('input', () => {
      val.textContent = show(Number(r.value));
      const step = selected === null ? undefined : edit(Number(r.value))[selected];
      if (step?.type !== 'blend') return;
      studio.setMix(blendStepToMix(step));
      onDrag?.(step);
    });
    r.addEventListener('change', () => editMove(edit(Number(r.value))));
    row.append(el('span', 'studio-slider-label', text), r, val);
    return row;
  }

  /** A change to the chosen move: show it on stage too. */
  function editMove(next: readonly RoutineStep[]): void {
    const step = selected == null ? null : next[selected];
    if (step?.type === 'blend' && next !== draft) studio.setMix(blendStepToMix(step));
    setDraft(next, selected);
  }

  function renderMove(): void {
    const i = selected;
    const step = i == null ? undefined : draft[i];
    if (i == null || !step) return mover.replaceChildren();
    const start = stepStart(draft, i);
    const where = el('p', 'studio-hint', `Number ${i + 1} of ${draft.length}, from ${formatSeconds(start)} to ${formatSeconds(start + step.duration)}.`);
    const cards: HTMLElement[] = [];
    if (step.type === 'blend') {
      const mixed = step.layers.length > 1;
      const amounts: HTMLElement[] = [];
      step.layers.forEach((layer, l) => {
        const card = el('div', 'studio-step-move');
        const top = el('div', 'studio-row');
        const pick = clipSelect(layer.name, mixed ? `Move ${l + 1} of the mix` : 'Move');
        pick.addEventListener('change', () => editMove(setStepLayer(draft, i, l, { name: pick.value })));
        top.append(pick);
        if (mixed) {
          top.append(button('✕', `Take ${labelFor(layer.name)} out of the mix`, () => editMove(removeStepLayer(draft, i, l)), 'studio-btn studio-btn--icon'));
          const amount = slider('Amount', layer.weight, 1, pct, (v) => setStepLayer(draft, i, l, { weight: v }), (now) => {
            if (now.type !== 'blend') return;
            amounts.forEach((row, n) => {
              if (n === l) return;
              row.querySelector('input')!.value = String(now.layers[n]!.weight);
              row.querySelector('.studio-value')!.textContent = pct(now.layers[n]!.weight);
            });
          });
          amounts.push(amount);
          card.append(top, amount);
        } else card.append(top);
        const length = Math.max(studio.clipLength(layer.name), layer.at ?? 0);
        card.append(
          slider('Speed', layer.timeScale ?? 1, 2, (v) => (v === 0 ? 'Still' : `${Math.round(v * 100) / 100}×`), (v) => setStepLayer(draft, i, l, { timeScale: v })),
          slider('Skip', layer.at ?? 0, Math.round(length * 100) / 100, (v) => formatSeconds(v), (v) => setStepLayer(draft, i, l, { at: v }))
        );
        card.lastElementChild!.setAttribute('title', 'Leave out the beginning of the move');
        cards.push(card);
      });
      if (step.layers.length < MAX_MIXED) {
        const blendIn = clipSelect('', 'Mix in another move');
        blendIn.id = 'studio-mix-in';
        blendIn.prepend(new Option('＋ Mix in another move…', ''));
        blendIn.value = '';
        blendIn.addEventListener('change', () => editMove(addStepLayer(draft, i, blendIn.value)));
        cards.push(blendIn);
      }
      cards.push(el('p', 'studio-hint', mixed ? 'These play at the same time. Amount is how much of each you see.' : 'You can also drop a move on this one to mix them.'));
    } else cards.push(el('p', 'studio-hint', 'The move before it goes on for this long.'));
    const order = el('div', 'studio-row');
    const shift = (text: string, dir: -1 | 1, off: boolean) => {
      const b = button(text, `Move it one place ${dir < 0 ? 'earlier' : 'later'}`, () => setDraft(moveStep(draft, i, dir), selectionAfterMove(i, i, dir, draft.length)));
      b.disabled = off;
      return b;
    };
    order.append(
      shift('← Earlier', -1, i === 0),
      shift('Later →', 1, i === draft.length - 1),
      button('Remove', 'Take it out of the dance', () => setDraft(removeStep(draft, i), null))
    );
    mover.replaceChildren(where, lengthControl(i, step.duration), ...cards, order);
  }

  // --- Snap to beat keeps the dance's lengths in step with the beat ---
  let lastBeat = { snap: snapped(), bpm: bpm() };
  beat.subscribe(() => {
    const was = lastBeat;
    lastBeat = { snap: snapped(), bpm: bpm() };
    if (was.snap === lastBeat.snap && was.bpm === lastBeat.bpm) return;
    // Turning snap on moves every step onto the grid; a tempo change keeps each step's beats.
    if (!lastBeat.snap) renderMove();
    else setDraft(was.snap ? rescaleRoutine(draft, was.bpm, lastBeat.bpm) : snapRoutine(draft, lastBeat.bpm), selected);
  });

  // --- My combos: dances the characters do in Home ---
  const saved = createCollapsibleSection({
    id: 'saved',
    title: 'My combos',
    className: 'studio-saved-section',
    summary: () => `${deps.savedSequences.list().length} saved`,
  });
  const saveRow = el('div', 'studio-row studio-save');
  const nameInput = el('input', 'studio-input');
  nameInput.type = 'text';
  nameInput.id = 'studio-save-name';
  nameInput.placeholder = 'Combo name';
  nameInput.maxLength = 40;
  nameInput.setAttribute('aria-label', 'Combo name');
  const saveMsg = el('p', 'studio-hint', 'Keep this dance for your characters to do in Home.');
  saveMsg.setAttribute('role', 'status');
  const saveBtn = button('Save combo', 'Save the moves on the timeline as a combo', () => {
    if (!hasBlend(draft)) return void (saveMsg.textContent = 'Put a move on the timeline first.');
    const first = draft.find((s) => s.type === 'blend');
    const fallback = draft.length === 1 && first?.type === 'blend' ? describeBlend(first, labelFor) : `${draft.length}-step dance`;
    const seq = deps.savedSequences.add(nameInput.value.trim() || fallback, toSavedSteps(draft));
    nameInput.value = '';
    saveMsg.textContent = `Saved “${seq.label}”. Play it from Home → All moves → My combos.`;
  });
  saveBtn.id = 'studio-save-btn';
  saveRow.append(nameInput, saveBtn);
  const savedList = el('ul', 'studio-saved');
  savedList.id = 'studio-saved-list';
  saved.body.append(saveRow, saveMsg, savedList);
  function renderSaved(): void {
    savedList.replaceChildren(
      ...deps.savedSequences.list().map((sq) => {
        const li = el('li', 'studio-saved-item');
        const name = el('span', 'studio-saved-name', sq.label);
        name.title = sq.steps
          .map((s) => {
            const text = s.type === 'blend' ? describeBlend(s, labelFor) : s.type === 'animation' ? labelFor(s.name) : 'pause';
            return sq.steps.length > 1 && s.duration != null ? `${text} (${formatSeconds(s.duration)})` : text;
          })
          .join(' → ');
        li.append(
          name,
          button('🔗', `Share “${sq.label}” (copies a link)`, () => void shareCombo(sq), 'studio-btn studio-btn--icon'),
          button('✕', `Delete “${sq.label}”`, () => deps.savedSequences.remove(sq.id), 'studio-btn studio-btn--icon')
        );
        return li;
      })
    );
    saved.refresh();
  }
  deps.savedSequences.subscribe(renderSaved);

  // --- Library ---
  /** Show one move by itself, or stop showing it. */
  function watchMove(key: string): void {
    if (key === PAUSE) return;
    if (watching(key)) studio.reset();
    else studio.setMix(blendStepToMix({ type: 'blend', layers: [{ name: key, weight: 1 }], duration: DEFAULT_STEP_SEC }));
  }
  /** On stage by itself; as part of a mix it is not, so a click then shows it alone. */
  function watching(key: string): boolean {
    const { mix, routineTime } = studio.getSnapshot();
    return routineTime === null && !!mix.layers[key]?.playing && Object.keys(mix.layers).length === 1;
  }
  const library = createStudioLibrary();
  const moves = library.addTab({
    id: 'moves',
    title: 'Moves',
    hint: 'Click a move to watch it. Drag it onto the timeline, or onto another move to mix them.',
    search: 'Search moves',
    kind: 'move',
    onClick: watchMove,
    onAdd: (key) => addMove(key),
    isPlaying: watching,
  });
  studio.subscribe(moves.refresh);

  for (const section of [library.section, saved, moveSection]) mountStudioSection(root, section.root);

  /** Fill the library once the animation list is known. */
  function setAnimations(animations: AnimationEntry[]): void {
    for (const a of animations) labels.set(a.key, moveLabel(a.key, a.label));
    const sorted = [...animations].sort((x, y) => Number(MOVEMENT_CLIPS.test(x.key)) - Number(MOVEMENT_CLIPS.test(y.key)) || labelFor(x.key).localeCompare(labelFor(y.key)));
    moves.setItems([
      ...sorted.map((a) => ({ id: a.key, label: `${moveEmoji(a.key)} ${labelFor(a.key)}`, onlyInSearch: MOVEMENT_CLIPS.test(a.key) })),
      { id: PAUSE, label: '⏸️ Pause', still: true },
    ]);
    renderMove();
    renderSaved();
  }

  renderSaved();
  renderMove();
  return {
    setAnimations,
    addLibraryTab: library.addTab,
    /** The dance, for the timeline and for features that load and save whole dances. */
    routine: {
      get: () => draft,
      set: (steps: readonly RoutineStep[], select: number | null = null) => setDraft(steps, select),
      selected: () => selected,
      pick: pickStep,
      deselect: () => setDraft(draft, null),
      addMove,
      mixIn,
      onSelect: listen(selectListeners),
      subscribe: listen(routineListeners),
      labelFor,
    },
  };
}
