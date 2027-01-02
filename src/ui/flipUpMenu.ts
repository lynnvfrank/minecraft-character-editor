/**
 * A button that flips up a list to choose from: the mode menu (ui/modeMenu.ts) and the place picker
 * (ui/worldPanel.ts). The button shows what is chosen now; the caller fills it in and marks it here.
 * Arrow keys move through the list; Escape, a click elsewhere or a choice closes it.
 */
import { createEl } from '../creator/dom';
import { createIcon, type IconName } from '../creator/icons';
import { nextItemIndex } from './modeMenuState';

export type FlipUpItem = { id: string; label: string; hint?: string; icon?: IconName };

export type FlipUpMenu = {
  root: HTMLElement;
  button: HTMLButtonElement;
  /** Show `id` as the chosen one, in the button and in the list. */
  setChosen: (id: string) => void;
  close: () => void;
};

const ICON_SIZE = 20;

export function createFlipUpMenu(
  root: HTMLElement,
  opts: { label: string; items: readonly FlipUpItem[]; onPick: (id: string) => void }
): FlipUpMenu {
  const { items } = opts;
  const button = createEl('button', { type: 'button', className: 'flip-menu-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
  const iconOf = (item: FlipUpItem) => (item.icon ? [createIcon(item.icon, { width: ICON_SIZE, height: ICON_SIZE })] : []);
  const rows = items.map((item) =>
    createEl('button', { type: 'button', className: 'flip-menu-item', role: 'menuitemradio', tabindex: '-1', 'data-id': item.id },
      ...iconOf(item),
      createEl('span', { className: 'flip-menu-item-text' },
        createEl('span', { className: 'flip-menu-item-label' }, item.label),
        ...(item.hint ? [createEl('span', { className: 'flip-menu-item-hint' }, item.hint)] : [])
      )
    )
  );
  const list = createEl('div', { className: 'flip-menu-list', role: 'menu', 'aria-label': opts.label }, ...rows);
  list.hidden = true;
  root.classList.add('flip-menu');
  root.replaceChildren(list, button);

  function setOpen(open: boolean): void {
    list.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) (rows.find((row) => row.getAttribute('aria-checked') === 'true') ?? rows[0])?.focus();
  }

  /** After a mouse or touch click the keyboard goes back to the camera (arrows / WASD). */
  const release = (e: MouseEvent) => {
    if (e.detail > 0) (document.activeElement as HTMLElement | null)?.blur();
    else button.focus();
  };

  button.addEventListener('click', () => setOpen(list.hidden));
  rows.forEach((row, i) => {
    row.addEventListener('click', (e) => {
      release(e);
      setOpen(false);
      opts.onPick(items[i]!.id);
    });
    row.addEventListener('keydown', (e) => {
      const next = nextItemIndex(e.key, i, rows.length);
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation(); // arrows also move the home view's camera
      rows[next]!.focus();
    });
  });
  root.addEventListener('focusout', (e) => {
    if (e.relatedTarget instanceof Node && !root.contains(e.relatedTarget)) setOpen(false);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!list.hidden && !root.contains(e.target as Node)) setOpen(false);
  }, true);
  // Before the home view's own Escape, which deselects the character.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || list.hidden) return;
    e.stopPropagation();
    setOpen(false);
    button.focus();
  }, true);

  return {
    root,
    button,
    setChosen(id) {
      const item = items.find((it) => it.id === id);
      if (!item) return;
      button.replaceChildren(
        ...iconOf(item),
        createEl('span', { className: 'flip-menu-label' }, item.label),
        createEl('span', { className: 'flip-menu-caret', 'aria-hidden': 'true' })
      );
      button.setAttribute('aria-label', `${item.label}. ${opts.label}`);
      rows.forEach((row) => row.setAttribute('aria-checked', String(row.dataset.id === id)));
    },
    close: () => setOpen(false),
  };
}
