/**
 * The skin's outer layer (hat, jacket, sleeves, pants) drawn as one small block per opaque pixel,
 * standing on the base layer so it looks attached instead of a flat shell floating over the body.
 *
 * The blocks are built from the rig's own outer-layer mesh ("shell"): each pixel's place, size and
 * bone weights come from where its centre falls on the shell's triangles, so slim arms and the
 * rig's bend segments come along for free. The shell stays in the scene with an invisible material
 * so painting still raycasts to its UVs, including on see-through pixels that have no block.
 */

import * as THREE from 'three';

export type OuterLayerStyle = 'voxel' | 'flat';

function initialStyle(): OuterLayerStyle {
  if (typeof location === 'undefined') return 'voxel';
  return new URLSearchParams(location.search).get('outer') === 'flat' ? 'flat' : 'voxel';
}

/** How the outer layer is drawn. `?outer=flat` in the URL starts with the old flat shell. */
export const OUTER_LAYER = { style: initialStyle() };

/** Blocks stand this many skin pixels proud of the base layer. */
export const VOXEL_HEIGHT_PX = 0.6;
/** Blocks start this far under the base surface so no seam shows where they meet it. */
const VOXEL_SINK_PX = 0.02;
/** A block on the edge of a face reaches over the edge by almost its height, filling the corner. */
const EDGE_REACH = 0.98;
/** Alpha (0–255) a pixel needs to get a block; matches the material's alphaTest of 0.1. */
export const VOXEL_ALPHA_MIN = 26;

/** One skin pixel on the shell: its centre, the shell's direction for +1 pixel in u and v, and its outward normal. */
export interface ShellCell {
  /** Pixel column, 0–63. */
  cx: number;
  /** Pixel row counted up from the bottom of the sheet (UV v), 0–63. */
  cy: number;
  p: [number, number, number];
  a: [number, number, number];
  b: [number, number, number];
  n: [number, number, number];
  skinIndex?: [number, number, number, number];
  skinWeight?: [number, number, number, number];
}

export interface ShellSource {
  positions: ArrayLike<number>;
  uvs: ArrayLike<number>;
  normals?: ArrayLike<number>;
  skinIndex?: ArrayLike<number>;
  skinWeight?: ArrayLike<number>;
}

type Vec3 = [number, number, number];

const sub = (p: ArrayLike<number>, i: number, j: number): Vec3 => [p[j * 3]! - p[i * 3]!, p[j * 3 + 1]! - p[i * 3 + 1]!, p[j * 3 + 2]! - p[i * 3 + 2]!];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

/** Blend the three corners' bone weights at barycentric (w0, w1, w2); keep the four heaviest. */
function blendSkin(src: ShellSource, verts: number[], bary: number[]): { index: [number, number, number, number]; weight: [number, number, number, number] } {
  const byBone = new Map<number, number>();
  verts.forEach((v, k) => {
    for (let c = 0; c < 4; c++) {
      const w = src.skinWeight![v * 4 + c]! * bary[k]!;
      if (w <= 0) continue;
      const bone = src.skinIndex![v * 4 + c]!;
      byBone.set(bone, (byBone.get(bone) ?? 0) + w);
    }
  });
  const top = [...byBone].sort((x, y) => y[1] - x[1]).slice(0, 4);
  const total = top.reduce((s, [, w]) => s + w, 0) || 1;
  const index: [number, number, number, number] = [0, 0, 0, 0];
  const weight: [number, number, number, number] = [0, 0, 0, 0];
  top.forEach(([bone, w], k) => {
    index[k] = bone;
    weight[k] = w / total;
  });
  return { index, weight };
}

/**
 * Every skin pixel whose centre lands on the shell, keyed `cy * 64 + cx`. The shell is a
 * non-indexed triangle list with UVs in 0–1 (v up).
 */
