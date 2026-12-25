import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LOADOUT } from './catalog';
import { ARMOR_KEY, LEGACY_ARMOR_KEY, MAX_ARMORED_CHARACTERS, createArmorLoadoutStore } from './loadoutStore';

const A = '/wardrobe/skins/a.png';
const B = '/wardrobe/skins/b.png';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
}
const open = (storage = fakeStorage()) => createArmorLoadoutStore(storage, DEFAULT_LOADOUT);
const wearing = (material: string) => {
  const l = structuredClone(DEFAULT_LOADOUT);
  l.show = true;
  l.head.material = material;
  return l;
};

describe('armor per character', () => {
  it('nobody wears armor until it is switched on', () => {
    const store = open();
    assert.equal(store.get(A), null);
    assert.equal(store.editable(A).show, false);
  });

  it('dressing one character leaves the others bare, and is remembered', () => {
    const storage = fakeStorage();
    open(storage).set(A, wearing('gold'));
    const again = open(storage);
    assert.equal(again.get(A)?.show, true);
    assert.equal(again.get(A)?.head.material, 'gold');
    assert.equal(again.get(B), null);
    assert.equal(again.editable(B).show, false);
    assert.equal(again.editable(B).head.material, 'gold', 'starts from the last design');
  });

  it('the old shared outfit keeps its design but is worn by nobody', () => {
    const store = open(fakeStorage({ [LEGACY_ARMOR_KEY]: JSON.stringify(wearing('iron')) }));
    assert.equal(store.get(A), null);
    assert.equal(store.editable(A).show, false);
    assert.equal(store.editable(A).head.material, 'iron');
  });

  it('a kept design takes the armor along, but keeps its own if it has any', () => {
    const store = open();
    store.set(A, wearing('gold'));
    store.carry(A, 'outfit:one');
    assert.equal(store.get('outfit:one')?.head.material, 'gold');
    store.set(B, wearing('iron'));
    store.carry(B, 'outfit:one');
    assert.equal(store.get('outfit:one')?.head.material, 'gold');
  });

  it('unsaved designs are for this visit only, and unreadable data is ignored', () => {
    const storage = fakeStorage();
    const store = open(storage);
    store.set('data:image/png;base64,AAAA', wearing('gold'));
    assert.equal(store.get('data:image/png;base64,AAAA')?.show, true);
    assert.equal(open(storage).get('data:image/png;base64,AAAA'), null);
    assert.equal(open(fakeStorage({ [ARMOR_KEY]: '{oops' })).get(A), null);
  });

  it('forgets the oldest past the limit', () => {
    const store = open();
    for (let i = 0; i <= MAX_ARMORED_CHARACTERS; i++) store.set(`/s/${i}.png`, wearing('gold'));
    assert.equal(store.get('/s/0.png'), null);
    assert.ok(store.get(`/s/${MAX_ARMORED_CHARACTERS}.png`));
  });
});
