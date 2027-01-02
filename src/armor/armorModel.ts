/**
 * Worn armor in 3D, built the way the game builds it, on the character's own skeleton so it
 * follows every animation.
 *
 * Armor pieces: the game draws armor as the player's boxes grown by 1 pixel on every side
 * (0.5 for leggings) and textured from a 64×32 armor sheet laid out like the skin's base layer,
 * left limbs mirrored. Here each piece copies the triangles of the skin mesh's base layer for
 * its body parts, grows every part about its own center in that part's axes, and moves each UV
 * from the skin net to the armor net. Skin weights are kept, so the armor bends with the body.
 *
 * Elytra and shield: Minecraft model boxes (boxUv.ts) placed in a body part's frame, weighted
 * fully to that part's bone.
 *
 * Everything lives in a group under the skin mesh: it shares the mesh's transform and skeleton.
 * The meshes keep their own materials (`userData.ownMaterial`, see applySkinToModel), ignore
 * raycasts (painting goes through to the skin) and cast shadows.
 */
import * as THREE from 'three';
import { sampleInsideTriangles } from '../viewer/centroidUv';
import { FACE_UV_INSET, boxQuads, faceAt, remapNetPoint, type BoxFace, type BoxNet } from './boxUv';
import {
  ELYTRA,
  SLOT_PIECE,
  type ArmorLoadout,
  type ArmorSlot,
  type AvailableManifest,
  type PieceLook,
  getShownArmorLook,
} from './catalog';
import { armorTexture, glintTexture, opacityMask, shieldTexture, trimTexture } from './textures';
import { logger } from '../lib';

export const ARMOR_GROUP_NAME = 'worn-gear';

type PartKey = 'head' | 'body' | 'armR' | 'armL' | 'legR' | 'legL';

/** Base-layer nets on the 64×64 skin (arms are 3 wide on slim skins). */
const SKIN_NETS: Record<PartKey, (slim: boolean) => BoxNet> = {
  head: () => ({ u: 0, v: 0, w: 8, h: 8, d: 8 }),
  body: () => ({ u: 16, v: 16, w: 8, h: 12, d: 4 }),
  armR: (slim) => ({ u: 40, v: 16, w: slim ? 3 : 4, h: 12, d: 4 }),
  armL: (slim) => ({ u: 32, v: 48, w: slim ? 3 : 4, h: 12, d: 4 }),
  legR: () => ({ u: 0, v: 16, w: 4, h: 12, d: 4 }),
  legL: () => ({ u: 16, v: 48, w: 4, h: 12, d: 4 }),
};

/** Nets on the 64×32 armor sheet; left limbs reuse the right ones, mirrored. */
const ARMOR_NETS: Record<PartKey, { net: BoxNet; mirror: boolean }> = {
  head: { net: { u: 0, v: 0, w: 8, h: 8, d: 8 }, mirror: false },
  body: { net: { u: 16, v: 16, w: 8, h: 12, d: 4 }, mirror: false },
  armR: { net: { u: 40, v: 16, w: 4, h: 12, d: 4 }, mirror: false },
  armL: { net: { u: 40, v: 16, w: 4, h: 12, d: 4 }, mirror: true },
  legR: { net: { u: 0, v: 16, w: 4, h: 12, d: 4 }, mirror: false },
  legL: { net: { u: 0, v: 16, w: 4, h: 12, d: 4 }, mirror: true },
};

/** Armor box size in pixels (width, height, depth): always the classic player's. */
const ARMOR_BOX: Record<PartKey, [number, number, number]> = {
  head: [8, 8, 8],
  body: [8, 12, 4],
  armR: [4, 12, 4],
  armL: [4, 12, 4],
  legR: [4, 12, 4],
  legL: [4, 12, 4],
};

