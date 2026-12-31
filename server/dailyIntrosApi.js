/**
 * Dev-only endpoints behind the studio's "Intros" section:
 * GET  /api/daily-intros                  → { intros, outfits }
 * GET  /api/daily-intros/skins/NAME.png   → an outfit's skin from the Daily Dress wardrobe
 * POST /api/daily-intros                  (one intro as JSON) → saved in scripts/daily-intro-routines.json
 * POST /api/daily-intros/record           ({ outfit }) → records that outfit's clip for the game
 *
 * Like the skin tags endpoint, it answers only this computer and only takes JSON.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const defaultPaths = require('./dailyIntroPaths.js');

const MAX_BODY = 64 * 1024;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const NAME = /^[A-Za-z0-9_.-]{1,160}$/;
const CLIP = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/i;
const SKIN_PATH = /^\/(?:wardrobe\/skins|api\/daily-intros\/skins)\/[A-Za-z0-9_.-]+\.png$/;
const FORMATIONS = ['line', 'triangle', 'stagger'];

const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const optional = (v, lo, hi) => v === undefined || num(v, lo, hi);
const list = (v, max, ok) => Array.isArray(v) && v.length <= max && v.every(ok);

function isStep(s) {
  if (!s || !num(s.duration, 0.05, 20)) return false;
  if (s.type === 'pause') return true;
  if (s.type === 'animation') return CLIP.test(s.name);
  return (
    s.type === 'blend' &&
    s.layers?.length > 0 &&
    list(s.layers, 8, (l) => l && CLIP.test(l.name) && num(l.weight, 0, 1) && optional(l.timeScale, 0, 2) && optional(l.at, 0, 60))
  );
}

const isCameraKey = (k) =>
  k && num(k.t, 0, 600) && optional(k.yaw, -3600, 3600) && optional(k.zoom, 0.1, 10) && optional(k.lookY, -10, 10) && optional(k.height, -20, 20);

const isDancers = (d) =>
  d && [1, 2].includes(d.count) && FORMATIONS.includes(d.formation) && num(d.offsetSec, 0, 0.5) && d.skins?.length === d.count &&
  list(d.skins, 2, (s) => SKIN_PATH.test(s));

/** Only the known fields of a valid intro, or null. */
function cleanIntro(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { id, label, outfit, steps, camera, dancers } = raw;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return null;
  if (typeof label !== 'string' || !label.trim() || label.length > 80) return null;
  if (typeof outfit !== 'string' || !NAME.test(outfit)) return null;
  if (!list(steps, 40, isStep) || !steps.some((s) => s.type !== 'pause')) return null;
  if (camera !== undefined && !list(camera, 60, isCameraKey)) return null;
  if (dancers !== undefined && !isDancers(dancers)) return null;
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  return {
    id,
    label: label.trim(),
    outfit,
    steps: steps.map((s) =>
      s.type === 'blend'
        ? { type: 'blend', layers: s.layers.map((l) => pick(l, ['name', 'weight', 'timeScale', 'at'])), duration: s.duration }
        : pick(s, ['type', 'name', 'duration'])
    ),
    ...(camera?.length ? { camera: camera.map((k) => pick(k, ['t', 'yaw', 'zoom', 'lookY', 'height'])) } : {}),
    ...(dancers ? { dancers: pick(dancers, ['count', 'formation', 'offsetSec', 'skins']) } : {}),
  };
}

/** The intro takes its outfit's place in the list; a new one goes before the shared routines. */
function upsertIntro(routines, intro) {
  const at = routines.findIndex((r) => r.outfit === intro.outfit);
  if (at >= 0) return routines.map((r, i) => (i === at ? { ...intro, id: r.id } : r));
  const ids = new Set(routines.map((r) => r.id));
  let id = intro.id;
  for (let n = 2; ids.has(id); n++) id = `${intro.id}-${n}`;
  const shared = routines.findIndex((r) => !r.outfit);
  const end = shared < 0 ? routines.length : shared;
  return [...routines.slice(0, end), { ...intro, id }, ...routines.slice(end)];
}

