/**
 * Reads and writes animated PNGs (part of the W3C PNG standard), so any animation tool can make a
 * clip and any browser can show one. Reading takes every kind of PNG, puts the changed parts of
 * each frame together and gives whole frames at one steady speed, as an .intro file holds them.
 */
import zlib from 'node:zlib';
import { SIGNATURE, chunk, encodePng, unfilter } from './repackPng.mjs';

/** What the game's reader takes (IntroFile.java). */
export const MAX_SIDE = 2048;
export const MAX_FRAMES = 1800;
const MAX_FPS = 60;
/** Browsers show frames that ask for less than this much time for a tenth of a second. */
const SHORTEST_DELAY = 0.01;
const SAMPLES = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
/** The seven passes of an interlaced picture: first column and row, and the steps between them. */
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

/** A reason the person can act on. */
export class AnimationError extends Error {}
const damaged = () => new AnimationError('This PNG is damaged');

export const isPng = (bytes) => bytes.length > 8 && bytes.subarray(0, 8).equals(SIGNATURE);

function* chunksOf(png) {
  for (let at = 8; at < png.length; ) {
    if (at + 12 > png.length) throw damaged();
    const end = at + 12 + png.readUInt32BE(at);
    if (end > png.length || zlib.crc32(png.subarray(at + 4, end - 4)) !== png.readUInt32BE(end - 4)) throw damaged();
    yield { type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, end - 4) };
    at = end;
  }
}

/** The `Title` of an iTXt or tEXt chunk, or null. */
function titleOf({ type, data }) {
  if (data.toString('latin1', 0, 6) !== 'Title\0') return null;
  if (type === 'tEXt') return data.toString('latin1', 6);
  if (data[6] !== 0) return null; // compressed
  const translated = data.indexOf(0, data.indexOf(0, 8) + 1);
  return translated < 0 ? null : data.toString('utf8', translated + 1);
}

/** Split a file into its header, colours, title and the packed frames with their places and times. */
function parse(png) {
  if (!isPng(png)) throw new AnimationError('This is not a PNG');
  let header = null;
  let palette = null;
  let clear = null;
  let title = null;
  let animated = false;
  let complete = false;
  let frame = null;
  const frames = [];
  for (const { type, data } of chunksOf(png)) {
    if (type === 'IHDR') {
      if (data.length !== 13) throw damaged();
      header = { bytes: data, width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], color: data[9], interlaced: data[12] === 1 };
      if (!DEPTHS[header.color]?.includes(header.depth)) throw damaged();
      if (header.width < 1 || header.height < 1 || header.width > MAX_SIDE || header.height > MAX_SIDE) {
        throw new AnimationError(`This animation is ${header.width} x ${header.height}; the game takes up to ${MAX_SIDE} pixels a side`);
      }
    } else if (!header) throw damaged();
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') clear = data;
    else if (type === 'acTL') animated = true;
    else if (type === 'iTXt' || type === 'tEXt') title ??= titleOf({ type, data });
    else if (type === 'fcTL') {
      if (data.length !== 26) throw damaged();
      const [width, height, x, y] = [4, 8, 12, 16].map((at) => data.readUInt32BE(at));
      if (width < 1 || height < 1 || x + width > header.width || y + height > header.height) throw damaged();
      const delay = data.readUInt16BE(20) / (data.readUInt16BE(22) || 100);
      frame = { width, height, x, y, delay: delay <= SHORTEST_DELAY ? 0.1 : delay, dispose: data[24], over: data[25] === 1, packed: [] };
      frames.push(frame);
      if (frames.length > MAX_FRAMES) throw new AnimationError(`This animation has more than ${MAX_FRAMES} frames`);
    } else if (type === 'IDAT') frame?.packed.push(data); // without a place it is only the still picture
    else if (type === 'fdAT') {
      if (!frame || data.length < 4) throw damaged();
      frame.packed.push(data.subarray(4));
    } else if (type === 'IEND') {
      complete = true;
      break;
    }
  }
  if (!header || !complete) throw damaged();
  if (!animated || frames.length === 0) throw new AnimationError('This PNG is a still picture, not an animation');
  if (frames.some((f) => f.packed.length === 0) || (header.color === 3 && !palette)) throw damaged();
  return { header, palette, clear, title, frames };
}

