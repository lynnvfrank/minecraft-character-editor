#!/usr/bin/env node

/**
 * Copies skin part marks between this app and Daily Dress, for skins whose PNG is identical in both.
 *
 *   npm run marks:share -- to-daily-dress      saved parts here -> Daily Dress corrections
 *   npm run marks:share -- from-daily-dress    Daily Dress corrections -> NAME.tags.json here
 *
 * Without --write it only reports what it would do. Skins already marked on the receiving side
 * are left alone unless --replace is given. Daily Dress is found beside this repo, or with
 * --studio=PATH; its saved state can be pointed elsewhere with --state=PATH.
 */

import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseArgs } from 'util';
import {
  type DailyDressCorrections,
  applyDailyDressCorrections,
  asCanvasPixels,
  correctionsFromTags,
} from '../src/styler/dailyDressMarks';
import { detectSkinTags, parseTags, serializeTags, skinFingerprint } from '../src/styler/skinTags';

interface DailyDressSkin {
  pixels: string;
  auto: string[];
  corrections: DailyDressCorrections;
}

const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKINS_DIR = path.join(PROJECT_ROOT, 'public', 'wardrobe', 'skins');

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    write: { type: 'boolean', default: false },
    replace: { type: 'boolean', default: false },
    studio: { type: 'string' },
    state: { type: 'string' },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function findStudio(): string {
  for (let dir = PROJECT_ROOT; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'daily-dress-studio');
    if (fs.existsSync(path.join(candidate, 'tools', 'wardrobe_picker.py'))) return candidate;
  }
  return fail('Daily Dress was not found. Pass --studio=PATH.');
}

const direction = positionals[0];
if (direction !== 'to-daily-dress' && direction !== 'from-daily-dress') fail('Say to-daily-dress or from-daily-dress.');
const studio = path.resolve(values.studio ?? findStudio());
const stateDir = path.resolve(values.state ?? path.join(studio, 'dev-workspace', 'styler'));

function dailyDress<T>(action: 'read' | 'write', input: unknown): T {
  const helper = path.join(PROJECT_ROOT, 'scripts', 'lib', 'daily_dress_marks.py');
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const run = spawnSync(python, [helper, action, studio, stateDir], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (run.status !== 0) fail(run.stderr?.trim() || String(run.error));
  return JSON.parse(run.stdout) as T;
}

function skinsByContent(dir: string): Map<string, string> {
  const names = fs.readdirSync(dir).filter((name) => name.endsWith('.png'));
  return new Map(names.map((name) => [createHash('sha256').update(fs.readFileSync(path.join(dir, name))).digest('hex'), name]));
}

const tagsPath = (skin: string) => path.join(SKINS_DIR, skin.replace(/\.png$/, '.tags.json'));

const theirs = skinsByContent(path.join(studio, 'starter-wardrobe', 'skins'));
const shared = [...skinsByContent(SKINS_DIR)].flatMap(([hash, mine]) => {
  const their = theirs.get(hash);
  return their ? [{ mine, their }] : [];
});
const candidates = direction === 'to-daily-dress' ? shared.filter(({ mine }) => fs.existsSync(tagsPath(mine))) : shared;
const skins = dailyDress<Record<string, DailyDressSkin>>('read', candidates.map(({ their }) => their));

const marks: Record<string, DailyDressCorrections> = {};
const files: { path: string; content: string }[] = [];
for (const { mine, their } of candidates) {
  const skin = skins[their]!;
  const image = { width: 64, height: 64, data: asCanvasPixels(new Uint8ClampedArray(Buffer.from(skin.pixels, 'base64'))) };
  const theirCount = Object.keys(skin.corrections).length;
  const file = tagsPath(mine);
  const saved = fs.existsSync(file) ? parseTags(JSON.parse(fs.readFileSync(file, 'utf8'))) : null;

  if (direction === 'to-daily-dress') {
    if (!saved) console.log(`skip  ${mine}: its tags file can't be read`);
    else if (saved.fingerprint !== skinFingerprint(image)) console.log(`skip  ${mine}: the skin changed after it was tagged`);
    else if (theirCount && !values.replace) console.log(`skip  ${mine}: already has ${theirCount} marks in Daily Dress`);
    else {
      marks[their] = correctionsFromTags(saved.map, skin.auto);
      console.log(`copy  ${mine}: ${Object.keys(marks[their]).length} corrections`);
    }
  } else if (theirCount) {
    if (fs.existsSync(file) && !values.replace) {
      console.log(`skip  ${mine}: already has saved parts here`);
      continue;
    }
    const map = applyDailyDressCorrections(saved?.map ?? detectSkinTags(image), skin.corrections);
    const content = `${JSON.stringify(serializeTags(map, skinFingerprint(image), true), null, 2)}\n`;
    files.push({ path: file, content });
    console.log(`copy  ${mine}: ${theirCount} corrections`);
  }
}

const count = Object.keys(marks).length + files.length;
if (!values.write) console.log(`${count} skins to copy. Nothing was changed; add --write to copy them.`);
else if (count) {
  if (direction === 'to-daily-dress') {
    const { backup } = dailyDress<{ backup: string | null }>('write', marks);
    if (backup) console.log(`Backup: ${backup}`);
  }
  for (const file of files) fs.writeFileSync(file.path, file.content);
  console.log(`Copied ${count} skins.`);
} else console.log('Nothing to copy.');
