/**
 * What armor exists (public/armor/manifest.json, written by scripts/extract-armor-textures.mjs
 * from the Minecraft jar on this computer) and what the character wears (saved in localStorage).
 */
import { createSubscribable } from '../lib/subscribable';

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
  /** Master switch: hide every piece without forgetting the outfit. */
  show: boolean;
  head: PieceLook;
  chest: PieceLook;
  legs: PieceLook;
  feet: PieceLook;
  shield: ShieldLook;
};

const STORAGE_KEY = 'blockygotchi.armor.v1';

const piece = (material: string): PieceLook => ({ on: true, material, trim: null, dye: null, glint: false });

export const DEFAULT_LOADOUT: ArmorLoadout = {
  show: true,
  head: piece('diamond'),
  chest: piece('diamond'),
  legs: piece('diamond'),
  feet: piece('diamond'),
  shield: { on: false, base: null, pattern: null, patternColor: 'white', glint: false },
};

function loadLoadout(): ArmorLoadout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_LOADOUT);
    const saved = JSON.parse(raw) as Partial<ArmorLoadout>;
    const merged = structuredClone(DEFAULT_LOADOUT);
    merged.show = saved.show ?? merged.show;
    for (const slot of ARMOR_SLOTS) merged[slot] = { ...merged[slot], ...saved[slot] };
    merged.shield = { ...merged.shield, ...saved.shield };
    return merged;
  } catch {
    return structuredClone(DEFAULT_LOADOUT);
  }
}

let loadout: ArmorLoadout | null = null;
export const armorLoadoutSlice = createSubscribable();

export function getArmorLoadout(): ArmorLoadout {
  loadout ??= loadLoadout();
  return loadout;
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
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(l));
  } catch {
    /* storage full or disabled: keep the outfit for this session */
  }
  armorLoadoutSlice.notify();
}

let manifestPromise: Promise<ArmorManifest> | null = null;

export function loadArmorManifest(): Promise<ArmorManifest> {
  manifestPromise ??= fetch(`${ARMOR_BASE_URL}manifest.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? (r.json() as Promise<ArmorManifest>) : { available: false as const }))
    .catch(() => ({ available: false as const }));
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
