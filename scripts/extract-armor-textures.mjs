#!/usr/bin/env node
/**
 * Copies the armor, trim, elytra and shield textures out of the Minecraft client jar installed on
 * this computer into public/armor/ (gitignored: the textures are Mojang's and never committed),
 * and writes public/armor/manifest.json describing what was found.
 *
 * Jar: $MC_JAR, else the newest release jar under the Modrinth app or the vanilla launcher.
 * With no jar the manifest says `available: false` and the Armor tab explains what is missing.
 *
 * Icons: set $ARMOR_PACK to a resource pack (.zip or folder; several joined with the path
 * separator, first wins) to take the item icons (armor pieces, trim templates, trim materials,
 * elytra) from it instead, for example a higher-resolution pack. Icons the pack lacks, or animates,
 * come from the jar.
 *
 * Armor styles: resource packs that redraw worn armor (such as a minimal armor pack) are copied to
 * public/armor/looks/ beside the game's own, for the Armor tab to switch between. They are found in
 * the Modrinth app's profiles; $ARMOR_LOOKS adds more. The style worn in the profile played last is
 * the default. `--looks` refreshes only the styles and leaves everything else as it is.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve('public/armor');
const NS = 'assets/minecraft/';

/** Reads a zip's central directory; returns name → reader. */
function openZip(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`Not a zip: ${file}`);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.set(name, { method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const read = (name) => {
    const e = entries.get(name);
    if (!e) return null;
    const lh = e.localOffset;
    const start = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28);
    const data = buf.subarray(start, start + e.compSize);
    return e.method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data);
  };
  return { names: [...entries.keys()], read };
}

function versionKey(name) {
  return (name.match(/\d+/g) ?? []).slice(0, 4).map(Number);
}

function compareVersions(a, b) {
  const ka = versionKey(a);
  const kb = versionKey(b);
  for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
    const d = (ka[i] ?? 0) - (kb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

function findJar() {
  if (process.env.MC_JAR) return fs.existsSync(process.env.MC_JAR) ? process.env.MC_JAR : null;
  const appData = process.env.APPDATA ?? path.join(os.homedir(), 'Library', 'Application Support');
  const roots = [
    path.join(appData, 'ModrinthApp', 'meta', 'versions'),
    path.join(appData, '.minecraft', 'versions'),
    path.join(os.homedir(), '.minecraft', 'versions'),
    path.join(os.homedir(), 'Library', 'Application Support', 'minecraft', 'versions'),
  ];
  const jars = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const dir of fs.readdirSync(root)) {
      if (/snapshot|pre|rc/i.test(dir)) continue;
      const jar = path.join(root, dir, `${dir}.jar`);
      if (fs.existsSync(jar)) jars.push({ dir, jar });
    }
  }
  jars.sort((a, b) => compareVersions(b.dir, a.dir));
  for (const { jar } of jars) {
    try {
      if (openZip(jar).names.includes(`${NS}textures/entity/equipment/humanoid/iron.png`)) return jar;
    } catch {
      /* not a readable jar; try the next one */
    }
  }
  return null;
}

/** A resource pack (zip or folder) as a reader of `assets/...` paths, or null if it can't be read. */
function openPack(location) {
  try {
    if (fs.statSync(location).isDirectory()) {
      return { name: path.basename(location), names: filesUnder(location), read: (name) => {
        const file = path.join(location, name);
        return fs.existsSync(file) ? fs.readFileSync(file) : null;
      } };
    }
    const zip = openZip(location);
    return { name: path.basename(location).replace(/\.zip$/i, ''), read: zip.read, names: zip.names };
  } catch {
    console.warn(`[armor] Can't read resource pack ${location}; skipping it.`);
    return null;
  }
}

function writeManifest(manifest) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

/** Every file below a folder, as `/`-separated paths relative to it. */
function filesUnder(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/'));
}