export function shellCells(src: ShellSource): Map<number, ShellCell> {
  const cells = new Map<number, ShellCell>();
  const { positions: pos, uvs } = src;
  const skinned = !!(src.skinIndex && src.skinWeight);
  const triCount = Math.floor(pos.length / 9);
  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const u0 = uvs[i0 * 2]! * 64, v0 = uvs[i0 * 2 + 1]! * 64;
    const u1 = uvs[i0 * 2 + 2]! * 64, v1 = uvs[i0 * 2 + 3]! * 64;
    const u2 = uvs[i0 * 2 + 4]! * 64, v2 = uvs[i0 * 2 + 5]! * 64;
    const d1u = u1 - u0, d1v = v1 - v0, d2u = u2 - u0, d2v = v2 - v0;
    const det = d1u * d2v - d2u * d1v;
    if (Math.abs(det) < 1e-6) continue;
    const e1 = sub(pos, i0, i0 + 1);
    const e2 = sub(pos, i0, i0 + 2);
    const a: Vec3 = [0, 1, 2].map((k) => (e1[k]! * d2v - e2[k]! * d1v) / det) as Vec3;
    const b: Vec3 = [0, 1, 2].map((k) => (e2[k]! * d1u - e1[k]! * d2u) / det) as Vec3;
    let n = cross(e1, e2);
    const nl = len(n);
    if (nl < 1e-12) continue;
    n = [n[0] / nl, n[1] / nl, n[2] / nl];
    if (src.normals) {
      const vn: Vec3 = [0, 1, 2].map((k) => src.normals![i0 * 3 + k]! + src.normals![i0 * 3 + 3 + k]! + src.normals![i0 * 3 + 6 + k]!) as Vec3;
      if (dot(vn, n) < 0) n = [-n[0], -n[1], -n[2]];
    }
    const minU = Math.max(0, Math.floor(Math.min(u0, u1, u2))), maxU = Math.min(63, Math.ceil(Math.max(u0, u1, u2)));
    const minV = Math.max(0, Math.floor(Math.min(v0, v1, v2))), maxV = Math.min(63, Math.ceil(Math.max(v0, v1, v2)));
    for (let cy = minV; cy <= maxV; cy++) {
      for (let cx = minU; cx <= maxU; cx++) {
        const key = cy * 64 + cx;
        if (cells.has(key)) continue;
        const du = cx + 0.5 - u0, dv = cy + 0.5 - v0;
        const w1 = (du * d2v - d2u * dv) / det;
        const w2 = (d1u * dv - du * d1v) / det;
        const w0 = 1 - w1 - w2;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const p: Vec3 = [0, 1, 2].map((k) => pos[i0 * 3 + k]! + a[k]! * du + b[k]! * dv) as Vec3;
        const cell: ShellCell = { cx, cy, p, a, b, n };
        if (skinned) {
          const skin = blendSkin(src, [i0, i0 + 1, i0 + 2], [w0, w1, w2]);
          cell.skinIndex = skin.index;
          cell.skinWeight = skin.weight;
        }
        cells.set(key, cell);
      }
    }
  }
  return cells;
}

const spatialIndexes = new WeakMap<Map<number, ShellCell>, { step: number; buckets: Map<string, ShellCell[]> }>();

/** Cells bucketed by position, a quarter pixel to a bucket, to find a cell's neighbour across a box edge. */
function spatialIndex(cells: Map<number, ShellCell>) {
  const known = spatialIndexes.get(cells);
  if (known) return known;
  const first = cells.values().next().value as ShellCell | undefined;
  const step = first ? Math.max(1e-9, (len(first.a) + len(first.b)) / 8) : 1;
  const buckets = new Map<string, ShellCell[]>();
  for (const cell of cells.values()) {
    const k = cell.p.map((c) => Math.round(c / step)).join(',');
    const list = buckets.get(k);
    if (list) list.push(cell);
    else buckets.set(k, [cell]);
  }
  const index = { step, buckets };
  spatialIndexes.set(cells, index);
  return index;
}

/**
 * The cell on the next face over, past `cell`'s edge in direction (du, dv): its centre is half a
 * pixel along that direction and half a pixel in from the edge.
 */