const SLOT_PARTS: Record<ArmorSlot, { parts: PartKey[]; inflate: number; leggings: boolean }> = {
  head: { parts: ['head'], inflate: 1, leggings: false },
  chest: { parts: ['body', 'armR', 'armL'], inflate: 1, leggings: false },
  legs: { parts: ['body', 'legR', 'legL'], inflate: 0.5, leggings: true },
  feet: { parts: ['legR', 'legL'], inflate: 1, leggings: false },
};

/** A body part in bind space: center, unit axes (player's left, up, front) and half sizes along them. */
type PartFrame = {
  center: THREE.Vector3;
  left: THREE.Vector3;
  up: THREE.Vector3;
  front: THREE.Vector3;
  half: [number, number, number];
  /** Bone most of the part's vertices follow. */
  bone: number;
  /** Bone at the far end (hand, foot) — the lower bone of a limb. */
  endBone: number;
};

type RigInfo = {
  mesh: THREE.SkinnedMesh;
  /**
   * Inverse of the skin mesh's bind matrix: bind space → mesh space. Not `bindMatrixInverse`, which
   * three.js recomputes from the mesh's current world matrix every frame in "attached" bind mode.
   */
  bindInverse: THREE.Matrix4;
  slim: boolean;
  /** Bind-space size of one skin pixel. */
  unit: number;
  frames: Record<PartKey, PartFrame>;
  /** Triangle start indices of each part's base-layer triangles, with each triangle's face. */
  tris: Record<PartKey, { start: number; face: BoxFace }[]>;
  pieceGeometry: Map<ArmorSlot, THREE.BufferGeometry>;
  elytra: THREE.BufferGeometry | null;
  shield: THREE.BufferGeometry | null;
};

const rigs = new WeakMap<THREE.Object3D, RigInfo | null>();

/** The skin mesh carrying the base layer: the skinned mesh that is not the "2nd layer". */
function findSkinMesh(model: THREE.Object3D): THREE.SkinnedMesh | null {
  let found: THREE.SkinnedMesh | null = null;
  model.traverse((obj) => {
    const m = obj as THREE.SkinnedMesh;
    if (found || !m.isSkinnedMesh || m.userData.ownMaterial) return;
    if (/2nd|layer/i.test(m.name)) return;
    if (!m.geometry.attributes.uv || m.geometry.index) return;
    found = m;
  });
  return found;
}

function dominantBone(skinIndex: THREE.BufferAttribute, skinWeight: THREE.BufferAttribute, i: number): number {
  let best = 0;
  let bw = -1;
  for (let k = 0; k < 4; k++) {
    const w = skinWeight.getComponent(i, k);
    if (w > bw) {
      bw = w;
      best = skinIndex.getComponent(i, k);
    }
  }
  return best;
}

