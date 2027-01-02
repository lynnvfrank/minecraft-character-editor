/**
 * Ready-made introductions: whole intros to start from, each with a character of its own. Starting
 * one puts its moves, camera, slow motion, music and dancers on the timeline, where all of it can be
 * changed; nothing links back to here afterwards.
 */
import type { DailyIntro } from './dailyIntro';
import type { GroupDanceSettings } from './groupDance';
import type { BlendLayerSpec, SavedSequenceStep } from './sequences';

export type IntroStyle = Pick<DailyIntro, 'steps' | 'camera' | 'slow' | 'music' | 'backdrop'> & {
  id: string;
  label: string;
  /** Who it introduces, in a few words. */
  hint: string;
  icon: string;
  /** Without skins: they are whoever the Studio would pick. */
  dancers?: GroupDanceSettings;
};

const move = (duration: number, name: string, how: Omit<BlendLayerSpec, 'name' | 'weight'> = {}): SavedSequenceStep => ({
  type: 'blend',
  layers: [{ name, weight: 1, ...how }],
  duration,
});

export const INTRO_STYLES: readonly IntroStyle[] = [
  {
    id: 'shy-peek',
    label: 'Shy peek',
    hint: 'Looks away, notices you, and gives a small wave',
    icon: '🌸',
    steps: [
      move(2.2, 'bashful', { at: 1 }),
      move(1.2, 'surprised', { at: 0.6 }),
      move(1.6, 'waving', { timeScale: 0.9 }),
      move(2, 'bashful', { at: 3.2 }),
    ],
    camera: [
      { t: 0, yaw: 80, zoom: 1.45, lookY: 1.6, height: 0.2 },
      { t: 2.2, yaw: 42, zoom: 1.6, lookY: 1.65, height: 0.2 },
      { t: 2.6, yaw: 8, zoom: 1.85, lookY: 1.7, height: 0.1, ease: 'snappy' },
      { t: 3.4, yaw: 8, zoom: 1.85, lookY: 1.7, height: 0.1 },
      { t: 4.4, yaw: -10, zoom: 1.25, lookY: 1.4, height: 0.2 },
      { t: 6.6, yaw: 22, zoom: 1.75, lookY: 1.65, height: 0.2, ease: 'slow-finish' },
    ],
    music: { groove: 'lullaby', bpm: 84 },
    backdrop: { id: 'pink' },
  },
  {
    id: 'hero-landing',
    label: 'Hero landing',
    hint: 'Drops from the sky, rises slowly, and is not impressed',
    icon: '⚡',
    steps: [
      move(2.7, 'ninja-jump'),
      move(1.9, 'arms-folded'),
      move(1.3, 'hard-head-nod', { at: 0.3, timeScale: 1.3 }),
    ],
    camera: [
      { t: 0, yaw: -75, zoom: 1.1, lookY: 1.2, height: -0.9 },
      { t: 0.9, yaw: -15, zoom: 1.05, lookY: 1.1, height: -0.7, through: true },
      { t: 1.6, yaw: 25, zoom: 1.2, lookY: 0.9, height: -0.3 },
      { t: 1.9, yaw: 12, zoom: 1.35, lookY: 0.95, height: -0.1, ease: 'bouncy' },
      { t: 3.3, yaw: -12, zoom: 1.15, lookY: 1.25, height: -0.9, ease: 'slow-start' },
      { t: 4.9, yaw: 10, zoom: 1.8, lookY: 1.65, height: -0.5, ease: 'snappy' },
    ],
    slow: [{ at: 1.7, length: 1, speed: 0.35 }],
    music: { groove: 'stomp', bpm: 100 },
    backdrop: { id: 'spotlight' },
  },
  {
    id: 'pop-star',
    label: 'Pop star',
    hint: 'Back to the crowd, a quick turn, and the dancers join in',
    icon: '🎤',
    steps: [
      move(1.2, 'groove', { timeScale: 1.2 }),
      { type: 'blend', layers: [{ name: 'groove', weight: 0.6, timeScale: 1.3 }, { name: 'clapping', weight: 0.4 }], duration: 1.8 },
      move(2.35, 'backflip'),
      move(1.2, 'pointing', { at: 0.3, timeScale: 1.3 }),
      move(1.9, 'blow-akiss', { at: 1.2, timeScale: 1.3 }),
    ],
    camera: [
      { t: 0, yaw: 180, zoom: 1.5, lookY: 1.5, height: -0.3 },
      { t: 1.5, yaw: 10, zoom: 1, lookY: 1.25, height: 0, ease: 'snappy' },
      { t: 3, yaw: -24, zoom: 0.95, lookY: 1.25, height: -0.4, through: true },
      { t: 5, yaw: 26, zoom: 0.95, lookY: 1.25, height: -0.4 },
      { t: 5.5, yaw: 12, zoom: 1.35, lookY: 1.45, height: 0, ease: 'bouncy' },
      { t: 7.5, yaw: 0, zoom: 1.5, lookY: 1.55, height: 0.1, ease: 'slow-finish' },
    ],
    slow: [{ at: 3.6, length: 1, speed: 0.35 }],
    dancers: { count: 2, formation: 'triangle', offsetSec: 0.25, enterSec: 1.2 },
    music: { groove: 'disco', bpm: 118 },
    backdrop: { id: 'candy' },
  },
  {
    id: 'sleepy-wake-up',
    label: 'Sleepy wake-up',
    hint: 'Gets out of bed, yawns, then remembers what day it is',
    icon: '💤',
    steps: [
      move(2, 'wake-up', { timeScale: 0.65 }),
      move(1.9, 'yawn', { at: 3.4, timeScale: 1.3 }),
      move(0.9, 'surprised', { at: 0.6 }),
      move(1.8, 'jump'),
      move(1.3, 'waving'),
    ],
    camera: [
      { t: 0, yaw: 20, zoom: 1.3, lookY: 0.45, height: 2.2 },
      { t: 2, yaw: -10, zoom: 1.4, lookY: 1.5, height: 0.4 },
      { t: 3.8, yaw: -18, zoom: 1.65, lookY: 1.6, height: 0.2 },
      { t: 4.1, yaw: 0, zoom: 1.85, lookY: 1.72, height: 0, ease: 'bouncy' },
      { t: 4.8, yaw: 0, zoom: 1.85, lookY: 1.72, height: 0 },
      { t: 5.1, yaw: 10, zoom: 1, lookY: 1.25, height: -0.2, ease: 'snappy' },
      { t: 7.3, yaw: 0, zoom: 1.6, lookY: 1.6, height: 0.1, ease: 'slow-finish' },
    ],
    slow: [{ at: 5.3, length: 0.8, speed: 0.35 }],
    music: { groove: 'lullaby', bpm: 96 },
    backdrop: { id: 'sunset' },
  },
];
