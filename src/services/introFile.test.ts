import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

type Intro = { info: Record<string, unknown>; frames: Buffer[]; skin: Buffer | null; source: { type: string } | null };
type IntroFile = {
  packIntro: (i: Partial<Intro>) => Buffer;
  unpackIntro: (b: Buffer) => Intro;
  readIntroFile: (f: string) => Intro;
  writeIntroFile: (f: string, i: Partial<Intro>) => void;
};
let packIntro: IntroFile['packIntro'];
let unpackIntro: IntroFile['unpackIntro'];
let readIntroFile: IntroFile['readIntroFile'];
let writeIntroFile: IntroFile['writeIntroFile'];
let repackPng: (png: Buffer) => Buffer;

before(async () => {
  const load = (name: string) => import(pathToFileURL(path.join(process.cwd(), 'scripts', name)).href);
  ({ packIntro, unpackIntro, readIntroFile, writeIntroFile } = (await load('introFile.mjs')) as IntroFile);
  ({ repackPng } = await load('repackPng.mjs'));
});

/** An RGBA PNG whose rows cycle through all five filter types over random filtered bytes. */
function noisyPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), out.length - 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let i = 0; i < rows.length; i++) rows[i] = i % (width * 4 + 1) === 0 ? (i / (width * 4 + 1)) % 5 : (i * 7919) % 5;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

const info = { label: 'Sorbet', width: 4, height: 6, fps: 16 };
const frames = [Buffer.from('one'), Buffer.from('two')];

test('an intro file keeps its frames, skin, details and source', () => {
  const source = { type: 'blockygotchi-intro/1', steps: [] };
  const back = unpackIntro(packIntro({ info, frames, skin: Buffer.from('skin'), source }));
  assert.deepEqual(back.info, info);
  assert.deepEqual(back.frames.map(String), ['one', 'two']);
  assert.equal(String(back.skin), 'skin');
  assert.deepEqual(back.source, source);
});

test('skin and source are optional, and the same clip makes the same file', () => {
  const file = packIntro({ info, frames });
  assert.deepEqual(packIntro({ info, frames }), file);
  assert.equal(unpackIntro(file).skin, null);
  assert.equal(unpackIntro(file).source, null);
  assert.throws(() => unpackIntro(Buffer.from('something else')), /Not an \.intro file/);
});

test('writing leaves only the finished file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intro-file-'));
  writeIntroFile(path.join(dir, 'a.intro'), { info, frames });
  assert.deepEqual(fs.readdirSync(dir), ['a.intro']);
  assert.equal(readIntroFile(path.join(dir, 'a.intro')).frames.length, 2);
  fs.rmSync(dir, { recursive: true });
});

test('repacking is smaller, settles, and leaves other files alone', () => {
  const png = noisyPng(16, 10);
  const small = repackPng(png);
  assert.ok(small.length < png.length);
  assert.equal(repackPng(small).length, small.length);
  const grey = Buffer.from(png);
  grey[25] = 0;
  assert.equal(repackPng(grey), grey);
});