/** JSON on one line with a space after commas and colons, as the routines file is written. */
function inline(v) {
  if (Array.isArray(v)) return `[${v.map(inline).join(', ')}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')}}`;
  return JSON.stringify(v);
}

/** The routines file as it is kept by hand: one line per step and per camera move. */
function formatRoutines(routines) {
  const rows = (items) => `[\n${items.map((x) => `        ${inline(x)}`).join(',\n')}\n      ]`;
  const blocks = routines.map((r) => {
    const fields = Object.entries(r).map(([k, v]) => `      ${JSON.stringify(k)}: ${Array.isArray(v) && v.length ? rows(v) : inline(v)}`);
    return `    {\n${fields.join(',\n')}\n    }`;
  });
  return `{\n  "routines": [\n${blocks.join(',\n')}\n  ]\n}\n`;
}

function runRecorder(root, outfit) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'export-daily-intros.mjs'), '--skin', outfit, '--force'], {
      cwd: root,
      windowsHide: true,
    });
    let output = '';
    const keep = (chunk) => {
      output = (output + chunk).slice(-4000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (err) => resolve({ ok: false, output: String(err) }));
    child.on('close', (code) => resolve({ ok: code === 0, output }));
  });
}

function createDailyIntrosHandler(root, { paths = defaultPaths, record = runRecorder } = {}) {
  const routinesFile = path.join(root, 'scripts', 'daily-intro-routines.json');
  const readRoutines = () => JSON.parse(fs.readFileSync(routinesFile, 'utf8')).routines;
  let recording = false;

  function reply(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  async function readBody(req) {
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (text.length > MAX_BODY) return null;
    }
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async function handle(req, res, route) {
    if (req.method === 'GET') {
      if (route === '') {
        const names = paths.readJson(paths.NAMES_FILE, {});
        const outfits = paths
          .readWardrobe()
          .filter((s) => NAME.test(s.name))
          .map((s) => ({ name: s.name, label: names[s.name] || s.name, armModel: s.armModel }));
        return reply(res, 200, { intros: readRoutines(), outfits });
      }
      const skin = /^\/skins\/([^/]+)\.png$/.exec(route)?.[1];
      const known = skin && paths.readWardrobe().find((s) => s.name === skin);
      if (!known) return reply(res, 404, { error: 'No such outfit' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(paths.WARDROBE_DIR, known.file)));
    }
    if (req.method !== 'POST') return reply(res, 405, { error: 'GET or POST only' });
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return reply(res, 415, { error: 'JSON only' });
    const body = await readBody(req);
    if (!body) return reply(res, 400, { error: 'Bad JSON' });

    if (route === '') {
      const intro = cleanIntro(body);
      if (!intro) return reply(res, 400, { error: 'Not a valid intro' });
      const next = upsertIntro(readRoutines(), intro);
      fs.writeFileSync(routinesFile, formatRoutines(next));
      return reply(res, 200, { intro: next.find((r) => r.outfit === intro.outfit) });
    }
    if (route === '/record') {
      if (!paths.readWardrobe().some((s) => s.name === body.outfit)) return reply(res, 404, { error: 'That skin is not in Daily Dress yet' });
      if (recording) return reply(res, 409, { error: 'Another intro is being recorded' });
      recording = true;
      try {
        const { ok, output } = await record(root, body.outfit);
        return ok ? reply(res, 200, { ok }) : reply(res, 500, { error: 'The recording failed', output });
      } finally {
        recording = false;
      }
    }
    return reply(res, 404, { error: 'Not found' });
  }

  return (req, res, next) => {
    let pathname;
    try {
      pathname = decodeURIComponent((req.url || '').split('?')[0]);
    } catch {
      return next();
    }
    if (pathname !== '/api/daily-intros' && !pathname.startsWith('/api/daily-intros/')) return next();
    if (!LOOPBACK.has(req.socket.remoteAddress)) return reply(res, 403, { error: 'Only from this computer' });
    handle(req, res, pathname.slice('/api/daily-intros'.length)).catch((err) => {
      if (!res.headersSent) reply(res, 500, { error: String(err) });
    });
  };
}

module.exports = { createDailyIntrosHandler, cleanIntro, upsertIntro, formatRoutines };