export function cellAcrossEdge(cells: Map<number, ShellCell>, cell: ShellCell, du: number, dv: number): ShellCell | null {
  const { step, buckets } = spatialIndex(cells);
  const dir: Vec3 = [0, 1, 2].map((k) => cell.a[k]! * du + cell.b[k]! * dv) as Vec3;
  const px = len(dir);
  const target: Vec3 = [0, 1, 2].map((k) => cell.p[k]! + dir[k]! * 0.5 - cell.n[k]! * px * 0.5) as Vec3;
  const centre = target.map((c) => Math.round(c / step));
  let best: ShellCell | null = null;
  let bestDist = px * 0.3;
  for (let x = -1; x <= 1; x++)
    for (let y = -1; y <= 1; y++)
      for (let z = -1; z <= 1; z++) {
        for (const other of buckets.get(`${centre[0]! + x},${centre[1]! + y},${centre[2]! + z}`) ?? []) {
          if (other === cell || dot(other.n, cell.n) > 0.5) continue;
          const d = len([other.p[0] - target[0], other.p[1] - target[1], other.p[2] - target[2]]);
          if (d < bestDist) {
            best = other;
            bestDist = d;
          }
        }
      }
  return best;
}

/** The skin's alpha, read once per skin change. `flipY` follows the texture: true when image row 0 is v = 1. */
export interface SkinAlpha {
  data: Uint8ClampedArray;
  size: number;
  flipY: boolean;
}

/** The bottoms of the two pants legs, as sheet pixels (row 0 at the top). */
const SOLE_RECTS = [
  { x: 8, y: 32, w: 4, h: 4 },
  { x: 8, y: 48, w: 4, h: 4 },
];

/** Blocks under the pants would stand below the feet, so the soles get none. */
function isSole(x: number, sheetRow: number): boolean {
  return SOLE_RECTS.some((r) => x >= r.x && x < r.x + r.w && sheetRow >= r.y && sheetRow < r.y + r.h);
}

/**
 * For each cell, the UV (0–1) of its first opaque texel, which colours the block's sides; cells
 * with no opaque texel are left out. A sheet painted at twice the size has four texels per cell.
 */
export function opaqueTexels(cells: Map<number, ShellCell>, alpha: SkinAlpha): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  const m = Math.max(1, Math.floor(alpha.size / 64));
  for (const [key, cell] of cells) {
    const row = alpha.flipY ? 63 - cell.cy : cell.cy;
    if (isSole(cell.cx, 63 - cell.cy)) continue;
    search: for (let sy = 0; sy < m; sy++) {
      for (let sx = 0; sx < m; sx++) {
        const px = cell.cx * m + sx, py = row * m + sy;
        if (alpha.data[(py * alpha.size + px) * 4 + 3]! < VOXEL_ALPHA_MIN) continue;
        const u = (px + 0.5) / alpha.size;
        const vImg = (py + 0.5) / alpha.size;
        out.set(key, [u, alpha.flipY ? 1 - vImg : vImg]);
        break search;
      }
    }
  }
  return out;
}

/** A stable fingerprint of which cells get blocks and where their sides sample, to skip needless rebuilds. */
export function opaqueSignature(opaque: Map<number, [number, number]>): string {
  return [...opaque].map(([k, [u, v]]) => `${k}:${u.toFixed(4)},${v.toFixed(4)}`).join(';');
}

export interface VoxelArrays {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  skinIndex?: Uint16Array;
  skinWeight?: Float32Array;
  index: Uint32Array;
  blocks: number;
}

export interface VoxelOptions {
  /** How far the shell sits above the base layer, in skin pixels. */
  shellGapPx: number;
  heightPx?: number;
}

/**
 * Geometry for one block per opaque cell. Sides between two blocks on the same face are left out;
 * a block on a face's edge reaches over it when the pixel across the edge has a block too, so the
 * corner between them is filled.
 */
