#!/usr/bin/env node

/**
 * Records a short dance intro for every outfit in a Daily Dress wardrobe.
 *
 * For each skin PNG it opens the dance studio in a headless browser, plays one of the intro
 * routines in scripts/daily-intro-routines.json and writes `<out>/<skin name>.intro`, which the
 * "Daily Intro" Minecraft mod plays. The format is in docs/intro-clip-format.md; the file carries
 * the skin, so the mod recognises the outfit, and the routine it was recorded from.
 *
 * `label` is the outfit name shown under the dance. Names come from `names.json` beside the clips
 * folder (`{ "<skin name>": "<outfit name>" }`); a skin not listed there keeps the label already
 * in its clip, or gets one made from its file name.
 *
 * A routine with an `outfit` (the skin's file name without .png) is choreographed for that outfit.
 * Skins with no routine of their own share the routines that have no `outfit`, handed out in turn.
 * A clip is recorded again when its skin or its routine has changed. A clip from another tool is left
 * alone, unless --force asks for a recording instead; then the old one is kept in clips-replaced.
 *
 * A routine's `dancers` (count, formation, delay and their skins) dance along in a wider frame.
 *
 * Usage: node scripts/export-daily-intros.mjs [--wardrobe <dir>] [--out <dir>] [--only <text>]
 *        [--skin <name>] [--routine <id>] [--port <number>] [--durations] [--force]
 *
 * With --job <file> it records one intro the studio wants to export instead: the JSON file says
 * which skin files, steps, camera and dancers to use and where to write the .intro file.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { createServer } from 'vite';
import introPaths from '../server/dailyIntroPaths.js';
import introSkins from '../server/introSkins.js';
import { readIntroFile, replaceIntroFile, writeIntroFile } from './introFile.mjs';
import { repackPng } from './repackPng.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = {
    wardrobe: introPaths.WARDROBE_DIR,
    out: introPaths.CLIPS_DIR,
    only: null,
    skin: null,
    port: '5209',
    routine: null,
    job: null,
    lighting: null,
    durations: false,
    force: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--durations') args.durations = true;
    else if (a === '--force') args.force = true;
    else if (a === '--wardrobe' || a === '--out' || a === '--only' || a === '--skin' || a === '--port' || a === '--routine' || a === '--job' || a === '--lighting') args[a.slice(2)] = argv[++i];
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

/** The label a clip already has: from its .intro file, or from the clip folder used before those. */
function previousLabel(file, previous) {
  if (previous) return previous.info.label;
  const folder = path.join(file.slice(0, -'.intro'.length), 'clip.json');
  return fs.existsSync(folder) ? JSON.parse(fs.readFileSync(folder, 'utf8')).label : undefined;
}

/**
 * Record one intro in the open studio. `dancerSkins` are the backup dancers' PNGs, carried in the
 * file so the intro also opens on another computer.
 */
async function recordIntro(page, { label, skin, armModel, dancerSkins, source, lighting }) {
  const { steps, camera, slow, dancers } = source;
  const { frames, ...size } = await page.evaluate(
    (options) => window.__introExport.render(options),
    { skinUrl: `data:image/png;base64,${skin.toString('base64')}`, armModel, steps, camera, ...(slow ? { slow } : {}), ...(dancers ? { dancers } : {}), ...(lighting ? { lighting } : {}) }
  );
  return {
    info: { label, ...size, generator: 'Blockygotchi' },
    frames: frames.map((url) => repackPng(Buffer.from(url.split(',')[1], 'base64'))),
    skin,
    dancers: dancerSkins,
    source,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const routines = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'daily-intro-routines.json'), 'utf8')).routines;

  const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: Number(args.port) }, cacheDir: path.join(ROOT, 'node_modules', '.vite-intros') });
  await server.listen();
  const base = server.resolvedUrls.local[0];
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1400, height: 900, deviceScaleFactor: 1 });
    page.on('pageerror', (err) => console.error('[intro] page error:', err.message));
    await page.goto(`${base}#/studio`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__introExport?.ready(), { timeout: 120_000 });

    if (args.durations) {
      console.log(JSON.stringify(await page.evaluate(() => window.__introExport.clipDurations()), null, 1));
      return;
    }

    if (args.job) {
      const { out, skinFile, dancerFiles, ...job } = JSON.parse(fs.readFileSync(args.job, 'utf8'));
      const dancerSkins = dancerFiles.map((file) => fs.readFileSync(file));
      writeIntroFile(out, await recordIntro(page, { ...job, skin: fs.readFileSync(skinFile), dancerSkins }));
      console.log(`[intro] ${job.label} written`);
      return;
    }

    const allSkins = introSkins.createIntroSkins(ROOT, introPaths);
    const namesPath = path.join(path.dirname(args.out), 'names.json');
    const names = fs.existsSync(namesPath) ? JSON.parse(fs.readFileSync(namesPath, 'utf8')) : {};
    const skins = introPaths
      .readWardrobe(args.wardrobe)
      .filter((s) => (!args.only || s.name.includes(args.only)) && (!args.skin || s.name === args.skin));
    if (skins.length === 0) throw new Error(`No skins found in ${args.wardrobe}`);
    const shared = routines.filter((r) => !r.outfit);
    let made = 0;
    for (const [index, skin] of skins.entries()) {
      const routine = args.routine
        ? routines.find((r) => r.id === args.routine)
        : routines.find((r) => r.outfit === skin.name) ?? shared[index % shared.length];
      if (!routine) throw new Error(args.routine ? `No routine "${args.routine}"` : 'No routine without an outfit to fall back on');
      const { steps, camera = [], slow, dancers, music, backdrop } = routine;
      const group = dancers?.count ? { dancers } : {};
      const source = { type: 'blockygotchi-intro/1', routine: routine.id, armModel: skin.armModel, steps, camera, ...(slow ? { slow } : {}), ...group, ...(music ? { music } : {}), ...(backdrop ? { backdrop } : {}) };
      const skinBytes = fs.readFileSync(path.join(args.wardrobe, skin.file));
      const file = path.join(args.out, `${skin.name}.intro`);
      const previous = fs.existsSync(file) ? readIntroFile(file) : null;
      const label = names[skin.name] || previousLabel(file, previous) || outfitLabel(skin.name);
      if (!args.force && previous?.skin?.equals(skinBytes) && JSON.stringify(previous.source) === JSON.stringify(source)) {
        if (previous.info.label !== label) writeIntroFile(file, { ...previous, info: { ...previous.info, label } });
        console.log(`[intro] ${skin.name}: up to date ("${label}")`);
        continue;
      }
      const imported = previous && previous.source?.type !== source.type;
      if (imported && !args.force) {
        console.log(`[intro] ${skin.name}: kept, it was made with another tool`);
        continue;
      }
      const started = Date.now();
      const dancerSkins = (group.dancers?.skins ?? []).map((skinPath) => {
        const dancer = allSkins.fileOf(skinPath);
        if (!dancer) throw new Error(`No skin for the backup dancer ${skinPath}`);
        return fs.readFileSync(dancer);
      });
      const intro = await recordIntro(page, { label, skin: skinBytes, armModel: skin.armModel, dancerSkins, source, lighting: args.lighting });
      (imported ? replaceIntroFile : writeIntroFile)(file, intro);
      made++;
      console.log(`[intro] ${skin.name} ("${label}"): ${routine.label}, ${intro.frames.length} frames, ${((Date.now() - started) / 1000).toFixed(1)}s`);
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
