/**
 * The dance studio's library, in the left panel: tabs of things to put on the timeline. Every item
 * works the same way: click it to see or hear it, drag it onto the timeline, or press its ＋.
 */
import { makeDraggable, type StudioItem } from '../lib/studioDrag';
import { createCollapsibleSection } from './collapsibleSection';

export type LibraryItem = {
  id: string;
  label: string;
  /** Listed only when it is searched for. */
  onlyInSearch?: boolean;
  /** There is nothing to show of it, so it has no ▶. */
  still?: boolean;
};

export type LibraryTab = {
  id: string;
  title: string;
  hint: string;
  kind: StudioItem['kind'];
  /** Placeholder of the search box; without one there is no search. */
  search?: string;
  onClick: (id: string) => void;
  onAdd: (id: string) => void;
  isPlaying?: (id: string) => boolean;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

export function createStudioLibrary() {
  const section = createCollapsibleSection({ id: 'clips', title: 'Add to your dance', className: 'studio-clips-section' });
  const tabs = el('div', 'studio-seg studio-library-tabs');
  tabs.setAttribute('role', 'tablist');
  section.body.append(tabs);
  const pages: { tab: HTMLButtonElement; page: HTMLElement }[] = [];

  function open(page: HTMLElement): void {
    for (const p of pages) {
      p.page.hidden = p.page !== page;
      p.tab.setAttribute('aria-selected', String(p.page === page));
      p.tab.setAttribute('aria-pressed', String(p.page === page));
    }
  }

  function addTab(spec: LibraryTab) {
    const page = el('div', 'studio-library-page');
    page.id = `studio-library-${spec.id}`;
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-label', spec.title);
    const tab = el('button', 'studio-btn studio-seg-btn', spec.title);
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', page.id);
    tab.addEventListener('click', () => open(page));
    tabs.append(tab);

    const search = el('input', 'studio-input studio-library-search');
    search.type = 'search';
    search.placeholder = spec.search ?? '';
    search.setAttribute('aria-label', spec.search ?? '');
    const list = el('ul', 'studio-clips');
    page.append(el('p', 'studio-hint', spec.hint), ...(spec.search ? [search] : []), list);
    section.body.append(page);
    pages.push({ tab, page });
    open(pages[0]!.page);

    let rows: { item: LibraryItem; li: HTMLElement; play: HTMLButtonElement }[] = [];
    function filter(): void {
      const q = search.value.trim().toLowerCase();
      for (const { item, li } of rows) li.hidden = q ? !`${item.label} ${item.id}`.toLowerCase().includes(q) : !!item.onlyInSearch;
    }
    search.addEventListener('input', filter);

    /** Show which item is playing; cheap enough for every frame. */
    function refresh(): void {
      for (const { item, li, play } of rows) {
        const on = !!spec.isPlaying?.(item.id);
        if (li.classList.contains('playing') === on) continue;
        li.classList.toggle('playing', on);
        play.textContent = on ? '■' : '▶';
        play.setAttribute('aria-pressed', String(on));
      }
    }

    function setItems(items: readonly LibraryItem[]): void {
      rows = items.map((item) => {
        const li = el('li', 'studio-clip');
        li.dataset.clip = item.id;
        const top = el('div', 'studio-clip-top');
        top.title = 'Click to try it, drag it onto the timeline to add it';
        const play = el('button', 'studio-btn studio-btn--icon studio-play', '▶');
        play.type = 'button';
        play.setAttribute('aria-label', `Try ${item.label}`);
        play.addEventListener('click', () => spec.onClick(item.id));
        play.style.visibility = item.still ? 'hidden' : '';
        const add = el('button', 'studio-btn studio-btn--icon', '＋');
        add.type = 'button';
        add.title = `Add ${item.label}`;
        add.setAttribute('aria-label', add.title);
        add.addEventListener('click', () => spec.onAdd(item.id));
        top.append(play, el('span', 'studio-clip-name', item.label), add);
        makeDraggable(top, { kind: spec.kind, id: item.id }, item.label, () => spec.onClick(item.id));
        li.append(top);
        return { item, li, play };
      });
      list.replaceChildren(...rows.map((r) => r.li));
      filter();
      refresh();
    }
    return { setItems, refresh };
  }

  return { section, addTab };
}
