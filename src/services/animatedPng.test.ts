import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const script = (name: string) => import(pathToFileURL(path.join(process.cwd(), 'scripts', name)).href);
let apng: { readAnimatedPng: (png: Buffer) => Promise<Animation>; writeAnimatedPng: (a: object) => Buffer; steadySpeed: (d: number[]) => { fps: number; turns: number[] } };
let png: { SIGNATURE: Buffer; chunk: (type: string, data: Buffer) => Buffer; encodePng: (p: Buffer, w: number, h: number) => Buffer; unfilter: (d: Buffer, s: number, h: number) => Buffer };
type Animation = { title: string | null; width: number; height: number; fps: number; frames: Buffer[] };
before(async () => {
  apng = await script('animatedPng.mjs');
  png = await script('repackPng.mjs');
});

const u32 = (...v: number[]) => Buffer.concat(v.map((n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }));
const u16 = (...v: number[]) => Buffer.concat(v.map((n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; }));
const header = (w: number, h: number, depth = 8, color = 6, interlaced = 0) => png.chunk('IHDR', Buffer.concat([u32(w, h), Buffer.from([depth, color, 0, 0, interlaced])]));

type Part = { w: number; h: number; x?: number; y?: number; rows: Buffer; delay?: [number, number]; dispose?: number; over?: boolean };
/** An animation from hand-made parts; `rows` already have their filter bytes. */
function build(head: Buffer, parts: Part[], extra: Buffer[] = []): Buffer {
  let n = 0;
  const body = parts.flatMap((p, i) => {
    const control = png.chunk('fcTL', Buffer.concat([u32(n++, p.w, p.h, p.x ?? 0, p.y ?? 0), u16(...(p.delay ?? [1, 10])), Buffer.from([p.dispose ?? 0, p.over ? 1 : 0])]));
    const data = zlib.deflateSync(p.rows);
    return [control, i === 0 ? png.chunk('IDAT', data) : png.chunk('fdAT', Buffer.concat([u32(n++), data]))];
  });
  return Buffer.concat([png.SIGNATURE, head, png.chunk('acTL', u32(parts.length, 0)), ...extra, ...body, png.chunk('IEND', Buffer.alloc(0))]);
}
/** The pixels of a whole 8-bit RGBA PNG, one array per pixel. */
function pixels(file: Buffer): number[][] {
  const [w, h] = [file.readUInt32BE(16), file.readUInt32BE(20)];
  const packed: Buffer[] = [];
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) {
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT') packed.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  }
  const all = png.unfilter(zlib.inflateSync(Buffer.concat(packed)), w * 4, h);
  return Array.from({ length: w * h }, (_, i) => [...all.subarray(i * 4, i * 4 + 4)]);
}
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const NONE = [0, 0, 0, 0];
const rows = (...lines: number[][][]) => Buffer.from(lines.flatMap((line) => [0, ...line.flat()]));

test('what is written reads back the same, name and frames untouched', async () => {
  const frames = [10, 120, 250].map((v) => png.encodePng(Buffer.alloc(5 * 3 * 4, v), 5, 3));
  const file = apng.writeAnimatedPng({ frames, width: 5, height: 3, fps: 16, title: 'Crème ☀' });
  const back = await apng.readAnimatedPng(file);
  assert.deepEqual([back.title, back.width, back.height, back.fps], ['Crème ☀', 5, 3, 16]);
  assert.deepEqual(back.frames.map(pixels), frames.map(pixels));
});

test('parts are put together: placed, blended, cleared and taken back', async () => {
  const file = build(header(2, 1), [
    { w: 2, h: 1, rows: rows([RED, RED]) },
    { w: 1, h: 1, x: 1, rows: rows([BLUE]), dispose: 2 },
    { w: 1, h: 1, rows: rows([[0, 0, 255, 128]]), over: true, dispose: 1 },
    { w: 1, h: 1, x: 1, rows: rows([NONE]), over: true },
    { w: 1, h: 1, x: 1, rows: rows([NONE]) },
  ]);
  const { frames } = await apng.readAnimatedPng(file);
  assert.deepEqual(frames.map(pixels), [[RED, RED], [RED, BLUE], [[127, 0, 128, 255], RED], [NONE, RED], [NONE, NONE]]);
});

