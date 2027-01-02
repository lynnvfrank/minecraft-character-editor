/**
 * Draws a world packed from schematics (lib/schematic/packed.ts) with the village's light: one mesh
 * of the solid blocks, one of glass and the like, and the water, which goes on to the horizon when
 * the world is an island.
 */
import * as THREE from 'three';
import { listOf, type LoadedWorld } from '../lib/schematic/packed';
import type { BlockWorldMesh } from './blockWorldMesh';
import { DEFAULT_LAMP_EMISSIVE } from './blockWorldMesh';
import { lightByVillage, schematicUniforms, setVillageLight, villageUniforms } from './villageLook';

const WATER_COLOR = 0x3f7fd6;
/** Further than the haze lets anyone see. */
const HORIZON = 260;

export type SchematicWorldMesh = BlockWorldMesh & {
  /** The blocks, for finding the one under the pointer. */
  solid: THREE.Mesh;
};

export function createSchematicWorldMesh(loaded: LoadedWorld): SchematicWorldMesh {
  const { world, atlas } = loaded;
  const group = new THREE.Group();
  group.name = `schematic-world-${world.id}`;

  const map = new THREE.Texture(atlas[0]);
  map.mipmaps = atlas;
  map.generateMipmaps = false;
  map.flipY = false;
  map.colorSpace = THREE.SRGBColorSpace;
  map.magFilter = THREE.NearestFilter;
  map.minFilter = THREE.NearestMipmapLinearFilter;
  map.needsUpdate = true;

  const normals = new THREE.InterleavedBuffer(listOf(loaded, 'normal'), 4);
  const colors = new THREE.InterleavedBuffer(listOf(loaded, 'color'), 4);
  const index = listOf(loaded, 'index');
  const faces = (from: number, to: number): THREE.BufferGeometry => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', position);
    geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(normals, 3, 0, true));
    geometry.setAttribute('uv', uv);
    geometry.setAttribute('color', new THREE.InterleavedBufferAttribute(colors, 3, 0, true));
    geometry.setAttribute('glow', new THREE.InterleavedBufferAttribute(colors, 1, 3, true));
    geometry.setIndex(new THREE.BufferAttribute(index.subarray(from, to), 1));
    return geometry;
  };
  const position = new THREE.BufferAttribute(listOf(loaded, 'position'), 3);
  const uv = new THREE.BufferAttribute(listOf(loaded, 'uv'), 2, true);

  const solidLook = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.95, alphaTest: 0.5 });
  lightByVillage(solidLook, null, true);
  const solid = new THREE.Mesh(faces(0, world.solidIndices), solidLook);
  solid.name = 'schematic-world-blocks';
  solid.castShadow = solid.receiveShadow = true;

  const clearLook = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.2, transparent: true, depthWrite: false });
  lightByVillage(clearLook, 'glass', true);
  const clear = new THREE.Mesh(faces(world.solidIndices, world.indices), clearLook);
  clear.name = 'schematic-world-glass';
  clear.renderOrder = 1;

  const waterLook = new THREE.MeshStandardMaterial({ color: WATER_COLOR, roughness: 0.2, transparent: true, opacity: 0.8, depthWrite: false });
  lightByVillage(waterLook, 'water');
  const water = new THREE.Mesh(waterGeometry(loaded), waterLook);
  water.name = 'schematic-world-water';
  water.receiveShadow = true;
  group.add(solid, clear, water);

  const { light } = world;
  return {
    group,
    solid,
    useLight: () => setVillageLight({ data: listOf(loaded, 'light') as Uint8Array<ArrayBuffer>, size: light.size, min: light.min }),
    setCutaway(cut) {
      schematicUniforms.cutRadius.value = cut?.radius ?? 0;
      if (!cut) return;
      schematicUniforms.cutEye.value.copy(cut.eye);
      schematicUniforms.cutFocus.value.copy(cut.focus);
    },
    setLampGlow(strength) {
      schematicUniforms.lampGlow.value = strength / DEFAULT_LAMP_EMISSIVE;
      villageUniforms.lampStrength.value = Math.max(0, strength / DEFAULT_LAMP_EMISSIVE - 1);
    },
    dispose() {
      for (const part of [solid, clear, water]) part.geometry.dispose();
      for (const part of [map, solidLook, clearLook, waterLook]) part.dispose();
      atlas.forEach((picture) => picture.close());
    },
  };
}

/** Every water surface, and around an island the open sea with its bed. */
function waterGeometry(loaded: LoadedWorld): THREE.BufferGeometry {
  const { world } = loaded;
  const cells = listOf(loaded, 'water');
  const corners: number[] = [];
  const flat = (x0: number, z0: number, x1: number, z1: number, y: number) => corners.push(x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0);
  for (let i = 0; i < cells.length; i += 3) flat(cells[i]!, cells[i + 2]!, cells[i]! + 1, cells[i + 2]! + 1, cells[i + 1]!);
  if (world.sea !== null) {
    const [x, z, y] = [world.width / 2, world.length / 2, world.sea];
    flat(-HORIZON, -HORIZON, HORIZON, -z, y);
    flat(-HORIZON, z, HORIZON, HORIZON, y);
    flat(-HORIZON, -z, -x, z, y);
    flat(x, -z, HORIZON, z, y);
  }
  const geometry = new THREE.BufferGeometry();
  const count = corners.length / 3;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [0, 1, 0]).flat(), 3));
  geometry.setIndex(Array.from({ length: count / 4 }, (_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)).flat());
  return geometry;
}
