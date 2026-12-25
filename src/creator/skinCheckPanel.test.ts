import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { nextUnchecked } from './skinCheckPanel';
import { skinCheckHash, skinNameFromHash } from '../domain/skinCheckRoute';

describe('skin check addresses', () => {
  test('reads the skin name from the hash', () => {
    assert.equal(skinNameFromHash('#/skins/RunningboyRig'), 'RunningboyRig');
    assert.equal(skinNameFromHash('#/skins'), '');
    assert.equal(skinNameFromHash('#/skins/'), '');
    assert.equal(skinNameFromHash('#/creator/2d'), null);
    assert.equal(skinNameFromHash('#/skinsx'), null);
  });
  test('round-trips a library skin path', () => {
    const hash = skinCheckHash('/wardrobe/skins/cherry-03.png');
    assert.equal(hash, '#/skins/cherry-03');
    assert.equal(skinNameFromHash(hash), 'cherry-03');
    assert.equal(skinCheckHash('data:image/png;base64,AAA'), '#/skins');
  });
});

describe('next skin to check', () => {
  const skins = [{ path: 'a' }, { path: 'b' }, { path: 'c' }];
  test('skips checked skins and wraps around', () => {
    assert.equal(nextUnchecked(skins, { b: { edited: true, checked: true } }, 0), 2);
    assert.equal(nextUnchecked(skins, { c: { edited: false, checked: true } }, 1), 0);
    assert.equal(nextUnchecked(skins, {}, -1), 0);
  });
  test('null when every skin is checked', () => {
    const all = Object.fromEntries(skins.map((s) => [s.path, { edited: true, checked: true }]));
    assert.equal(nextUnchecked(skins, all, 0), null);
  });
});
