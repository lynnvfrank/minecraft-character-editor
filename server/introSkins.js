/**
 * The skins an intro can use: outfits in the Daily Dress wardrobe, the editor's own library, and
 * skins that came inside an opened .intro file. Those last ones are kept in .local/intro-skins,
 * which git ignores, since they are other people's designs.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const OUTFIT_URL = '/api/daily-intros/skins/';
const LIBRARY_URL = '/wardrobe/skins/';
const SKIN_PATH = /^(\/api\/daily-intros\/skins\/|\/wardrobe\/skins\/)([A-Za-z0-9_.-]+)\.png$/;
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_SKIN = 1024 * 1024;

/** A 64x64 skin, or the older 64x32 kind. */
function isSkin(png) {
  return (
    png.length >= 33 && png.length <= MAX_SKIN && png.subarray(0, 8).equals(PNG_START) &&
    png.readUInt32BE(16) === 64 && [32, 64].includes(png.readUInt32BE(20))
  );
}

function createIntroSkins(root, paths) {
  const library = path.join(root, 'public', 'wardrobe', 'skins');
  const kept = path.join(root, '.local', 'intro-skins');
  const listFile = path.join(kept, 'skins.json');
  /** Skins from files: { name, label, armModel }. */
  const fromFiles = () => paths.readJson(listFile, []);

  /** The PNG behind an outfit name: Daily Dress first, then skins from files. */
  function outfitFile(name) {
    const outfit = paths.readWardrobe().find((s) => s.name === name);
    if (outfit) return path.join(paths.WARDROBE_DIR, outfit.file);
    return fromFiles().some((s) => s.name === name) ? path.join(kept, `${name}.png`) : null;
  }

  /** The PNG behind a skin path the studio uses, or null. */
  function fileOf(skinPath) {
    const [, from, name] = SKIN_PATH.exec(skinPath) ?? [];
    if (!name) return null;
    const file = from === LIBRARY_URL ? path.join(library, `${name}.png`) : outfitFile(name);
    return file && fs.existsSync(file) ? file : null;
  }

  function sameIn(dir, bytes) {
    if (!fs.existsSync(dir)) return null;
    const match = fs
      .readdirSync(dir)
      .find((f) => /^[A-Za-z0-9_.-]+\.png$/.test(f) && fs.statSync(path.join(dir, f)).size === bytes.length && fs.readFileSync(path.join(dir, f)).equals(bytes));
    return match ? match.slice(0, -'.png'.length) : null;
  }

  /** The path of a skin from a file: the one already here when it is the same, else a kept copy. */
  function keep(bytes, label, armModel) {
    const outfit = sameIn(paths.WARDROBE_DIR, bytes) ?? sameIn(kept, bytes);
    if (outfit) return `${OUTFIT_URL}${outfit}.png`;
    const known = sameIn(library, bytes);
    if (known) return `${LIBRARY_URL}${known}.png`;
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'skin';
    const name = `${slug}-${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 8)}`;
    fs.mkdirSync(kept, { recursive: true });
    fs.writeFileSync(path.join(kept, `${name}.png`), bytes);
    fs.writeFileSync(listFile, JSON.stringify([...fromFiles().filter((s) => s.name !== name), { name, label, armModel }], null, 2));
    return `${OUTFIT_URL}${name}.png`;
  }

  return { fromFiles, outfitFile, fileOf, keep };
}

module.exports = { createIntroSkins, isSkin, OUTFIT_URL };
