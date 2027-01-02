/**
 * Home-view panel for playing with the selected character, in the top-left corner: the last 3 moves
 * played, then every move as an emoji tile, alphabetical. Walking is a right-click on the ground
 * (controllers/selectionController.ts).
 * Built-in combos (sequences) are hidden for now (SHOW_COMBOS). "My combos" lists sequences saved
 * from the dance studio (`#/studio`) and replays them through the animation manager.
 */
import type { SequenceStep } from '../animation';
import { APP_EVENTS, publish } from '../events/appEvents';
import { MOVEMENT_CLIPS, moveEmoji, moveLabel } from './moveInfo';
import type { SavedSequence } from '../domain/sequences';

type Sequence = { id: string; label: string; steps: SequenceStep[] };
type AnimationEntry = { key: string; label: string };

export type MovePanelDeps = {
  getRoute: () => string;
  getAnimationManager: () => {
    playSequence: (steps: SequenceStep[]) => void;
    stop: () => void;
    setLastActivity: () => void;
  } | null;
  /** Tell the idle AI the user is in control (so it stops wandering). */
  onUserControl: () => void;
  /** Sequences saved from the dance studio, shown as "My combos". */
  savedSequences?: {
    list: () => readonly SavedSequence[];
    subscribe: (listener: () => void) => () => void;
  };
};

const MOVES_COLLAPSED_KEY = 'movesPanel.collapsed';
/** Combos (sequences) are hidden until the record/save-moves feature replaces them. */
const SHOW_COMBOS = false;

const RECENT_KEY = 'movePanel.recent';
const RECENT_MAX = 3;

/** Emoji per combo (sequence id). Unknown ids fall back to sparkles. */
const COMBO_EMOJI: Record<string, string> = {
  'wave-and-happy': '👋',
  'walk-in-clap-walk-back': '👏',
  'excited-then-thinking': '🤔',
  'greet-wave': '🙋',
  'wave-thumbs-up': '👍',
  'walk-forward-bow': '🙇',
  'excited-surprised': '😲',
  'thinking-nod': '💡',
  'shy-then-wave': '😊',
  'walk-closer-wave-walk-back': '🚶',
  'greet-walk-happy': '😄',
  'excited-approach-clap': '🙌',
  'happy-walk-laugh': '😂',
};

/** Movement building blocks (turns, walk phases) are not fun on their own; leave them out. */
const HIDDEN_MOVES = MOVEMENT_CLIPS;

type Tile = { id: string; emoji: string; label: string; run: (btn: HTMLElement) => void };

