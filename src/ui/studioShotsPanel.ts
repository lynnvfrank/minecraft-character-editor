/**
 * "Camera shots" section of the dance studio's right panel: the shot chosen on the timeline, or how
 * to add one. Shots belong to the intro editor, so this is there only on the dev server.
 */
import type { IntroCameraKey } from '../domain/dailyIntro';
import { createCollapsibleSection, mountStudioSection } from './collapsibleSection';

export type StudioShotsApi = {
  getSnapshot: () => { shots: readonly IntroCameraKey[] | null; selectedShot: number | null };
  subscribe: (listener: () => void) => () => void;
  selectShot: (index: number) => void;
  setShotTime: (t: number) => void;
  reframeShot: () => void;
  removeSelected: () => void;
  addShot: () => void;
};

export function createStudioShotsPanel(deps: {
  mount: HTMLElement | null;
  timeline: StudioShotsApi;
  useCamera: { get: () => boolean; set: (on: boolean) => void };
}): void {
  const { timeline } = deps;
  const section = createCollapsibleSection({ id: 'shots', title: 'Camera shots', domId: 'studio-shots' });
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] =>
    Object.assign(document.createElement(tag), { className, textContent: text });
  const button = (text: string, title: string, onClick: () => void) => {
    const b = Object.assign(el('button', 'studio-btn', text), { type: 'button', title });
    b.addEventListener('click', onClick);
    return b;
  };
  const row = (...children: HTMLElement[]) => {
    const r = el('div', 'studio-row');
    r.append(...children);
    return r;
  };

  const step = (dir: number) => timeline.selectShot((timeline.getSnapshot().selectedShot ?? 0) + dir);
  const back = button('← Shot before', 'Choose the shot before this one', () => step(-1));
  const on = button('Next shot →', 'Choose the shot after this one', () => step(1));
  const time = Object.assign(el('input', 'studio-input studio-input--num'), { type: 'number', min: '0', step: '0.1', id: 'studio-shot-time' });
  time.addEventListener('change', () => timeline.setShotTime(Number(time.value || NaN)));
  const timeRow = el('label', 'studio-row studio-intros-field');
  timeRow.append(el('span', 'studio-dancers-label', 'Gets there at'), time, el('span', 'studio-unit', 'seconds'));
  const which = el('p', 'studio-shot-which');
  const one = el('div');
  one.append(
    which,
    timeRow,
    row(button('Use the view I have now', 'Turn the view how you like it, then press this', () => timeline.reframeShot())),
    row(back, on, button('Remove', 'Take this shot out', () => timeline.removeSelected()))
  );
  const none = el('p', 'studio-hint', 'The camera glides from one shot to the next. Drag a shot from the Camera tab onto the timeline, or turn the view how you like it and add that.');
  const addRow = row(button('＋ Add the view I have now', 'At the playhead', () => timeline.addShot()));
  const box = Object.assign(el('input'), { type: 'checkbox', id: 'studio-intro-camera' });
  box.addEventListener('change', () => deps.useCamera.set(box.checked));
  const useLabel = el('label', 'studio-check');
  useLabel.append(box, document.createTextNode(' Play uses these shots'));
  section.body.append(one, none, addRow, row(useLabel));
  mountStudioSection(deps.mount, section.root);

  function render(): void {
    const { shots, selectedShot } = timeline.getSnapshot();
    const shot = selectedShot === null ? undefined : shots?.[selectedShot];
    one.hidden = !shot;
    none.hidden = addRow.hidden = !!shot;
    box.checked = deps.useCamera.get();
    if (!shot || selectedShot === null || !shots) return;
    which.textContent = `Shot ${selectedShot + 1} of ${shots.length}`;
    if (document.activeElement !== time) time.value = String(shot.t);
    back.disabled = selectedShot === 0;
    on.disabled = selectedShot === shots.length - 1;
  }
  timeline.subscribe(render);
  render();
}
