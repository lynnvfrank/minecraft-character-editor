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
import { moveStepTo, snapTime, splitStep, splittableStep, stepEdges } from '../animation/studioTimeline';
import { DANCE_OFFSETS_SEC, type GroupDanceSettings } from '../domain/groupDance';
import type { IntroCameraKey } from '../domain/dailyIntro';
import type { RoutinePlayOptions } from './studioController';

export type StudioTimelineDeps = {
  studio: {
    getSnapshot: () => { routineTime: number | null; routineHeld: boolean };
    subscribe: (listener: () => void) => Unsubscribe;
    playRoutine: (steps: readonly RoutineStep[], startAtMs: null, options: RoutinePlayOptions) => boolean;
    holdRoutine: (steps: readonly RoutineStep[], t: number, camera?: RoutinePlayOptions['camera']) => boolean;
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
  };
  dancers: {
    get: () => GroupDanceSettings;
    set: (patch: Partial<GroupDanceSettings>) => void;
    subscribe: (listener: () => void) => Unsubscribe;
  };
  /** The intro editor, where there is one. */
  intros: {
    getSnapshot: () => { camera: readonly IntroCameraKey[]; cast: readonly (string | null)[]; busy: unknown; stageSerial: number };
    subscribe: (listener: () => void) => Unsubscribe;
    playbackCamera: () => RoutinePlayOptions['camera'];
    lookAtShot: (index: number) => void;
    addShot: (at: number) => void;
    setShotFromView: (index: number) => void;
    setShotsAndCast: (next: { camera: readonly IntroCameraKey[]; cast: readonly (string | null)[] }) => void;
  } | null;
  /** Tempo step lengths follow, or null while Snap to beat is off. */
  snapBpm: () => number | null;
};