function analyzeRig(model: THREE.Object3D): RigInfo | null {
  const mesh = findSkinMesh(model);
  if (!mesh) return null;
  const g = mesh.geometry;
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const si = g.attributes.skinIndex as THREE.BufferAttribute;
  const sw = g.attributes.skinWeight as THREE.BufferAttribute;
  if (!nrm || !si || !sw) return null;

  // Slim when the right arm's front face is 3 pixels wide on the skin (seen from the mesh UVs).
  let armFrontMinU = Infinity;
  let armFrontMaxU = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    const x = uv.getX(i) * 64;
    const y = (1 - uv.getY(i)) * 64;
    if (y > 20 && y < 32 && x >= 44 && x <= 48) {
      armFrontMinU = Math.min(armFrontMinU, x);
      armFrontMaxU = Math.max(armFrontMaxU, x);
    }
  }
  const slim = armFrontMaxU - armFrontMinU < 3.5;

  const parts = Object.keys(SKIN_NETS) as PartKey[];
  const nets = Object.fromEntries(parts.map((p) => [p, SKIN_NETS[p](slim)])) as Record<PartKey, BoxNet>;
  const tris = Object.fromEntries(parts.map((p) => [p, []])) as unknown as RigInfo['tris'];
  const bindNormal = new THREE.Matrix3().getNormalMatrix(mesh.bindMatrix);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  type Acc = { min: THREE.Vector3; max: THREE.Vector3; normals: Record<BoxFace, THREE.Vector3>; bones: Map<number, number>; points: THREE.Vector3[] };
  const acc = {} as Record<PartKey, Acc>;
  for (const part of parts) {
    acc[part] = {
      min: new THREE.Vector3(Infinity, Infinity, Infinity),
      max: new THREE.Vector3(-Infinity, -Infinity, -Infinity),
      normals: { top: new THREE.Vector3(), bottom: new THREE.Vector3(), west: new THREE.Vector3(), front: new THREE.Vector3(), east: new THREE.Vector3(), back: new THREE.Vector3() },
      bones: new Map(),
      points: [],
    };
  }
  const bottomBones = {} as Record<PartKey, Map<number, number>>;
  for (const part of parts) bottomBones[part] = new Map();

  for (let t = 0; t < pos.count; t += 3) {
    let cu = 0;
    let cv = 0;
    for (let k = 0; k < 3; k++) {
      cu += (uv.getX(t + k) * 64) / 3;
      cv += ((1 - uv.getY(t + k)) * 64) / 3;
    }
    for (const part of parts) {
      const face = faceAt(nets[part], cu, cv);
      if (!face) continue;
      tris[part].push({ start: t, face });
      const a = acc[part];
      for (let k = 0; k < 3; k++) {
        p.fromBufferAttribute(pos, t + k).applyMatrix4(mesh.bindMatrix);
        a.points.push(p.clone());
        n.fromBufferAttribute(nrm, t + k).applyMatrix3(bindNormal).normalize();
        a.normals[face].add(n);
        const b = dominantBone(si, sw, t + k);
        a.bones.set(b, (a.bones.get(b) ?? 0) + 1);
        if (face === 'bottom') bottomBones[part].set(b, (bottomBones[part].get(b) ?? 0) + 1);
      }
      break;
    }
  }
  if (parts.some((part) => tris[part].length === 0)) {
    logger.debug('general', 'Armor: skin mesh is missing a body part; no armor on this rig');
    return null;
  }

  const most = (m: Map<number, number>) => [...m.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0;
  const centerOf = (part: PartKey) => {
    const c = new THREE.Vector3();
    for (const q of acc[part].points) c.add(q);
    return c.divideScalar(acc[part].points.length);
  };
  const globalLeft = centerOf('armL').sub(centerOf('armR')).normalize();

  const frames = {} as Record<PartKey, PartFrame>;
  for (const part of parts) {
    const a = acc[part];
    const up = a.normals.top.clone().sub(a.normals.bottom).normalize();
    const front = a.normals.front.clone().sub(a.normals.back);
    front.addScaledVector(up, -front.dot(up)).normalize();
    const left = globalLeft.clone().addScaledVector(up, -globalLeft.dot(up));
    left.addScaledVector(front, -left.dot(front)).normalize();
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const c0 = centerOf(part);
    for (const q of a.points) {
      const d = q.clone().sub(c0);
      const coords = [d.dot(left), d.dot(up), d.dot(front)];
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i]!, coords[i]!);
        hi[i] = Math.max(hi[i]!, coords[i]!);
      }
    }
    const center = c0
      .addScaledVector(left, (lo[0]! + hi[0]!) / 2)
      .addScaledVector(up, (lo[1]! + hi[1]!) / 2)
      .addScaledVector(front, (lo[2]! + hi[2]!) / 2);
    frames[part] = {
      center,
      left,
      up,
      front,
      half: [(hi[0]! - lo[0]!) / 2, (hi[1]! - lo[1]!) / 2, (hi[2]! - lo[2]!) / 2],
      bone: most(a.bones),
      endBone: most(bottomBones[part]),
    };
  }
  const unit = (frames.body.half[1] * 2) / 12;
  const bindInverse = mesh.bindMatrix.clone().invert();
  return { mesh, bindInverse, slim, unit, frames, tris, pieceGeometry: new Map(), elytra: null, shield: null };
}

