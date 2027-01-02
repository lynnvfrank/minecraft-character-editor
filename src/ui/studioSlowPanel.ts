/** "Slow motion" section of the dance studio's right panel: the slow moment chosen on the timeline. */
import type { SlowMoment } from '../domain/dailyIntro';
import { createCollapsibleSection, mountStudioSection } from './collapsibleSection';

export type StudioSlowApi = {
  getSnapshot: () => { slow: readonly SlowMoment[] | null; selectedSlow: number | null };
  subscribe: (listener: () => void) => () => void;
  setSlow: (patch: Partial<SlowMoment>) => void;
  playSlow: () => void;
  removeSelected: () => void;
};

const SPEEDS: readonly [speed: number, label: string][] = [
  [0.6, 'A little slower'],
  [0.35, 'Slow'],
  [0.15, 'Almost still'],
];

export function createStudioSlowPanel(deps: { mount: HTMLElement | null; timeline: StudioSlowApi }): void {
  const { timeline } = deps;
  const section = createCollapsibleSection({ id: 'slow', title: 'Slow motion', domId: 'studio-slow' });
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] =>
    Object.assign(document.createElement(tag), { className, textContent: text });
  const button = (text: string, title: string, onClick: () => void) => {
    const b = Object.assign(el('button', 'studio-btn', text), { type: 'button', title });
    b.addEventListener('click', onClick);
    return b;
  };
  const field = (label: string, ...controls: HTMLElement[]) => {
    const r = el('label', 'studio-row studio-intros-field');
    r.append(el('span', 'studio-dancers-label', label), ...controls);
    return r;
  };
  const seconds = (id: string, key: 'at' | 'length') => {
    const input = Object.assign(el('input', 'studio-input studio-input--num'), { type: 'number', min: '0', step: '0.1', id });
    input.addEventListener('change', () => {
      const value = Number(input.value || NaN);
      if (Number.isFinite(value)) timeline.setSlow({ [key]: value });
      render();
    });
    return input;
  };

  const speed = Object.assign(el('select', 'studio-select'), { id: 'studio-slow-speed' });
  speed.append(...SPEEDS.map(([value, label]) => new Option(label, String(value))));
  speed.addEventListener('change', () => timeline.setSlow({ speed: Number(speed.value) }));
  const at = seconds('studio-slow-at', 'at');
  const length = seconds('studio-slow-length', 'length');
  const buttons = el('div', 'studio-row');
  buttons.append(
    button('▶ Watch it', 'Play from just before the slow part', () => timeline.playSlow()),
    button('Remove', 'Back to normal speed here', () => timeline.removeSelected())
  );
  section.body.append(
    field('How slow', speed),
    field('Starts at', at, el('span', 'studio-unit', 'seconds')),
    field('Lasts', length, el('span', 'studio-unit', 'seconds')),
    buttons,
    el('p', 'studio-hint', 'Only the dance slows down. The camera and music go on, and the move gets longer so it still finishes.')
  );
  mountStudioSection(deps.mount, section.root);

  function render(): void {
    const { slow, selectedSlow } = timeline.getSnapshot();
    const moment = selectedSlow === null ? undefined : slow?.[selectedSlow];
    if (!moment) return;
    const nearest = SPEEDS.reduce((best, s) => (Math.abs(s[0] - moment.speed) < Math.abs(best[0] - moment.speed) ? s : best));
    speed.value = String(nearest[0]);
    at.value = String(moment.at);
    length.value = String(moment.length);
  }
  timeline.subscribe(render);
  render();
}
