/**
 * Remembers what a derived skin was made from. The creator has one canvas, so a skin that was
 * refitted or restyled for show gets read back later as if it were the original; looking it up
 * here gives the original back instead of changing an already changed copy.
 */
export type SkinData = Uint8ClampedArray;

export function sameSkin(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export type SkinOrigins = {
  /** `shown` was made from `source`. */
  remember: (shown: SkinData, source: SkinData) => void;
  /** What these exact pixels were made from, or null if they are not a remembered copy. */
  sourceOf: (shown: SkinData) => SkinData | null;
  /** These pixels were just loaded as a skin of their own, so they are nobody's copy. */
  forget: (loaded: SkinData) => void;
};

export function createSkinOrigins(limit = 4): SkinOrigins {
  let entries: { shown: SkinData; source: SkinData }[] = [];
  return {
    remember(shown, source) {
      entries = entries.filter((e) => !sameSkin(e.shown, shown));
      if (sameSkin(shown, source)) return;
      entries.unshift({ shown: shown.slice(), source: source.slice() });
      entries.length = Math.min(entries.length, limit);
    },
    forget(loaded) {
      entries = entries.filter((e) => !sameSkin(e.shown, loaded));
    },
    sourceOf(shown) {
      return entries.find((e) => sameSkin(e.shown, shown))?.source.slice() ?? null;
    },
  };
}
