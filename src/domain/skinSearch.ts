import type { SkinEntry } from './catalog';

function fileName(path: string): string {
  if (path.startsWith('data:')) return '';
  const name = path.split('/').pop() ?? '';
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Skins whose name or file name has every word of the search, in any order. */
export function searchSkins<T extends SkinEntry>(skins: readonly T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...skins];
  return skins.filter((skin) => {
    const text = `${skin.label} ${fileName(skin.path)}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
