import { test } from 'node:test';
import assert from 'node:assert/strict';
import { introForOutfit, introFrameSize, introStageCenter, newIntroId, outfitNameOf, outfitSkinPath, relabelIntro, type DailyIntro } from './dailyIntro';

test('outfit names come from both skin folders and nothing else', () => {
  assert.equal(outfitNameOf('/wardrobe/skins/jst-a-girl.png'), 'jst-a-girl');
  assert.equal(outfitNameOf(outfitSkinPath('--3596618')), '--3596618');
  assert.equal(outfitNameOf('data:image/png;base64,AAAA'), null);
  assert.equal(outfitNameOf('/wardrobe/skins/../secret.png'), null);
});

test('an outfit finds its own intro, not a shared one', () => {
  const intros: DailyIntro[] = [{ id: 'sass', label: 'Sass', steps: [] }, { id: 'blush', label: 'Blush', outfit: '-4700231', steps: [] }];
  assert.equal(introForOutfit(intros, '-4700231')?.id, 'blush');
  assert.equal(introForOutfit(intros, 'other'), undefined);
});

test('frames widen for a group and the camera centres on it', () => {
  assert.deepEqual(introFrameSize(), { width: 400, height: 600 });
  assert.deepEqual(introFrameSize({ count: 2, formation: 'line' }), { width: 700, height: 500 });
  assert.deepEqual(introFrameSize({ count: 2, formation: 'triangle' }), { width: 560, height: 500 });
  assert.equal(introStageCenter({ count: 2, formation: 'line' }).side, 0);
  assert.equal(introStageCenter({ count: 1, formation: 'line' }).side, -0.75);
});

test('new ids are slugs that are not taken yet', () => {
  assert.equal(newIntroId('Salt Air: breezy', []), 'salt-air-breezy');
  assert.equal(newIntroId('Sass', ['sass', 'sass-2']), 'sass-3');
  assert.equal(newIntroId('!!!', []), 'intro');
});

test('an intro named after its outfit is renamed for another one', () => {
  assert.equal(relabelIntro('Sorbet: sweet and playful', 'Sorbet', 'Just Her'), 'Just Her: sweet and playful');
  assert.equal(relabelIntro('Sorbet', 'Sorbet', 'Just Her'), 'Just Her');
  assert.equal(relabelIntro('Rise and shine', 'Sorbet', 'Just Her'), 'Rise and shine');
});
