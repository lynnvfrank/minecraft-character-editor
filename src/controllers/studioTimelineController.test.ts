import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSubscribable } from '../lib/subscribable';
import type { RoutineStep } from '../animation/studioRoutine';
import type { IntroCameraKey, IntroScenery, SlowMoment } from '../domain/dailyIntro';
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
  const intro = { camera: [{ t: 0 }, { t: 2 }] as readonly IntroCameraKey[], slow: [] as readonly SlowMoment[], cast: [null] as readonly (string | null)[], busy: null as string | null, stageSerial: 0 };
  const musicSlice = createSubscribable();
  const music = { on: false, playing: false };
  const scenerySlice = createSubscribable();
  let look: IntroScenery = {};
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
      deselect: () => ((selected = null), selectSlice.notify()),
    },
    dancers: { get: () => dancers, set: (p) => ((dancers = { ...dancers, ...p }), dancerSlice.notify()), subscribe: dancerSlice.subscribe },
    intros: {
      getSnapshot: () => intro,
      subscribe: introSlice.subscribe,
      playbackCamera: () => ({ keys: intro.camera, center: { side: 0, forward: 0 } }),
      lookAtShot: () => {},
      addShot: (t) => ((intro.camera = [...intro.camera, { t }].sort((a, b) => a.t - b.t)), introSlice.notify()),
      setShotFromView: () => {},
      setSlow: (slow) => ((intro.slow = slow), introSlice.notify()),
      setShotsAndCast: (next) => (Object.assign(intro, next), introSlice.notify()),
    },
    music: {
      isOn: () => music.on,
      setOn: (on) => ((music.on = on), musicSlice.notify()),
      start: () => (music.playing = true),
      stop: () => (music.playing = false),
      subscribe: musicSlice.subscribe,
    },
    scenery: { get: () => look, set: (next) => ((look = next), scenerySlice.notify()), subscribe: scenerySlice.subscribe },
    snapBpm: () => opts.bpm ?? null,
  });
  const durations = () => steps.map((s) => s.duration);
  return { timeline, look: () => look, setLook: (next: IntroScenery) => ((look = next), scenerySlice.notify()), music, steps: () => steps, intro, introSlice, durations, cameras, setStage, setSteps: (s: RoutineStep[]) => ((steps = s), routineSlice.notify()), dancers: () => dancers };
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

test('a shot keeps its feel when it moves, and undo takes it back', () => {
  const { timeline, intro } = setup();
  timeline.selectShot(0);
  timeline.setShotFeel({ ease: 'snappy' });
  timeline.setShotFeel({ through: true });
  timeline.setShotTime(2.5);
  assert.deepEqual(intro.camera.map((k) => [k.t, k.ease, k.through]), [[2, undefined, undefined], [2.5, 'snappy', true]]);
  timeline.undo();
  timeline.undo();
  assert.deepEqual([intro.camera[0]!.ease, intro.camera[0]!.through], ['snappy', undefined]);
});

test('slowing down makes the move longer, as one edit, and removing it puts that back', () => {
  const { timeline, intro, durations } = setup();
  timeline.scrub(2);
  timeline.addSlow();
  assert.deepEqual(intro.slow, [{ at: 1.75, length: 1, speed: 0.35 }]);
  assert.equal(timeline.getSnapshot().focus, 'slow');
  const [a, b, c] = durations();
  assert.ok(a === 1 && b! > 2.4 && b! < 2.7 && c === 1, String(durations()));
  timeline.addSlow(); // the playhead is in it, so that one is chosen
  assert.equal(intro.slow.length, 1);
  timeline.setSlow({ speed: 0.15 });
  assert.ok(durations()[1]! > b!);
  timeline.removeSelected();
  assert.deepEqual([intro.slow, durations()], [[], [1, 2, 1]]);
  assert.equal(timeline.getSnapshot().focus, null);
  timeline.undo();
  timeline.undo();
  assert.deepEqual([intro.slow.length, durations()[1]], [1, b]);
  timeline.undo();
  assert.deepEqual([intro.slow, durations()], [[], [1, 2, 1]]);
  assert.equal(timeline.getSnapshot().canUndo, false);
});

