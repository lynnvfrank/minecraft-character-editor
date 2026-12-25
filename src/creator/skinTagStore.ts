/**
 * Where skin tags live.
 *
 * Library skins (/wardrobe/skins/NAME.png) keep theirs beside the skin as NAME.tags.json,
 * written through the dev server. Every skin's tags are also kept in this browser, keyed by
 * the skin's fingerprint, so uploaded skins and builds without the dev server still remember.
 */
import { parseTags, serializeTags, type SkinTagMap, type SkinTagsFile } from '../styler/skinTags';

const STORAGE_KEY = 'blockygotchi.skinTags.v1';
const MAX_BROWSER_SKINS = 60;
const LIBRARY_SKIN = /^\/wardrobe\/skins\/([A-Za-z0-9_.\-]+)\.png$/;

const savedListeners = new Set<(fingerprint: string, map: SkinTagMap) => void>();

/** Notified with a skin's fingerprint and tags whenever tags are saved. */
export function onSkinTagsSaved(fn: (fingerprint: string, map: SkinTagMap) => void): () => void {
  savedListeners.add(fn);
  return () => savedListeners.delete(fn);
}

export type TagsSource = 'library' | 'browser';

export interface LoadedTags {
  map: SkinTagMap;
  edited: boolean;
  source: TagsSource;
  /** The saved tags were made for a different version of this skin. */
  stale: boolean;
  /** Someone looked the parts over and marked them checked. */
  checked: boolean;
}

/** What has been saved for each library skin, by skin path. */
export type LibraryTagStatus = Record<string, { edited: boolean; checked: boolean }>;

/** Which library skins have saved parts (needs the dev server); empty when it can't tell. */
export async function fetchLibraryTagStatus(): Promise<LibraryTagStatus> {
  try {
    const res = await fetch('/api/skin-tags', { cache: 'no-cache' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return {};
    return (await res.json()) as LibraryTagStatus;
  } catch {
    return {};
  }
}

/** The sidecar file for a library skin, or null for any other skin. */
export function libraryTagsPath(skinPath: string | null | undefined): string | null {
  const m = skinPath ? LIBRARY_SKIN.exec(skinPath) : null;
  return m ? `/wardrobe/skins/${m[1]}.tags.json` : null;
}

function readBrowserStore(): Record<string, SkinTagsFile> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, SkinTagsFile>;
  } catch {
    return {};
  }
}

function writeBrowserStore(fingerprint: string, file: SkinTagsFile): void {
  try {
    const store = readBrowserStore();
    delete store[fingerprint];
    store[fingerprint] = file;
    const keys = Object.keys(store);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_BROWSER_SKINS))) delete store[k];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* storage full or blocked: the library file (if any) still has them */
  }
}

async function fetchLibraryTags(tagsPath: string): Promise<ReturnType<typeof parseTags>> {
  try {
    const res = await fetch(tagsPath, { cache: 'no-cache' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
    return parseTags(await res.json());
  } catch {
    return null;
  }
}

/** Saved tags for this skin: this browser's copy for these exact pixels, else the library file. */
export async function loadSkinTags(fingerprint: string, skinPath: string | null): Promise<LoadedTags | null> {
  const local = parseTags(readBrowserStore()[fingerprint]);
  if (local) return { map: local.map, edited: local.edited, source: 'browser', stale: false, checked: local.checked };
  const tagsPath = libraryTagsPath(skinPath);
  if (!tagsPath) return null;
  const file = await fetchLibraryTags(tagsPath);
  if (!file) return null;
  return { map: file.map, edited: file.edited, source: 'library', stale: file.fingerprint !== fingerprint, checked: file.checked };
}

/** Save tags in this browser, and beside the skin when it is a library skin and the dev server is up. */
export async function saveSkinTags(
  map: SkinTagMap,
  fingerprint: string,
  edited: boolean,
  skinPath: string | null,
  checked = false,
): Promise<TagsSource> {
  const file = serializeTags(map, fingerprint, edited, checked);
  writeBrowserStore(fingerprint, file);
  savedListeners.forEach((fn) => fn(fingerprint, map));
  if (!libraryTagsPath(skinPath)) return 'browser';
  try {
    const res = await fetch(`/api/skin-tags?skin=${encodeURIComponent(skinPath!)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(file),
    });
    return res.ok ? 'library' : 'browser';
  } catch {
    return 'browser';
  }
}
