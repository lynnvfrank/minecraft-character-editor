import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyMix,
  describeBlend,
  dominantClip,
  resolveMixWeights,
  type StudioMix,
} from './studioMix';

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

/** Small deterministic PRNG (mulberry32) so the property tests are reproducible. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mixWith(layers: StudioMix['layers'], normalize = true): StudioMix {
  const m = createEmptyMix();
  m.layers = layers;
  m.normalize = normalize;
  return m;
}

describe('resolveMixWeights', () => {
  test('two playing layers with different weights, normalized', () => {
    const w = resolveMixWeights(
      mixWith({ wave: { playing: true, weight: 0.6, timeScale: 1 }, clap: { playing: true, weight: 0.2, timeScale: 1.5 } })
    );
    assert.equal(w.size, 2);
    assert.ok(near(w.get('wave')!.weight, 0.75));
    assert.ok(near(w.get('clap')!.weight, 0.25));
    assert.equal(w.get('clap')!.timeScale, 1.5);
  });

  test('stopped layers and zero weights are left out', () => {
    const w = resolveMixWeights(
      mixWith({ wave: { playing: false, weight: 1, timeScale: 1 }, clap: { playing: true, weight: 0, timeScale: 1 } })
    );
    assert.equal(w.size, 0);
  });

  test('without normalize, raw weights pass through', () => {
    const w = resolveMixWeights(mixWith({ wave: { playing: true, weight: 0.3, timeScale: 1 } }, false));
    assert.ok(near(w.get('wave')!.weight, 0.3));
  });

  test('time scale is clamped to 0..2', () => {
    const w = resolveMixWeights(mixWith({ x: { playing: true, weight: 1, timeScale: 9 } }));
    assert.equal(w.get('x')!.timeScale, 2);
  });

  test('seeded random mixes: normalized weights are in (0,1] and sum to 1', () => {
    const r = rng(1234);
    const keys = ['a', 'b', 'c', 'd', 'e'];
    for (let i = 0; i < 300; i++) {
      const layers: StudioMix['layers'] = {};
      for (const k of keys) {
        layers[k] = { playing: r() < 0.6, weight: r() * 1.4 - 0.2, timeScale: r() * 3 };
      }
      const w = resolveMixWeights(mixWith(layers));
      if (w.size === 0) continue;
      let sum = 0;
      for (const v of w.values()) {
        assert.ok(v.weight > 0 && v.weight <= 1 + 1e-9, `weight ${v.weight}`);
        assert.ok(v.timeScale >= 0 && v.timeScale <= 2);
        sum += v.weight;
      }
      assert.ok(near(sum, 1, 1e-9), `sum ${sum} on iteration ${i}`);
    }
  });
});

describe('dominantClip', () => {
  test('picks the heaviest clip, null when empty', () => {
    assert.equal(dominantClip(new Map()), null);
    const w = resolveMixWeights(mixWith({ idle: { playing: true, weight: 0.3, timeScale: 1 }, dance: { playing: true, weight: 0.7, timeScale: 1 } }));
    assert.equal(dominantClip(w), 'dance');
  });
});

test('describeBlend names the top layers', () => {
  const layers = [{ name: 'dance', weight: 0.5 }, { name: 'idle', weight: 0.5 }];
  assert.equal(describeBlend({ type: 'blend', layers, duration: 3 }, (k) => k.toUpperCase()), 'DANCE 50% + IDLE 50%');
});
