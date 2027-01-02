import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MOVE_INFO, MOVEMENT_CLIPS } from './moveInfo.ts';

const shipped = (JSON.parse(readFileSync(new URL('../../public/animations/index.json', import.meta.url), 'utf8')) as { key: string }[]).map((a) => a.key);

test('every move shown in the panels has its own emoji and name', () => {
  assert.deepEqual(shipped.filter((k) => !MOVEMENT_CLIPS.test(k) && !MOVE_INFO[k]), []);
});

test('no name is used for two moves, and none is left over from a removed clip', () => {
  const labels = Object.values(MOVE_INFO).map((m) => m.label);
  assert.equal(new Set(labels).size, labels.length);
  assert.deepEqual(Object.keys(MOVE_INFO).filter((k) => !shipped.includes(k)), []);
});