/** Where a pack's worn texture goes in public/armor (the layout the game's own use), or null for any other file. */
function wornTexturePath(name) {
  const m = name.match(/^assets\/minecraft\/textures\/(.+\.png)$/);
  if (!m) return null;
  if (m[1] === 'entity/equipment/wings/elytra.png') return 'wings/elytra.png';
  return /^(entity\/equipment|trims\/entity)\/humanoid(_leggings)?\/[a-z0-9_]+\.png$/.test(m[1]) ? m[1] : null;
}

/** Resource packs in the Modrinth app's profiles, the profile played last first, each pack name once. */
function profilePacks() {
  const appData = process.env.APPDATA ?? path.join(os.homedir(), 'Library', 'Application Support');
  const root = path.join(appData, 'ModrinthApp', 'profiles');
  if (!fs.existsSync(root)) return [];
  const profiles = fs.readdirSync(root)
    .map((name) => path.join(root, name))
    .filter((dir) => fs.existsSync(path.join(dir, 'options.txt')) && fs.existsSync(path.join(dir, 'resourcepacks')))
    .map((dir) => ({ dir, played: fs.statSync(path.join(dir, 'options.txt')).mtimeMs }))
    .sort((a, b) => b.played - a.played);
  const found = new Map();
  profiles.forEach(({ dir }, i) => {
    const enabled = i === 0 ? enabledPacks(path.join(dir, 'options.txt')) : [];
    for (const file of fs.readdirSync(path.join(dir, 'resourcepacks'))) {
      const location = path.join(dir, 'resourcepacks', file);
      if (found.has(file) || !(/\.zip$/i.test(file) || fs.statSync(location).isDirectory())) continue;
      found.set(file, { location, order: enabled.indexOf(`file/${file}`) });
    }
  });
  return [...found.values()];
}

/** The packs a profile has switched on; later ones win. */
function enabledPacks(optionsFile) {
  const line = fs.readFileSync(optionsFile, 'utf8').match(/^resourcePacks:(.*)$/m);
  try {
    return JSON.parse(line?.[1] ?? '[]');
  } catch {
    return [];
  }
}

