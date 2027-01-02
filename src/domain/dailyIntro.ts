/**
 * Daily intros: the short dance an outfit does in Minecraft when the player wakes up in it.
 * An intro is a studio routine plus camera moves and, optionally, backup dancers. They are kept in
 * scripts/daily-intro-routines.json, edited in the studio's "Intros" section (dev server only) and
 * recorded by scripts/export-daily-intros.mjs.
 */
import { formationOffsets, type GroupDanceSettings, type StageOffset } from './groupDance';
import type { SavedSequenceStep } from './sequences';

/** How the camera moves to a shot from the one before it. */
export const CAMERA_EASES = ['smooth', 'snappy', 'slow-start', 'slow-finish', 'bouncy', 'cut'] as const;
export type CameraEase = (typeof CAMERA_EASES)[number];

export type IntroCameraKey = {
  /** Seconds from the start of the intro. */
  t: number;
  /** Degrees around the character: 0 is straight in front, positive moves to its left side. */
  yaw?: number;
  /** 1 shows the whole body with headroom for jumps; 2 is twice as close. */
  zoom?: number;
  /** Height the camera looks at: about 1.25 is the middle of the body, 1.75 the face. */
  lookY?: number;
  /** Camera height above the point it looks at; negative looks up at the character. */
  height?: number;
  /** How it gets here; smooth when left out. */
  ease?: CameraEase;
  /** Slow down here and go on to the next shot without stopping. */
  through?: boolean;
};

/** A part of the intro where the dance runs slower, in seconds of the timeline; `speed` 1 is normal. */
export type SlowMoment = { at: number; length: number; speed: number };

/** Backup dancers of an intro; `skins` are skin paths, one per dancer. */
export type IntroDancers = GroupDanceSettings & { skins: string[] };

/** What the Studio shows and plays around an intro. A recording has neither: it is a silent cutout. */
export type IntroScenery = {
  music?: { groove: string; bpm: number; bounce?: number };
  /** `color` goes with the id "custom"; the floor is there unless it is false. */
  backdrop?: { id: string; color?: string; floor?: boolean };
};

export type DailyIntro = IntroScenery & {
  id: string;
  label: string;
  /** Skin file name (without .png) this intro belongs to; without one it is shared. */
  outfit?: string;
  steps: SavedSequenceStep[];
  camera?: IntroCameraKey[];
  /** In order, and none of them overlap. */
  slow?: SlowMoment[];
  dancers?: IntroDancers;
};

/** An outfit in the Daily Dress wardrobe. */
export type IntroOutfit = {
  name: string;
  label: string;
  armModel: 'slim' | 'classic';
  /** The game has a clip for it already. */
  hasClip?: boolean;
};

/** What the editor's server has: saved intros, Daily Dress outfits, and skins from opened files. */
export type IntroLists = { intros: DailyIntro[]; outfits: IntroOutfit[]; fromFiles: IntroOutfit[] };

/** An intro taken from an .intro file, with the skin its lead wears. */
export type OpenedIntro = { intro: DailyIntro; skinPath: string; armModel: IntroOutfit['armModel'] };

/** A finished clip without steps to edit: an animated PNG, or an .intro file from another tool. */
export type IntroClip = { label: string; width: number; height: number; fps: number; frameCount: number };

/** What was in a file that was opened. */
export type OpenedFile = OpenedIntro | { clip: IntroClip };

/** What goes into an .intro file; `outfitLabel` is the name shown under the dance. */
export type IntroExport = Pick<DailyIntro, 'label' | 'steps' | 'camera' | 'slow' | 'dancers' | 'music' | 'backdrop'> & {
  skinPath: string;
  armModel: IntroOutfit['armModel'];
  outfitLabel: string;
};

const OUTFIT_SKINS = '/api/daily-intros/skins/';
const SKIN_PATH = /^\/(?:wardrobe\/skins|api\/daily-intros\/skins)\/([A-Za-z0-9_.-]+)\.png$/;

export const outfitSkinPath = (outfit: string): string => `${OUTFIT_SKINS}${outfit}.png`;

/** The outfit name an intro for this skin is saved under, or null for a skin that has no file. */
export function outfitNameOf(skinPath: string): string | null {
  return SKIN_PATH.exec(skinPath)?.[1] ?? null;
}

export function introForOutfit(intros: readonly DailyIntro[], outfit: string): DailyIntro | undefined {
  return intros.find((i) => i.outfit === outfit);
}

/** Pixel size of a recorded frame: wider when backup dancers stand beside the lead. */
export function introFrameSize(dancers?: Pick<GroupDanceSettings, 'count' | 'formation'>): { width: number; height: number } {
  if (!dancers || dancers.count === 0) return { width: 400, height: 600 };
  return dancers.count > 1 && dancers.formation === 'line' ? { width: 700, height: 500 } : { width: 560, height: 500 };
}

/** What the camera circles around, seen from the lead: the middle of the group from side to side. */
export function introStageCenter(dancers?: Pick<GroupDanceSettings, 'count' | 'formation'>): StageOffset {
  if (!dancers || dancers.count === 0) return { side: 0, forward: 0 };
  const sides = [0, ...formationOffsets(dancers.formation, dancers.count).map((o) => o.side)];
  return { side: (Math.min(...sides) + Math.max(...sides)) / 2, forward: 0 };
}

/** An intro's name for another outfit: "Sorbet: sweet" on Just Her becomes "Just Her: sweet". */
export function relabelIntro(label: string, from: string, to: string): string {
  if (label === from) return to;
  return label.startsWith(`${from}:`) ? to + label.slice(from.length) : label;
}

/** A name for a copy that no other intro has: "Boss", then "Boss copy", then "Boss copy 2". */
export function copyLabel(label: string, taken: readonly string[]): string {
  const base = label.replace(/ copy( \d+)?$/, '').slice(0, 68);
  if (!taken.includes(label)) return label;
  for (let n = 1; ; n++) {
    const next = n === 1 ? `${base} copy` : `${base} copy ${n}`;
    if (!taken.includes(next)) return next;
  }
}

/** An id for a new intro made from its label, different from every id in use. */
export function newIntroId(label: string, taken: readonly string[]): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'intro';
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(id)) return id;
  }
}
