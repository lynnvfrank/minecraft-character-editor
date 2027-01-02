/**
 * The bar under the Wardrobe's stage (lineup and runway). The stage is kept clear, so there is
 * little here: two big buttons, Like and Not for me, for the model the pointer is over (or the
 * one at the front of the runway), and small controls to page through the outfits.
 *
 * Liked looks go into the selection. While the selection is what is on stage, the big buttons
 * make way for what is done with a chosen look: wear it, whole or one piece, add it to the
 * wardrobe, or take it out of the selection again.
 */
import { GARMENT_SLOTS, type GarmentSlot } from '../styler/dressMe';
import { creatorModeSlice } from '../state/creatorSlices';
import { drawSkinFront, skinLabel } from './choicePanel';
import { createEl } from './dom';
import { applyDressing, onDressingChanged, wholeOutfit } from './dressing';
import type { DisposableScope } from './lifecycle';
import {
  bringBackSetAside,
  startOver,
  composeLineupSkin,
  emptySelection,
  getLineup,
  onLineupChanged,
  setLookAside,
  setOnlyLiked,
  setRunwayPaused,
  setStageModels,
  STAGE_MODELS,
  stepLineup,
  toggleInWardrobe,
  toggleLiked,
  type StageModels,
} from './lineup';

const PIECES: Record<GarmentSlot, string> = { top: 'Top', bottom: 'Bottom', shoes: 'Shoes', accessory: 'Accessories' };
const WORN_NOTE_MS = 2500;

