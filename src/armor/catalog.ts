/**
 * What armor exists (public/armor/manifest.json, written by scripts/extract-armor-textures.mjs
 * from the Minecraft jar on this computer) and what the selected character wears (each
 * character has its own outfit, see armor/loadoutStore.ts).
 */
import { createSubscribable } from '../lib/subscribable';
import { createArmorLoadoutStore } from './loadoutStore';
import { pickLook, type ArmorLook } from './looks';

export const ARMOR_BASE_URL = '/armor/';

export type ArmorLayer = { texture: string; dye: string | null };
export type ArmorMaterial = {
  id: string;
  humanoid: ArmorLayer[];
  leggings: ArmorLayer[];
  pieces: ArmorPiece[];
  icons: Partial<Record<ArmorPiece, string>>;
  /** Trim material → palette used instead on this armor (gold trim on gold armor is darker). */
  trimOverrides: Record<string, string>;
};
export type TrimMaterial = { id: string; palette: string; color: string; icon: string | null };
export type TrimPattern = { id: string; asset: string; decal: boolean; icon: string | null };
export type ArmorManifest =
  | { available: false }
  | {
      available: true;
      source: string;
      /** Resource packs the item icons came from (see ARMOR_PACK); empty when all are the game's. */
      iconPacks?: string[];
      materials: ArmorMaterial[];
      trimMaterials: TrimMaterial[];
      trimPatterns: TrimPattern[];
      shieldPatterns: string[];
      elytra: { texture: string; icon: string } | null;
      /** Resource packs that redraw worn armor, and the one to use until the user chooses. */
      looks?: ArmorLook[];
      defaultLook?: string | null;
    };
export type AvailableManifest = Extract<ArmorManifest, { available: true }>;

export type ArmorPiece = 'helmet' | 'chestplate' | 'leggings' | 'boots';
export type ArmorSlot = 'head' | 'chest' | 'legs' | 'feet';
export const ARMOR_SLOTS: readonly ArmorSlot[] = ['head', 'chest', 'legs', 'feet'];
export const SLOT_PIECE: Record<ArmorSlot, ArmorPiece> = { head: 'helmet', chest: 'chestplate', legs: 'leggings', feet: 'boots' };

/** Chest slot value for wearing an elytra instead of a chestplate. */
export const ELYTRA = 'elytra';

/** Banner/shield dye colors (DyeColor texture colors). */
export const DYE_COLORS = {
  white: '#f9fffe',
  orange: '#f9801d',
  magenta: '#c74ebd',
  light_blue: '#3ab3da',
  yellow: '#fed83d',
  lime: '#80c71f',
  pink: '#f38baa',
  gray: '#474f52',
  light_gray: '#9d9d97',
  cyan: '#169c9c',
  purple: '#8932b8',
  blue: '#3c44aa',
  brown: '#835432',
  green: '#5e7c16',
  red: '#b02e26',
  black: '#1d1d21',
} as const;
export type DyeId = keyof typeof DYE_COLORS;
export const DYE_IDS = Object.keys(DYE_COLORS) as DyeId[];

export type Trim = { pattern: string; material: string };
export type PieceLook = {
  on: boolean;
  material: string;
  trim: Trim | null;
  /** Leather color (#rrggbb); null = undyed. */
  dye: string | null;
  glint: boolean;
};
export type ShieldLook = {
  on: boolean;
  /** Banner base color; null = a plain wooden shield. */
  base: DyeId | null;
  pattern: string | null;
  patternColor: DyeId;
  glint: boolean;
};
export type ArmorLoadout = {
  /** Wearing armor at all; off keeps the outfit for later. */
  show: boolean;
  head: PieceLook;
  chest: PieceLook;
  legs: PieceLook;
  feet: PieceLook;
  shield: ShieldLook;
};

const piece = (material: string): PieceLook => ({ on: true, material, trim: null, dye: null, glint: false });

export const DEFAULT_LOADOUT: ArmorLoadout = {
  show: false,
  head: piece('diamond'),
  chest: piece('diamond'),
  legs: piece('diamond'),
  feet: piece('diamond'),
  shield: { on: false, base: null, pattern: null, patternColor: 'white', glint: false },
};

