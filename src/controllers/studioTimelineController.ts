/**
 * The studio's timeline: a playhead over the routine, with its steps, camera shots and backup
 * dancers on one ruler, and undo for all of them. It owns no intro data. Steps live in the Routine
 * section, shots and casting in the intro editor (dev server only) and the group in the Dancers
 * section; edits made there show up here and can be undone here too. ui/studioTimeline.ts draws it.
 */
import { createSubscribable, type Unsubscribe } from '../lib/subscribable';
import { createUndoHistory } from '../lib/undoHistory';
import { nearestBeatLength } from '../lib/beatClock';
import { MAX_STEP_SEC, MIN_STEP_SEC, removeStep, setStepDuration, stepStart, totalDuration, type RoutineStep } from '../animation/studioRoutine';
import { mixSteps, moveStepTo, snapTime, splitStep, splittableStep, stepEdges } from '../animation/studioTimeline';
import { MIN_DANCER_STAY_SEC, WHOLE_DANCE, type GroupDanceSettings } from '../domain/groupDance';
import type { StudioFocus } from '../lib/studioSections';
import type { Shot } from '../animation/introCamera';
import { keepMovesWhole, MAX_SLOW_SEC, MIN_SLOW_SEC, placeForSlow } from '../animation/slowMotion';
import type { IntroCameraKey, IntroScenery, SlowMoment } from '../domain/dailyIntro';
import type { RoutinePlayOptions } from './studioController';

export type StudioTimelineDeps = {
  studio: {
    getSnapshot: () => { routineTime: number | null; routineHeld: boolean };
    subscribe: (listener: () => void) => Unsubscribe;
    playRoutine: (steps: readonly RoutineStep[], startAtMs: null, options: RoutinePlayOptions) => boolean;
    holdRoutine: (steps: readonly RoutineStep[], t: number, camera?: RoutinePlayOptions['camera'], slow?: readonly SlowMoment[]) => boolean;
    stopRoutine: () => void;
    clipLength: (name: string) => number;
  };
  routine: {
    get: () => readonly RoutineStep[];
    set: (steps: readonly RoutineStep[], select?: number | null) => void;
    selected: () => number | null;
    pick: (index: number) => void;
    subscribe: (listener: () => void) => Unsubscribe;
    onSelect: (listener: () => void) => Unsubscribe;
    deselect: () => void;
  };
  dancers: {
    get: () => GroupDanceSettings;
    set: (patch: Partial<GroupDanceSettings>) => void;
    subscribe: (listener: () => void) => Unsubscribe;
  };
  /** The intro editor, where there is one. */
  intros: {
    getSnapshot: () => { camera: readonly IntroCameraKey[]; slow: readonly SlowMoment[]; cast: readonly (string | null)[]; busy: unknown; stageSerial: number };
    subscribe: (listener: () => void) => Unsubscribe;
    playbackCamera: () => RoutinePlayOptions['camera'];
    lookAtShot: (index: number) => void;
    addShot: (at: number, shot?: Shot) => void;
    setShotFromView: (index: number) => void;
    setSlow: (slow: readonly SlowMoment[]) => void;
    setShotsAndCast: (next: { camera: readonly IntroCameraKey[]; cast: readonly (string | null)[] }) => void;
  } | null;
  /** The studio's music; on the timeline it plays along with the dance. */
  music: {
    isOn: () => boolean;
    setOn: (on: boolean) => void;
    start: () => void;
    stop: () => void;
    subscribe: (listener: () => void) => Unsubscribe;
  };
  /** The music and backdrop, for undo. */
  scenery: { get: () => IntroScenery; set: (scenery: IntroScenery) => void; subscribe: (listener: () => void) => Unsubscribe };
  /** Tempo step lengths follow, or null while Snap to beat is off. */
  snapBpm: () => number | null;
};

export type StudioTimelineSnapshot = {
  steps: readonly RoutineStep[];
  selectedStep: number | null;
  /** Null where there is no intro editor. */
  shots: readonly IntroCameraKey[] | null;
  selectedShot: number | null;
  /** Parts where the dance runs slower; null where there is no intro editor. */
  slow: readonly SlowMoment[] | null;
  selectedSlow: number | null;
  /** What the right panel is about. */
  focus: StudioFocus | null;
  music: boolean;
  dancers: GroupDanceSettings;
  cast: readonly (string | null)[];
  time: number;
  total: number;
  playing: boolean;
  /** The stage stands still at `time`. */
  held: boolean;
  canSplit: boolean;
  canUndo: boolean;
  canRedo: boolean;
};

