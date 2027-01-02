/**
 * The dance studio's right panel shows only what is chosen on the timeline: a move, a shot, the
 * backup dancers, the music or the backdrop. With nothing chosen it has photos and video.
 */
import { FOCUS_SECTIONS, isStudioSectionId, type StudioFocus } from '../lib/studioSections';
import { getStudioSectionsStore } from './collapsibleSection';

const TITLES: Readonly<Record<StudioFocus | 'none', string>> = {
  move: 'Move',
  camera: 'Camera',
  slow: 'Slow motion',
  dancers: 'Backup dancers',
  music: 'Music',
  backdrop: 'Backdrop',
  none: 'Photo and video',
};

export function createStudioInspector(deps: {
  panel: HTMLElement | null;
  timeline: { getSnapshot: () => { focus: StudioFocus | null }; subscribe: (listener: () => void) => () => void; clearSelection: () => void };
}): void {
  const { panel, timeline } = deps;
  const title = panel?.querySelector<HTMLElement>('.studio-title');
  if (!panel || !title) return;
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'studio-btn studio-btn--icon', textContent: '✕', title: 'Done with this', id: 'studio-inspector-close' });
  close.setAttribute('aria-label', close.title);
  close.addEventListener('click', () => timeline.clearSelection());
  title.after(close);
  const tip = Object.assign(document.createElement('p'), { className: 'studio-hint studio-inspector-tip', textContent: 'Click anything on the timeline to change it here.' });
  panel.append(tip);

  let shown: StudioFocus | 'none' | null = null;
  function render(): void {
    const focus = timeline.getSnapshot().focus ?? 'none';
    if (focus === shown) return;
    shown = focus;
    const ids = FOCUS_SECTIONS[focus];
    title!.textContent = TITLES[focus];
    close.hidden = focus === 'none';
    tip.hidden = focus !== 'none';
    for (const section of panel!.querySelectorAll<HTMLElement>('[data-studio-section]')) {
      const id = section.dataset.studioSection;
      section.hidden = !isStudioSectionId(id) || !ids.includes(id);
      // The panel's own title names the first one, so that one has no header and is always open.
      section.classList.toggle('studio-section--main', id === ids[0]);
    }
    getStudioSectionsStore().set(ids[0], true);
  }
  timeline.subscribe(render);
  render();
}