let store: ReturnType<typeof createArmorLoadoutStore> | null = null;
function getStore() {
  store ??= createArmorLoadoutStore(browserStorage(), DEFAULT_LOADOUT);
  return store;
}

/** Null when storage is blocked. */
function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The character being dressed (the selected one) and its outfit. */
let characterKey: string | null = null;
let loadout: ArmorLoadout | null = null;
export const armorLoadoutSlice = createSubscribable();

/** Dress `key` from now on; subscribers hear about it when the character changes. */
export function setArmorCharacter(key: string | null): void {
  if (key === characterKey) return;
  characterKey = key;
  loadout = null;
  preview = null;
  armorLoadoutSlice.notify();
}

/** The selected character's outfit; `show` is false until its armor is switched on. */
export function getArmorLoadout(): ArmorLoadout {
  loadout ??= getStore().editable(characterKey);
  return loadout;
}

/** Any character's outfit, or null if it was never given one. */
export function getArmorLoadoutOf(key: string): ArmorLoadout | null {
  return getStore().get(key);
}

/** The character wearing skin `from` was kept as design `to`: bring its armor along. */
export function carryArmor(from: string, to: string): void {
  getStore().carry(from, to);
}

let preview: ArmorLoadout | null = null;

/**
 * Try a change on the character without saving it (hovering a choice in the Armor tab);
 * null puts the saved outfit back.
 */
export function previewArmorLoadout(change: ((l: ArmorLoadout) => void) | null): void {
  if (!change) {
    preview = null;
    return;
  }
  preview = structuredClone(getArmorLoadout());
  change(preview);
}

/** The outfit to draw: the hover preview if there is one, else the saved outfit. */
export function getShownArmorLoadout(): ArmorLoadout {
  return preview ?? getArmorLoadout();
}

/** Change the outfit in place, save it and tell subscribers. */
export function updateArmorLoadout(change: (l: ArmorLoadout) => void): void {
  preview = null;
  const l = getArmorLoadout();
  change(l);
  getStore().set(characterKey, l);
  armorLoadoutSlice.notify();
}

const LOOK_KEY = 'blockygotchi.armor.look.v1';
let look: ArmorLook | null = null;
/** Undefined when no style is being tried on. */
let previewedLook: ArmorLook | null | undefined;

/** The armor style everyone wears, like a resource pack in the game; null = the game's own. */
export function getArmorLook(): ArmorLook | null {
  return look;
}

/** The style to draw: the one being tried on, else the chosen one. */
export function getShownArmorLook(): ArmorLook | null {
  return previewedLook === undefined ? look : previewedLook;
}

/** Try a style without choosing it; undefined goes back to the chosen one. */
export function previewArmorLook(next: ArmorLook | null | undefined): void {
  previewedLook = next;
}

export function setArmorLook(next: ArmorLook | null): void {
  look = next;
  previewedLook = undefined;
  try {
    browserStorage()?.setItem(LOOK_KEY, next?.id ?? '');
  } catch {
    /* storage full or blocked: keep it for this visit */
  }
  armorLoadoutSlice.notify();
}

let manifestPromise: Promise<ArmorManifest> | null = null;

export function loadArmorManifest(): Promise<ArmorManifest> {
  manifestPromise ??= fetch(`${ARMOR_BASE_URL}manifest.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? (r.json() as Promise<ArmorManifest>) : { available: false as const }))
    .catch(() => ({ available: false as const }))
    .then((manifest) => {
      if (manifest.available) look = pickLook(manifest.looks ?? [], manifest.defaultLook ?? null, browserStorage()?.getItem(LOOK_KEY) ?? null);
      return manifest;
    });
  return manifestPromise;
}

/** "light_blue" → "Light blue", "turtle_scute" → "Turtle shell". */
export function displayName(id: string): string {
  if (id === 'turtle_scute') return 'Turtle shell';
  if (id === 'gold') return 'Golden';
  if (id === 'chainmail') return 'Chainmail';
  const words = id.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
