/**
 * Which armor each character wears: holder key (bundled skin path or `outfit:<id>`, as for held
 * items) → outfit. A character nobody dressed wears none; its outfit starts as a copy of the last
 * design made, switched off. Saved in localStorage, except for skins that can't be named later
 * (unsaved designs), which are remembered for this visit only.
 */
import { isHolderKey } from '../domain/heldItems';
import type { KeyValueStorage } from '../state/residentsStore';
import type { ArmorLoadout } from './catalog';

export const ARMOR_KEY = 'blockygotchi.armor.v2';
/** Before armor belonged to a character: one outfit for whoever was selected. Read for its design only. */
export const LEGACY_ARMOR_KEY = 'blockygotchi.armor.v1';
/** Most characters we remember; the longest unchanged are forgotten first. */
export const MAX_ARMORED_CHARACTERS = 200;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function createArmorLoadoutStore(storage: KeyValueStorage | null, defaults: ArmorLoadout) {
  const complete = (saved: unknown): ArmorLoadout => {
    const out = structuredClone(defaults);
    if (!isObject(saved)) return out;
    if (typeof saved.show === 'boolean') out.show = saved.show;
    for (const slot of ['head', 'chest', 'legs', 'feet', 'shield'] as const) {
      if (isObject(saved[slot])) Object.assign(out[slot], saved[slot]);
    }
    return out;
  };
  const read = (key: string): unknown => {
    try {
      return JSON.parse(storage?.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  };

  const saved = read(ARMOR_KEY);
  let lastDesign = complete(isObject(saved) ? saved.lastDesign : read(LEGACY_ARMOR_KEY));
  const worn = new Map<string, ArmorLoadout>();
  if (isObject(saved) && isObject(saved.characters)) {
    for (const [key, look] of Object.entries(saved.characters)) {
      if (isHolderKey(key) && isObject(look)) worn.set(key, complete(look));
    }
  }

  function save(): void {
    const characters = Object.fromEntries([...worn].filter(([key]) => isHolderKey(key)));
    try {
      storage?.setItem(ARMOR_KEY, JSON.stringify({ lastDesign, characters }));
    } catch {
      /* storage full or blocked: keep it for this visit */
    }
  }

  function put(key: string, look: ArmorLoadout): void {
    worn.delete(key);
    worn.set(key, look);
    for (const oldest of worn.keys()) {
      if (worn.size <= MAX_ARMORED_CHARACTERS) break;
      worn.delete(oldest);
    }
  }

  return {
    /** What `key` was given, or null if nobody ever dressed it. */
    get: (key: string): ArmorLoadout | null => worn.get(key) ?? null,
    /** The outfit to edit for `key`: its own, else the last design, not worn. */
    editable: (key: string | null): ArmorLoadout =>
      structuredClone((key != null && worn.get(key)) || { ...lastDesign, show: false }),
    set(key: string | null, look: ArmorLoadout): void {
      lastDesign = structuredClone(look);
      if (key != null) put(key, structuredClone(look));
      save();
    },
    /** A character's skin was kept as a new design: it takes its armor along, unless that design has its own. */
    carry(from: string, to: string): void {
      const look = worn.get(from);
      if (!look || worn.has(to)) return;
      put(to, structuredClone(look));
      save();
    },
  };
}
