import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { isLeftOut, schematicUniforms } from './villageLook';

const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe('isLeftOut', () => {
  afterEach(() => void (schematicUniforms.cutRadius.value = 0));
  const eye = at(0, 2, 0);

  test('only blocks right at the camera, and not the ground under it', () => {
    assert.equal(isLeftOut(at(1, 2, 0), eye), true);
    assert.equal(isLeftOut(at(2, 2, 0), eye), false);
    assert.equal(isLeftOut(at(0, 0.5, 0), eye), false);
  });

  test('with a character in view: what is in front of them, not beside, behind or under them', () => {
    schematicUniforms.cutEye.value.copy(eye);
    schematicUniforms.cutFocus.value.set(0, 2, 10);
    schematicUniforms.cutRadius.value = 1;
    assert.equal(isLeftOut(at(0.5, 2, 5), eye), true);
    assert.equal(isLeftOut(at(1.5, 2, 5), eye), false);
    assert.equal(isLeftOut(at(0, 2, 11), eye), false);
    assert.equal(isLeftOut(at(0, 1, 5), eye), false);
  });
});
