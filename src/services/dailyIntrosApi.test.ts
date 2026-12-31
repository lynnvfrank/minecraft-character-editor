import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';

const require = createRequire(import.meta.url);
const { createDailyIntrosHandler, formatRoutines } = require('../../server/dailyIntrosApi.js');
const paths = require('../../server/dailyIntroPaths.js');

const step = { type: 'blend', layers: [{ name: 'waving', weight: 1, at: 0.5 }], duration: 1.5 };
const intro = { id: 'blush', label: 'Blush: shy', outfit: 'blush-skin', steps: [step], camera: [{ t: 0, yaw: 10 }] };
let root = '';
let base = '';
let server: http.Server;
const recorded: string[] = [];

const file = () => path.join(root, 'scripts', 'daily-intro-routines.json');
const saved = () => JSON.parse(fs.readFileSync(file(), 'utf8')).routines;
const post = (route: string, body: unknown, type = 'application/json') =>
  fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'intros-'));
  const wardrobe = path.join(root, 'wardrobe');
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(wardrobe);
  fs.writeFileSync(path.join(wardrobe, 'blush-skin.png'), 'png');
  fs.writeFileSync(path.join(root, 'secret.png'), 'secret');
  fs.writeFileSync(file(), formatRoutines([{ id: 'sass', label: 'Sass', steps: [step] }]));
  const handler = createDailyIntrosHandler(root, {
    paths: { ...paths, WARDROBE_DIR: wardrobe, NAMES_FILE: path.join(root, 'names.json'), readWardrobe: () => paths.readWardrobe(wardrobe) },
    record: async (_root: string, outfit: string) => {
      recorded.push(outfit);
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
  assert.deepEqual(listed.outfits, [{ name: 'blush-skin', label: 'blush-skin', armModel: 'slim' }]);
  assert.equal(listed.intros.length, 2);
});

test('an id that is taken by another intro gets a number', async () => {
  const reply = await (await post('', { ...intro, id: 'sass', outfit: 'new-skin' })).json();
  assert.equal(reply.intro.id, 'sass-2');
});

test('broken intros are refused and change nothing', async () => {
  const was = fs.readFileSync(file(), 'utf8');
  const bad = [
    { ...intro, steps: [] },
    { ...intro, steps: [{ ...step, duration: 999 }] },
    { ...intro, steps: [{ ...step, layers: [{ name: '../x', weight: 1 }] }] },
    { ...intro, outfit: '../../secret' },
    { ...intro, outfit: undefined },
    { ...intro, dancers: { count: 1, formation: 'line', offsetSec: 0, skins: ['https://example.com/a.png'] } },
    { ...intro, camera: [{ t: 'soon' }] },
  ];
  for (const body of bad) assert.equal((await post('', body)).status, 400);
  assert.equal((await post('', intro, 'text/plain')).status, 415);
  assert.equal(fs.readFileSync(file(), 'utf8'), was);
});

test('backup dancers are kept', async () => {
  const dancers = { count: 1, formation: 'triangle', offsetSec: 0.25, skins: ['/wardrobe/skins/a.png'] };
  assert.deepEqual((await (await post('', { ...intro, dancers })).json()).intro.dancers, dancers);
});

test('only wardrobe skins are served and recorded', async () => {
  assert.equal(await (await fetch(`${base}/skins/blush-skin.png`)).text(), 'png');
  assert.equal((await fetch(`${base}/skins/..%2Fsecret.png`)).status, 404);
  assert.equal((await post('/record', { outfit: 'nope' })).status, 404);
  assert.equal((await post('/record', { outfit: 'blush-skin' })).status, 200);
  assert.deepEqual(recorded, ['blush-skin']);
});