/** "my-minimal-armor-26.4-v1.4" → "My minimal armor". */
function lookName(packName) {
  const words = packName.replace(/[-_ ]+v?\d+(\.\d+)+.*$/i, '').replace(/[-_]+/g, ' ').trim() || packName;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Copy every armor style found into public/armor/looks/; returns the manifest's part about them. */
function extractLooks() {
  const looksDir = path.join(OUT_DIR, 'looks');
  fs.rmSync(looksDir, { recursive: true, force: true });
  const extra = (process.env.ARMOR_LOOKS ?? '').split(path.delimiter).filter(Boolean).map((location) => ({ location, order: -1 }));
  const looks = [];
  let defaultLook = null;
  let defaultOrder = -1;
  for (const { location, order } of [...extra, ...profilePacks()]) {
    const pack = openPack(location);
    if (!pack) continue;
    const textures = pack.names.map((name) => ({ name, out: wornTexturePath(name) })).filter((t) => t.out);
    if (!textures.some((t) => t.out.startsWith('entity/equipment/humanoid'))) continue;
    const id = pack.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pack';
    if (looks.some((l) => l.id === id)) continue;
    const write = (out, data) => {
      const dest = path.join(looksDir, id, out);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
    };
    for (const t of textures) write(t.out, pack.read(t.name));
    const picture = pack.read('pack.png');
    if (picture) write('pack.png', picture);
    looks.push({ id, name: lookName(pack.name), icon: picture ? `looks/${id}/pack.png` : null, textures: textures.map((t) => t.out).sort() });
    if (order > defaultOrder) {
      defaultOrder = order;
      defaultLook = id;
    }
  }
  console.log(`[armor] Armor styles: ${looks.length ? looks.map((l) => l.name).join(', ') : "only the game's"}`);
  return { looks, defaultLook };
}

/** Refresh the styles in an extracted public/armor, leaving the game's textures and the icons alone. */
function refreshLooks() {
  const file = path.join(OUT_DIR, 'manifest.json');
  const manifest = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  if (!manifest?.available) {
    main();
    return;
  }
  writeManifest({ ...manifest, ...extractLooks() });
}

const ARMOR_ITEM_PREFIX = { gold: 'golden' };
const PIECES = ['helmet', 'chestplate', 'leggings', 'boots'];

function main() {
  const jar = findJar();
  if (!jar) {
    console.warn('[armor] No Minecraft 1.21.2+ client jar found (set MC_JAR to point at one). Armor tab will be empty.');
    writeManifest({ available: false });
    return;
  }
  const zip = openZip(jar);
  const json = (name) => {
    const data = zip.read(name);
    return data ? JSON.parse(data.toString('utf8')) : null;
  };
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  const packs = (process.env.ARMOR_PACK ?? '').split(path.delimiter).filter(Boolean).map(openPack).filter(Boolean);
  const usedPacks = new Set();
  /** An item icon from the first pack that has it (not animated), else null. */
  const packIcon = (assetPath) => {
    if (!assetPath.startsWith('textures/item/')) return null;
    for (const pack of packs) {
      const data = pack.read(NS + assetPath);
      if (!data || pack.read(`${NS + assetPath}.mcmeta`)) continue;
      usedPacks.add(pack.name);
      return data;
    }
    return null;
  };
  let copied = 0;
  const copy = (assetPath, outPath = assetPath.replace(/^textures\//, '')) => {
    const data = packIcon(assetPath) ?? zip.read(NS + assetPath);
    if (!data) return false;
    const dest = path.join(OUT_DIR, outPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
    copied++;
    return true;
  };

  const materials = [];
  for (const name of zip.names) {
    const m = name.match(/^assets\/minecraft\/equipment\/([a-z_]+)\.json$/);
    if (!m) continue;
    const id = m[1];
    const def = json(name);
    const humanoid = def?.layers?.humanoid;
    if (!humanoid || id === 'elytra') continue;
    const layer = (key) =>
      (def.layers[key] ?? []).map((l) => {
        const tex = l.texture.replace('minecraft:', '');
        copy(`textures/entity/equipment/${key}/${tex}.png`);
        return {
          texture: `${key}/${tex}.png`,
          dye: l.dyeable ? '#' + ((l.dyeable.color_when_undyed ?? -6265536) >>> 0 & 0xffffff).toString(16).padStart(6, '0') : null,
        };
      });
    const itemBase = id === 'turtle_scute' ? 'turtle' : (ARMOR_ITEM_PREFIX[id] ?? id);
    const pieces = id === 'turtle_scute' ? ['helmet'] : PIECES;
    const icons = {};
    for (const piece of pieces) {
      if (copy(`textures/item/${itemBase}_${piece}.png`, `items/${itemBase}_${piece}.png`)) icons[piece] = `items/${itemBase}_${piece}.png`;
    }
    const trimOverrides = {};
    for (const o of def.trim_overrides ?? []) {
      const trim = o.when?.material?.replace('minecraft:', '');
      if (trim) trimOverrides[trim] = o.palette.replace('minecraft:', '').replace(/^trim\//, '');
    }
    materials.push({ id, humanoid: layer('humanoid'), leggings: layer('humanoid_leggings'), pieces, icons, trimOverrides });
  }

  /**
   * Trim palettes. Up to 26.3: textures/trims/color_palettes/<name>.png keyed by trim_palette.png,
   * and the trim material lists its "darker" palette per armor. From 26.4: textures/palettes/trim/
   * keyed by palettes/trim_base.png, and the armor's equipment file lists it per trim material.
   * Both end up in trims/palettes/ (key: trims/palettes/key.png) and on the armor material.
   */
  const newPalettes = zip.names.includes(`${NS}textures/palettes/trim_base.png`);
  const copyPalette = (palette) =>
    copy(newPalettes ? `textures/palettes/trim/${palette}.png` : `textures/trims/color_palettes/${palette}.png`, `trims/palettes/${palette}.png`);
  copy(newPalettes ? 'textures/palettes/trim_base.png' : 'textures/trims/color_palettes/trim_palette.png', 'trims/palettes/key.png');

  const trimMaterials = [];
  for (const name of zip.names) {
    const m = name.match(/^data\/minecraft\/trim_material\/([a-z_]+)\.json$/);
    if (!m) continue;
    const def = json(name);
    const palette = def.asset_name ?? def.palette_id.replace('minecraft:', '').replace(/^trim\//, '');
    copyPalette(palette);
    for (const [armor, darker] of Object.entries(def.override_armor_assets ?? {})) {
      const mat = materials.find((x) => x.id === armor.replace('minecraft:', ''));
      if (mat) mat.trimOverrides[m[1]] = darker;
      copyPalette(darker);
    }
    const item = { amethyst: 'amethyst_shard', copper: 'copper_ingot', gold: 'gold_ingot', iron: 'iron_ingot', lapis: 'lapis_lazuli', netherite: 'netherite_ingot', resin: 'resin_brick' }[m[1]] ?? m[1];
    const icon = copy(`textures/item/${item}.png`, `items/${item}.png`) ? `items/${item}.png` : null;
    trimMaterials.push({ id: m[1], palette, color: def.description?.color ?? '#ffffff', icon });
  }
  for (const mat of materials) for (const darker of Object.values(mat.trimOverrides)) copyPalette(darker);

  const trimPatterns = [];
  for (const name of zip.names) {
    const m = name.match(/^data\/minecraft\/trim_pattern\/([a-z_]+)\.json$/);
    if (!m) continue;
    const def = json(name);
    const asset = def.asset_id.replace('minecraft:', '');
    copy(`textures/trims/entity/humanoid/${asset}.png`);
    copy(`textures/trims/entity/humanoid_leggings/${asset}.png`);
    const icon = copy(`textures/item/${m[1]}_armor_trim_smithing_template.png`, `items/${m[1]}_armor_trim_smithing_template.png`)
      ? `items/${m[1]}_armor_trim_smithing_template.png`
      : null;
    trimPatterns.push({ id: m[1], asset, decal: !!def.decal, icon });
  }

  const shieldPatterns = [];
  for (const name of zip.names) {
    const m = name.match(/^assets\/minecraft\/textures\/entity\/shield\/([a-z_]+)\.png$/);
    if (!m) continue;
    copy(`textures/entity/shield/${m[1]}.png`, `shield/${m[1]}.png`);
    if (!['base', 'shield_base', 'shield_base_nopattern'].includes(m[1])) shieldPatterns.push(m[1]);
  }

  const elytra = copy('textures/entity/equipment/wings/elytra.png', 'wings/elytra.png');
  copy('textures/item/elytra.png', 'items/elytra.png');
  copy('textures/misc/enchanted_glint_armor.png', 'misc/enchanted_glint_armor.png');

  const byId = (a, b) => a.id.localeCompare(b.id);
  writeManifest({
    available: true,
    source: path.basename(jar),
    iconPacks: [...usedPacks],
    materials: materials.sort(byId),
    trimMaterials: trimMaterials.sort(byId),
    trimPatterns: trimPatterns.sort(byId),
    shieldPatterns: shieldPatterns.sort(),
    elytra: elytra ? { texture: 'wings/elytra.png', icon: 'items/elytra.png' } : null,
    ...extractLooks(),
  });
  console.log(`[armor] ${copied} textures from ${path.basename(jar)} → public/armor/`);
  if (packs.length) console.log(`[armor] Icons from ${usedPacks.size ? [...usedPacks].join(', ') : 'no pack (none had them)'}`);
}

if (process.argv.includes('--looks')) refreshLooks();
else main();