function getRig(model: THREE.Object3D): RigInfo | null {
  if (!rigs.has(model)) rigs.set(model, analyzeRig(model));
  const rig = rigs.get(model) ?? null;
  // The skin mesh can be replaced under the same model (rare); analyze again if so.
  if (rig && !rig.mesh.parent) {
    rigs.delete(model);
    return getRig(model);
  }
  return rig;
}

/**
 * True for a zero-area triangle (the skin mesh has a few along its seams). Its corners can follow
 * different bones, so on a moving character it opens into a long sliver; on armor, whose texture
 * is mostly see-through, that shows as a thin dotted line through the air.
 */
function isSliver(pos: THREE.BufferAttribute, bind: THREE.Matrix4, start: number): boolean {
  const a = new THREE.Vector3().fromBufferAttribute(pos, start).applyMatrix4(bind);
  const b = new THREE.Vector3().fromBufferAttribute(pos, start + 1).applyMatrix4(bind).sub(a);
  const c = new THREE.Vector3().fromBufferAttribute(pos, start + 2).applyMatrix4(bind).sub(a);
  const longest = Math.max(b.lengthSq(), c.lengthSq(), c.clone().sub(b).lengthSq());
  return longest === 0 || b.cross(c).length() / 2 < 1e-4 * longest;
}