function readCollapsed(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function writeCollapsed(key: string, v: boolean): void {
  try {
    localStorage.setItem(key, v ? '1' : '0');
  } catch {
    /* storage unavailable: just don't remember */
  }
}

function button(className: string, html: string, label: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.innerHTML = html;
  b.title = label;
  b.setAttribute('aria-label', label);
  // Mouse/touch clicks shouldn't leave the button focused (it would look held down).
  // Keyboard activation (detail === 0) keeps focus for keyboard users.
  b.addEventListener('click', (e) => {
    if (e.detail > 0) b.blur();
  });
  return b;
}

/** A collapsible floating panel with the editor-panel look; returns its body to fill. */
function makePanel(parent: HTMLElement, id: string, title: string, ariaLabel: string, collapsedKey: string, extraClass = '') {
  const root = document.createElement('aside');
  root.id = id;
  root.className = `move-panel ${extraClass}`.trim();
  root.setAttribute('aria-label', ariaLabel);
  root.classList.toggle('collapsed', readCollapsed(collapsedKey));

  const toggle = button(
    'move-panel-toggle',
    `<span class="move-panel-title">${title}</span><span class="move-panel-chevron" aria-hidden="true">▾</span>`,
    `Show or hide ${title}`
  );
  toggle.setAttribute('aria-expanded', String(!root.classList.contains('collapsed')));
  toggle.addEventListener('click', () => {
    const collapsed = !root.classList.contains('collapsed');
    root.classList.toggle('collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    writeCollapsed(collapsedKey, collapsed);
  });

  const body = document.createElement('div');
  body.className = 'move-panel-body';
  root.append(toggle, body);
  parent.appendChild(root);
  return { root, body };
}

export function createMovePanel(deps: MovePanelDeps) {
  // Row container in the top-left; same layer as the other floating panels (Design button etc.).
  const row = document.createElement('div');
  row.className = 'move-panels';
  (document.getElementById('app-lower-left-panels')?.parentElement ?? document.body).appendChild(row);
  const { body } = makePanel(row, 'moves-panel', 'Moves', 'Moves', MOVES_COLLAPSED_KEY, 'move-panel--moves');

  // --- Recent: last moves played, newest first, tap to play again ---
  const recentTitle = document.createElement('h3');
  recentTitle.className = 'move-section-title';
  recentTitle.textContent = 'Recent';
  const recentGrid = document.createElement('div');
  recentGrid.className = 'move-grid';

  // --- All moves (alphabetical), then Combos (hidden for now) ---
  const allTitle = document.createElement('h3');
  allTitle.className = 'move-section-title';
  allTitle.textContent = 'All moves';
  const movesGrid = document.createElement('div');
  movesGrid.className = 'move-grid';
  const combosTitle = document.createElement('h3');
  combosTitle.className = 'move-section-title';
  combosTitle.textContent = 'Combos';
  const combosGrid = document.createElement('div');
  combosGrid.className = 'move-grid';
  const myCombosTitle = document.createElement('h3');
  myCombosTitle.className = 'move-section-title';
  myCombosTitle.textContent = 'My combos';
  const myCombosGrid = document.createElement('div');
  myCombosGrid.className = 'move-grid';
  myCombosGrid.id = 'move-my-combos';
  body.append(recentTitle, recentGrid, myCombosTitle, myCombosGrid, allTitle, movesGrid, combosTitle, combosGrid);

  // --- Actions ---
  function takeControl() {
    deps.onUserControl();
    const mgr = deps.getAnimationManager();
    mgr?.stop();
    mgr?.setLastActivity();
    return mgr;
  }

  function play(key: string, btn?: HTMLElement) {
    if (deps.getRoute() !== 'viewer') return;
    if (btn) flash(btn);
    // Claim control first so the idle AI doesn't treat this as "user came back" and walk over.
    // The animation-play handler then stops any movement and plays the clip.
    deps.onUserControl();
    publish(APP_EVENTS['app:character:animation-play'], { name: key });
  }

  function playCombo(seq: Sequence, btn: HTMLElement) {
    if (deps.getRoute() !== 'viewer') return;
    flash(btn);
    takeControl()?.playSequence(seq.steps);
  }

  function flash(el: HTMLElement) {
    el.classList.remove('pressed');
    void el.offsetWidth; // restart the animation
    el.classList.add('pressed');
    window.setTimeout(() => el.classList.remove('pressed'), 450);
  }

  // --- Tiles and recents ---
  const tiles = new Map<string, Tile>();

  function tileButton(t: Tile): HTMLButtonElement {
    // Labels can come from a share link or a backup file: set them as text, never as HTML.
    const b = button('move-tile', '<span class="move-tile-icon" aria-hidden="true"></span><span class="move-tile-label"></span>', t.label);
    b.querySelector('.move-tile-icon')!.textContent = t.emoji;
    b.querySelector('.move-tile-label')!.textContent = t.label;
    b.dataset.move = t.id;
    b.addEventListener('click', () => {
      t.run(b);
      pushRecent(t.id);
    });
    return b;
  }

  function readRecent(): string[] {
    try {
      const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }
  let recent = readRecent();

  function pushRecent(id: string) {
    recent = [id, ...recent.filter((x) => x !== id)].slice(0, RECENT_MAX);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch {
      /* storage unavailable: recents last for this visit only */
    }
    renderRecent();
  }

  /** "All moves" needs its name only below other sections. */
  function syncAllTitle() {
    allTitle.hidden = recentGrid.hidden && myCombosGrid.hidden;
  }

  function renderRecent() {
    const shown = recent.map((id) => tiles.get(id)).filter((t): t is Tile => !!t).slice(0, RECENT_MAX);
    recentGrid.replaceChildren(...shown.map(tileButton));
    recentTitle.hidden = recentGrid.hidden = shown.length === 0;
    syncAllTitle();
  }

  /** Build the tiles once animations and sequences are known. */
  function setMoves(animations: AnimationEntry[], sequences: Sequence[]) {
    tiles.clear();
    const byLabel = (a: Tile, b: Tile) => a.label.localeCompare(b.label);

    const moveTiles: Tile[] = animations
      .filter((a) => !HIDDEN_MOVES.test(a.key))
      .map((a) => ({
        id: `move:${a.key}`,
        emoji: moveEmoji(a.key),
        label: moveLabel(a.key, a.label),
        run: (btn: HTMLElement) => play(a.key, btn),
      }))
      .sort(byLabel);

    const comboTiles: Tile[] = (SHOW_COMBOS ? sequences : [])
      .map((sq) => ({
        id: `combo:${sq.id}`,
        emoji: COMBO_EMOJI[sq.id] ?? '✨',
        label: sq.label,
        run: (btn: HTMLElement) => playCombo(sq, btn),
      }))
      .sort(byLabel);

    for (const t of [...moveTiles, ...comboTiles]) tiles.set(t.id, t);
    for (const t of savedTiles()) tiles.set(t.id, t);

    movesGrid.replaceChildren(...moveTiles.map(tileButton));
    combosGrid.replaceChildren(...comboTiles.map(tileButton));
    combosTitle.hidden = combosGrid.hidden = comboTiles.length === 0;
    renderMyCombos();
    renderRecent();
  }

  // --- My combos: saved from the dance studio, newest first ---
  function savedTiles(): Tile[] {
    return (deps.savedSequences?.list() ?? []).map((sq) => ({
      id: `saved:${sq.id}`,
      emoji: '💾',
      label: sq.label,
      run: (btn: HTMLElement) => playCombo(sq, btn),
    }));
  }

  function renderMyCombos() {
    for (const id of [...tiles.keys()]) if (id.startsWith('saved:')) tiles.delete(id);
    const mine = savedTiles();
    for (const t of mine) tiles.set(t.id, t);
    myCombosGrid.replaceChildren(...mine.map(tileButton));
    myCombosTitle.hidden = myCombosGrid.hidden = mine.length === 0;
    syncAllTitle();
  }
  renderMyCombos();
  deps.savedSequences?.subscribe(() => {
    renderMyCombos();
    renderRecent();
  });

  return { setMoves };
}