export function voxelArrays(cells: Map<number, ShellCell>, opaque: Map<number, [number, number]>, opts: VoxelOptions): VoxelArrays {
  const height = opts.heightPx ?? VOXEL_HEIGHT_PX;
  const inner = -opts.shellGapPx - VOXEL_SINK_PX;
  const outer = -opts.shellGapPx + height;
  const reach = Math.max(0, outer) * EDGE_REACH;
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], si: number[] = [], sw: number[] = [], idx: number[] = [];
  let skinned = false;
  let blocks = 0;

  const sameFace = (cell: ShellCell, du: number, dv: number): ShellCell | null => {
    const nx = cell.cx + du, ny = cell.cy + dv;
    if (nx < 0 || ny < 0 || nx > 63 || ny > 63) return null;
    const other = cells.get(ny * 64 + nx);
    if (!other || dot(other.n, cell.n) < 0.9) return null;
    const step: Vec3 = [0, 1, 2].map((k) => cell.a[k]! * du + cell.b[k]! * dv) as Vec3;
    const gap: Vec3 = [0, 1, 2].map((k) => other.p[k]! - cell.p[k]! - step[k]!) as Vec3;
    return len(gap) < 0.3 * len(step) ? other : null;
  };

  for (const [key, cell] of cells) {
    const side = opaque.get(key);
    if (!side) continue;
    blocks++;
    const px = (len(cell.a) + len(cell.b)) / 2;
    const nb = {
      ua: sameFace(cell, 1, 0),
      la: sameFace(cell, -1, 0),
      ub: sameFace(cell, 0, 1),
      lb: sameFace(cell, 0, -1),
    };
    const reachOver = (onFace: ShellCell | null, du: number, dv: number) => {
      if (onFace) return 0;
      const across = cellAcrossEdge(cells, cell, du, dv);
      return across && opaque.has(across.cy * 64 + across.cx) ? reach : 0;
    };
    const sLo = -0.5 - reachOver(nb.la, -1, 0), sHi = 0.5 + reachOver(nb.ua, 1, 0);
    const tLo = -0.5 - reachOver(nb.lb, 0, -1), tHi = 0.5 + reachOver(nb.ub, 0, 1);
    const corner = (s: number, t: number, h: number): Vec3 =>
      [0, 1, 2].map((k) => cell.p[k]! + cell.a[k]! * s + cell.b[k]! * t + cell.n[k]! * h * px) as Vec3;
    const cu = cell.cx + 0.5, cv = cell.cy + 0.5;
    const eps = 0.001;
    const faceUv = (s: number, t: number): [number, number] => [
      (cu + Math.max(-0.5 + eps, Math.min(0.5 - eps, s))) / 64,
      (cv + Math.max(-0.5 + eps, Math.min(0.5 - eps, t))) / 64,
    ];

    const quad = (corners: Vec3[], normal: Vec3, uvs: [number, number][]) => {
      let order = [0, 1, 2, 3];
      const e1: Vec3 = [0, 1, 2].map((k) => corners[1]![k]! - corners[0]![k]!) as Vec3;
      const e2: Vec3 = [0, 1, 2].map((k) => corners[2]![k]! - corners[0]![k]!) as Vec3;
      if (dot(cross(e1, e2), normal) < 0) order = [0, 3, 2, 1];
      const base = pos.length / 3;
      for (const o of order) {
        pos.push(...corners[o]!);
        nor.push(...normal);
        uv.push(...uvs[o]!);
        if (cell.skinIndex && cell.skinWeight) {
          si.push(...cell.skinIndex);
          sw.push(...cell.skinWeight);
          skinned = true;
        }
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const al = len(cell.a), bl = len(cell.b);
    const aN: Vec3 = [cell.a[0] / al, cell.a[1] / al, cell.a[2] / al];
    const bN: Vec3 = [cell.b[0] / bl, cell.b[1] / bl, cell.b[2] / bl];
    const neg = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
    const sideUvs: [number, number][] = [side, side, side, side];

    const top: [number, number][] = [[sLo, tLo], [sHi, tLo], [sHi, tHi], [sLo, tHi]];
    quad(top.map(([s, t]) => corner(s, t, outer)), cell.n, top.map(([s, t]) => faceUv(s, t)));
    const opaqueNb = (c: ShellCell | null) => !!c && opaque.has(c.cy * 64 + c.cx);
    if (!opaqueNb(nb.ua)) quad([corner(sHi, tLo, inner), corner(sHi, tHi, inner), corner(sHi, tHi, outer), corner(sHi, tLo, outer)], aN, sideUvs);
    if (!opaqueNb(nb.la)) quad([corner(sLo, tLo, inner), corner(sLo, tHi, inner), corner(sLo, tHi, outer), corner(sLo, tLo, outer)], neg(aN), sideUvs);
    if (!opaqueNb(nb.ub)) quad([corner(sLo, tHi, inner), corner(sHi, tHi, inner), corner(sHi, tHi, outer), corner(sLo, tHi, outer)], bN, sideUvs);
    if (!opaqueNb(nb.lb)) quad([corner(sLo, tLo, inner), corner(sHi, tLo, inner), corner(sHi, tLo, outer), corner(sLo, tLo, outer)], neg(bN), sideUvs);
  }

  return {
    position: new Float32Array(pos),
    normal: new Float32Array(nor),
    uv: new Float32Array(uv),
    skinIndex: skinned ? new Uint16Array(si) : undefined,
    skinWeight: skinned ? new Float32Array(sw) : undefined,
    index: new Uint32Array(idx),
    blocks,
  };
}

/** How far each rig's shell sits above its base layer, in skin pixels (measured on RunningboyRig). */
function shellGapPx(mesh: THREE.Mesh): number {
  return (mesh as THREE.SkinnedMesh).isSkinnedMesh ? 0.05 : 0.32;
}

let alphaCanvas: HTMLCanvasElement | null = null;

/** Read the skin texture's alpha, or null when its image isn't ready yet. */
export function readSkinAlpha(texture: THREE.Texture): SkinAlpha | null {
  const image = texture.image as (CanvasImageSource & { width: number; height: number; naturalWidth?: number }) | null;
  if (!image || typeof document === 'undefined') return null;
  const size = image.naturalWidth || image.width;
  if (!size || size < 64) return null;
  if (image instanceof HTMLCanvasElement) {
    const ctx = image.getContext('2d', { willReadFrequently: true });
    if (ctx) return { data: ctx.getImageData(0, 0, size, size).data, size, flipY: texture.flipY };
  }
  alphaCanvas ??= document.createElement('canvas');
  alphaCanvas.width = alphaCanvas.height = size;
  const ctx = alphaCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(image, 0, 0, size, size);
  return { data: ctx.getImageData(0, 0, size, size).data, size, flipY: texture.flipY };
}

const VOXEL_MESH_NAME = 'OuterLayerBlocks';
const hiddenShellMaterial = new THREE.MeshBasicMaterial({ visible: false });
const hiddenShellMaterialDouble = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });

