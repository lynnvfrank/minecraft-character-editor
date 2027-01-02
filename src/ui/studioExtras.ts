/**
 * The library tabs beside Moves: camera shots to start from, music, and backup dancers. Like moves
 * they are tried with a click and dragged onto the timeline.
 */
import type { Shot } from '../animation/introCamera';
import { GROOVES } from '../lib/beatGrooves';
import type { LibraryItem, LibraryTab } from './studioLibrary';

const SHOTS: readonly { id: string; label: string; shot: Shot }[] = [
  { id: 'whole', label: '🧍 Whole body', shot: { yaw: 0, zoom: 1, lookY: 1.25, height: 0.25 } },
  { id: 'half', label: '👚 Waist up', shot: { yaw: 8, zoom: 1.7, lookY: 1.3, height: 0.2 } },
  { id: 'face', label: '😊 Face', shot: { yaw: 0, zoom: 2.3, lookY: 1.45, height: 0.1 } },
  { id: 'side-left', label: '👈 From one side', shot: { yaw: -50, zoom: 1.1, lookY: 1.25, height: 0.3 } },
  { id: 'side-right', label: '👉 From the other side', shot: { yaw: 50, zoom: 1.1, lookY: 1.25, height: 0.3 } },
  { id: 'behind', label: '🔙 From behind', shot: { yaw: 180, zoom: 1, lookY: 1.25, height: 0.4 } },
  { id: 'above', label: '🦅 From above', shot: { yaw: 15, zoom: 1, lookY: 1.1, height: 3.5 } },
  { id: 'below', label: '🐜 From low down', shot: { yaw: -15, zoom: 1.1, lookY: 1.35, height: -1 } },
];
const MY_VIEW = 'view';

export type StudioExtrasDeps = {
  addTab: (tab: LibraryTab) => { setItems: (items: readonly LibraryItem[]) => void; refresh: () => void };
  timeline: {
    addShot: (t?: number, shot?: Shot, reach?: number) => void;
    addDancers: (count: number, t: number, reach: number) => void;
    addMusic: () => void;
  };
  /** Null without an intro editor: shots belong to intros. */
  previewShot: ((shot: Shot) => void) | null;
  music: {
    isPlaying: () => boolean;
    play: () => unknown;
    stop: () => void;
    subscribe: (listener: () => void) => () => void;
    groove: () => string;
    setGroove: (id: string) => void;
  };
  tryDancers: (count: number) => void;
};

export function createStudioExtras(deps: StudioExtrasDeps) {
  const { timeline, music } = deps;
  const shotOf = (id: string) => SHOTS.find((s) => s.id === id)?.shot;

  if (deps.previewShot) {
    const { previewShot } = deps;
    deps
      .addTab({
        id: 'camera',
        title: 'Camera',
        kind: 'shot',
        hint: 'Click a shot to look through it. Drag it to the moment the camera should get there.',
        onClick: (id) => {
          const shot = shotOf(id);
          if (shot) previewShot(shot);
        },
        onAdd: (id) => timeline.addShot(undefined, shotOf(id)),
      })
      .setItems([{ id: MY_VIEW, label: '🎥 The view I have now', still: true }, ...SHOTS]);
  }

  const songs = deps.addTab({
    id: 'music',
    title: 'Music',
    kind: 'music',
    hint: 'Click to listen. Drag one onto the timeline to play it along with the dance.',
    onClick: (id) => {
      if (music.isPlaying() && music.groove() === id) return music.stop();
      music.setGroove(id);
      if (!music.isPlaying()) music.play();
    },
    onAdd: (id) => {
      music.setGroove(id);
      timeline.addMusic();
    },
    isPlaying: (id) => music.isPlaying() && music.groove() === id,
  });
  songs.setItems(GROOVES.map((g) => ({ id: g.id, label: `🎵 ${g.label}` })));
  music.subscribe(songs.refresh);

  deps
    .addTab({
      id: 'dancers',
      title: 'Dancers',
      kind: 'dancers',
      hint: 'Friends who copy the moves. Drag them to the moment they should appear.',
      onClick: (id) => deps.tryDancers(Number(id)),
      onAdd: (id) => timeline.addDancers(Number(id), 0, 0),
    })
    .setItems([
      { id: '1', label: '💃 One backup dancer' },
      { id: '2', label: '👯 Two backup dancers' },
    ]);

  return {
    /** Something from these tabs was dropped on the timeline at `t`. */
    drop(kind: 'shot' | 'music' | 'dancers', id: string, t: number, reach: number): void {
      if (kind === 'shot') timeline.addShot(t, shotOf(id), reach);
      else if (kind === 'dancers') timeline.addDancers(Number(id), t, reach);
      else {
        music.setGroove(id);
        timeline.addMusic();
      }
    },
  };
}
