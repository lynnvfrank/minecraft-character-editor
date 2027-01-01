/**
 * Reads and writes .intro files (docs/intro-clip-format.md): a zip with intro.json, one PNG per
 * frame, and optionally the skin, the backup dancers' skins and the editable source. PNGs are already compressed, so every
 * entry is stored as it is.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const FORMAT = 'intro-clip/1';
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** Most a single entry may unpack to, so a small file cannot fill the memory. */
const MAX_ENTRY = 32 * 1024 * 1024;
/** 1 January 1980, so the same clip always makes the same file. */
const DOS_DATE = 0x21;

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    // The fields both headers share: version, flags, method, time, date, crc, sizes, name length.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(DOS_DATE, 8);
    shared.writeUInt32LE(zlib.crc32(data), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(nameBytes.length, 22);
    const local = Buffer.alloc(4);
    local.writeUInt32LE(LOCAL);
    locals.push(local, shared, nameBytes, data);
    const start = Buffer.alloc(6);
    start.writeUInt32LE(CENTRAL);
    start.writeUInt16LE(20, 4);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    centrals.push(start, shared, rest, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

function unzip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('Not an .intro file');
  const entries = new Map();
  let at = buffer.readUInt32LE(end + 16);
  for (let i = buffer.readUInt16LE(end + 10); i > 0; i--) {
    if (buffer.readUInt32LE(at) !== CENTRAL) throw new Error('Damaged .intro file');
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    const local = buffer.readUInt32LE(at + 42);
    const data = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const packed = buffer.subarray(data, data + size);
    entries.set(name, method === 8 ? zlib.inflateRawSync(packed, { maxOutputLength: MAX_ENTRY }) : packed);
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return entries;
}

const frameName = (i) => `frames/${String(i).padStart(4, '0')}.png`;
const dancerName = (i) => `dancers/${i}.png`;

/** `info` is intro.json without `format`, `frameCount` and the pointer to the source. */
export function packIntro({ info, frames, skin, dancers = [], source }) {
  const json = {
    format: FORMAT,
    ...info,
    frameCount: frames.length,
    ...(source ? { source: { type: source.type, file: 'source.json' } } : {}),
  };
  return zip([
    ['intro.json', Buffer.from(JSON.stringify(json, null, 2))],
    ...(skin ? [['skin.png', skin]] : []),
    ...dancers.map((png, i) => [dancerName(i), png]),
    ...(source ? [['source.json', Buffer.from(JSON.stringify(source, null, 2))]] : []),
    ...frames.map((png, i) => [frameName(i), png]),
  ]);
}

export function unpackIntro(buffer) {
  const entries = unzip(buffer);
  const { format, frameCount, source, ...info } = JSON.parse(entries.get('intro.json')?.toString('utf8') ?? '{}');
  if (format !== FORMAT) throw new Error(`Unknown .intro format "${format}"`);
  const frames = Array.from({ length: frameCount }, (_, i) => {
    const png = entries.get(frameName(i));
    if (!png) throw new Error(`No ${frameName(i)}`);
    return png;
  });
  const dancers = [];
  while (entries.has(dancerName(dancers.length))) dancers.push(entries.get(dancerName(dancers.length)));
  const sourceBytes = source && entries.get(source.file);
  return { info, frames, skin: entries.get('skin.png') ?? null, dancers, source: sourceBytes ? JSON.parse(sourceBytes.toString('utf8')) : null };
}

export const readIntroFile = (file) => unpackIntro(fs.readFileSync(file));

/**
 * Put a clip in the game's folder. The one it takes the place of moves to `clips-replaced` beside
 * that folder, where the game doesn't look.
 */
export function replaceIntroFile(file, intro) {
  if (fs.existsSync(file)) {
    const aside = path.join(path.dirname(file), '..', 'clips-replaced');
    fs.mkdirSync(aside, { recursive: true });
    fs.copyFileSync(file, path.join(aside, path.basename(file)));
  }
  writeIntroFile(file, intro);
}

/** Written beside the target and then renamed, so the game never sees half a file. */
export function writeIntroFile(file, intro) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, packIntro(intro));
  fs.renameSync(temporary, file);
}