/** The shell's own skin material(s), even while an invisible stand-in is drawn in their place. */
export function shellSkinMaterial(mesh: THREE.Mesh): THREE.Material | THREE.Material[] {
  return (mesh.userData.shellSkinMaterial as THREE.Material | THREE.Material[] | undefined) ?? mesh.material;
}

/** True for the block meshes this module adds, so skin passes leave them alone. */
export function isVoxelLayerMesh(obj: THREE.Object3D): boolean {
  return obj.userData.voxelLayer === true;
}

function removeVoxels(shell: THREE.Mesh): void {
  const existing = shell.children.find(isVoxelLayerMesh) as THREE.Mesh | undefined;
  if (existing) {
    shell.remove(existing);
    existing.geometry.dispose();
  }
  if (shell.userData.shellSkinMaterial) {
    shell.material = shell.userData.shellSkinMaterial;
    delete shell.userData.shellSkinMaterial;
  }
  delete shell.userData.voxelSignature;
}

/**
 * Draw `shell` (an outer-layer mesh whose skin material is already set up) as blocks, or as the
 * flat shell when the style is flat or the skin's pixels can't be read yet.
 */
export function syncOuterVoxels(shell: THREE.Mesh, alpha: SkinAlpha | null): void {
  shell.userData.outerShell = true;
  if (OUTER_LAYER.style === 'flat' || !alpha) {
    removeVoxels(shell);
    return;
  }
  const skinMaterial = shellSkinMaterial(shell);
  const firstMat = Array.isArray(skinMaterial) ? skinMaterial[0]! : skinMaterial;

  let cells = shell.userData.shellCells as Map<number, ShellCell> | undefined;
  if (!cells) {
    const g = shell.geometry;
    if (g.index || !g.attributes.uv) {
      removeVoxels(shell);
      return;
    }
    const attr = (name: string) => g.attributes[name]?.array as ArrayLike<number> | undefined;
    cells = shellCells({
      positions: attr('position')!,
      uvs: attr('uv')!,
      normals: attr('normal'),
      skinIndex: (shell as THREE.SkinnedMesh).isSkinnedMesh ? attr('skinIndex') : undefined,
      skinWeight: (shell as THREE.SkinnedMesh).isSkinnedMesh ? attr('skinWeight') : undefined,
    });
    shell.userData.shellCells = cells;
  }

  const opaque = opaqueTexels(cells, alpha);
  const signature = opaqueSignature(opaque);
  let voxels = shell.children.find(isVoxelLayerMesh) as THREE.Mesh | undefined;

  if (!voxels || shell.userData.voxelSignature !== signature) {
    const arrays = voxelArrays(cells, opaque, { shellGapPx: shellGapPx(shell) });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(arrays.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(arrays.normal, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(arrays.uv, 2));
    if (arrays.skinIndex && arrays.skinWeight) {
      geometry.setAttribute('skinIndex', new THREE.BufferAttribute(arrays.skinIndex, 4));
      geometry.setAttribute('skinWeight', new THREE.BufferAttribute(arrays.skinWeight, 4));
    }
    geometry.setIndex(new THREE.BufferAttribute(arrays.index, 1));
    geometry.computeBoundingSphere();

    if (voxels) {
      voxels.geometry.dispose();
      voxels.geometry = geometry;
    } else {
      const shellSkinned = shell as THREE.SkinnedMesh;
      if (shellSkinned.isSkinnedMesh) {
        const skinnedVoxels = new THREE.SkinnedMesh(geometry, firstMat);
        skinnedVoxels.bind(shellSkinned.skeleton, shellSkinned.bindMatrix);
        voxels = skinnedVoxels;
      } else {
        voxels = new THREE.Mesh(geometry, firstMat);
      }
      voxels.name = VOXEL_MESH_NAME;
      voxels.userData.voxelLayer = true;
      voxels.frustumCulled = shell.frustumCulled;
      // Painting raycasts the shell, which covers see-through pixels too.
      voxels.raycast = () => {};
      shell.add(voxels);
    }
    shell.userData.voxelSignature = signature;
  }

  voxels.material = skinMaterial;
  voxels.renderOrder = shell.renderOrder;
  voxels.castShadow = shell.castShadow;
  voxels.receiveShadow = shell.receiveShadow;

  if (!shell.userData.shellSkinMaterial) shell.userData.shellSkinMaterial = skinMaterial;
  shell.material = firstMat.side === THREE.DoubleSide ? hiddenShellMaterialDouble : hiddenShellMaterial;
}

/** Switch every character under `root` between blocks and the flat shell. */
export function setOuterLayerStyle(style: OuterLayerStyle, root?: THREE.Object3D): void {
  OUTER_LAYER.style = style;
  root?.traverse((obj) => {
    const shell = obj as THREE.Mesh;
    if (!shell.isMesh || !shell.userData.outerShell) return;
    const skinMaterial = shellSkinMaterial(shell);
    const map = (Array.isArray(skinMaterial) ? skinMaterial[0] : skinMaterial) as THREE.MeshBasicMaterial | undefined;
    syncOuterVoxels(shell, map?.map ? readSkinAlpha(map.map) : null);
  });
}