/** One packed frame as plain RGBA rows. */
function pixelsOf(frame, { header, palette, clear }) {
  const { depth, color, interlaced } = header;
  const { width, height } = frame;
  const bits = SAMPLES[color] * depth;
  const passes = (interlaced ? ADAM7 : [[0, 0, 1, 1]])
    .map(([x, y, dx, dy]) => ({ x, y, dx, dy, w: Math.ceil((width - x) / dx), h: Math.ceil((height - y) / dy) }))
    .filter((p) => p.w > 0 && p.h > 0)
    .map((p) => ({ ...p, stride: Math.ceil((p.w * bits) / 8) }));
  const size = passes.reduce((sum, p) => sum + (p.stride + 1) * p.h, 0);
  let data;
  try {
    data = zlib.inflateSync(Buffer.concat(frame.packed), { maxOutputLength: size });
  } catch {
    throw damaged();
  }
  if (data.length !== size) throw damaged();

  const out = Buffer.alloc(width * height * 4);
  const top = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
  const clearSamples = clear && color !== 3 ? Array.from({ length: Math.min(3, clear.length >> 1) }, (_, i) => clear.readUInt16BE(i * 2)) : null;
  let from = 0;
  for (const p of passes) {
    const rows = unfilter(data.subarray(from, from + (p.stride + 1) * p.h), p.stride, p.h, Math.max(1, bits >> 3));
    from += (p.stride + 1) * p.h;
    if (color === 6 && depth === 8 && !interlaced) return rows;
    for (let y = 0; y < p.h; y++) {
      const row = y * p.stride;
      const sample = (i) => {
        if (depth === 8) return rows[row + i];
        if (depth === 16) return rows.readUInt16BE(row + i * 2);
        const bit = i * depth;
        return (rows[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
      };
      const byte = (v) => (depth === 16 ? v >> 8 : Math.round(v * top));
      for (let x = 0; x < p.w; x++) {
        const at = ((p.y + y * p.dy) * width + p.x + x * p.dx) * 4;
        if (color === 3) {
          const i = sample(x);
          if (i * 3 + 2 >= palette.length) throw damaged();
          palette.copy(out, at, i * 3, i * 3 + 3);
          out[at + 3] = clear?.[i] ?? 255;
          continue;
        }
        const first = x * SAMPLES[color];
        const gray = color === 0 || color === 4;
        for (let c = 0; c < 3; c++) out[at + c] = byte(sample(first + (gray ? 0 : c)));
        if (color >= 4) out[at + 3] = byte(sample(first + (gray ? 1 : 3)));
        else out[at + 3] = clearSamples?.every((v, c) => v === sample(first + c)) ? 0 : 255;
      }
    }
  }
  return out;
}

/** Draw a frame's pixels onto the picture, over what is there or instead of it. */
function draw(canvas, canvasWidth, pixels, { x, y, width, height, over }) {
  for (let row = 0; row < height; row++) {
    const to = ((y + row) * canvasWidth + x) * 4;
    const from = row * width * 4;
    if (!over) {
      pixels.copy(canvas, to, from, from + width * 4);
      continue;
    }
    for (let i = 0; i < width * 4; i += 4) {
      const alpha = pixels[from + i + 3];
      const below = canvas[to + i + 3];
      if (alpha === 0) continue;
      if (alpha === 255 || below === 0) {
        pixels.copy(canvas, to + i, from + i, from + i + 4);
        continue;
      }
      const u = alpha * 255;
      const v = (255 - alpha) * below;
      for (let c = 0; c < 3; c++) canvas[to + i + c] = Math.round((pixels[from + i + c] * u + canvas[to + i + c] * v) / (u + v));
      canvas[to + i + 3] = Math.round((u + v) / 255);
    }
  }
}

function clearArea(canvas, canvasWidth, { x, y, width, height }) {
  for (let row = 0; row < height; row++) {
    const at = ((y + row) * canvasWidth + x) * 4;
    canvas.fill(0, at, at + width * 4);
  }
}

/**
 * One steady speed for frames that each last their own time: the slowest at which every frame gets
 * a whole number of turns, else about as fast as the quickest frame. `turns` says how many each gets.
 */
export function steadySpeed(delays) {
  for (let fps = 1; fps <= MAX_FPS; fps++) {
    const turns = delays.map((d) => Math.round(d * fps));
    if (delays.every((d, i) => turns[i] >= 1 && Math.abs(d * fps - turns[i]) <= 0.02)) return { fps, turns };
  }
  const fps = Math.min(MAX_FPS, Math.max(10, Math.ceil(1 / Math.min(...delays))));
  let time = 0;
  let given = 0;
  const turns = delays.map((d) => {
    time += d;
    const until = Math.round(time * fps);
    const turn = until - given;
    given = until;
    return turn;
  });
  if (given === 0) turns[0] = 1;
  return { fps, turns };
}

const pause = () => new Promise((resolve) => setImmediate(resolve));

/** An animated PNG as `{ title, width, height, fps, frames }`, each frame a whole PNG. */
export async function readAnimatedPng(png) {
  const file = parse(png);
  const { width, height, bytes } = file.header;
  const { fps, turns } = steadySpeed(file.frames.map((f) => f.delay));
  if (turns.reduce((a, b) => a + b, 0) > MAX_FRAMES) {
    throw new AnimationError(`This animation is too long: at ${fps} frames a second the game takes up to ${Math.floor(MAX_FRAMES / fps)} seconds`);
  }
  const plainRgba = file.header.color === 6 && file.header.depth === 8 && !file.header.interlaced;
  const canvas = Buffer.alloc(width * height * 4);
  const frames = [];
  let empty = true;
  for (const [i, frame] of file.frames.entries()) {
    const pixels = pixelsOf(frame, file);
    const whole = frame.width === width && frame.height === height;
    const dispose = i === 0 && frame.dispose === 2 ? 1 : frame.dispose;
    const before = dispose === 2 ? Buffer.from(canvas) : null;
    // A frame that is the whole picture by itself keeps its own packing.
    const asItIs = plainRgba && whole && (!frame.over || empty);
    draw(canvas, width, pixels, frame);
    if (turns[i] > 0) {
      const out = asItIs
        ? Buffer.concat([SIGNATURE, chunk('IHDR', bytes), chunk('IDAT', Buffer.concat(frame.packed)), chunk('IEND', Buffer.alloc(0))])
        : encodePng(canvas, width, height);
      for (let n = 0; n < turns[i]; n++) frames.push(out);
    }
    if (dispose === 1) clearArea(canvas, width, frame);
    else if (before) before.copy(canvas);
    empty = dispose === 1 ? empty || whole : dispose === 2 ? empty : false;
    await pause(); // so the editor keeps answering while a long one is read
  }
  return { title: file.title?.trim() || null, width, height, fps, frames };
}

/** An animated PNG from whole frames of one size; it repeats, as previews do. */
export function writeAnimatedPng({ frames, width, height, fps, title }) {
  let sequence = 0;
  const control = () => {
    const data = Buffer.alloc(26);
    data.writeUInt32BE(sequence++, 0);
    data.writeUInt32BE(width, 4);
    data.writeUInt32BE(height, 8);
    data.writeUInt16BE(1, 20);
    data.writeUInt16BE(fps, 22);
    return chunk('fcTL', data);
  };
  const count = Buffer.alloc(8);
  count.writeUInt32BE(frames.length, 0);
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const out = [SIGNATURE, chunk('IHDR', header), chunk('acTL', count)];
  if (title) out.push(chunk('iTXt', Buffer.concat([Buffer.from('Title\0\0\0\0\0', 'latin1'), Buffer.from(title, 'utf8')])));
  frames.forEach((png, i) => {
    const packed = rgbaData(png, width, height);
    out.push(control());
    if (i === 0) return out.push(chunk('IDAT', packed));
    const data = Buffer.alloc(4 + packed.length);
    data.writeUInt32BE(sequence++, 0);
    packed.copy(data, 4);
    out.push(chunk('fdAT', data));
  });
  return Buffer.concat([...out, chunk('IEND', Buffer.alloc(0))]);
}

/** The packed pixels of a still PNG as 8-bit RGBA; every frame of an animation shares one kind. */
function rgbaData(png, width, height) {
  if (!isPng(png)) throw damaged();
  let header = null;
  let palette = null;
  let clear = null;
  const packed = [];
  for (const { type, data } of chunksOf(png)) {
    if (type === 'IHDR') header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], color: data[9], interlaced: data[12] === 1 };
    if (type === 'PLTE') palette = data;
    if (type === 'tRNS') clear = data;
    if (type === 'IDAT') packed.push(data);
  }
  if (header?.width !== width || header.height !== height || !DEPTHS[header.color]?.includes(header.depth)) throw damaged();
  if (header.color === 6 && header.depth === 8 && !header.interlaced) return Buffer.concat(packed);
  const whole = encodePng(pixelsOf({ width, height, packed }, { header, palette, clear }), width, height);
  return Buffer.concat([...chunksOf(whole)].filter((c) => c.type === 'IDAT').map((c) => c.data));
}
