import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIntroScenery } from './introScenery';
import { createStudioBackdropStore } from './studioBackdrop';
import { createStudioBeatStore } from './studioBeatStore';

function setup() {
  const beat = createStudioBeatStore(null);
  const backdrop = createStudioBackdropStore(null);
  const scenery = createIntroScenery(beat, backdrop);
  let changes = 0;
  scenery.subscribe(() => changes++);
  return { beat, backdrop, scenery, changes: () => changes };
}

test('only what differs from a plain, silent stage is there', () => {
  const { beat, backdrop, scenery } = setup();
  assert.deepEqual(scenery.get(), {});
  beat.set({ onTimeline: true, groove: 'disco', bpm: 120, bounce: 0.5 });
  backdrop.setCustomColor('#112233');
  backdrop.setFloor(false);
  assert.deepEqual(scenery.get(), { music: { groove: 'disco', bpm: 120, bounce: 0.5 }, backdrop: { id: 'custom', color: '#112233', floor: false } });
});

test('what was read can be put back, and nothing means plain and silent', () => {
  const { beat, scenery } = setup();
  const look = { music: { groove: 'chill', bpm: 90 }, backdrop: { id: 'sunset' } };
  beat.set({ bounce: 1, volume: 0.2 });
  scenery.set(look);
  assert.deepEqual(scenery.get(), look);
  scenery.set({});
  assert.deepEqual(scenery.get(), {});
  assert.equal(beat.get().volume, 0.2);
});

test('the volume is not part of it', () => {
  const { beat, scenery, changes } = setup();
  beat.set({ volume: 0.1, muted: true });
  assert.equal(changes(), 0);
  scenery.set({ backdrop: { id: 'no-such-backdrop' } });
  assert.deepEqual(scenery.get(), {});
});
