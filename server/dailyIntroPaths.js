/** Where the Daily Dress wardrobe and the recorded Daily Intro clips live on this computer. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROFILE_CONFIG = path.join(
  os.homedir(), 'AppData', 'Roaming', 'ModrinthApp', 'profiles', 'Survival with Audrey Next', 'config'
);
const WARDROBE_DIR = path.join(PROFILE_CONFIG, 'daily-dress', 'sync-outbox');
const CLIPS_DIR = path.join(PROFILE_CONFIG, 'daily-intro', 'clips');
const NAMES_FILE = path.join(PROFILE_CONFIG, 'daily-intro', 'names.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Skins in the wardrobe folder, with the arm model Daily Dress recorded for each. */
function readWardrobe(dir = WARDROBE_DIR) {
  if (!fs.existsSync(dir)) return [];
  const meta = readJson(path.join(dir, 'daily-dress-wardrobe.json'), {}).skins ?? {};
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

module.exports = { WARDROBE_DIR, CLIPS_DIR, NAMES_FILE, readJson, readWardrobe };
