/**
 * A whole look on one skin: parts from other skins first, then the user's hair and skin colors
 * and face, then eye color on whichever eyes ended up there.
 */
import { recolorEyes } from './eyeColor';
import { eyeKeys, mixParts, regionsFromTags, STYLE_PARTS, type StyleSources } from './mixParts';
import { detectSkinTags, type SkinTagMap } from './skinTags';
import { styleSkin, type RGB, type SkinPixels, type SkinRegions, type StyleSkinOptions } from './skinStyler';

export interface LookOptions extends StyleSkinOptions {
  /** Skins to take hair, eyes or skin from; a missing part stays the skin's own. */
  styles?: StyleSources;
  targetEyeColor?: RGB | null;
  /** What each pixel of the skin is. Only asked for when parts are mixed or eyes recolored. */
  getTags: () => SkinTagMap;
}

export interface LookResult {
  image: SkinPixels;
  hairMask: Set<number>;
  /** Tags of the result when parts were mixed in; null when the skin's own tags still hold. */
  mixedTags: SkinTagMap | null;
}

/** The masks for a mixed skin, with the user's hair settings for the skin's own hair. */
function mixedRegions(skin: SkinPixels, tags: SkinTagMap, options: LookOptions): SkinRegions {
  const regions = regionsFromTags({ pixels: skin, tags });
  if (!options.styles?.hair) {
    const isHead = (k: number) => k < 16 * 64;
    for (const k of options.hairAdd ?? []) {
      regions.hair.add(k);
      if (isHead(k)) regions.headHair.add(k);
      regions.skin.delete(k);
    }
    for (const k of options.hairRemove ?? []) {
      regions.hair.delete(k);
      regions.headHair.delete(k);
    }
  }
  return options.includeBodyHair === false ? { ...regions, hair: new Set(regions.headHair) } : regions;
}

export function applyLook(skin: SkinPixels, options: LookOptions): LookResult {
  const { styles = {}, targetEyeColor = null, getTags, ...styleOptions } = options;
  const mixing = STYLE_PARTS.some((part) => styles[part]);
  const mixed = mixing ? mixParts({ pixels: skin, tags: getTags() }, styles) : null;
  const base = mixed?.pixels ?? skin;
  const styled = styleSkin(base, mixed ? { ...styleOptions, regions: mixedRegions(base, mixed.tags, options) } : styleOptions);
  let image = styled.image;
  if (targetEyeColor) {
    // My face draws its own eyes, so those have to be found again.
    const tags = styleOptions.faceTemplate ? detectSkinTags(image) : mixed?.tags ?? getTags();
    image = recolorEyes(image, targetEyeColor, eyeKeys(tags)).image;
  }
  return { image, hairMask: styled.hairMask, mixedTags: mixed?.tags ?? null };
}
