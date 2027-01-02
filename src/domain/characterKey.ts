/** How things are remembered per character. */

const MAX_CHARACTER_KEY_LENGTH = 200;

/**
 * A character is named the way the residents roster names it: a site-relative skin path or one of
 * the user's outfits. Anything else (a data URL of an unsaved design, another site's address)
 * can't be remembered.
 */
export function isCharacterKey(key: unknown): key is string {
  return (
    typeof key === 'string' &&
    key.length <= MAX_CHARACTER_KEY_LENGTH &&
    (/^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(key) || /^outfit:[a-z0-9][a-z0-9-]{0,39}$/.test(key))
  );
}
