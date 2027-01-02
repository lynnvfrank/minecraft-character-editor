/**
 * Home-view world picker: the village, or one of the worlds built from schematics on this computer
 * (scripts/build-worlds.ts). It sits in the time-of-day pill and is left out when there are none.
 */
const KEY = 'world.stage';
const VILLAGE = '';

export type WorldPanelDeps = {
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  list: () => Promise<{ id: string; name: string }[]>;
  /** Show a world; null is the village. */
  show: (id: string | null) => Promise<void>;
};

export function createWorldPanel({ storage, list, show }: WorldPanelDeps): void {
  const picker = document.createElement('select');
  picker.id = 'world-picker';
  picker.className = 'world-picker';
  picker.title = 'Choose where everyone is';
  picker.setAttribute('aria-label', 'World');

  let shown = VILLAGE;
  async function go(id: string): Promise<void> {
    picker.disabled = true;
    try {
      await show(id || null);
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
    for (const { id, name } of [{ id: VILLAGE, name: 'Village' }, ...worlds]) picker.add(new Option(name, id));
    document.getElementById('time-of-day-panel')?.prepend(picker);
    const last = storage?.getItem(KEY) ?? VILLAGE;
    if (worlds.some((w) => w.id === last)) void go(last);
  });
}