export type StudioTimelineSnapshot = {
  steps: readonly RoutineStep[];
  selectedStep: number | null;
  /** Null where there is no intro editor. */
  shots: readonly IntroCameraKey[] | null;
  selectedShot: number | null;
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

type Edited = { steps: readonly RoutineStep[]; camera: readonly IntroCameraKey[]; dancers: GroupDanceSettings; cast: readonly (string | null)[] };

/** One recorded frame. */
export const FRAME_SEC = 1 / 16;
const AT_END_SEC = 0.02;
const NO_SHOTS: readonly IntroCameraKey[] = [];
const NO_CAST: readonly null[] = [];

export function createStudioTimelineController(deps: StudioTimelineDeps) {
  const { studio, routine, dancers, intros } = deps;
  const slice = createSubscribable();
  let time = 0;
  let selectedShot: number | null = null;
  /** Set while undo puts things back, so that doesn't count as an edit. */
  let restoring = false;
  /** Set during a drag, which counts as one edit. */
  let gesture: { steps: readonly RoutineStep[]; camera: readonly IntroCameraKey[]; shot: number | null } | null = null;
  let wasBusy = false;
  let stageSerial = intros?.getSnapshot().stageSerial ?? 0;

  function read(): Edited {
    const s = intros?.getSnapshot();
    return { steps: routine.get(), camera: s?.camera ?? NO_SHOTS, dancers: dancers.get(), cast: s?.cast ?? NO_CAST };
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
    if (!studio.holdRoutine(routine.get(), time)) studio.stopRoutine();
  }

  function commit(): void {
    const now = read();
    if (!same(now, history.present())) history.push(now);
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
      selectedShot = null;
      time = 0;
      history.reset(read());
      if (held()) scrub(0);
    } else if (wasBusy) {
      wasBusy = false;
      history.replace(read());
    } else if (!gesture) commit();
    if (selectedShot !== null && selectedShot >= (s?.camera.length ?? 0)) selectedShot = null;
    slice.notify();
  }
  routine.subscribe(() => {
    holdAgain();
    onEdit();
  });
  dancers.subscribe(onEdit);
  intros?.subscribe(onEdit);
  routine.onSelect(() => {
    if (routine.selected() !== null) selectedShot = null;
    slice.notify();
  });
  studio.subscribe(() => {
    time = studio.getSnapshot().routineTime ?? time;
    slice.notify();
  });

  /** Move the playhead and show that moment, camera included. */
  function scrub(t: number): void {
    time = Math.min(Math.max(0, Number.isFinite(t) ? t : 0), total());
    studio.holdRoutine(routine.get(), time, intros?.playbackCamera());
    slice.notify();
  }

  function restore(to: Edited | null): void {
    if (!to || gesture) return;
    restoring = true;
    try {
      dancers.set(to.dancers);
      routine.set(to.steps, routine.selected());
      intros?.setShotsAndCast({ camera: to.camera, cast: to.cast });
    } finally {
      restoring = false;
    }
    selectedShot = null;
    history.replace(read());
    slice.notify();
  }

  function selectShot(index: number): void {
    const shot = intros?.getSnapshot().camera[index];
    if (!shot) return;
    selectedShot = index;
    if (shot.t <= total()) scrub(shot.t);
    intros?.lookAtShot(index); // also when camera shots aren't being played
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
        studio.holdRoutine(routine.get(), time, intros?.playbackCamera());
        return;
      }
      const from = time >= total() - AT_END_SEC ? 0 : time;
      studio.playRoutine(routine.get(), null, { from, camera: intros?.playbackCamera(), thenHold: true });
    },
    nudge: (frames: number): void => scrub((Math.round(time / FRAME_SEC) + frames) * FRAME_SEC),

    selectStep(index: number): void {
      if (!routine.get()[index]) return;
      const standing = held() || playing();
      const at = time;
      selectedShot = null;
      routine.pick(index); // loads it into the sliders, which takes the stage
      if (standing) studio.holdRoutine(routine.get(), (time = at));
      slice.notify();
    },
    selectShot,

    /** Everything until `endGesture` is one edit. */
    beginGesture(shot: number | null = null): void {
      gesture = { steps: routine.get(), camera: intros?.getSnapshot().camera ?? NO_SHOTS, shot };
      if (shot !== null) selectedShot = shot;
      if (playing()) studio.holdRoutine(routine.get(), time);
    },
    endGesture(): void {
      if (!gesture) return;
      gesture = null;
      commit();
      slice.notify();
    },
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
    /** How far behind the lead the backup dancers are; the nearest delay they can have. */
    setDelay(sec: number): void {
      const offsetSec = [...DANCE_OFFSETS_SEC].sort((a, b) => Math.abs(a - sec) - Math.abs(b - sec))[0]!;
      if (offsetSec !== dancers.get().offsetSec) dancers.set({ offsetSec });
    },

    split(): void {
      const index = splittableStep(routine.get(), time);
      if (index !== null) routine.set(splitStep(routine.get(), time, studio.clipLength), index + 1);
    },
    /** Add the view as a shot at the playhead. */
    addShot(): void {
      if (!intros || total() <= 0) return;
      const at = Math.round(time * 1000) / 1000;
      intros.addShot(at);
      selectedShot = intros.getSnapshot().camera.findIndex((k) => k.t === at);
      slice.notify();
    },
    reframeShot(): void {
      if (selectedShot !== null) intros?.setShotFromView(selectedShot);
    },
    /** Remove the selected shot, or otherwise the selected step. */
    removeSelected(): void {
      const step = routine.selected();
      if (selectedShot !== null && intros) {
        const { camera, cast } = intros.getSnapshot();
        const without = camera.filter((_, i) => i !== selectedShot);
        selectedShot = null;
        intros.setShotsAndCast({ camera: without, cast });
      } else if (step !== null) routine.set(removeStep(routine.get(), step));
    },
    undo: (): void => restore(gesture ? null : history.undo()),
    redo: (): void => restore(gesture ? null : history.redo()),
  };
}

export type StudioTimelineController = ReturnType<typeof createStudioTimelineController>;
