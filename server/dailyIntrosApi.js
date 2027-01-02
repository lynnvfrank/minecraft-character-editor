/**
 * Dev-only endpoints behind the studio's "Intros" section:
 * GET  /api/daily-intros                  → { intros, outfits, fromFiles }
 * GET  /api/daily-intros/skins/NAME.png   → a skin from the Daily Dress wardrobe or an opened file
 * POST /api/daily-intros                  (one intro as JSON) → saved in scripts/daily-intro-routines.json
 *                                         with an outfit it takes that outfit's place, without one it is shared
 * POST /api/daily-intros/delete           ({ id }) → takes a saved intro out
 * POST /api/daily-intros/record           ({ outfit }) → records that outfit's clip for the game
 * POST /api/daily-intros/export           (an intro with skinPath, armModel, outfitLabel) → an .intro file,
 *                                         or an animated PNG with `"as": "apng"`
 *
 * These take a file, either an .intro (application/x-intro) or an animated PNG (image/apng):
 * POST /api/daily-intros/open             → { intro, skinPath, armModel }, or { clip } when it has no steps to edit
 * POST /api/daily-intros/animate          → the same clip as an animated PNG
 * POST /api/daily-intros/pack?skin=PATH&label=NAME → an .intro file for that skin
 * POST /api/daily-intros/install?outfit=NAME       → in the game's clips folder, for that outfit
 *
 * Like the skin tags endpoint, it answers only this computer and only takes content types that a
 * page from another site cannot send without asking.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const defaultPaths = require('./dailyIntroPaths.js');
const clips = require('./introClips.js');
const { createIntroSkins, isSkin, OUTFIT_URL } = require('./introSkins.js');

const MAX_BODY = 64 * 1024;
const MAX_FILE = 256 * 1024 * 1024;
const FILE_TYPES = ['application/x-intro', 'image/apng'];
const SOURCE_TYPE = 'blockygotchi-intro/1';
/** Something the person can act on, with the status to answer. */
class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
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

/** The ways a camera moves, as in src/domain/dailyIntro.ts. */
const CAMERA_EASES = ['smooth', 'snappy', 'slow-start', 'slow-finish', 'bouncy', 'cut'];
const isCameraKey = (k) =>
  k && (k.ease === undefined || CAMERA_EASES.includes(k.ease)) && (k.through === undefined || typeof k.through === 'boolean') &&
  num(k.t, 0, 600) && optional(k.yaw, -3600, 3600) && optional(k.zoom, 0.1, 10) && optional(k.lookY, -10, 10) && optional(k.height, -20, 20);

const isSlow = (m) => m && num(m.at, 0, 600) && num(m.length, 0.1, 60) && num(m.speed, 0.05, 1);
/** In order, and none of them overlap. */
const isSlowList = (slow) => list(slow, 20, isSlow) && slow.every((m, i) => i === 0 || m.at >= slow[i - 1].at + slow[i - 1].length - 1e-6);

const isDancers = (d) =>
  d && [1, 2].includes(d.count) && FORMATIONS.includes(d.formation) && num(d.offsetSec, 0, 0.5) && optional(d.enterSec, 0, 600) && optional(d.leaveSec, 0, 600) && d.skins?.length === d.count &&
  list(d.skins, 2, (s) => SKIN_PATH.test(s));