/** Armor geometry for a slot: the slot's skin parts grown and re-textured (see file comment). */
function pieceGeometry(rig: RigInfo, slot: ArmorSlot): THREE.BufferGeometry {
  const cachedGeo = rig.pieceGeometry.get(slot);
  if (cachedGeo) return cachedGeo;
  const { parts, inflate } = SLOT_PARTS[slot];
  const g = rig.mesh.geometry;
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const si = g.attributes.skinIndex as THREE.BufferAttribute;
  const sw = g.attributes.skinWeight as THREE.BufferAttribute;
  const flat = (start: number) => isSliver(pos, rig.mesh.bindMatrix, start);
  const count = parts.reduce((s, part) => s + rig.tris[part].filter((t) => !flat(t.start)).length * 3, 0);
  const outPos = new Float32Array(count * 3);
  const outNrm = new Float32Array(count * 3);
  const outUv = new Float32Array(count * 2);
  const outSi = new Float32Array(count * 4);
  const outSw = new Float32Array(count * 4);
  const bindInv = rig.bindInverse;
  const p = new THREE.Vector3();
  const d = new THREE.Vector3();
  let o = 0;
  for (const part of parts) {
    const f = rig.frames[part];
    const size = ARMOR_BOX[part];
    const scale = size.map((s, i) => ((s / 2 + inflate) * rig.unit) / Math.max(f.half[i]!, 1e-9));
    const skinNet = SKIN_NETS[part](rig.slim);
    const target = ARMOR_NETS[part];
    // A slim arm is a pixel narrower on the outer side; the armor arm stays classic-sized.
    const outward = part === 'armR' ? -1 : part === 'armL' ? 1 : 0;
    const shift = rig.slim && outward ? f.left.clone().multiplyScalar(outward * 0.5 * rig.unit) : null;
    const center = shift ? f.center.clone().add(shift) : f.center;
    for (const { start, face } of rig.tris[part]) {
      if (flat(start)) continue;
      for (let k = 0; k < 3; k++) {
        const i = start + k;
        p.fromBufferAttribute(pos, i).applyMatrix4(rig.mesh.bindMatrix);
        d.copy(p).sub(f.center);
        const a = d.dot(f.left) * scale[0]!;
        const b = d.dot(f.up) * scale[1]!;
        const c = d.dot(f.front) * scale[2]!;
        p.copy(center).addScaledVector(f.left, a).addScaledVector(f.up, b).addScaledVector(f.front, c).applyMatrix4(bindInv);
        outPos.set([p.x, p.y, p.z], o * 3);
        outNrm.set([nrm.getX(i), nrm.getY(i), nrm.getZ(i)], o * 3);
        const [x, y] = remapNetPoint(skinNet, target.net, face, uv.getX(i) * 64, (1 - uv.getY(i)) * 64, target.mirror, FACE_UV_INSET);
        outUv.set([x / 64, 1 - y / 32], o * 2);
        outSi.set([si.getX(i), si.getY(i), si.getZ(i), si.getW(i)], o * 4);
        outSw.set([sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)], o * 4);
        o++;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(outNrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(outSi, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(outSw, 4));
  rig.pieceGeometry.set(slot, geo);
  return geo;
}

type ModelBox = {
  origin: [number, number, number];
  size: [number, number, number];
  tex: [number, number];
  inflate?: number;
  mirror?: boolean;
  /** Where the box goes, in model space (pixels). */
  pose?: THREE.Matrix4;
};

/** A model part's pose: pivot (pixels) and rotation (radians), applied Z, then Y, then X like the game. */
function partPose(pivot: [number, number, number], rotation: [number, number, number]): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeRotationFromEuler(new THREE.Euler(rotation[0], rotation[1], rotation[2], 'ZYX'))
    .setPosition(pivot[0], pivot[1], pivot[2]);
}

/**
 * Minecraft model boxes as one geometry, placed in a part's frame. `origin` is where model-space
 * (0,0,0) sits, in pixels along the part's (left, up, front) from its center. Model space is the
 * game's: +x the player's left, +y down, +z back. All vertices follow `bone` fully.
 */
function modelBoxesGeometry(
  rig: RigInfo,
  frame: PartFrame,
  origin: [number, number, number],
  boxes: ModelBox[],
  texSize: [number, number],
  bone: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const bindInv = rig.bindInverse;
  const toBind = (m: THREE.Vector3) =>
    frame.center
      .clone()
      .addScaledVector(frame.left, (origin[0] + m.x) * rig.unit)
      .addScaledVector(frame.up, (origin[1] - m.y) * rig.unit)
      .addScaledVector(frame.front, (origin[2] - m.z) * rig.unit);
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(bindInv);
  for (const box of boxes) {
    const pose = box.pose ?? new THREE.Matrix4();
    const boxCenter = new THREE.Vector3(
      box.origin[0] + box.size[0] / 2,
      box.origin[1] + box.size[1] / 2,
      box.origin[2] + box.size[2] / 2
    ).applyMatrix4(pose);
    const centerBind = toBind(boxCenter);
    for (const q of boxQuads(box.origin, box.size, box.tex, box.inflate ?? 0, box.mirror ?? false)) {
      const corners = q.corners.map((c) => toBind(new THREE.Vector3(c[0], c[1], c[2]).applyMatrix4(pose)));
      const faceCenter = corners.reduce((s, c) => s.add(c), new THREE.Vector3()).divideScalar(4);
      const outward = faceCenter.clone().sub(centerBind);
      const normal = new THREE.Vector3().subVectors(corners[1]!, corners[0]!).cross(new THREE.Vector3().subVectors(corners[2]!, corners[0]!));
      const order = normal.dot(outward) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      const meshNormal = outward.normalize().applyMatrix3(normalMatrix).normalize();
      const uvCenter = q.uvs.reduce((s, t) => [s[0]! + t[0] / 4, s[1]! + t[1] / 4], [0, 0]);
      const insetUv = (t: number, c: number) => (Math.abs(t - c) > FACE_UV_INSET ? t + Math.sign(c - t) * FACE_UV_INSET : c);
      for (const k of order) {
        const v = corners[k]!.clone().applyMatrix4(bindInv);
        positions.push(v.x, v.y, v.z);
        normals.push(meshNormal.x, meshNormal.y, meshNormal.z);
        uvs.push(insetUv(q.uvs[k]![0], uvCenter[0]!) / texSize[0], 1 - insetUv(q.uvs[k]![1], uvCenter[1]!) / texSize[1]);
      }
    }
  }
  const count = positions.length / 3;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const skinIndex = new Float32Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    skinIndex[i * 4] = bone;
    skinWeight[i * 4] = 1;
  }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  return geo;
}

/**
 * ElytraModel: two 10×20×2 wings grown by 1, hung from the top of the body 2 pixels behind it,
 * tilted back 15° and spread 15°.
 */
function elytraGeometry(rig: RigInfo): THREE.BufferGeometry {
  if (rig.elytra) return rig.elytra;
  const body = rig.frames.body;
  const tilt = 0.2617994;
  rig.elytra = modelBoxesGeometry(
    rig,
    body,
    [0, 6, 0],
    [
      { origin: [-10, 0, 0], size: [10, 20, 2], tex: [22, 0], inflate: 1, pose: partPose([5, 0, 2], [tilt, 0, -tilt]) },
      { origin: [0, 0, 0], size: [10, 20, 2], tex: [22, 0], inflate: 1, mirror: true, pose: partPose([-5, 0, 2], [tilt, 0, tilt]) },
    ],
    [64, 32],
    body.bone
  );
  return rig.elytra;
}

/**
 * Off-hand shield, placed by the game's own chain (in pixels, model space, from the left arm's
 * pivot): ItemInHandLayer turns the hand -90° about X and 180° about Y and moves (-1, 2, -10);
 * the shield item's "thirdperson_lefthand" display moves (-10, 6, 12) and turns -90° about Y;
 * item rendering centers the block (-8, -8, -8); the shield renderer flips Y and Z.
 */
function shieldPose(): THREE.Matrix4 {
  const deg = THREE.MathUtils.degToRad;
  return new THREE.Matrix4()
    .multiply(new THREE.Matrix4().makeRotationX(deg(-90)))
    .multiply(new THREE.Matrix4().makeRotationY(deg(180)))
    .multiply(new THREE.Matrix4().makeTranslation(-1, 2, -10))
    .multiply(new THREE.Matrix4().makeTranslation(-10, 6, 12))
    .multiply(new THREE.Matrix4().makeRotationY(deg(-90)))
    .multiply(new THREE.Matrix4().makeTranslation(-8, -8, -8))
    .multiply(new THREE.Matrix4().makeScale(1, -1, -1));
}

/** ShieldModel (12×22×1 plate, 2×6×6 handle) in the left hand; follows the forearm. */
function shieldGeometry(rig: RigInfo): THREE.BufferGeometry {
  if (rig.shield) return rig.shield;
  const arm = rig.frames.armL;
  const pose = shieldPose();
  // The left arm's pivot sits 4 pixels above the arm's middle and 1 toward the body.
  rig.shield = modelBoxesGeometry(
    rig,
    arm,
    [-1, 4, 0],
    [
      { origin: [-6, -11, -2], size: [12, 22, 1], tex: [0, 0], pose },
      { origin: [-1, -3, -1], size: [2, 6, 6], tex: [26, 0], pose },
    ],
    [64, 64],
    arm.endBone
  );
  return rig.shield;
}

type LayerSpec = { texture: Promise<THREE.Texture>; color: string | null; overlay: number; glint?: boolean };

function makeMesh(rig: RigInfo, geo: THREE.BufferGeometry, tex: THREE.Texture, color: string | null, overlay: number): THREE.SkinnedMesh {
  const mat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.1, side: THREE.DoubleSide });
  if (color) mat.color.set(color);
  if (overlay > 0) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -overlay;
    mat.polygonOffsetUnits = -overlay;
  }
  return finishMesh(rig, geo, mat);
}

