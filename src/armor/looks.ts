/**
 * Armor styles: resource packs that redraw worn armor, extracted beside the game's own textures
 * (scripts/extract-armor-textures.mjs). A style may redraw only some textures; the rest stay the game's.
 */
export type ArmorLook = {
  id: string;
  name: string;
  icon: string | null;
  /** The textures it redraws, named like the game's in public/armor. */
  textures: string[];
};

/** The style to start with: the saved choice ('' = the game's own) if it still exists, else the default. */
export function pickLook(looks: ArmorLook[], defaultId: string | null, saved: string | null): ArmorLook | null {
  if (saved === '') return null;
  return looks.find((l) => l.id === saved) ?? looks.find((l) => l.id === defaultId) ?? null;
}

/** Where `file` is in `look`, or the game's own if the style leaves it alone. */
export function texturePath(look: ArmorLook | null, file: string): string {
  return look?.textures.includes(file) ? `looks/${look.id}/${file}` : file;
}
