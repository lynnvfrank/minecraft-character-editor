/**
 * Finished clips: an animated PNG, or an .intro file from any tool. They have no steps for the
 * studio to edit, but they can be looked at, packed for the game and put in its clips folder.
 */
const fs = require('fs');
const path = require('path');
const { isSkin } = require('./introSkins.js');

const MAX_LABEL = 80;
/** What the game's reader takes (IntroFile.java). */
const MAX_FPS = 60;
const MAX_FRAMES_BYTES = 256 * 1024 * 1024;

const load = async () => ({ ...(await import('../scripts/introFile.mjs')), ...(await import('../scripts/animatedPng.mjs')) });
const whole = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;

/** Something is wrong with the file itself; the message is for the person who picked it. */
class ClipError extends Error {}

/** `{ info, frames, skin, dancers, source }` of an .intro file or an animated PNG. */
async function readClip(bytes) {
  const { unpackIntro, isPng, readAnimatedPng, AnimationError } = await load();
  if (isPng(bytes)) {
    try {
      const { title, frames, ...size } = await readAnimatedPng(bytes);
      return { info: { label: (title ?? '').slice(0, MAX_LABEL), ...size }, frames, skin: null, dancers: [], source: null };
    } catch (err) {
      throw err instanceof AnimationError ? new ClipError(err.message) : err;
    }
  }
  try {
    return unpackIntro(bytes);
  } catch {
    throw new ClipError('This is not an intro file or an animated PNG, or it is damaged');
  }
}

/** The clip, once its frames are known to be ones the game can play. */
async function checked(clip) {
  const { isPng, MAX_SIDE, MAX_FRAMES } = await load();
  const { width, height, fps } = clip.info;
  const fits =
    whole(width, MAX_SIDE) && whole(height, MAX_SIDE) && whole(fps, MAX_FPS) && whole(clip.frames.length, MAX_FRAMES) &&
    clip.frames.every((png) => isPng(png) && png.length >= 24 && png.readUInt32BE(16) === width && png.readUInt32BE(20) === height);
  if (!fits) throw new ClipError('The frames in this intro file are broken, or larger than the game takes');
  return clip;
}

const describeClip = ({ info, frames }) => ({
  label: typeof info.label === 'string' ? info.label : '',
  width: info.width,
  height: info.height,
  fps: info.fps,
  frameCount: frames.length,
});

/** The clip as an animated PNG, to look at or to take to another tool. */
async function animate({ info, frames }) {
  const { writeAnimatedPng } = await load();
  return writeAnimatedPng({ ...info, frames, title: info.label });
}

/** The clip for one outfit: with its skin, so the game knows who it belongs to, and its name. */
function forOutfit(clip, { skin, label }) {
  if (!isSkin(skin)) throw new ClipError('The outfit has no usable skin');
  if (clip.frames.reduce((sum, png) => sum + png.length, 0) > MAX_FRAMES_BYTES) throw new ClipError('This animation is too large for the game');
  return { ...clip, skin, info: { ...clip.info, label: label || clip.info.label || 'Intro' } };
}

const pack = async (clip) => (await load()).packIntro(clip);

async function install(clipsDir, outfit, clip) {
  const { replaceIntroFile } = await load();
  replaceIntroFile(path.join(clipsDir, `${outfit}.intro`), clip);
}

const hasClip = (clipsDir, outfit) => fs.existsSync(path.join(clipsDir, `${outfit}.intro`));

module.exports = { ClipError, readClip, checked, describeClip, animate, forOutfit, pack, install, hasClip };
