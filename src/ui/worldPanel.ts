import { createFlipUpMenu, type FlipUpMenu } from './flipUpMenu';

/**
 * Home-view world picker: the worlds built from schematics on this computer (scripts/build-worlds.ts).
 * It sits in the time-of-day pill, and opens the last one used or else the first. Without any worlds
 * there is no picker and everyone stays on plain ground.
 */
const KEY = 'world.stage';

export type WorldPanelDeps = {
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  list: () => Promise<{ id: string; name: string }[]>;
  show: (id: string) => Promise<void>;
};

export function createWorldPanel({ storage, list, show }: WorldPanelDeps): void {
  let picker: FlipUpMenu | null = null;
  let shown = '';
  async function go(id: string): Promise<void> {
    if (picker) picker.button.disabled = true;
    try {
      await show(id);
      shown = id;
      storage?.setItem(KEY, id);
    } catch (error) {
      console.error('Could not open the world', id, error);
    }
    if (!picker) return;
    picker.setChosen(shown || id);
    picker.button.disabled = false;
  }

  void list().then((worlds) => {
    if (worlds.length === 0) return;
    const root = document.createElement('div');
    root.id = 'world-picker';
    root.className = 'world-picker';
    picker = createFlipUpMenu(root, {
      label: 'Choose where everyone is',
      items: worlds.map(({ id, name }) => ({ id, label: name, icon: 'place' })),
      onPick: (id) => {
        if (id !== shown) void go(id);
      },
    });
    document.getElementById('time-of-day-panel')?.prepend(root);
    const last = storage?.getItem(KEY);
    const first = (worlds.find((w) => w.id === last) ?? worlds[0]!).id;
    picker.setChosen(first);
    void go(first);
  });
}