function finishMesh(rig: RigInfo, geo: THREE.BufferGeometry, mat: THREE.Material): THREE.SkinnedMesh {
  sampleInsideTriangles(mat);
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = ARMOR_GROUP_NAME;
  mesh.userData.ownMaterial = true;
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.bind(rig.mesh.skeleton, rig.mesh.bindMatrix);
  return mesh;
}

/**
 * The enchantment shimmer, blended like the game's glint (color × color + what is behind, at the
 * default 75 % glint strength) and only where the armor texture is opaque.
 */
function glintMesh(rig: RigInfo, geo: THREE.BufferGeometry, glint: THREE.Texture, under: THREE.Texture): THREE.SkinnedMesh {
  const mat = new THREE.MeshBasicMaterial({
    map: glint,
    color: new THREE.Color(0.75, 0.75, 0.75),
    alphaMap: opacityMask(under),
    alphaTest: 0.5,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcColorFactor,
    blendDst: THREE.OneFactor,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  return finishMesh(rig, geo, mat);
}

function pieceLayers(manifest: AvailableManifest, slot: ArmorSlot, look: PieceLook): LayerSpec[] {
  const mat = manifest.materials.find((m) => m.id === look.material);
  if (!mat || !mat.pieces.includes(SLOT_PIECE[slot])) return [];
  const { leggings } = SLOT_PARTS[slot];
  const layers: LayerSpec[] = (leggings ? mat.leggings : mat.humanoid).map((l, i) => ({
    texture: armorTexture(`entity/equipment/${l.texture}`),
    color: l.dye ? (look.dye ?? l.dye) : null,
    overlay: i,
    glint: look.glint && i === 0,
  }));
  if (look.trim) {
    const pattern = manifest.trimPatterns.find((p) => p.id === look.trim!.pattern);
    const trimMat = manifest.trimMaterials.find((m) => m.id === look.trim!.material);
    if (pattern && trimMat) {
      const palette = mat.trimOverrides[trimMat.id] ?? trimMat.palette;
      layers.push({ texture: trimTexture(pattern.asset, leggings, palette), color: null, overlay: layers.length });
    }
  }
  return layers;
}

const WORN_SLOTS = ['head', 'chest', 'legs', 'feet', 'shield'] as const;
type WornSlot = (typeof WORN_SLOTS)[number];

/** How many built pieces to keep around per character so hovering back to one is instant. */
const SPARE_LIMIT = 48;

type SlotState = { shown: string; wanted: string };
type Attached = {
  root: THREE.Group;
  slim: boolean;
  slots: Record<WornSlot, SlotState>;
  /** Built pieces by key, most recently used last; includes the ones being shown. */
  built: Map<string, THREE.Group>;
  building: Set<string>;
};
const attached = new WeakMap<THREE.Object3D, Attached>();

function disposeGroup(group: THREE.Object3D): void {
  group.removeFromParent();
  group.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      (mat as THREE.MeshBasicMaterial).alphaMap?.dispose();
      mat.dispose();
    }
  });
}

