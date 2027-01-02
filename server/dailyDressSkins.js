/**
 * Copies the Daily Dress Skin Styler's skins into public/wardrobe/daily-dress/ when the dev server
 * starts, with an index.json for the creator's Outfits panel. Git ignores that folder: the skins
 * are other people's designs. The Styler is found beside this repo; set DAILY_DRESS_SKINS to use
 * another folder. Without it, whatever was copied before stays.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const defaultPaths = require('./dailyIntroPaths.js');

const LIBRARY_URL = '/wardrobe/skins/';
const COPIES_URL = '/wardrobe/daily-dress/';

/** Walks up from the repo, as a worktree sits deeper than the main folder. */
function findSkinsDir(root) {
  if (process.env.DAILY_DRESS_SKINS) return process.env.DAILY_DRESS_SKINS;
  for (let dir = root; path.dirname(dir) !== dir; dir = path.dirname(dir)) {
    const skins = path.join(dir, 'daily-dress-studio', 'starter-wardrobe', 'skins');
    if (fs.existsSync(skins)) return skins;
  }
  return null;
}

const pngsIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.png')).sort() : []);
const pictureOf = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** A readable name from a download's file name: without dates, ids and the site's name. */
function labelFromFile(name) {
  const words = name
    .replace(/planetminecraft|\bcom\b/gi, ' ')
    .split(/[^\p{L}\p{N}']+/u)
    .filter((w) => w && !/^(\d{2}|\d{4,})$/.test(w));
  while (words.length > 1 && /^(on|at|from)$/i.test(words[words.length - 1])) words.pop();
  if (!words.some((w) => /\p{L}/u.test(w))) return `Outfit ${name.replace(/\D+/g, '') || name}`;
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** Write only what changed, so a restart doesn't make open pages reload. */
function writeIfNew(file, bytes) {
  if (fs.existsSync(file) && fs.readFileSync(file).equals(bytes)) return;
  fs.writeFileSync(file, bytes);
}

/**
 * Copy the skins and list each picture once. One the editor has too keeps the editor's address, so
 * its marked parts are found. Returns how many are listed, or null when there is no Styler here.
 */
function copyDailyDressSkins(root, { skinsDir = findSkinsDir(root), publicDir = path.join(root, 'public'), paths = defaultPaths } = {}) {
  if (!skinsDir || !fs.existsSync(skinsDir)) return null;
  const library = path.join(publicDir, 'wardrobe', 'skins');
  const copies = path.join(publicDir, 'wardrobe', 'daily-dress');
  const known = new Map(pngsIn(library).map((f) => [pictureOf(fs.readFileSync(path.join(library, f))), f]));
  const names = paths.readJson(paths.NAMES_FILE, {});
  const seen = new Set();
  const skins = [];
  fs.mkdirSync(copies, { recursive: true });
  for (const file of pngsIn(skinsDir)) {
    const bytes = fs.readFileSync(path.join(skinsDir, file));
    const picture = pictureOf(bytes);
    if (seen.has(picture)) continue;
    seen.add(picture);
    const own = known.get(picture);
    if (!own) writeIfNew(path.join(copies, file), bytes);
    const name = file.slice(0, -'.png'.length);
    skins.push({ path: own ? LIBRARY_URL + encodeURIComponent(own) : COPIES_URL + encodeURIComponent(file), label: names[name] || labelFromFile(name) });
  }
  writeIfNew(path.join(copies, 'index.json'), Buffer.from(JSON.stringify(skins, null, 2)));
  return skins.length;
}

module.exports = { copyDailyDressSkins, labelFromFile };
