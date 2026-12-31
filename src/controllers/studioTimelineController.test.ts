import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSubscribable } from '../lib/subscribable';
import type { RoutineStep } from '../animation/studioRoutine';
import type { IntroCameraKey } from '../domain/dailyIntro';
import type { GroupDanceSettings } from '../domain/groupDance';
import { createStudioTimelineController } from './studioTimelineController';

const step = (name: string, duration: number): RoutineStep => ({ type: 'blend', layers: [{ name, weight: 1 }], duration });

function setup(opts: { bpm?: number } = {}) {
  const routineSlice = createSubscribable();
  const selectSlice = createSubscribable();
  const studioSlice = createSubscribable();
  const dancerSlice = createSubscribable();
  const introSlice = createSubscribable();
  let steps: readonly RoutineStep[] = [step('a', 1), step('b', 2), step('c', 1)];
  let selected: number | null = null;
  let stage: { routineTime: number | null; routineHeld: boolean } = { routineTime: null, routineHeld: false };
  let dancers: GroupDanceSettings = { count: 1, formation: 'line', offsetSec: 0 };
  const intro = { camera: [{ t: 0 }, { t: 2 }] as readonly IntroCameraKey[], cast: [null] as readonly (string | null)[], busy: null as string | null, stageSerial: 0 };
  const cameras: boolean[] = [];
  const setStage = (time: number | null, held: boolean) => {
    stage = { routineTime: time, routineHeld: held };
    studioSlice.notify();
  };
  const timeline = createStudioTimelineController({
    studio: {
      getSnapshot: () => stage,
      subscribe: studioSlice.subscribe,
      playRoutine: (_s, _at, o) => (setStage(o.from ?? 0, false), true),
      holdRoutine: (_s, t, camera) => (cameras.push(!!camera), setStage(t, true), true),
      stopRoutine: () => setStage(null, false),
      clipLength: () => 1,
    },
    routine: {
      get: () => steps,
      set: (next, select = null) => {
        steps = next;
        selected = select;
        routineSlice.notify();
      },
      selected: () => selected,
      pick: (i) => {
        setStage(null, false);
        selected = i;
        selectSlice.notify();
      },
      subscribe: routineSlice.subscribe,
      onSelect: selectSlice.subscribe,
    },
    dancers: { get: () => dancers, set: (p) => ((dancers = { ...dancers, ...p }), dancerSlice.notify()), subscribe: dancerSlice.subscribe },
    intros: {
      getSnapshot: () => intro,
      subscribe: introSlice.subscribe,
      playbackCamera: () => ({ keys: intro.camera, center: { side: 0, forward: 0 } }),
      lookAtShot: () => {},
      addShot: (t) => ((intro.camera = [...intro.camera, { t }].sort((a, b) => a.t - b.t)), introSlice.notify()),
      setShotFromView: () => {},
      setShotsAndCast: (next) => (Object.assign(intro, next), introSlice.notify()),
    },
    snapBpm: () => opts.bpm ?? null,
  });
  const durations = () => steps.map((s) => s.duration);
  return { timeline, intro, introSlice, durations, cameras, setStage, setSteps: (s: RoutineStep[]) => ((steps = s), routineSlice.notify()), dancers: () => dancers };
}

test('playing starts at the playhead, pausing stays put, and the end starts over', () => {
  const { timeline, setStage } = setup();
  timeline.scrub(1.5);
  timeline.togglePlay();
  assert.deepEqual([timeline.getSnapshot().playing, timeline.getSnapshot().time], [true, 1.5]);
  setStage(2.25, false);
  timeline.togglePlay();
  assert.deepEqual([timeline.getSnapshot().held, timeline.getSnapshot().time], [true, 2.25]);
  timeline.scrub(99);
  assert.equal(timeline.getSnapshot().time, 4);
  timeline.togglePlay();
  assert.equal(timeline.getSnapshot().time, 0);
});

test('a whole drag is one undo', () => {
  const { timeline, durations } = setup();
  timeline.beginGesture();
  for (const t of [3.2, 3.4, 3.6]) timeline.trimStep(1, t, 0);
  timeline.endGesture();
  assert.deepEqual(durations(), [1, 2.6, 1]);
  timeline.undo();
  assert.deepEqual(durations(), [1, 2, 1]);
  assert.equal(timeline.getSnapshot().canUndo, false);
  timeline.redo();
  assert.deepEqual(durations(), [1, 2.6, 1]);
});

test('edits made elsewhere can be undone here too, and keep the view', () => {
  const { timeline, setSteps, durations, cameras } = setup();
  timeline.scrub(3.5);
  cameras.length = 0;
  setSteps([step('a', 1)]);
  assert.equal(timeline.getSnapshot().time, 1, 'the playhead stays inside the routine');
  assert.deepEqual(cameras, [false], 'the camera is left alone');
  timeline.undo();
  assert.deepEqual(durations(), [1, 2, 1]);
});

test('shots can be dragged past each other and snap to steps', () => {
  const { timeline, intro } = setup();
  timeline.beginGesture(0);
  timeline.moveShot(2.5, 0);
  assert.equal(timeline.getSnapshot().selectedShot, 1);
  timeline.moveShot(2.96, 0.1);
  timeline.endGesture();
  assert.deepEqual(intro.camera.map((k) => k.t), [2, 3]);
  timeline.removeSelected();
  assert.deepEqual(intro.camera.map((k) => k.t), [2]);
  timeline.undo();
  timeline.undo();
  assert.deepEqual(intro.camera.map((k) => k.t), [0, 2]);
});

test('split selects the second half; remove takes it out', () => {
  const { timeline, durations } = setup();
  timeline.scrub(2);
  timeline.split();
  assert.deepEqual(durations(), [1, 1, 1, 1]);
  assert.equal(timeline.getSnapshot().selectedStep, 2);
  timeline.removeSelected();
  assert.deepEqual(durations(), [1, 1, 1]);
});

test('selecting a step keeps the stage where it stands', () => {
  const { timeline } = setup();
  timeline.scrub(1.5);
  timeline.selectStep(0);
  assert.deepEqual([timeline.getSnapshot().held, timeline.getSnapshot().time, timeline.getSnapshot().selectedStep], [true, 1.5, 0]);
});

test('with Snap to beat, lengths stay on the beat', () => {
  const { timeline, durations } = setup({ bpm: 120 });
  timeline.beginGesture();
  timeline.trimStep(0, 1.4, 0);
  timeline.endGesture();
  assert.equal(durations()[0]! % 0.5, 0);
});

test('delays are ones the dancers can have', () => {
  const { timeline, dancers } = setup();
  timeline.setDelay(0.31);
  assert.equal(dancers().offsetSec, 0.25);
  timeline.setDelay(-2);
  assert.equal(dancers().offsetSec, 0);
});

test('opening another intro starts over, and saving is not an edit', () => {
  const { timeline, intro, introSlice, setSteps } = setup();
  timeline.scrub(2);
  timeline.split();
  intro.busy = 'loading';
  intro.stageSerial++;
  setSteps([step('z', 3)]);
  intro.busy = null;
  introSlice.notify();
  assert.deepEqual([timeline.getSnapshot().canUndo, timeline.getSnapshot().time], [false, 0]);
  intro.busy = 'saving';
  introSlice.notify();
  intro.cast = ['/wardrobe/skins/x.png'];
  intro.busy = null;
  introSlice.notify();
  assert.equal(timeline.getSnapshot().canUndo, false);
});
