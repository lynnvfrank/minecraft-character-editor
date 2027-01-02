/**
 * "Dancers" section of the dance studio panel (`#/studio`): how many backup dancers join the
 * lead, how they stand, and whether they trail it a little (a canon).
 *
 * A separate module from studioPanel.ts, like the "Camera" section: it builds its own collapsible
 * section and mounts it at its place in the panel. It only edits the settings store; the dancers themselves are
 * controllers/studioDancersController.ts.
 */
import { DANCE_OFFSETS_SEC, FORMATIONS, MAX_BACKUP_DANCERS, type Formation, type GroupDanceSettings } from '../domain/groupDance';
import type { GroupDanceStore } from '../state/groupDanceStore';
import { createCollapsibleSection, mountStudioSection } from './collapsibleSection';

export type StudioDancersPanelDeps = {
  /** The studio panel root (`#studio-panel`). */
  mount: HTMLElement | null;
  store: GroupDanceStore;
};

const COUNT_LABELS = ['Solo', '+1', '+2'];
const COUNT_TITLES = ['Dance alone', 'One backup dancer', 'Two backup dancers'];
const FORMATION_LABELS: Record<Formation, string> = { line: 'Line', triangle: 'Triangle', stagger: 'Stagger' };
const FORMATION_TITLES: Record<Formation, string> = {
  line: 'Side by side',
  triangle: 'Lead in front, two behind',
  stagger: 'A diagonal going back',
};

function offsetLabel(sec: number): string {
  if (sec === 0) return 'Together';
  if (sec === 0.25) return '¼ s';
  if (sec === 0.5) return '½ s';
  return `${sec} s`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function createStudioDancersPanel(deps: StudioDancersPanelDeps) {
  const { store } = deps;
  const section = createCollapsibleSection({
    id: 'dancers',
    title: 'Dancers',
    className: 'studio-dancers',
    domId: 'studio-dancers',
    summary: () => {
      const s = store.get();
      if (s.count === 0) return COUNT_LABELS[0]!;
      const parts = [COUNT_LABELS[s.count] ?? `+${s.count}`, FORMATION_LABELS[s.formation]];
      if (s.offsetSec > 0) parts.push(`${offsetLabel(s.offsetSec)} behind`);
      return parts.join(' · ');
    },
  });
  const root = section.root;

  /** A labelled row of choice buttons; returns a function that marks the chosen one. */
  function choiceRow<T>(
    label: string,
    options: readonly { value: T; text: string; title: string }[],
    onPick: (value: T) => void
  ): { row: HTMLElement; show: (value: T, enabled: boolean) => void } {
    const row = el('div', 'studio-row studio-dancers-row');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    row.append(el('span', 'studio-dancers-label', label));
    const buttons = options.map((opt) => {
      const btn = el('button', 'studio-btn studio-dancers-btn', opt.text);
      btn.type = 'button';
      btn.title = opt.title;
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => onPick(opt.value));
      row.append(btn);
      return btn;
    });
    return {
      row,
      show(value, enabled) {
        buttons.forEach((btn, i) => {
          btn.setAttribute('aria-pressed', String(options[i]!.value === value));
          btn.disabled = !enabled;
        });
      },
    };
  }

  const counts = Array.from({ length: MAX_BACKUP_DANCERS + 1 }, (_, n) => ({
    value: n,
    text: COUNT_LABELS[n] ?? `+${n}`,
    title: COUNT_TITLES[n] ?? `${n} backup dancers`,
  }));
  const countRow = choiceRow('Backup', counts, (count) => store.set({ count }));
  const formationRow = choiceRow(
    'Formation',
    FORMATIONS.map((f) => ({ value: f, text: FORMATION_LABELS[f], title: FORMATION_TITLES[f] })),
    (formation) => store.set({ formation })
  );
  const offsetRow = choiceRow(
    'Delay',
    DANCE_OFFSETS_SEC.map((sec) => ({
      value: sec as number,
      text: offsetLabel(sec),
      title: sec === 0 ? 'Everyone moves at the same time' : `Backup dancers follow ${sec} seconds behind`,
    })),
    (offsetSec) => store.set({ offsetSec })
  );

  /** When they come on or leave, in seconds; empty means from the start or to the end. */
  function timeRow(label: string, key: 'enterSec' | 'leaveSec', whenEmpty: string) {
    const row = el('label', 'studio-row studio-intros-field');
    const input = el('input', 'studio-input studio-input--num');
    Object.assign(input, { type: 'number', min: '0', step: '0.25', placeholder: whenEmpty });
    input.addEventListener('change', () => {
      store.set({ [key]: input.value === '' ? undefined : Number(input.value) });
      render();
    });
    row.append(el('span', 'studio-dancers-label', label), input, el('span', 'studio-unit', 'seconds'));
    const show = (s: GroupDanceSettings) => {
      row.hidden = s.count === 0;
      if (document.activeElement !== input) input.value = s[key] === undefined ? '' : String(s[key]);
    };
    return { row, show };
  }
  const enterRow = timeRow('Fade in at', 'enterSec', 'Start');
  const leaveRow = timeRow('Gone by', 'leaveSec', 'End');

  const hint = el('p', 'studio-hint');
  hint.setAttribute('aria-live', 'polite');
  section.body.append(countRow.row, formationRow.row, offsetRow.row, enterRow.row, leaveRow.row, hint);
  mountStudioSection(deps.mount, root);

  function render(): void {
    const s = store.get();
    const group = s.count > 0;
    countRow.show(s.count, true);
    formationRow.show(s.formation, group);
    offsetRow.show(s.offsetSec, group);
    enterRow.show(s);
    leaveRow.show(s);
    hint.textContent = !group
      ? 'Bring friends on stage to dance along.'
      : s.offsetSec > 0
        ? 'Your friends follow a beat behind, like a wave.'
        : 'Your friends copy every move.';
    section.refresh();
  }
  store.subscribe(render);
  render();

  return { render, body: section.body };
}
