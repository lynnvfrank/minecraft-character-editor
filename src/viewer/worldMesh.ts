/** What every world drawn in the home view and the editor has in common (viewer/schematicWorld.ts). */
import * as THREE from 'three';
import { setVillageLight } from './villageLook';

/** Name of the group that holds the world (hidden for thumbnails). */
export const BLOCK_WORLD_NAME = 'block-world';
/** How strongly emissive blocks (the lamps) glow unless setLampGlow says otherwise. */
export const DEFAULT_LAMP_EMISSIVE = 1.2;
/** Name of the point lights the day/night controller hangs on lamps (hidden for thumbnails). */
export const LAMP_LIGHT_NAME = 'lamp-light';

export type WorldMesh = {
  group: THREE.Group;
  /** Light everything by this world's own shade and lamps: call when it is the one on screen. */
  useLight: () => void;
  /** Hide the blocks within `radius` of the line eye→focus, above the floor; null shows everything again. */
  setCutaway: (cut: { eye: THREE.Vector3; focus: THREE.Vector3; radius: number } | null) => void;
  /** Emissive strength of the lamp blocks (DEFAULT_LAMP_EMISSIVE at rest; day/night dims and brightens them). */
  setLampGlow: (emissiveIntensity: number) => void;
  dispose: () => void;
};

/** No blocks at all: the ground disc shows instead. */
export function createEmptyWorldMesh(): WorldMesh {
  return {
    group: new THREE.Group(),
    useLight: () => setVillageLight({ data: new Uint8Array([0, 255, 0, 255]), size: [1, 1, 1], min: [0, 0, 0] }),
    setCutaway: () => {},
    setLampGlow: () => {},
    dispose: () => {},
  };
}
