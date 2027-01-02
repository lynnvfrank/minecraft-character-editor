import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepStart, toRoutineSteps, totalDuration } from '../animation/studioRoutine';
import { GROOVES } from '../lib/beatGrooves';
import { STUDIO_BACKDROPS } from '../lib/studioBackdrop';
import { INTRO_STYLES } from './introStyles';
import { DANCE_OFFSETS_SEC } from './groupDance';

test('ready-made introductions fit together', () => {
  assert.equal(new Set(INTRO_STYLES.map((s) => s.id)).size, INTRO_STYLES.length);
  for (const s of INTRO_STYLES) {
    const steps = toRoutineSteps(s.steps);
    const total = totalDuration(steps);
    assert.equal(steps.length, s.steps.length, s.id);
    assert.ok(total >= 5 && total <= 10, `${s.id} takes ${total}s`);
    const times = s.camera!.map((k) => k.t);
    assert.deepEqual(times, [...new Set(times)].sort((a, b) => a - b), s.id);
    assert.ok(times.at(-1)! <= total && stepStart(steps, steps.length - 1) < total, s.id);
    for (const m of s.slow ?? []) assert.ok(m.at + m.length <= total, s.id);
    assert.ok(GROOVES.some((g) => g.id === s.music!.groove), s.id);
    assert.ok(STUDIO_BACKDROPS.some((b) => b.id === s.backdrop!.id), s.id);
    if (s.dancers) assert.ok((DANCE_OFFSETS_SEC as readonly number[]).includes(s.dancers.offsetSec), s.id);
  }
});