export function buildLineupPanel(scope: DisposableScope): void {
  const host = document.getElementById('creator-upper-right-panels-root')?.parentElement;
  if (!host) return;
  document.getElementById('creator-lineup-panel')?.remove();

  const button = (label: string, title: string, onClick: () => void, className = '') => {
    const el = createEl('button', { type: 'button', className: `creator-tools-panel-btn ${className}`.trim(), title }, label);
    el.addEventListener('click', onClick);
    return el;
  };
  const withPicked = (fn: (path: string) => void) => () => {
    const { selected } = getLineup();
    if (selected) fn(selected);
  };

  const status = createEl('span', { className: 'creator-stage-status', role: 'status' });
  const back = button('◀', 'The five outfits before these', () => stepLineup(-1));
  const next = button('▶', 'The next five outfits', () => stepLineup(1));
  const pause = button('', '', () => setRunwayPaused(!getLineup().paused));
  const onlyLiked = button('', '', () => setOnlyLiked(!getLineup().onlyLiked), 'creator-stage-toggle');
  const empty = button('Empty my selection', 'Take every look out of your selection', () => emptySelection());
  const again = button('Start over', 'Show every look again: nothing liked, nothing set aside', () => startOver());
  const bringBack = button('', 'Show the looks again that you said were not for you', () => bringBackSetAside());
  const models = createEl('select', { className: 'creator-stage-models', title: 'Who wears the outfits', 'aria-label': 'Models' },
    ...(Object.keys(STAGE_MODELS) as StageModels[]).map((m) => createEl('option', { value: m }, STAGE_MODELS[m])));
  models.addEventListener('change', () => {
    setStageModels(models.value as StageModels);
    more.open = false;
  });
  const more = createEl('details', { className: 'creator-stage-more' },
    createEl('summary', { className: 'creator-tools-panel-btn', title: 'More choices for the stage' }, '⋯'),
    createEl('div', { className: 'creator-stage-more-list' }, createEl('label', { className: 'creator-stage-more-label' }, 'Models ', models), empty, bringBack, again));

  // The menu folds away by itself: after a choice, or on a click anywhere else.
  for (const item of [empty, bringBack, again]) item.addEventListener('click', () => { more.open = false; });
  const closeMore = (e: Event) => {
    if (more.open && !more.contains(e.target as Node)) more.open = false;
  };
  document.addEventListener('pointerdown', closeMore, true);
  scope.track(() => document.removeEventListener('pointerdown', closeMore, true));

  const pickedCanvas = createEl('canvas', { className: 'creator-stage-picked-picture', 'aria-hidden': 'true' });
  const pickedName = createEl('div', { className: 'creator-stage-picked-name' });
  const like = button('', '', withPicked(toggleLiked), 'creator-stage-big creator-stage-like');
  const aside = button('✕ Not for me', 'Stop showing this look', withPicked(setLookAside), 'creator-stage-big creator-stage-aside');
  const keep = button('', '', withPicked(toggleInWardrobe), 'creator-stage-toggle');
  const takeOut = button('Take out', 'Take this look out of your selection', withPicked(toggleLiked));
  let wornNote = 0;
  const worn = (patch: Parameters<typeof applyDressing>[0], what: string) => {
    applyDressing(patch);
    status.textContent = `You are wearing ${what} now.`;
    window.clearTimeout(wornNote);
    wornNote = window.setTimeout(sync, WORN_NOTE_MS);
  };
  const wearAll = button('Wear it', 'Wear everything this one wears', withPicked((path) => worn(wholeOutfit(path), 'the whole look')), 'creator-style-primary');
  const pieces = GARMENT_SLOTS.map((slot) =>
    button(PIECES[slot], `Wear only this one's ${PIECES[slot].toLowerCase()}`, withPicked((path) => worn({ worn: { [slot]: path } }, `its ${PIECES[slot].toLowerCase()}`))));
  /** The two big buttons: all there is to do with a look on the big screen. */
  const quick = createEl('div', { className: 'creator-stage-quick' }, like, aside);
  /** What can be done with a look of the selection. */
  const detail = createEl('div', { className: 'creator-stage-detail' }, wearAll, ...pieces, keep, takeOut);
  const hint = createEl('span', { className: 'creator-stage-hint' }, 'Point at a model: the heart at its right to like it, the withered heart at its left if it is not for you');
  const picked = createEl('div', { className: 'creator-stage-picked' }, pickedCanvas, pickedName, hint, quick, detail);


  const panel = createEl('div', { id: 'creator-lineup-panel', className: 'creator-lineup-panel creator-mode-panel-hidden', role: 'region', 'aria-label': 'Stage' },
    picked,
    createEl('div', { className: 'creator-stage-bar' }, back, next, pause, onlyLiked, more, status),
  );
  host.appendChild(panel);

  let drawn = '';
  let drawToken = 0;

  function sync(): void {
    window.clearTimeout(wornNote);
    const lineup = getLineup();
    const runway = lineup.mode === 'runway';
    const likedCount = lineup.liked.length;
    status.textContent = !lineup.ready
      ? 'Looking through your marked skins…'
      : lineup.total === 0
        ? lineup.onlyLiked ? 'Your selection is empty.'
          : lineup.liked.length + lineup.setAside.length > 0 ? 'You have been through every look. Open ⋯ to start over.'
          : 'No marked skins with clothes yet. Mark some in the 2D or 3D tab.'
        : `${lineup.total} look${lineup.total === 1 ? '' : 's'}`;
    back.hidden = next.hidden = runway;
    pause.hidden = !runway;
    back.disabled = next.disabled = lineup.total <= lineup.paths.length;
    pause.textContent = lineup.paused ? '▶ Go on' : '⏸ Pause';
    pause.title = lineup.paused ? 'Let the models walk again' : 'Stop the models where they are';
    onlyLiked.textContent = lineup.onlyLiked ? `← All looks` : `♥ My selection (${likedCount})`;
    onlyLiked.title = lineup.onlyLiked ? 'Back to all the looks' : 'See only the looks you liked, to choose from them';
    onlyLiked.disabled = likedCount === 0 && !lineup.onlyLiked;
    onlyLiked.setAttribute('aria-pressed', String(lineup.onlyLiked));
    empty.hidden = likedCount === 0;
    models.value = lineup.models;
    bringBack.hidden = lineup.setAside.length === 0;
    again.hidden = likedCount === 0 && lineup.setAside.length === 0;
    bringBack.textContent = `Bring back ${lineup.setAside.length} not for me`;

    hint.textContent = lineup.onlyLiked ? 'Point at a model; click it to hold on to it' : 'Point at a model: the heart at its right to like it, the withered heart at its left if it is not for you';
    const path = lineup.selected;
    picked.hidden = lineup.total === 0;
    pickedCanvas.hidden = pickedName.hidden = path == null;
    hint.hidden = path != null;
    // In the lineup the choice is made at the model. On the runway the big buttons stay, for the
    // model at the front when none is pointed at.
    quick.hidden = path == null || lineup.onlyLiked || !runway;
    detail.hidden = path == null || !lineup.onlyLiked;
    if (!path) return;
    const isLiked = lineup.liked.includes(path);
    const isKept = lineup.inWardrobe.includes(path);
    pickedName.textContent = pickedName.title = skinLabel(path, 'A skin');
    like.textContent = isLiked ? '♥ Liked' : '♡ Like';
    like.title = isLiked ? 'Take this look out of your selection' : 'Put this look in your selection, to compare later';
    like.setAttribute('aria-pressed', String(isLiked));
    keep.textContent = isKept ? '✓ In wardrobe' : '＋ Wardrobe';
    keep.title = isKept ? 'Take this look out of your wardrobe' : 'Add this look to your wardrobe';
    keep.setAttribute('aria-pressed', String(isKept));
    const key = `${path}#${lineup.lookVersion}`;
    if (key === drawn) return;
    drawn = key;
    const token = ++drawToken;
    void composeLineupSkin(path, Math.max(0, lineup.paths.indexOf(path))).then((skin) => {
      if (skin && token === drawToken) drawSkinFront(pickedCanvas, skin, 'outfit');
    });
  }

  scope.track(onLineupChanged(sync));
  scope.track(onDressingChanged(sync));
  scope.track(creatorModeSlice.subscribe(sync));
  scope.track(() => {
    window.clearTimeout(wornNote);
    panel.remove();
  });
  sync();
}
