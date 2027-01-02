import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { copyDailyDressSkins, labelFromFile } = createRequire(import.meta.url)('../../server/dailyDressSkins.js');

test('skins are copied and listed once, and ones the editor has are not copied', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dress-'));
  try {
    const skinsDir = path.join(root, 'styler');
    const library = path.join(root, 'public', 'wardrobe', 'skins');
    const copies = path.join(root, 'public', 'wardrobe', 'daily-dress');
    fs.mkdirSync(skinsDir);
    fs.mkdirSync(library, { recursive: true });
    const files = { 'a-dress.png': 'one', 'b-same.png': 'one', 'beach (1).png': 'two', '100%.png': 'three', 'named.png': 'four', 'notes.json': '[]' };
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(skinsDir, name), text);
    fs.writeFileSync(path.join(library, 'mine.png'), 'two');
    const options = { skinsDir, paths: { NAMES_FILE: '', readJson: () => ({ named: 'Sorbet' }) } };
    const list = () => JSON.parse(fs.readFileSync(path.join(copies, 'index.json'), 'utf8'));

    assert.equal(copyDailyDressSkins(root, options), 4);
    assert.deepEqual(list(), [
      { path: '/wardrobe/daily-dress/100%25.png', label: 'Outfit 100' },
      { path: '/wardrobe/daily-dress/a-dress.png', label: 'A Dress' },
      { path: '/wardrobe/skins/mine.png', label: 'Beach 1' },
      { path: '/wardrobe/daily-dress/named.png', label: 'Sorbet' },
    ]);
    assert.deepEqual(fs.readdirSync(copies).sort(), ['100%.png', 'a-dress.png', 'index.json', 'named.png']);

    const written = fs.statSync(path.join(copies, 'named.png')).mtimeMs;
    fs.writeFileSync(path.join(skinsDir, 'a-dress.png'), 'repainted');
    copyDailyDressSkins(root, options);
    assert.equal(fs.readFileSync(path.join(copies, 'a-dress.png'), 'utf8'), 'repainted');
    assert.equal(fs.statSync(path.join(copies, 'named.png')).mtimeMs, written);

    assert.equal(copyDailyDressSkins(root, { ...options, skinsDir: path.join(root, 'gone') }), null);
    assert.equal(list().length, 5);
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});

test('names lose dates, ids and the site they came from', () => {
  assert.equal(labelFromFile('2023_07_05_aphrodite--goddess-of-beauty--21761755'), 'Aphrodite Goddess Of Beauty');
  assert.equal(labelFromFile('Beach-Girl-on-planetminecraft-com (1)'), 'Beach Girl On 1');
  assert.equal(labelFromFile('--3596618'), 'Outfit 3596618');
});
