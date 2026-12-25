/**
 * Addresses of the skin check page: #/skins opens the next wardrobe skin to check,
 * #/skins/NAME opens /wardrobe/skins/NAME.png.
 */
export const SKIN_CHECK_HASH = '#/skins';

const SKIN_FILE = /^\/wardrobe\/skins\/([A-Za-z0-9_.\-]+)\.png$/;

/** The file name (without .png) of a library skin path, or null for any other skin. */
export function librarySkinName(path: string): string | null {
  return SKIN_FILE.exec(path)?.[1] ?? null;
}

/** The skin check page opens its own skins, not the character's. */
export function isSkinCheckHash(hash: string): boolean {
  return hash === SKIN_CHECK_HASH || hash.startsWith(`${SKIN_CHECK_HASH}/`);
}

/** The skin named in a #/skins/NAME hash; '' for #/skins alone, null for any other page. */
export function skinNameFromHash(hash: string): string | null {
  if (!isSkinCheckHash(hash)) return null;
  return decodeURIComponent(hash.slice(SKIN_CHECK_HASH.length + 1).replace(/\/$/, ''));
}

export function skinCheckHash(path: string): string {
  const name = librarySkinName(path);
  return name ? `${SKIN_CHECK_HASH}/${encodeURIComponent(name)}` : SKIN_CHECK_HASH;
}
