import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCharacterKey } from './characterKey';

test('skin paths and outfits can be remembered, unsaved designs and other sites cannot', () => {
  for (const key of ['/wardrobe/skins/a b.png', 'outfit:abc-1']) assert.ok(isCharacterKey(key), key);
  for (const key of ['', 'data:image/png;base64,AAAA', 'https://x.y/a.png', '//x.y/a.png', '/a\\b.png', 'outfit:', '/' + 'a'.repeat(200), 5, null]) {
    assert.ok(!isCharacterKey(key), String(key));
  }
});
