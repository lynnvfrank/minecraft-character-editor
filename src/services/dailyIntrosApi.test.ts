import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { createDailyIntrosHandler, formatRoutines } = require('../../server/dailyIntrosApi.js');
const paths = require('../../server/dailyIntroPaths.js');

const introFile = () => import(pathToFileURL(path.join(process.cwd(), 'scripts', 'introFile.mjs')).href);
/** Enough of a 64x64 PNG for the server to take it as a skin; `mark` makes each one different. */
function skin(mark: number): Buffer {
  const png = Buffer.alloc(40, mark);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(64, 16);
  png.writeUInt32BE(64, 20);
  return png;
}
const size = { width: 400, height: 600, fps: 16 };
const step = { type: 'blend', layers: [{ name: 'waving', weight: 1, at: 0.5 }], duration: 1.5 };
const intro = { id: 'blush', label: 'Blush: shy', outfit: 'blush-skin', steps: [step], camera: [{ t: 0, yaw: 10 }] };
let root = '';
let base = '';
let server: http.Server;
const recorded: string[][] = [];

const file = () => path.join(root, 'scripts', 'daily-intro-routines.json');
const saved = () => JSON.parse(fs.readFileSync(file(), 'utf8')).routines;
const post = (route: string, body: unknown, type = 'application/json') =>
  fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'intros-'));
  const wardrobe = path.join(root, 'wardrobe');
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(wardrobe);
  fs.writeFileSync(path.join(wardrobe, 'blush-skin.png'), skin(1));
  fs.writeFileSync(path.join(root, 'secret.png'), 'secret');
  fs.writeFileSync(file(), formatRoutines([{ id: 'sass', label: 'Sass', steps: [step] }]));
  const handler = createDailyIntrosHandler(root, {
    paths: { ...paths, WARDROBE_DIR: wardrobe, CLIPS_DIR: path.join(root, 'game', 'clips'), NAMES_FILE: path.join(root, 'names.json'), readWardrobe: () => paths.readWardrobe(wardrobe) },
    record: async (_root: string, args: string[]) => {
      recorded.push(args);
      if (args[0] === '--job') {
        const { packIntro } = await introFile();
        const job = JSON.parse(fs.readFileSync(args[1]!, 'utf8'));
        const dancers = job.dancerFiles.map((f: string) => fs.readFileSync(f));
        fs.writeFileSync(job.out, packIntro({ info: { ...size, label: job.label }, frames: [skin(0)], skin: fs.readFileSync(job.skinFile), dancers, source: job.source }));
      }
      return { ok: true, output: '' };
    },
  });
  server = http.createServer((req, res) => handler(req, res, () => res.writeHead(418).end()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/daily-intros`;
});
after(() => {
  server.close();
  fs.rmSync(root, { recursive: true });
});

test('a new intro is added before the shared ones, and saving again replaces it', async () => {
  assert.equal((await post('', intro)).status, 200);
  assert.deepEqual(saved().map((r: { id: string }) => r.id), ['blush', 'sass']);
  assert.deepEqual(saved()[0], intro);
  const reply = await (await post('', { ...intro, id: 'other-id', label: 'Blush: bold', extra: 1 })).json();
  assert.deepEqual(reply.intro, { ...intro, label: 'Blush: bold' });
  assert.equal(saved().length, 2);
  const listed = await (await fetch(base)).json();
  assert.deepEqual(listed.outfits, [{ name: 'blush-skin', label: 'blush-skin', armModel: 'slim', hasClip: false }]);
  assert.equal(listed.intros.length, 2);
});

test('an id that is taken by another intro gets a number', async () => {
  const reply = await (await post('', { ...intro, id: 'sass', outfit: 'new-skin' })).json();
  assert.equal(reply.intro.id, 'sass-2');
});

test('an intro for any outfit is saved by its id, and never over an outfit’s own', async () => {
  const shared = { id: 'my-dance', label: 'My dance', steps: [step] };
  assert.deepEqual((await (await post('', shared)).json()).intro, shared);
  assert.equal(saved().at(-1).id, 'my-dance');
  const count = saved().length;
  assert.equal((await (await post('', { ...shared, label: 'Better' })).json()).intro.label, 'Better');
  assert.equal(saved().length, count);
  assert.equal((await (await post('', { ...shared, id: 'blush' })).json()).intro.id, 'blush-2');
  assert.deepEqual(saved().find((r: { id: string }) => r.id === 'blush').outfit, 'blush-skin');
});

test('a saved intro can be deleted, but not the last one for any outfit', async () => {
  assert.equal((await post('/delete', { id: 'nobody' })).status, 404);
  for (const id of ['my-dance', 'blush-2']) assert.equal((await post('/delete', { id })).status, 200);
  assert.equal(saved().some((r: { id: string }) => r.id === 'my-dance'), false);
  assert.equal((await post('/delete', { id: 'sass' })).status, 409);
  assert.equal(saved().some((r: { id: string }) => r.id === 'sass'), true);
});

test('broken intros are refused and change nothing', async () => {
  const was = fs.readFileSync(file(), 'utf8');
  const bad = [
    { ...intro, steps: [] },
    { ...intro, steps: [{ ...step, duration: 999 }] },
    { ...intro, steps: [{ ...step, layers: [{ name: '../x', weight: 1 }] }] },
    { ...intro, outfit: '../../secret' },
    { ...intro, outfit: 7 },
    { ...intro, dancers: { count: 1, formation: 'line', offsetSec: 0, skins: ['https://example.com/a.png'] } },
    { ...intro, camera: [{ t: 'soon' }] },
  ];
  for (const body of bad) assert.equal((await post('', body)).status, 400);
  assert.equal((await post('', intro, 'text/plain')).status, 415);
  assert.equal(fs.readFileSync(file(), 'utf8'), was);
});

test('backup dancers are kept', async () => {
  const dancers = { count: 1, formation: 'triangle', offsetSec: 0.25, enterSec: 1, leaveSec: 3, skins: ['/wardrobe/skins/a.png'] };
  assert.deepEqual((await (await post('', { ...intro, dancers })).json()).intro.dancers, dancers);
});

test('music and backdrop are kept, and only when they make sense', async () => {
  const scenery = { music: { groove: 'disco', bpm: 110, bounce: 0.5 }, backdrop: { id: 'custom', color: '#112233', floor: false } };
  const shared = { id: 'with-music', label: 'With music', steps: [step], ...scenery };
  assert.deepEqual((await (await post('', shared)).json()).intro, shared);
  for (const bad of [{ music: { groove: 'disco' } }, { music: { groove: '../x', bpm: 100 } }, { backdrop: { id: 'custom', color: 'red' } }, { backdrop: 'sunset' }]) {
    assert.equal((await post('', { ...shared, ...bad })).status, 400);
  }
  assert.equal((await post('/delete', { id: 'with-music' })).status, 200);
});

test('how the camera moves is kept, and only ways it knows', async () => {
  const camera = [{ t: 0, yaw: 10 }, { t: 1, yaw: 40, ease: 'bouncy', through: true }, { t: 2, yaw: 0, ease: 'cut' }];
  const shared = { id: 'sweeping', label: 'Sweeping', steps: [step], camera };
  assert.deepEqual((await (await post('', shared)).json()).intro, shared);
  for (const bad of [{ ease: 'wobbly' }, { through: 'yes' }]) assert.equal((await post('', { ...shared, camera: [{ t: 0, ...bad }] })).status, 400);
  assert.equal((await post('/delete', { id: 'sweeping' })).status, 200);
});

test('slow moments are kept when they are in order and apart', async () => {
  const slow = [{ at: 0.5, length: 1, speed: 0.35 }, { at: 1.5, length: 0.5, speed: 0.15 }];
  const shared = { id: 'slowly', label: 'Slowly', steps: [step], slow };
  assert.deepEqual((await (await post('', shared)).json()).intro, shared);
  for (const bad of [[...slow].reverse(), [{ at: 0, length: 1, speed: 0 }], [slow[0], slow[0]]]) assert.equal((await post('', { ...shared, slow: bad })).status, 400);
  assert.equal((await post('/delete', { id: 'slowly' })).status, 200);
});

test('only wardrobe skins are served and recorded', async () => {
  assert.deepEqual(Buffer.from(await (await fetch(`${base}/skins/blush-skin.png`)).arrayBuffer()), skin(1));
  assert.equal((await fetch(`${base}/skins/..%2Fsecret.png`)).status, 404);
  assert.equal((await post('/record', { outfit: 'nope' })).status, 404);
  assert.equal((await post('/record', { outfit: 'blush-skin' })).status, 200);
  assert.deepEqual(recorded, [['--skin', 'blush-skin', '--force']]);
});

const open = (body: Buffer | string, type = 'application/x-intro') =>
  fetch(`${base}/open`, { method: 'POST', headers: { 'Content-Type': type }, body: new Uint8Array(Buffer.from(body)) });
const source = { type: 'blockygotchi-intro/1', name: 'Blush: shy', armModel: 'slim', steps: [step], camera: [] };

test('an exported file opens again as the same intro, on the same skins', async () => {
  const dancers = { count: 1, formation: 'line', offsetSec: 0, skins: ['/api/daily-intros/skins/blush-skin.png'] };
  const body = { label: 'Blush: shy', outfitLabel: 'Blush', skinPath: '/api/daily-intros/skins/blush-skin.png', armModel: 'classic', steps: [step], camera: [{ t: 0, yaw: 10 }], dancers };
  const res = await post('/export', body);
  assert.equal(res.status, 200);
  const file = Buffer.from(await res.arrayBuffer());
  assert.equal((await introFile()).unpackIntro(file).info.label, 'Blush');
  const opened = await (await open(file)).json();
  assert.equal(opened.skinPath, body.skinPath);
  assert.equal(opened.armModel, 'classic');
  assert.equal(opened.intro.label, 'Blush: shy');
  assert.deepEqual([opened.intro.steps, opened.intro.camera, opened.intro.dancers], [[step], body.camera, dancers]);
  assert.ok(!fs.existsSync(path.join(root, '.local')), 'known skins are not copied');
});

test('skins that are new here are kept once and can be used', async () => {
  const { packIntro } = await introFile();
  const file = packIntro({ info: { ...size, label: 'Moon Girl' }, frames: [skin(0)], skin: skin(7), dancers: [skin(8)], source: { ...source, dancers: { count: 1, formation: 'line', offsetSec: 0, skins: ['C:/elsewhere.png'] } } });
  const first = await (await open(file)).json();
  assert.match(first.skinPath, /^\/api\/daily-intros\/skins\/moon-girl-[0-9a-f]{8}\.png$/);
  assert.deepEqual(await (await open(file)).json(), first);
  const url = base.replace('/api/daily-intros', '');
  assert.deepEqual(Buffer.from(await (await fetch(url + first.skinPath)).arrayBuffer()), skin(7));
  assert.deepEqual(Buffer.from(await (await fetch(url + first.intro.dancers.skins[0])).arrayBuffer()), skin(8));
  const { fromFiles } = await (await fetch(base)).json();
  assert.deepEqual(fromFiles.map((s: { label: string }) => s.label).sort(), ['Moon Girl', 'Moon Girl backup 1']);
  assert.equal((await post('', { ...first.intro, id: 'moon' })).status, 200);
});

test('files that can not be edited are refused and leave nothing behind', async () => {
  const { packIntro } = await introFile();
  const before = fs.readdirSync(path.join(root, '.local', 'intro-skins')).length;
  const info = { ...size, label: 'X' };
  const frames = [skin(0)];
  const status = async (intro: object) => (await open(packIntro({ info, frames, ...intro }))).status;
  assert.equal((await open('not a zip')).status, 400);
  assert.equal((await open(packIntro({ info, frames, skin: skin(9), source }).subarray(0, 300))).status, 400);
  assert.equal(await status({ source }), 400);
  assert.equal(await status({ skin: Buffer.from('words'), source }), 400);
  assert.equal(await status({ skin: skin(9), source: { ...source, steps: [{ type: 'blend', layers: [{ name: '../x', weight: 1 }], duration: 1 }] } }), 400);
  assert.equal(await status({ skin: skin(9), source: { ...source, dancers: { count: 1, formation: 'line', offsetSec: 0 } } }), 400);
  assert.equal((await open(packIntro({ info, frames, skin: skin(9), source }), 'text/plain')).status, 415);
  assert.equal(fs.readdirSync(path.join(root, '.local', 'intro-skins')).length, before);
});

test('exporting needs skins that exist', async () => {
  const body = { label: 'X', outfitLabel: 'X', armModel: 'slim', steps: [step] };
  assert.equal((await post('/export', { ...body, skinPath: '/api/daily-intros/skins/nope.png' })).status, 404);
  assert.equal((await post('/export', { ...body, skinPath: '/wardrobe/skins/../../secret.png' })).status, 400);
});

const animatedPng = () => import(pathToFileURL(path.join(process.cwd(), 'scripts', 'animatedPng.mjs')).href);
const repack = () => import(pathToFileURL(path.join(process.cwd(), 'scripts', 'repackPng.mjs')).href);
/** Three plain 6x4 frames, at 10 a second. */
async function dance(): Promise<{ png: Buffer; frames: Buffer[] }> {
  const { encodePng } = await repack();
  const frames: Buffer[] = [40, 90, 200].map((v) => encodePng(Buffer.alloc(6 * 4 * 4, v), 6, 4));
  const { writeAnimatedPng } = await animatedPng();
  return { png: writeAnimatedPng({ frames, width: 6, height: 4, fps: 10, title: 'Little dance' }), frames };
}
const clipOf = { label: 'Little dance', width: 6, height: 4, fps: 10, frameCount: 3 };
const send = (route: string, body: Buffer, type = 'image/apng') =>
  fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': type }, body: new Uint8Array(body) });

test('an animated PNG, or an intro from another tool, opens as a finished clip', async () => {
  const { packIntro } = await introFile();
  const { png, frames } = await dance();
  assert.deepEqual(await (await send('/open', png)).json(), { clip: clipOf });
  const foreign = packIntro({ info: { label: 'Little dance', width: 6, height: 4, fps: 10 }, frames, source: { type: 'other-tool/3' } });
  assert.deepEqual(await (await open(foreign)).json(), { clip: clipOf });
  const shown = await send('/animate', foreign, 'application/x-intro');
  assert.equal(shown.headers.get('content-type'), 'image/apng');
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), png);
});

test('a clip goes into the game with the outfit’s skin and name, and the old one is kept aside', async () => {
  const { unpackIntro, packIntro } = await introFile();
  const { png, frames } = await dance();
  const inGame = path.join(root, 'game', 'clips', 'blush-skin.intro');
  fs.mkdirSync(path.dirname(inGame), { recursive: true });
  const old = packIntro({ info: { ...clipOf, label: 'Old' }, frames });
  fs.writeFileSync(inGame, old);
  assert.equal((await send('/install?outfit=blush-skin&label=Blush', png)).status, 200);
  const clip = unpackIntro(fs.readFileSync(inGame));
  assert.deepEqual([clip.info, clip.skin, clip.frames], [{ label: 'Blush', width: 6, height: 4, fps: 10 }, skin(1), frames]);
  assert.deepEqual(fs.readFileSync(path.join(root, 'game', 'clips-replaced', 'blush-skin.intro')), old);
  assert.equal((await (await fetch(base)).json()).outfits[0].hasClip, true);

  const packed = await send(`/pack?skin=${encodeURIComponent('/api/daily-intros/skins/blush-skin.png')}&label=Blush`, png);
  assert.deepEqual(Buffer.from(await packed.arrayBuffer()), fs.readFileSync(inGame));
});

test('clips that the game can not play, and outfits that do not exist, are refused', async () => {
  const { packIntro } = await introFile();
  const { png, frames } = await dance();
  const before = fs.readdirSync(path.join(root, 'game', 'clips'));
  assert.equal((await send('/install?outfit=nobody', png)).status, 404);
  assert.equal((await send('/install?outfit=..%2F..%2Fsecret', png)).status, 404);
  assert.equal((await send('/pack?skin=/wardrobe/skins/../../secret.png', png)).status, 404);
  assert.equal((await send('/install?outfit=blush-skin', png.subarray(0, 120))).status, 400);
  const still = await send('/open', frames[0]!);
  assert.deepEqual([still.status, (await still.json()).error], [400, 'This PNG is a still picture, not an animation']);
  const wrongSize = packIntro({ info: { ...clipOf, width: 7 }, frames });
  assert.equal((await send('/install?outfit=blush-skin', wrongSize)).status, 400);
  assert.equal((await send('/install?outfit=blush-skin', png, 'text/plain')).status, 415);
  assert.deepEqual(fs.readdirSync(path.join(root, 'game', 'clips')), before);
});