test('every kind of picture becomes plain colours', async () => {
  const one = async (head: Buffer, w: number, data: Buffer, extra: Buffer[] = []) =>
    pixels((await apng.readAnimatedPng(build(head, [{ w, h: 1, rows: data }], extra))).frames[0]!);
  const colours = png.chunk('PLTE', Buffer.from([255, 0, 0, 0, 0, 255]));
  const clear = (...b: number[]) => png.chunk('tRNS', Buffer.from(b));
  assert.deepEqual(await one(header(3, 1, 1, 3), 3, Buffer.from([0, 0b01000000]), [colours, clear(0)]), [[255, 0, 0, 0], BLUE, [255, 0, 0, 0]]);
  assert.deepEqual(await one(header(2, 1, 4, 0), 2, Buffer.from([0, 0x0f]), [clear(0, 15)]), [[0, 0, 0, 255], [255, 255, 255, 0]]);
  assert.deepEqual(await one(header(1, 1, 8, 4), 1, Buffer.from([0, 77, 128])), [[77, 77, 77, 128]]);
  assert.deepEqual(await one(header(1, 1, 8, 2), 1, Buffer.from([0, 1, 2, 3])), [[1, 2, 3, 255]]);
  assert.deepEqual(await one(header(1, 1, 16, 6), 1, Buffer.from([0, 1, 99, 2, 99, 3, 99, 255, 255])), [[1, 2, 3, 255]]);
});

test('an interlaced picture is put in order', async () => {
  // 3x3 gray: passes 1, 4, 5, 6 and 7 hold (0,0), (2,0), (0,2)(2,2), (1,0)(1,2) and the middle row.
  const data = Buffer.from([0, 0, 0, 2, 0, 6, 8, 0, 1, 0, 7, 0, 3, 4, 5]);
  const { frames } = await apng.readAnimatedPng(build(header(3, 3, 8, 0, 1), [{ w: 3, h: 3, rows: data }]));
  assert.deepEqual(pixels(frames[0]!).map((p) => p[0]), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test('frames that last different times keep them at one speed', () => {
  assert.deepEqual(apng.steadySpeed([0.1, 0.1]), { fps: 10, turns: [1, 1] });
  assert.deepEqual(apng.steadySpeed([0.062, 0.063]), { fps: 16, turns: [1, 1] });
  assert.deepEqual(apng.steadySpeed([0.1, 0.5]), { fps: 10, turns: [1, 5] });
  const odd = [0.0371, 0.211, 0.0933];
  const { fps, turns } = apng.steadySpeed(odd);
  const length = turns.reduce((a, b) => a + b, 0) / fps;
  assert.ok(Math.abs(length - odd.reduce((a, b) => a + b, 0)) < 1 / fps);
});

test('broken and oversized files say what is wrong', async () => {
  const good = build(header(1, 1), [{ w: 1, h: 1, rows: rows([RED]) }]);
  await assert.rejects(apng.readAnimatedPng(Buffer.from('hello there')), /not a PNG/);
  await assert.rejects(apng.readAnimatedPng(png.encodePng(Buffer.alloc(4), 1, 1)), /still picture/);
  const flipped = Buffer.from(good);
  flipped[20]! ^= 1;
  await assert.rejects(apng.readAnimatedPng(flipped), /damaged/);
  for (let end = 9; end < good.length; end++) await assert.rejects(apng.readAnimatedPng(good.subarray(0, end)), `cut at ${end}`);
  await assert.rejects(apng.readAnimatedPng(build(header(4000, 1), [{ w: 1, h: 1, rows: rows([RED]) }])), /4000 x 1/);
  await assert.rejects(apng.readAnimatedPng(build(header(1, 1), [{ w: 1, h: 1, rows: Buffer.alloc(5_000_000) }])), /damaged/);
  await assert.rejects(apng.readAnimatedPng(build(header(1, 1), [{ w: 2, h: 1, rows: rows([RED, RED]) }])), /damaged/);
  await assert.rejects(apng.readAnimatedPng(build(header(1, 1), [{ w: 1, h: 1, rows: rows([RED]), delay: [3000, 1] }, { w: 1, h: 1, rows: rows([RED]) }])), /too long/);
});
