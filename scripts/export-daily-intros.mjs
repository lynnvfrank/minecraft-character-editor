#!/usr/bin/env node

/**
 * Records a short dance intro for every outfit in a Daily Dress wardrobe.
 *
 * For each skin PNG it opens the dance studio in a headless browser, plays one of the intro
 * routines in scripts/daily-intro-routines.json and writes a clip folder the
 * "Daily Intro" Minecraft mod can play:
 *
 *   <out>/<skin name>/sheet.png   transparent sprite sheet, frames left to right, top to bottom
 *   <out>/<skin name>/skin.png    copy of the skin, used by the mod to recognise the outfit
 *   <out>/<skin name>/clip.json   frame size, columns, frame count, fps, routine, label
 *
 * `label` is the outfit name shown under the dance. Names come from `names.json` beside the clips
 * folder (`{ "<skin name>": "<outfit name>" }`); a skin not listed there keeps the label already
 * in its clip.json, or gets one made from its file name.
 *
 * A routine with an `outfit` (the skin's file name without .png) is choreographed for that outfit.
 * Skins with no routine of their own share the routines that have no `outfit`, handed out in turn.
 * A clip is recorded again when its skin or its routine has changed.
 *
 * Usage: node scripts/export-daily-intros.mjs [--wardrobe <dir>] [--out <dir>] [--only <text>]
 *        [--routine <id>] [--durations] [--force]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { createServer } from 'vite';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROFILE_CONFIG = path.join(
  os.homedir(), 'AppData', 'Roaming', 'ModrinthApp', 'profiles', 'Survival with Audrey Next', 'config'
);
const PORT = 5199;

function parseArgs(argv) {
  const args = {
    wardrobe: path.join(PROFILE_CONFIG, 'daily-dress', 'sync-outbox'),
    out: path.join(PROFILE_CONFIG, 'daily-intro', 'clips'),
    only: null,
    routine: null,
    lighting: null,
    durations: false,
    force: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--durations') args.durations = true;
    else if (a === '--force') args.force = true;
    else if (a === '--wardrobe' || a === '--out' || a === '--only' || a === '--routine' || a === '--lighting') args[a.slice(2)] = argv[++i];
    else throw new Error(`Unknown option ${a}`);
  }
  return args;
}

/**
 * A readable outfit name from a skin file name: download ids, dates and site names are dropped,
 * the rest is put in title case. Names that are only a number become "Outfit <number>".
 */
export function outfitLabel(name) {
  const words = name
    .replace(/planetminecraft|\bcom\b/gi, ' ')
    .split(/[^A-Za-z0-9']+/)
    .filter((w) => w && !/^\d{3,}$/.test(w) && !/^\d{2}$/.test(w));
  while (words.length > 1 && /^(on|at|from)$/i.test(words[words.length - 1])) words.pop();
  if (words.length === 0) return `Outfit ${name.replace(/\D+/g, '') || name}`;
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** Skins in the wardrobe folder, with the arm model Daily Dress recorded for each. */
function readWardrobe(dir) {
  const metaPath = path.join(dir, 'daily-dress-wardrobe.json');
  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')).skins ?? {} : {};
  return fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.png'))
    .sort()
    .map((file) => ({
      file,
      name: path.basename(file, path.extname(file)),
      armModel: meta[file]?.model === 'classic' ? 'classic' : 'slim',
    }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const routines = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'daily-intro-routines.json'), 'utf8')).routines;

  const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: PORT, strictPort: true } });
  await server.listen();
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1100, height: 900, deviceScaleFactor: 1 });
    page.on('pageerror', (err) => console.error('[intro] page error:', err.message));
    await page.goto(`http://localhost:${PORT}/#/studio`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__introExport?.ready(), { timeout: 120_000 });

    if (args.durations) {
      console.log(JSON.stringify(await page.evaluate(() => window.__introExport.clipDurations()), null, 1));
      return;
    }

    const namesPath = path.join(path.dirname(args.out), 'names.json');
    const names = fs.existsSync(namesPath) ? JSON.parse(fs.readFileSync(namesPath, 'utf8')) : {};
    const skins = readWardrobe(args.wardrobe).filter((s) => !args.only || s.name.includes(args.only));
    if (skins.length === 0) throw new Error(`No skins found in ${args.wardrobe}`);
    const shared = routines.filter((r) => !r.outfit);
    let made = 0;
    for (const [index, skin] of skins.entries()) {
      const routine = args.routine
        ? routines.find((r) => r.id === args.routine)
        : routines.find((r) => r.outfit === skin.name) ?? shared[index % shared.length];
      if (!routine) throw new Error(args.routine ? `No routine "${args.routine}"` : 'No routine without an outfit to fall back on');
      const routineKey = JSON.stringify([routine.steps, routine.camera ?? []]);
      const clipDir = path.join(args.out, skin.name);
      const skinBytes = fs.readFileSync(path.join(args.wardrobe, skin.file));
      const clipJson = path.join(clipDir, 'clip.json');
      const previous = fs.existsSync(clipJson) ? JSON.parse(fs.readFileSync(clipJson, 'utf8')) : null;
      const label = names[skin.name] || previous?.label || outfitLabel(skin.name);
      if (!args.force && previous && fs.existsSync(path.join(clipDir, 'skin.png'))
        && fs.readFileSync(path.join(clipDir, 'skin.png')).equals(skinBytes)
        && previous.routineKey === routineKey) {
        if (previous.label !== label) fs.writeFileSync(clipJson, JSON.stringify({ ...previous, label }, null, 2));
        console.log(`[intro] ${skin.name}: up to date ("${label}")`);
        continue;
      }
      const started = Date.now();
      const result = await page.evaluate(
        (options) => window.__introExport.render(options),
        { skinUrl: `data:image/png;base64,${skinBytes.toString('base64')}`, armModel: skin.armModel, steps: routine.steps, camera: routine.camera ?? [], ...(args.lighting ? { lighting: args.lighting } : {}) }
      );
      fs.mkdirSync(clipDir, { recursive: true });
      const { sheet, ...meta } = result;
      fs.writeFileSync(path.join(clipDir, 'sheet.png'), Buffer.from(sheet.split(',')[1], 'base64'));
      fs.writeFileSync(path.join(clipDir, 'skin.png'), skinBytes);
      fs.writeFileSync(clipJson, JSON.stringify({ ...meta, routine: routine.id, armModel: skin.armModel, label, routineKey }, null, 2));
      made++;
      console.log(`[intro] ${skin.name} ("${label}"): ${routine.label}, ${meta.frameCount} frames, ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }
    console.log(`[intro] ${made} clip(s) written to ${args.out}`);
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
