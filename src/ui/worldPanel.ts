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
  const picker = document.createElement('select');
  picker.id = 'world-picker';
  picker.className = 'world-picker';
  picker.title = 'Choose where everyone is';
  picker.setAttribute('aria-label', 'World');

  let shown = '';
  async function go(id: string): Promise<void> {
    picker.disabled = true;
    try {
      await show(id);
      shown = id;
      storage?.setItem(KEY, id);
    } catch (error) {
      console.error('Could not open the world', id, error);
    }
    picker.value = shown;
    picker.disabled = false;
  }
  picker.addEventListener('change', () => {
    void go(picker.value);
    picker.blur(); // the arrow keys belong to the Move panel
  });

  void list().then((worlds) => {
    if (worlds.length === 0) return;
    for (const { id, name } of worlds) picker.add(new Option(name, id));
    document.getElementById('time-of-day-panel')?.prepend(picker);
    const last = storage?.getItem(KEY);
    void go((worlds.find((w) => w.id === last) ?? worlds[0]!).id);
  });
}