const isKey = (v) => typeof v === 'string' && /^[a-z0-9-]{1,32}$/.test(v);
const isMusic = (m) => m && isKey(m.groove) && num(m.bpm, 20, 300) && optional(m.bounce, 0, 1);
const isBackdrop = (b) =>
  b && isKey(b.id) && (b.color === undefined || /^#[0-9a-f]{6}$/i.test(b.color)) && (b.floor === undefined || typeof b.floor === 'boolean');

/** Only the known fields of a valid intro, or null. */
function cleanIntro(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { id, label, outfit, steps, camera, slow, dancers, music, backdrop } = raw;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return null;
  if (typeof label !== 'string' || !label.trim() || label.length > 80) return null;
  if (outfit !== undefined && (typeof outfit !== 'string' || !NAME.test(outfit))) return null;
  if (!list(steps, 40, isStep) || !steps.some((s) => s.type !== 'pause')) return null;
  if (camera !== undefined && !list(camera, 60, isCameraKey)) return null;
  if (slow !== undefined && !isSlowList(slow)) return null;
  if (dancers !== undefined && !isDancers(dancers)) return null;
  if (music !== undefined && !isMusic(music)) return null;
  if (backdrop !== undefined && !isBackdrop(backdrop)) return null;
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  return {
    id,
    label: label.trim(),
    ...(outfit ? { outfit } : {}),
    steps: steps.map((s) =>
      s.type === 'blend'
        ? { type: 'blend', layers: s.layers.map((l) => pick(l, ['name', 'weight', 'timeScale', 'at'])), duration: s.duration }
        : pick(s, ['type', 'name', 'duration'])
    ),
    ...(camera?.length ? { camera: camera.map((k) => pick(k, ['t', 'yaw', 'zoom', 'lookY', 'height', 'ease', 'through'])) } : {}),
    ...(slow?.length ? { slow: slow.map((m) => pick(m, ['at', 'length', 'speed'])) } : {}),
    ...(dancers ? { dancers: pick(dancers, ['count', 'formation', 'offsetSec', 'enterSec', 'leaveSec', 'skins']) } : {}),
    ...(music ? { music: pick(music, ['groove', 'bpm', 'bounce']) } : {}),
    ...(backdrop ? { backdrop: pick(backdrop, ['id', 'color', 'floor']) } : {}),
  };
}

/**
 * An outfit's intro takes that outfit's place in the list, or goes before the shared ones when it is
 * new. A shared intro (no outfit) replaces the shared one with its id, or goes last.
 */
function upsertIntro(routines, intro) {
  const at = routines.findIndex((r) => (intro.outfit ? r.outfit === intro.outfit : !r.outfit && r.id === intro.id));
  if (at >= 0) return routines.map((r, i) => (i === at ? { ...intro, id: r.id } : r));
  const ids = new Set(routines.map((r) => r.id));
  let id = intro.id;
  for (let n = 2; ids.has(id); n++) id = `${intro.id}-${n}`;
  const shared = intro.outfit ? routines.findIndex((r) => !r.outfit) : -1;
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

function runRecorder(root, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'export-daily-intros.mjs'), ...args], {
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
  const skins = createIntroSkins(root, paths);
  const readRoutines = () => JSON.parse(fs.readFileSync(routinesFile, 'utf8')).routines;
  let recording = false;

  function reply(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  /** The whole request body, or null when it is larger than the limit. */
  async function readBytes(req, limit) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) return null;
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function readBody(req) {
    try {
      return JSON.parse((await readBytes(req, MAX_BODY)).toString('utf8'));
    } catch {
      return null;
    }
  }

  /** One recording at a time: each one runs its own browser. */
  async function recordAlone(args) {
    if (recording) throw new Refusal(409, 'Another intro is being recorded');
    recording = true;
    try {
      const { ok, output } = await record(root, args);
      if (!ok) {
        console.error(output);
        throw new Refusal(500, 'The recording failed');
      }
    } finally {
      recording = false;
    }
  }

  /** Record an intro as it stands in the studio, saved or not, into an .intro file. */
  async function exportFile(body) {
    const outfit = SKIN_PATH.test(body.skinPath) ? path.basename(body.skinPath, '.png') : '';
    const intro = outfit && cleanIntro({ ...body, id: 'export', outfit });
    const label = typeof body.outfitLabel === 'string' ? body.outfitLabel.trim().slice(0, 80) : '';
    if (!intro || !label) throw new Refusal(400, 'Not a valid intro');
    const files = [body.skinPath, ...(intro.dancers?.skins ?? [])].map(skins.fileOf);
    if (files.includes(null)) throw new Refusal(404, 'One of the skins is missing');
    const [skinFile, ...dancerFiles] = files;
    const armModel = body.armModel === 'classic' ? 'classic' : 'slim';
    const { steps, camera = [], slow, dancers, music, backdrop } = intro;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'intro-export-'));
    try {
      const out = path.join(work, 'clip.intro');
      const job = path.join(work, 'job.json');
      const source = { type: SOURCE_TYPE, name: intro.label, armModel, steps, camera, ...(slow ? { slow } : {}), ...(dancers ? { dancers } : {}), ...(music ? { music } : {}), ...(backdrop ? { backdrop } : {}) };
      fs.writeFileSync(job, JSON.stringify({ out, label, armModel, skinFile, dancerFiles, source }));
      await recordAlone(['--job', job]);
      return fs.readFileSync(out);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  /** Take an .intro file made here apart: new skins are kept and its steps go to the studio. */
  function openIntro({ info, source, skin, dancers }) {
    const placeholders = dancers.map((_, i) => `${OUTFIT_URL}dancer-${i}.png`);
    const intro = cleanIntro({
      id: 'opened',
      label: source.name ?? info.label,
      outfit: 'opened',
      steps: source.steps,
      camera: source.camera,
      slow: source.slow,
      ...(source.dancers ? { dancers: { ...source.dancers, skins: placeholders } } : {}),
      music: source.music,
      backdrop: source.backdrop,
    });
    if (!intro || !skin || ![skin, ...dancers].every(isSkin)) throw new Refusal(400, 'Something in this intro file is missing or broken');
    const armModel = source.armModel === 'classic' ? 'classic' : 'slim';
    const label = typeof info.label === 'string' && info.label.trim() ? info.label.trim().slice(0, 80) : intro.label;
    const skinPath = skins.keep(skin, label, armModel);
    if (intro.dancers) intro.dancers.skins = dancers.map((png, i) => skins.keep(png, `${label} backup ${i + 1}`, 'slim'));
    return { intro: { ...intro, outfit: path.basename(skinPath, '.png') }, skinPath, armModel };
  }

  const outfitNames = () => paths.readJson(paths.NAMES_FILE, {});

  function sendFile(res, type, bytes) {
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(bytes);
  }

  /** The endpoints that take a file. */
  async function handleFile(res, route, bytes, query) {
    const file = await clips.readClip(bytes);
    if (route === '/open' && file.source?.type === SOURCE_TYPE) return reply(res, 200, openIntro(file));
    const clip = await clips.checked(file);
    if (route === '/open') return reply(res, 200, { clip: clips.describeClip(clip) });
    if (route === '/animate') return sendFile(res, 'image/apng', await clips.animate(clip));
    const label = (query.get('label') ?? '').trim().slice(0, 80);
    if (route === '/pack') {
      const skin = skins.fileOf(query.get('skin') ?? '');
      if (!skin) throw new Refusal(404, 'No such skin');
      return sendFile(res, 'application/x-intro', await clips.pack(clips.forOutfit(clip, { skin: fs.readFileSync(skin), label })));
    }
    const outfit = paths.readWardrobe().find((s) => s.name === query.get('outfit'));
    if (!outfit || !NAME.test(outfit.name)) throw new Refusal(404, 'That skin is not in Daily Dress yet');
    const skin = fs.readFileSync(path.join(paths.WARDROBE_DIR, outfit.file));
    await clips.install(paths.CLIPS_DIR, outfit.name, clips.forOutfit(clip, { skin, label: label || outfitNames()[outfit.name] }));
    return reply(res, 200, { ok: true });
  }

  async function handle(req, res, route, query) {
    if (req.method === 'GET') {
      if (route === '') {
        const names = outfitNames();
        const outfits = paths
          .readWardrobe()
          .filter((s) => NAME.test(s.name))
          .map((s) => ({ name: s.name, label: names[s.name] || s.name, armModel: s.armModel, hasClip: clips.hasClip(paths.CLIPS_DIR, s.name) }));
        return reply(res, 200, { intros: readRoutines(), outfits, fromFiles: skins.fromFiles() });
      }
      const skin = /^\/skins\/([^/]+)\.png$/.exec(route)?.[1];
      const file = skin && skins.outfitFile(skin);
      if (!file) return reply(res, 404, { error: 'No such outfit' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(file));
    }
    if (req.method !== 'POST') return reply(res, 405, { error: 'GET or POST only' });
    const type = String(req.headers['content-type'] || '');
    if (['/open', '/animate', '/pack', '/install'].includes(route)) {
      if (!FILE_TYPES.includes(type)) return reply(res, 415, { error: 'An .intro file or an animated PNG only' });
      const bytes = await readBytes(req, MAX_FILE);
      if (!bytes) return reply(res, 413, { error: 'This file is too large' });
      return handleFile(res, route, bytes, query);
    }
    if (!type.startsWith('application/json')) return reply(res, 415, { error: 'JSON only' });
    const body = await readBody(req);
    if (!body) return reply(res, 400, { error: 'Bad JSON' });

    if (route === '') {
      const intro = cleanIntro(body);
      if (!intro) return reply(res, 400, { error: 'Not a valid intro' });
      const before = readRoutines();
      const next = upsertIntro(before, intro);
      fs.writeFileSync(routinesFile, formatRoutines(next));
      return reply(res, 200, { intro: next.find((r, i) => r !== before[i]) });
    }
    if (route === '/delete') {
      const before = readRoutines();
      const gone = before.find((r) => r.id === body.id);
      if (!gone) return reply(res, 404, { error: 'No such intro' });
      const next = before.filter((r) => r !== gone);
      if (!next.some((r) => !r.outfit)) return reply(res, 409, { error: 'Keep at least one intro for any outfit: new outfits use those' });
      fs.writeFileSync(routinesFile, formatRoutines(next));
      return reply(res, 200, { ok: true });
    }
    if (route === '/record') {
      if (!paths.readWardrobe().some((s) => s.name === body.outfit)) return reply(res, 404, { error: 'That skin is not in Daily Dress yet' });
      await recordAlone(['--skin', body.outfit, '--force']);
      return reply(res, 200, { ok: true });
    }
    if (route === '/export') {
      const bytes = await exportFile(body);
      if (body.as === 'apng') return sendFile(res, 'image/apng', await clips.animate(await clips.readClip(bytes)));
      return sendFile(res, 'application/x-intro', bytes);
    }
    return reply(res, 404, { error: 'Not found' });
  }

  return (req, res, next) => {
    const [address, search] = (req.url || '').split('?');
    let pathname;
    try {
      pathname = decodeURIComponent(address);
    } catch {
      return next();
    }
    if (pathname !== '/api/daily-intros' && !pathname.startsWith('/api/daily-intros/')) return next();
    if (!LOOPBACK.has(req.socket.remoteAddress)) return reply(res, 403, { error: 'Only from this computer' });
    handle(req, res, pathname.slice('/api/daily-intros'.length), new URLSearchParams(search)).catch((err) => {
      const status = err instanceof Refusal ? err.status : err instanceof clips.ClipError ? 400 : 500;
      if (!res.headersSent) reply(res, status, { error: status === 500 ? String(err) : err.message });
    });
  };
}

module.exports = { createDailyIntrosHandler, cleanIntro, upsertIntro, formatRoutines };
