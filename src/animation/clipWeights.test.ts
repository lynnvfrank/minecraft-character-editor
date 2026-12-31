import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyClipWeights, seekStepClips } from './clipWeights';

function rig() {
  const root = new THREE.Object3D();
  const mixer = new THREE.AnimationMixer(root);
  const clip = (name: string) => new THREE.AnimationClip(name, 4, [new THREE.NumberKeyframeTrack('.position[x]', [0, 4], [0, 4])]);
  return { mixer, actions: { wave: mixer.clipAction(clip('wave')), jump: mixer.clipAction(clip('jump')) } };
}
const at = (name: string, timeScale = 1) => new Map([[name, { weight: 1, timeScale }]]);

test('a held clip keeps the pose it reached', () => {
  const { mixer, actions } = rig();
  applyClipWeights(actions, at('wave'));
  mixer.update(1.5);
  for (let i = 0; i < 5; i++) {
    applyClipWeights(actions, at('wave', 0));
    mixer.update(0.1);
  }
  assert.equal(actions.wave.time, 1.5);
});

test('clips without a weight stop, and start over when they come back', () => {
  const { mixer, actions } = rig();
  applyClipWeights(actions, at('wave'));
  mixer.update(1);
  applyClipWeights(actions, at('jump'));
  assert.equal(actions.wave.isScheduled(), false);
  applyClipWeights(actions, at('wave'));
  assert.equal(actions.wave.time, 0);
});

test('a step seeks only the clips that ask for it, within the clip', () => {
  const { actions } = rig();
  applyClipWeights(actions, new Map([...at('wave'), ...at('jump')]));
  seekStepClips(actions, { type: 'blend', duration: 1, layers: [{ name: 'wave', weight: 1, at: 1.2 }, { name: 'jump', weight: 1 }] });
  assert.equal(actions.wave.time, 1.2);
  assert.equal(actions.jump.time, 0);
  seekStepClips(actions, { type: 'blend', duration: 1, layers: [{ name: 'wave', weight: 1, at: 99 }] });
  assert.equal(actions.wave.time, 4);
});
