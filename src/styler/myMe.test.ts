import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTagMap, setTag, tagAt } from './skinTags';
import { DEFAULT_LOCKS, applyLockedParts, nextMeName, parseLibrary, serializeLibrary, type MyMe } from './myMe';

const PNG = 'data:image/png;base64,AAAA';

function me(id: string, name: string): MyMe {
  const tags = createTagMap();
  setTag(tags, 10, 10, 'hair');
  return { id, name, created: 1, updated: 2, skin: PNG, tags, locks: [...DEFAULT_LOCKS] };
}

function filled(size: number, rgba: [number, number, number, number]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < out.length; i += 4) out.set(rgba, i);
  return out;
}

describe('my Me library', () => {
  test('round-trips entries, tags, locks and the worn Me', () => {
    const lib = { entries: [me('a', 'Me'), { ...me('b', 'Beach me'), locks: ['hair' as const] }], activeId: 'b' };
    const back = parseLibrary(serializeLibrary(lib));
    assert.equal(back.activeId, 'b');
    assert.deepEqual(back.entries.map((e) => e.name), ['Me', 'Beach me']);
    assert.deepEqual(back.entries[1]!.locks, ['hair']);
    assert.equal(tagAt(back.entries[0]!.tags, 10, 10), 'hair');
    assert.equal(tagAt(back.entries[0]!.tags, 11, 10), 'empty');
  });

  test('drops broken entries and an unknown worn Me', () => {
    const raw = JSON.parse(serializeLibrary({ entries: [me('a', 'Me')], activeId: 'a' }));
    raw.entries.push({ id: 'x', name: 'bad', skin: 'http://example.com/x.png', tags: raw.entries[0].tags });
    raw.entries.push({ id: 'y', name: 'no tags', skin: PNG });
    raw.activeId = 'x';
    const back = parseLibrary(JSON.stringify(raw));
    assert.deepEqual(back.entries.map((e) => e.id), ['a']);
    assert.equal(back.activeId, null);
    assert.deepEqual(parseLibrary('not json'), { entries: [], activeId: null });
    assert.deepEqual(parseLibrary(null), { entries: [], activeId: null });
  });

  test('ignores unknown lock names', () => {
    const raw = JSON.parse(serializeLibrary({ entries: [me('a', 'Me')], activeId: null }));
    raw.entries[0].locks = ['hair', 'wings', 'empty'];
    assert.deepEqual(parseLibrary(JSON.stringify(raw)).entries[0]!.locks, ['hair']);
  });

  test('names new Mes without repeating', () => {
    assert.equal(nextMeName([]), 'Me');
    assert.equal(nextMeName([{ name: 'Me' }]), 'Me 2');
    assert.equal(nextMeName([{ name: 'me' }, { name: 'Me 2' }]), 'Me 3');
  });
});

describe('applyLockedParts', () => {
  test('copies only locked parts, at working resolution', () => {
    const size = 128;
    const target = filled(size, [0, 0, 255, 255]);
    const mine = filled(size, [255, 0, 0, 255]);
    const tags = createTagMap();
    setTag(tags, 3, 4, 'hair');
    setTag(tags, 5, 4, 'outfit');
    const out = applyLockedParts(target, mine, size, tags, ['hair']);
    const px = (x: number, y: number) => Array.from(out.slice((y * size + x) * 4, (y * size + x) * 4 + 4));
    for (const [x, y] of [[6, 8], [7, 8], [6, 9], [7, 9]] as const) assert.deepEqual(px(x, y), [255, 0, 0, 255]);
    assert.deepEqual(px(10, 8), [0, 0, 255, 255], 'outfit is not locked');
    assert.deepEqual(px(8, 8), [0, 0, 255, 255], 'untagged pixel');
    assert.deepEqual(Array.from(target.slice(0, 4)), [0, 0, 255, 255], 'target untouched');
  });

  test('keeps a locked part that is empty in the Me empty', () => {
    const target = filled(64, [9, 9, 9, 255]);
    const mine = filled(64, [0, 0, 0, 0]);
    const tags = createTagMap();
    setTag(tags, 40, 8, 'hair');
    const out = applyLockedParts(target, mine, 64, tags, ['hair']);
    assert.equal(out[(8 * 64 + 40) * 4 + 3], 0);
  });
});
