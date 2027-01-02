import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STUDIO_SECTIONS_OPEN,
  FOCUS_SECTIONS,
  STUDIO_SECTION_ORDER,
  isStudioSectionId,
  normalizeStudioSections,
  parseStudioSections,
  setStudioSection,
  studioSectionIndex,
  studioSectionSide,
  toggleStudioSection,
} from './studioSections';

describe('studioSections', () => {
  test('building comes first; every choice on the timeline has an open section, extras start collapsed', () => {
    assert.deepEqual(STUDIO_SECTION_ORDER.slice(0, 3), ['intros', 'clips', 'saved']);
    assert.equal(STUDIO_SECTION_ORDER.at(-1), 'capture');
    for (const id of ['intros', 'clips', 'routine'] as const) assert.equal(DEFAULT_STUDIO_SECTIONS_OPEN[id], true);
    for (const [main] of Object.values(FOCUS_SECTIONS)) assert.equal(DEFAULT_STUDIO_SECTIONS_OPEN[main], true);
    for (const id of ['saved', 'cameraMoves'] as const) {
      assert.equal(DEFAULT_STUDIO_SECTIONS_OPEN[id], false);
    }
    assert.deepEqual(Object.keys(DEFAULT_STUDIO_SECTIONS_OPEN).sort(), [...STUDIO_SECTION_ORDER].sort());
  });

  test('section ids and their order', () => {
    assert.ok(isStudioSectionId('backdrop'));
    assert.ok(!isStudioSectionId('nope'));
    assert.ok(!isStudioSectionId(3));
    assert.deepEqual(STUDIO_SECTION_ORDER.filter((id) => studioSectionSide(id) === 'left'), ['intros', 'clips', 'saved']);
    assert.ok(studioSectionIndex('routine') < studioSectionIndex('capture'));
  });

  test('parse: nothing stored, broken JSON and wrong shapes give the defaults', () => {
    for (const json of [null, '', 'nope', '[]', '42', 'null', '"clips"']) {
      assert.deepEqual(parseStudioSections(json), DEFAULT_STUDIO_SECTIONS_OPEN);
    }
  });

  test('parse: keeps valid booleans, ignores junk values and unknown keys', () => {
    const parsed = parseStudioSections(JSON.stringify({ clips: false, dancers: true, routine: 'yes', extra: true }));
    assert.equal(parsed.clips, false);
    assert.equal(parsed.dancers, true);
    assert.equal(parsed.routine, true); // junk: default
    assert.ok(!('extra' in parsed));
  });

  test('normalize falls back to the given base', () => {
    const base = { ...DEFAULT_STUDIO_SECTIONS_OPEN, backdrop: true };
    assert.equal(normalizeStudioSections({ backdrop: 1 }, base).backdrop, true);
  });

  test('set and toggle return new records and leave the input alone', () => {
    const a = DEFAULT_STUDIO_SECTIONS_OPEN;
    const b = toggleStudioSection(a, 'saved');
    assert.equal(b.saved, true);
    assert.equal(a.saved, false);
    assert.equal(toggleStudioSection(b, 'saved').saved, false);
    assert.equal(setStudioSection(a, 'clips', true), a); // unchanged: same object
    assert.equal(setStudioSection(a, 'clips', false).clips, false);
    assert.equal(toggleStudioSection(a, 'nope' as never), a);
  });
});
