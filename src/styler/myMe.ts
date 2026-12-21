/**
 * "My Me's": named snapshots of a skin you made your own, with its part tags and the parts
 * you locked. While a Me is worn, its locked parts are laid over whatever the Wardrobe puts
 * together, so you can keep swapping the rest.
 */
import { CORE_TAGS, countTags, isBuiltInTag, isCustomTag, parseTags, tagIndex, serializeTags, type SkinTag, type SkinTagMap, type SkinTagsFile } from './skinTags';

export interface MyMe {
  id: string;
  name: string;
  /** ms since epoch */
  created: number;
  updated: number;
  /** The skin at working resolution, as a PNG data URL. */
  skin: string;
  tags: SkinTagMap;
  /** Parts that stay when the Wardrobe changes the rest. */
  locks: SkinTag[];
}

export interface MyMeLibrary {
  entries: MyMe[];
  /** The Me being worn, or null. */
  activeId: string | null;
}

/** What a new Me keeps by default: who you are, not what you're wearing. */
export const DEFAULT_LOCKS: readonly SkinTag[] = ['skin', 'hair', 'eyes', 'brows', 'mouth', 'feature'];

/** Parts a Me can lock: the core parts plus any other part it has, biggest first. */
export function lockableTags(tags: SkinTagMap): SkinTag[] {
  const counts = countTags(tags);
  const listed = new Set<SkinTag>([...CORE_TAGS, ...counts.keys()]);
  listed.delete('empty');
  return [...listed].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
}

const FORMAT = 'blockygotchi-my-mes';

interface StoredMe {
  id: string;
  name: string;
  created: number;
  updated: number;
  skin: string;
  tags: SkinTagsFile;
  locks: string[];
}

export function serializeLibrary(library: MyMeLibrary): string {
  return JSON.stringify({
    format: FORMAT,
    version: 1,
    activeId: library.activeId,
    entries: library.entries.map((e): StoredMe => ({
      id: e.id,
      name: e.name,
      created: e.created,
      updated: e.updated,
      skin: e.skin,
      tags: serializeTags(e.tags, '', true),
      locks: [...e.locks],
    })),
  });
}

/** Parses a stored library; entries that don't parse are dropped. */
export function parseLibrary(raw: string | null): MyMeLibrary {
  const empty: MyMeLibrary = { entries: [], activeId: null };
  if (!raw) return empty;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!data || typeof data !== 'object') return empty;
  const d = data as { format?: unknown; entries?: unknown; activeId?: unknown };
  if (d.format !== FORMAT || !Array.isArray(d.entries)) return empty;
  const entries: MyMe[] = [];
  for (const item of d.entries as Partial<StoredMe>[]) {
    if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') continue;
    if (typeof item.skin !== 'string' || !item.skin.startsWith('data:image/png')) continue;
    const tags = parseTags(item.tags);
    if (!tags) continue;
    const locks = Array.isArray(item.locks)
      ? item.locks.filter((t): t is SkinTag => typeof t === 'string' && t !== 'empty' && (isBuiltInTag(t) || isCustomTag(t)))
      : [...DEFAULT_LOCKS];
    entries.push({
      id: item.id,
      name: item.name,
      created: Number(item.created) || 0,
      updated: Number(item.updated) || 0,
      skin: item.skin,
      tags: tags.map,
      locks,
    });
  }
  const activeId = typeof d.activeId === 'string' && entries.some((e) => e.id === d.activeId) ? d.activeId : null;
  return { entries, activeId };
}

/** "Me", "Me 2", ... : the first name not taken. */
export function nextMeName(entries: readonly { name: string }[], base = 'Me'): string {
  const taken = new Set(entries.map((e) => e.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/**
 * Lay a Me's locked parts over a skin. Both skins are square RGBA at the same (working)
 * resolution; the tag map is 64x64 and each tag covers a block of `size / 64` pixels.
 * A locked pixel is copied as is, transparency included, so a locked part that is empty in
 * the Me (say, no hair on the shoulders) stays empty.
 */
export function applyLockedParts(
  target: Uint8ClampedArray,
  me: Uint8ClampedArray,
  size: number,
  tags: SkinTagMap,
  locks: readonly SkinTag[],
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(target);
  if (locks.length === 0) return out;
  const locked = new Set(locks.map((t) => tagIndex(t)));
  const scale = size / 64;
  for (let y = 0; y < size; y++) {
    const ty = Math.floor(y / scale);
    for (let x = 0; x < size; x++) {
      if (!locked.has(tags.labels[ty * 64 + Math.floor(x / scale)]!)) continue;
      const o = (y * size + x) * 4;
      out[o] = me[o]!;
      out[o + 1] = me[o + 1]!;
      out[o + 2] = me[o + 2]!;
      out[o + 3] = me[o + 3]!;
    }
  }
  return out;
}
