/**
 * Which skin pixels touch on the 3D model. The sheet lays each box (head, body, arms, legs) out
 * flat, so pixels that meet where a box folds (front to side, side to top) or where two boxes
 * join (head onto body, body onto arms and legs) aren't neighbors on the sheet. Here every pixel
 * gets a place on the model's surface, and pixels close together there are neighbors. The outer
 * layer sits on its base layer, so each outer pixel also touches the base pixel under it.
 */
import { TAG_SIZE } from './skinTags';

type Vec = [number, number, number];

interface BoxSpec {
  /** Body part: pixels of the same part only join through folds, not the joint rule. */
  part: string;
  u: number;
  v: number;
  /** Width (x), height (y), depth (z) in pixels. */
  w: number;
  h: number;
  d: number;
  /** Lowest corner on the model, in pixels; the character faces -z, its right side is +x. */
  x: number;
  y: number;
  z: number;
}

function boxes(slim: boolean): BoxSpec[] {
  const arm = slim ? 3 : 4;
  const list: BoxSpec[] = [];
  const add = (part: string, uv: [number, number][], w: number, h: number, d: number, x: number, y: number, z: number) => {
    for (const [u, v] of uv) list.push({ part, u, v, w, h, d, x, y, z });
  };
  add('head', [[0, 0], [32, 0]], 8, 8, 8, -4, 24, -4);
  add('body', [[16, 16], [16, 32]], 8, 12, 4, -4, 12, -2);
  add('rightArm', [[40, 16], [40, 32]], arm, 12, 4, 4, 12, -2);
  add('leftArm', [[32, 48], [48, 48]], arm, 12, 4, -4 - arm, 12, -2);
  add('rightLeg', [[0, 16], [0, 32]], 4, 12, 4, 0, 0, -2);
  add('leftLeg', [[16, 48], [0, 48]], 4, 12, 4, -4, 0, -2);
  return list;
}

interface Texel {
  index: number;
  part: string;
  pos: Vec;
  normal: Vec;
}

/** Where each pixel of one box sits on the model, face by face (the standard box layout). */
function boxTexels(b: BoxSpec): Texel[] {
  const out: Texel[] = [];
  const x0 = b.x;
  const x1 = b.x + b.w;
  const y0 = b.y;
  const y1 = b.y + b.h;
  const z0 = b.z;
  const z1 = b.z + b.d;
  const face = (u: number, v: number, cols: number, rows: number, normal: Vec, at: (s: number, t: number) => Vec) => {
    for (let t = 0; t < rows; t++) {
      for (let s = 0; s < cols; s++) {
        const px = u + s;
        const py = v + t;
        if (px >= TAG_SIZE || py >= TAG_SIZE) continue;
        out.push({ index: py * TAG_SIZE + px, part: b.part, pos: at(s + 0.5, t + 0.5), normal });
      }
    }
  };
  const { u, v, w, h, d } = b;
  face(u + d, v, w, d, [0, 1, 0], (s, t) => [x1 - s, y1, z1 - t]);
  face(u + d + w, v, w, d, [0, -1, 0], (s, t) => [x1 - s, y0, z0 + t]);
  face(u, v + d, d, h, [1, 0, 0], (s, t) => [x1, y1 - t, z1 - s]);
  face(u + d, v + d, w, h, [0, 0, -1], (s, t) => [x1 - s, y1 - t, z0]);
  face(u + d + w, v + d, d, h, [-1, 0, 0], (s, t) => [x0, y1 - t, z0 + s]);
  face(u + 2 * d + w, v + d, w, h, [0, 0, 1], (s, t) => [x0 + s, y1 - t, z1]);
  return out;
}

/** Pixels this close on the model touch (a fold puts edge pixels 0.71 apart). */
const TOUCH = 1.05;
/**
 * Where a deeper box sits on a shallower one (the head on the body), the faces pointing the same
 * way are a step apart: hair running down the back of the head carries on down the back. Faces
 * of different parts that point the same way and are this close count as touching.
 */
const JOINT = 2.3;

const cache = new Map<boolean, number[][]>();

/** For each pixel (y * 64 + x), the pixels it touches on the model. Pixels off the model have none. */
export function surfaceNeighbors(slim = false): readonly (readonly number[])[] {
  const known = cache.get(slim);
  if (known) return known;
  const texels = boxes(slim).flatMap(boxTexels);
  const grid = new Map<string, Texel[]>();
  const cell = (p: Vec) => p.map((c) => Math.floor(c / JOINT)).join(',');
  for (const t of texels) {
    const k = cell(t.pos);
    const list = grid.get(k);
    if (list) list.push(t);
    else grid.set(k, [t]);
  }
  const sets: Set<number>[] = Array.from({ length: TAG_SIZE * TAG_SIZE }, () => new Set<number>());
  for (const a of texels) {
    const [cx, cy, cz] = a.pos.map((c) => Math.floor(c / JOINT));
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const b of grid.get(`${cx! + dx},${cy! + dy},${cz! + dz}`) ?? []) {
        if (b.index === a.index) continue;
        const dist = Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]);
        const sameWay = a.normal.every((c, i) => c === b.normal[i]);
        if (dist <= TOUCH || (a.part !== b.part && sameWay && dist <= JOINT)) sets[a.index]!.add(b.index);
      }
    }
  }
  const result = sets.map((s) => [...s]);
  cache.set(slim, result);
  return result;
}
