import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { DailyIntro } from './dailyIntro.ts';

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));

test('every saved intro only uses moves the app ships', () => {
  const shipped = new Set((read('public/animations/index.json') as { key: string }[]).map((a) => a.key));
  const missing = (read('scripts/daily-intro-routines.json').routines as DailyIntro[]).flatMap((intro) =>
    intro.steps
      .flatMap((s) => (s.type === 'blend' ? s.layers.map((l) => l.name) : s.type === 'animation' ? [s.name] : []))
      .filter((name) => !shipped.has(name))
      .map((name) => `${intro.id}: ${name}`),
  );
  assert.deepEqual(missing, []);
});