/** The key of what `slot` should show; '' when nothing is worn there. */
function slotKey(loadout: ArmorLoadout, slot: WornSlot, slim: boolean): string {
  const look = loadout[slot];
  if (!look.on) return '';
  return `${slot}:${slim ? 'slim' : 'wide'}:${getShownArmorLook()?.id ?? ''}:${JSON.stringify(look)}`;
}

/**
 * Dress `model` in `loadout` and show or hide it. Each slot is rebuilt on its own, and the old
 * piece stays on until the new one is ready, so a change never blanks the rest of the outfit.
 * Safe to call every frame.
 */
export function syncArmor(model: THREE.Object3D | null, loadout: ArmorLoadout | null, manifest: AvailableManifest | null, visible: boolean): void {
  if (!model || !manifest) return;
  if (!visible || !loadout?.show) {
    const worn = attached.get(model);
    if (worn) worn.root.visible = false;
    return;
  }
  const rig = getRig(model);
  if (!rig) return;
  let state = attached.get(model);
  if (state && (state.slim !== rig.slim || state.root.parent !== rig.mesh)) {
    for (const g of state.built.values()) disposeGroup(g);
    disposeGroup(state.root);
    state = undefined;
  }
  if (!state) {
    const root = new THREE.Group();
    root.name = ARMOR_GROUP_NAME;
    rig.mesh.add(root);
    const empty = () => ({ shown: '', wanted: '' });
    state = { root, slim: rig.slim, slots: { head: empty(), chest: empty(), legs: empty(), feet: empty(), shield: empty() }, built: new Map(), building: new Set() };
    attached.set(model, state);
  }
  const st = state;
  for (const slot of WORN_SLOTS) {
    const key = slotKey(loadout, slot, rig.slim);
    const slotState = st.slots[slot];
    slotState.wanted = key;
    if (slotState.shown === key) continue;
    if (!key || st.built.has(key)) {
      showSlot(st, slot, key);
      continue;
    }
    if (st.building.has(key)) continue;
    st.building.add(key);
    void buildSlot(rig, manifest, loadout, slot).then((group) => {
      st.building.delete(key);
      if (attached.get(model) !== st) {
        disposeGroup(group);
        return;
      }
      st.built.set(key, group);
      if (st.slots[slot].wanted === key) showSlot(st, slot, key);
      trimSpares(st);
    });
  }
  st.root.visible = true;
}

