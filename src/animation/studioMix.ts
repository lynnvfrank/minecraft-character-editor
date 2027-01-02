/**
 * Dance studio mix math (pure; no Three.js, no DOM).
 *
 * A mix is a set of per-clip layers (play/stop, weight, time scale).
 * `resolveMixWeights` turns it into the weight and time scale each mixer action should get.
 *
 * Why normalize: THREE.AnimationMixer blends the bind pose into whatever weight is missing
 * below 1, so two clips at 0.3 + 0.3 look like they're sagging toward a T-pose. With
 * `normalize` on (the default), positive weights are scaled to sum to exactly 1.
 */
import type { BlendStep } from '../domain/sequences';

export type StudioLayer = { playing: boolean; weight: number; timeScale: number };

export type StudioMix = {
  layers: Record<string, StudioLayer>;
  normalize: boolean;
};

export type ResolvedLayer = { weight: number; timeScale: number };

export const MIN_TIME_SCALE = 0;
export const MAX_TIME_SCALE = 2;
/** Weights below this are treated as off (the action is stopped). */
export const WEIGHT_EPSILON = 1e-4;

export function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

export const clamp01 = (v: number): number => clamp(v, 0, 1);

export function createEmptyMix(): StudioMix {
  return {
    layers: {},
    normalize: true,
  };
}

/**
 * Final weight and time scale per clip. Clips with no weight are left out (stop them).
 */
export function resolveMixWeights(mix: StudioMix): Map<string, ResolvedLayer> {
  const raw = new Map<string, ResolvedLayer>();
  for (const [key, layer] of Object.entries(mix.layers)) {
    const weight = clamp01(layer.weight);
    if (!layer.playing || weight <= WEIGHT_EPSILON) continue;
    raw.set(key, { weight, timeScale: clamp(layer.timeScale, MIN_TIME_SCALE, MAX_TIME_SCALE) });
  }

  if (!mix.normalize) return raw;
  let total = 0;
  for (const r of raw.values()) total += r.weight;
  if (total <= WEIGHT_EPSILON) return new Map();
  const out = new Map<string, ResolvedLayer>();
  for (const [key, r] of raw) out.set(key, { weight: r.weight / total, timeScale: r.timeScale });
  return out;
}

/** Highest-weight clip (ties: first in insertion order), or null when nothing plays. */
export function dominantClip(weights: Map<string, ResolvedLayer>): string | null {
  let best: string | null = null;
  let bestW = -Infinity;
  for (const [key, r] of weights) {
    if (r.weight > bestW) {
      best = key;
      bestW = r.weight;
    }
  }
  return best;
}

/** Short default name like "Wave 60% + Clap 40%". */
export function describeBlend(step: BlendStep, labelFor: (key: string) => string = (k) => k): string {
  return step.layers
    .slice(0, 3)
    .map((l) => `${labelFor(l.name)} ${Math.round(l.weight * 100)}%`)
    .join(' + ') + (step.layers.length > 3 ? ' + …' : '');
}