type Edited = { steps: readonly RoutineStep[]; camera: readonly IntroCameraKey[]; slow: readonly SlowMoment[]; dancers: GroupDanceSettings; cast: readonly (string | null)[]; scenery: IntroScenery };

/** One recorded frame. */
export const FRAME_SEC = 1 / 16;
/** Changes to the music or backdrop this close together, as from a slider, are one edit. */
const SLIDE_MS = 800;
const AT_END_SEC = 0.02;
const NO_SHOTS: readonly IntroCameraKey[] = [];
const NO_SLOW: readonly SlowMoment[] = [];
/** How slow a new slow moment is. */
const SLOW_SPEED = 0.35;
/** Lead-in when a slow moment is played on its own. */
const WATCH_BEFORE_SEC = 0.7;
const NO_CAST: readonly null[] = [];

export function createStudioTimelineController(deps: StudioTimelineDeps) {
  const { studio, routine, dancers, intros, music, scenery } = deps;
  const slice = createSubscribable();
  let time = 0;
  let selectedShot: number | null = null;
  /** The slow moment that is chosen while `track` is 'slow'. */
  let slowIndex = 0;
  /** A whole track that is chosen, rather than something on one. */
  let track: Exclude<StudioFocus, 'move'> | null = null;
  /** The music was started by playing the dance, so it ends with it. */
  let musicPlays = false;
  /** Set while undo puts things back, so that doesn't count as an edit. */
  let restoring = false;
  /** Set during a drag, which counts as one edit. */
  let gesture: { steps: readonly RoutineStep[]; camera: readonly IntroCameraKey[]; slow: readonly SlowMoment[]; shot: number | null } | null = null;
  let wasBusy = false;
  /** When the last edit was made, if it was to the music or backdrop. */
  let sceneryAt = -Infinity;
  let stageSerial = intros?.getSnapshot().stageSerial ?? 0;

  const slowNow = () => intros?.getSnapshot().slow ?? NO_SLOW;
  const holdAt = (t: number, camera: RoutinePlayOptions['camera'] = null) => studio.holdRoutine(routine.get(), t, camera, slowNow());

  function read(): Edited {
    const s = intros?.getSnapshot();
    return { steps: routine.get(), camera: s?.camera ?? NO_SHOTS, slow: slowNow(), dancers: dancers.get(), cast: s?.cast ?? NO_CAST, scenery: scenery.get() };
  }
  const history = createUndoHistory<Edited>(read());
  const same = (a: Edited, b: Edited) => JSON.stringify(a) === JSON.stringify(b);
  const total = () => totalDuration(routine.get());
  const held = () => studio.getSnapshot().routineHeld;
  const playing = () => studio.getSnapshot().routineTime !== null && !held();

  /** Keep standing at the playhead after the routine changed under it. */
  function holdAgain(): void {
    if (!held()) return;
    time = Math.min(time, total());
    if (!holdAt(time)) studio.stopRoutine();
  }

  function commit(): void {
    const now = read();
    const was = history.present();
    if (same(now, was)) return;
    const onlyScenery = same({ ...now, scenery: was.scenery }, was);
    const at = performance.now();
    if (onlyScenery && at - sceneryAt < SLIDE_MS) history.replace(now);
    else history.push(now);
    sceneryAt = onlyScenery ? at : -Infinity;
  }

  function onEdit(): void {
    if (restoring) return;
    const s = intros?.getSnapshot();
    if (s?.busy) {
      wasBusy = true;
      return slice.notify();
    }
    if (s && s.stageSerial !== stageSerial) {
      // Another intro is on stage: start over with it.
      stageSerial = s.stageSerial;
      wasBusy = false;
      selectedShot = track = null;
      time = 0;
      history.reset(read());
      if (held()) scrub(0);
    } else if (wasBusy) {
      wasBusy = false;
      history.replace(read());
    } else if (!gesture) commit();
    if (selectedShot !== null && selectedShot >= (s?.camera.length ?? 0)) selectedShot = null;
    if (track === 'dancers' && dancers.get().count === 0) track = null;
    if (track === 'slow' && !slowNow()[slowIndex]) track = null;
    slice.notify();
  }
  routine.subscribe(() => {
    holdAgain();
    onEdit();
  });
  dancers.subscribe(onEdit);
  scenery.subscribe(onEdit);
  intros?.subscribe(onEdit);
  routine.onSelect(() => {
    if (routine.selected() !== null) selectedShot = track = null;
    slice.notify();
  });
  music.subscribe(() => {
    if (!music.isOn()) {
      stopMusic();
      if (track === 'music') track = null;
    }
    slice.notify();
  });
  function stopMusic(): void {
    if (!musicPlays) return;
    musicPlays = false;
    music.stop();
  }
  studio.subscribe(() => {
    time = studio.getSnapshot().routineTime ?? time;
    if (!playing()) stopMusic();
    slice.notify();
  });

  /** Move the playhead and show that moment, camera included. */
  function scrub(t: number): void {
    time = Math.min(Math.max(0, Number.isFinite(t) ? t : 0), total());
    holdAt(time, intros?.playbackCamera());
    slice.notify();
  }

  function restore(to: Edited | null): void {
    if (!to || gesture) return;
    restoring = true;
    try {
      scenery.set(to.scenery); // first: with Snap to beat on, a new tempo stretches the steps
      dancers.set({ ...WHOLE_DANCE, ...to.dancers });
      intros?.setSlow(to.slow);
      routine.set(to.steps, routine.selected());
      intros?.setShotsAndCast({ camera: to.camera, cast: to.cast });
    } finally {
      restoring = false;
    }
    selectedShot = null;
    if (track === 'slow' && !slowNow()[slowIndex]) track = null;
    sceneryAt = -Infinity;
    history.replace(read());
    slice.notify();
  }

  function selectShot(index: number): void {
    const shot = intros?.getSnapshot().camera[index];
    if (!shot) return;
    selectedShot = index;
    track = null;
    if (shot.t <= total()) scrub(shot.t);
    intros?.lookAtShot(index); // also when camera shots aren't being played
    slice.notify();
  }

  function beginGesture(shot: number | null = null): void {
    gesture = { steps: routine.get(), camera: intros?.getSnapshot().camera ?? NO_SHOTS, slow: slowNow(), shot };
    if (shot !== null) selectedShot = shot;
    if (playing()) holdAt(time);
  }
  function endGesture(): void {
    if (!gesture) return;
    gesture = null;
    commit();
    slice.notify();
  }

  /** Change the slow moments within a gesture; moves grow or shrink with them, so they still finish. */
  function applySlow(slow: readonly SlowMoment[]): void {
    if (!gesture || !intros) return;
    intros.setSlow(slow);
    routine.set(keepMovesWhole(gesture.steps, gesture.slow, slow), routine.selected());
  }
  function changeSlow(slow: readonly SlowMoment[]): void {
    beginGesture();
    applySlow(slow);
    endGesture();
  }
  /** One slow moment with other times, kept clear of the ones beside it. */
  function fitSlow(slow: readonly SlowMoment[], index: number, next: SlowMoment, edge: 'start' | 'end' | 'both'): SlowMoment {
    const before = slow[index - 1];
    const from = before ? before.at + before.length : 0;
    const to = slow[index + 1]?.at ?? Infinity;
    const end = next.at + next.length;
    const r = (v: number) => Math.round(v * 1000) / 1000;
    if (edge === 'start') {
      const at = Math.min(Math.max(from, next.at, end - MAX_SLOW_SEC), end - MIN_SLOW_SEC);
      return { ...next, at: r(at), length: r(end - at) };
    }
    const length = Math.min(Math.max(MIN_SLOW_SEC, next.length), MAX_SLOW_SEC, to - from);
    const room = edge === 'end' ? Math.min(length, to - next.at) : length;
    const last = Math.min(to - room, Math.max(0, total() - MIN_SLOW_SEC));
    return { ...next, at: r(Math.max(from, Math.min(next.at, last))), length: r(room) };
  }
  function selectSlow(index: number): void {
    if (!slowNow()[index]) return;
    selectedShot = null;
    track = 'slow';
    slowIndex = index;
    slice.notify();
  }

  return {
    subscribe: (listener: () => void): Unsubscribe => slice.subscribe(listener),
    getSnapshot(): StudioTimelineSnapshot {
      const s = intros?.getSnapshot();
      const steps = routine.get();
      return {
        steps,
        selectedStep: routine.selected(),
        shots: s?.camera ?? null,
        selectedShot,
        slow: s?.slow ?? null,
        selectedSlow: track === 'slow' && selectedShot === null ? slowIndex : null,
        focus: selectedShot !== null ? 'camera' : (track ?? (routine.selected() !== null ? 'move' : null)),
        music: music.isOn(),
        dancers: dancers.get(),
        cast: s?.cast ?? NO_CAST,
        time: Math.min(time, total()),
        total: total(),
        playing: playing(),
        held: held(),
        canSplit: splittableStep(steps, time) !== null,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      };
    },
    scrub,
    /** Play on from the playhead, or stand still where it is now. */
    togglePlay(): void {
      if (playing()) {
        holdAt(time, intros?.playbackCamera());
        return;
      }
      const from = time >= total() - AT_END_SEC ? 0 : time;
      studio.playRoutine(routine.get(), null, { from, camera: intros?.playbackCamera(), slow: slowNow(), thenHold: true });
      if (music.isOn() && playing()) {
        musicPlays = true;
        music.start();
      }
    },
    nudge: (frames: number): void => scrub((Math.round(time / FRAME_SEC) + frames) * FRAME_SEC),

    selectStep(index: number): void {
      if (!routine.get()[index]) return;
      const standing = held() || playing();
      const at = time;
      selectedShot = track = null;
      routine.pick(index); // loads it into the sliders, which takes the stage
      if (standing) holdAt((time = at));
      slice.notify();
    },
    selectShot,
    selectTrack(next: Exclude<StudioFocus, 'move'>): void {
      if (next === 'slow') return selectSlow(0);
      selectedShot = null;
      track = next;
      slice.notify();
    },
    /** Choose nothing. */
    clearSelection(): void {
      selectedShot = track = null;
      routine.deselect();
      slice.notify();
    },

    /** Everything until `endGesture` is one edit. */
    beginGesture,
    endGesture,
    /** Drag a step's end to `t`; the steps after it move along. `reach` is how close things snap, in seconds. */
    trimStep(index: number, t: number, reach: number): void {
      const steps = routine.get();
      if (!steps[index]) return;
      const start = stepStart(steps, index);
      const bpm = deps.snapBpm();
      const shots = (intros?.getSnapshot().camera ?? NO_SHOTS).map((k) => k.t);
      const length = bpm ? nearestBeatLength(t - start, bpm, MIN_STEP_SEC, MAX_STEP_SEC) : snapTime(t, shots, reach) - start;
      if (Math.abs(length - steps[index]!.duration) > 1e-6) routine.set(setStepDuration(steps, index, length), routine.selected());
    },
    moveStep(from: number, to: number): void {
      const next = moveStepTo(routine.get(), from, to);
      if (next !== routine.get()) routine.set(next, to);
    },
    /** Drop one step on another: both play at once. */
    mixStep(from: number, into: number): void {
      const next = mixSteps(routine.get(), from, into);
      if (next === routine.get()) return;
      routine.set(next);
      routine.pick(from < into ? into - 1 : into);
    },
    /** Drag the shot the gesture began on to `t`. */
    moveShot(t: number, reach: number): void {
      const moved = gesture?.shot != null ? gesture.camera[gesture.shot] : undefined;
      if (!gesture || !moved || !intros) return;
      const at = snapTime(Math.min(Math.max(0, t), total()), stepEdges(routine.get()), reach);
      const next = { ...moved, t: at };
      const camera = gesture.camera.map((k) => (k === moved ? next : k)).sort((a, b) => a.t - b.t);
      selectedShot = camera.indexOf(next);
      intros.setShotsAndCast({ camera, cast: intros.getSnapshot().cast });
    },
    /** Drag when the backup dancers come on or leave; at the very ends they are there from the start or to the end. */
    setDancerTime(edge: 'enterSec' | 'leaveSec', t: number, reach: number): void {
      const { enterSec = 0, leaveSec = total() } = dancers.get();
      const at = snapTime(Math.min(Math.max(0, t), total()), stepEdges(routine.get()), reach);
      if (edge === 'enterSec') dancers.set({ enterSec: Math.max(0, Math.min(at, leaveSec - MIN_DANCER_STAY_SEC)) || undefined });
      else dancers.set({ leaveSec: at >= total() ? undefined : Math.max(at, enterSec + MIN_DANCER_STAY_SEC) });
    },

    split(): void {
      const index = splittableStep(routine.get(), time);
      if (index !== null) routine.set(splitStep(routine.get(), time, studio.clipLength, slowNow()), index + 1);
    },
    /** Add a shot, or the view as one, at a time or at the playhead. */
    addShot(t: number = time, shot?: Shot, reach = 0): void {
      if (!intros) return;
      const at = reach > 0 ? snapTime(Math.min(Math.max(0, t), total()), stepEdges(routine.get()), reach) : Math.round(Math.min(t, total()) * 1000) / 1000;
      intros.addShot(at, shot);
      selectShot(intros.getSnapshot().camera.findIndex((k) => k.t === at));
    },
    /** Move the selected shot to an exact time. */
    setShotTime(t: number): void {
      if (selectedShot === null || !Number.isFinite(t)) return slice.notify();
      beginGesture(selectedShot);
      this.moveShot(t, 0);
      endGesture();
    },
    /** How the camera gets to the selected shot, and whether it stops there. */
    setShotFeel(feel: Pick<IntroCameraKey, 'ease' | 'through'>): void {
      if (selectedShot === null || !intros) return;
      const { camera, cast } = intros.getSnapshot();
      intros.setShotsAndCast({ camera: camera.map((k, i) => (i === selectedShot ? { ...k, ...feel } : k)), cast });
    },
    /** Play from the shot before the selected one, to see how the camera gets there. */
    playToShot(): void {
      const before = selectedShot === null ? undefined : intros?.getSnapshot().camera[selectedShot - 1];
      if (!before) return;
      scrub(before.t);
      this.togglePlay();
    },
    selectSlow,
    /** Slow the dance down around the playhead, or choose the slow moment that is there. */
    addSlow(): void {
      if (!intros) return;
      const slow = slowNow();
      const there = slow.findIndex((m) => time >= m.at && time < m.at + m.length);
      if (there >= 0) return selectSlow(there);
      const moment = placeForSlow(slow, time, total(), SLOW_SPEED);
      if (!moment) return;
      const next = [...slow, moment].sort((a, b) => a.at - b.at);
      changeSlow(next);
      selectSlow(next.indexOf(moment));
    },
    /** Drag a slow moment, or one end of it, to `t`, in a gesture. */
    dragSlow(index: number, edge: 'start' | 'end' | 'both', t: number, reach: number): void {
      const was = gesture?.slow[index];
      if (!gesture || !was) return;
      const at = Math.max(0, snapTime(t, gesture.camera.map((k) => k.t), reach));
      const end = was.at + was.length;
      const next = edge === 'end' ? { ...was, length: at - was.at } : { ...was, at, length: edge === 'start' ? end - at : was.length };
      const fitted = fitSlow(gesture.slow, index, next, edge);
      applySlow(gesture.slow.map((m, i) => (i === index ? fitted : m)));
    },
    /** Change the chosen slow moment. */
    setSlow(patch: Partial<SlowMoment>): void {
      const slow = slowNow();
      const was = track === 'slow' ? slow[slowIndex] : undefined;
      if (!was) return;
      const next = fitSlow(slow, slowIndex, { ...was, ...patch }, patch.at === undefined ? 'end' : 'both');
      changeSlow(slow.map((m, i) => (i === slowIndex ? next : m)));
    },
    playSlow(): void {
      const moment = track === 'slow' ? slowNow()[slowIndex] : undefined;
      if (!moment) return;
      scrub(moment.at - WATCH_BEFORE_SEC);
      this.togglePlay();
    },
    /** Bring backup dancers on at `t`. */
    addDancers(count: number, t: number, reach: number): void {
      const at = snapTime(Math.max(0, t), stepEdges(routine.get()), reach);
      dancers.set({ count, enterSec: at > 0 && at < total() - MIN_DANCER_STAY_SEC ? at : undefined, leaveSec: undefined });
      this.selectTrack('dancers');
    },
    addMusic(): void {
      music.setOn(true);
      this.selectTrack('music');
    },
    reframeShot(): void {
      if (selectedShot !== null) intros?.setShotFromView(selectedShot);
    },
    /** Remove what is selected. The backdrop and the camera track always stay. */
    removeSelected(): void {
      const step = routine.selected();
      if (selectedShot !== null && intros) {
        const { camera, cast } = intros.getSnapshot();
        const without = camera.filter((_, i) => i !== selectedShot);
        selectedShot = null;
        intros.setShotsAndCast({ camera: without, cast });
      } else if (track) {
        if (track === 'dancers') dancers.set({ count: 0 });
        else if (track === 'music') music.setOn(false);
        else if (track === 'slow') changeSlow(slowNow().filter((_, i) => i !== slowIndex));
        else return;
        track = null;
        slice.notify();
      } else if (step !== null) routine.set(removeStep(routine.get(), step));
    },
    undo: (): void => restore(gesture ? null : history.undo()),
    redo: (): void => restore(gesture ? null : history.redo()),
  };
}

export type StudioTimelineController = ReturnType<typeof createStudioTimelineController>;
