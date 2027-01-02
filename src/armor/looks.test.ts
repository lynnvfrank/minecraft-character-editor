import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pickLook, texturePath, type ArmorLook } from './looks';

const look = (id: string): ArmorLook => ({ id, name: id, icon: null, textures: ['entity/equipment/humanoid/iron.png'] });
const looks = [look('minimal'), look('fancy')];

describe('armor styles', () => {
  it('starts with the default until one is chosen', () => {
    assert.equal(pickLook(looks, 'fancy', null)?.id, 'fancy');
    assert.equal(pickLook(looks, null, null), null);
    assert.equal(pickLook(looks, 'fancy', 'minimal')?.id, 'minimal');
  });

  it("keeps the game's own look when that was chosen", () => {
    assert.equal(pickLook(looks, 'fancy', ''), null);
  });

  it('falls back to the default when the chosen pack is gone', () => {
    assert.equal(pickLook(looks, 'fancy', 'removed')?.id, 'fancy');
  });

  it("uses the game's texture where the style has none", () => {
    assert.equal(texturePath(looks[0]!, 'entity/equipment/humanoid/iron.png'), 'looks/minimal/entity/equipment/humanoid/iron.png');
    assert.equal(texturePath(looks[0]!, 'entity/equipment/humanoid/turtle_scute.png'), 'entity/equipment/humanoid/turtle_scute.png');
    assert.equal(texturePath(null, 'entity/equipment/humanoid/iron.png'), 'entity/equipment/humanoid/iron.png');
  });
});