test('slow moments can be dragged, but not onto each other', () => {
  const { timeline, intro, durations } = setup();
  timeline.scrub(0.5);
  timeline.addSlow();
  timeline.scrub(3);
  timeline.addSlow();
  const [first, second] = intro.slow;
  const before = durations();
  timeline.beginGesture();
  timeline.dragSlow(0, 'end', 9, 0);
  assert.equal(intro.slow[0]!.at + intro.slow[0]!.length, second!.at);
  timeline.dragSlow(0, 'start', 9, 0);
  assert.ok(Math.abs(intro.slow[0]!.length - 0.3) < 1e-9);
  timeline.dragSlow(0, 'both', first!.at, 0);
  timeline.endGesture();
  assert.deepEqual([intro.slow[0], durations()], [first, before]);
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

test('dropping a step on another mixes them, and undo takes them apart', () => {
  const { timeline, steps } = setup();
  timeline.mixStep(0, 1);
  const mixed = steps()[0]!;
  assert.deepEqual([steps().length, mixed.duration, timeline.getSnapshot().selectedStep], [2, 2, 0]);
  assert.deepEqual(mixed.type === 'blend' && mixed.layers.map((l) => [l.name, l.weight]), [['b', 0.5], ['a', 0.5]]);
  timeline.undo();
  assert.equal(steps().length, 3);
});

test('dancers come on and leave within the dance, and stay a moment', () => {
  const { timeline, dancers } = setup();
  timeline.addDancers(2, 1.02, 0.1);
  assert.deepEqual([dancers().count, dancers().enterSec, timeline.getSnapshot().focus], [2, 1, 'dancers']);
  timeline.setDancerTime('leaveSec', 1.2, 0);
  assert.equal(dancers().leaveSec, 2);
  timeline.setDancerTime('leaveSec', 99, 0);
  assert.equal(dancers().leaveSec, undefined);
  timeline.setDancerTime('enterSec', -1, 0);
  assert.equal(dancers().enterSec, undefined);
});

test('undo takes back when dancers arrive, and without dancers their track is not chosen', () => {
  const { timeline, dancers } = setup();
  timeline.addDancers(2, 0, 0);
  timeline.setDancerTime('enterSec', 2, 0);
  timeline.undo();
  assert.deepEqual([dancers().count, dancers().enterSec], [2, undefined]);
  timeline.undo();
  assert.notEqual(dancers().count, 2);
  assert.equal(timeline.getSnapshot().focus, dancers().count ? 'dancers' : null);
});

test('music and backdrop can be undone, and a slider counts once', () => {
  const { timeline, look, setLook, setSteps } = setup();
  for (const bpm of [100, 101, 102]) setLook({ music: { groove: 'disco', bpm } });
  setSteps([step('z', 3)]);
  setLook({ backdrop: { id: 'sunset' } });
  timeline.undo();
  assert.deepEqual(look(), { music: { groove: 'disco', bpm: 102 } });
  timeline.undo();
  timeline.undo();
  assert.deepEqual([look(), timeline.getSnapshot().canUndo], [{}, false]);
  timeline.redo();
  assert.deepEqual(look(), { music: { groove: 'disco', bpm: 102 } });
});

test('music on the timeline plays and stops with the dance', () => {
  const { timeline, music, setStage } = setup();
  timeline.togglePlay();
  assert.equal(music.playing, false);
  timeline.togglePlay();
  timeline.addMusic();
  timeline.togglePlay();
  assert.equal(music.playing, true);
  setStage(4, true);
  assert.equal(music.playing, false);
  timeline.removeSelected();
  assert.deepEqual([music.on, timeline.getSnapshot().focus], [false, null]);
});

test('one thing is chosen at a time', () => {
  const { timeline } = setup();
  const focus = () => timeline.getSnapshot().focus;
  timeline.selectStep(1);
  assert.equal(focus(), 'move');
  timeline.selectTrack('backdrop');
  assert.equal(focus(), 'backdrop');
  timeline.selectShot(1);
  assert.equal(focus(), 'camera');
  timeline.selectStep(1);
  assert.equal(focus(), 'move');
  timeline.clearSelection();
  assert.equal(focus(), null);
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