function showSlot(st: Attached, slot: WornSlot, key: string): void {
  const old = st.built.get(st.slots[slot].shown);
  old?.removeFromParent();
  st.slots[slot].shown = key;
  const next = st.built.get(key);
  if (next) {
    st.built.delete(key);
    st.built.set(key, next);
    st.root.add(next);
  }
  trimSpares(st);
}

function trimSpares(st: Attached): void {
  const inUse = new Set(WORN_SLOTS.map((s) => st.slots[s].shown));
  for (const [key, group] of st.built) {
    if (st.built.size <= SPARE_LIMIT) break;
    if (inUse.has(key)) continue;
    st.built.delete(key);
    disposeGroup(group);
  }
}

async function buildSlot(rig: RigInfo, manifest: AvailableManifest, loadout: ArmorLoadout, slot: WornSlot): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = `${ARMOR_GROUP_NAME}-${slot}`;
  const jobs: Promise<THREE.Object3D[]>[] = [];
  const addLayers = (geo: THREE.BufferGeometry, layers: LayerSpec[]) => {
    for (const layer of layers) {
      jobs.push(
        layer.texture.then(async (tex) => {
          const meshes: THREE.Object3D[] = [makeMesh(rig, geo, tex, layer.color, layer.overlay)];
          if (layer.glint) meshes.push(glintMesh(rig, geo, await glintTexture(), tex));
          return meshes;
        })
      );
    }
  };
  if (slot === 'shield') {
    const s = loadout.shield;
    addLayers(shieldGeometry(rig), [{ texture: shieldTexture(s.base, s.pattern, s.patternColor), color: null, overlay: 0, glint: s.glint }]);
  } else {
    const look = loadout[slot];
    if (slot === 'chest' && look.material === ELYTRA) {
      if (manifest.elytra) addLayers(elytraGeometry(rig), [{ texture: armorTexture(manifest.elytra.texture), color: null, overlay: 0, glint: look.glint }]);
    } else {
      addLayers(pieceGeometry(rig, slot), pieceLayers(manifest, slot, look));
    }
  }
  for (const r of await Promise.allSettled(jobs)) {
    if (r.status === 'fulfilled') group.add(...r.value);
    else logger.warn('general', 'Armor texture failed to load', { error: String(r.reason) });
  }
  return group;
}

/** Hide every worn armor piece in `scene`; returns a function that shows them again. */
export function hideArmor(scene: THREE.Object3D): () => void {
  const hidden: THREE.Object3D[] = [];
  scene.traverse((obj) => {
    if (obj.name === ARMOR_GROUP_NAME && obj.type === 'Group' && obj.visible) hidden.push(obj);
  });
  hidden.forEach((o) => (o.visible = false));
  return () => hidden.forEach((o) => (o.visible = true));
}


