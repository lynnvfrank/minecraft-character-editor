/**
 * The faces of the village's water that can be seen. Water is see-through, so drawing each tile as
 * a whole box shows the walls between neighbours as a grid. Only the surface is drawn, plus a side
 * where water reaches the edge of the map; every other side is against more water or the bank.
 */
import type { WorldBlock } from '../domain/blockWorld';

type Vec3 = readonly [number, number, number];
export type MapBounds = { minX: number; maxX: number; minZ: number; maxZ: number };
export type WaterFaces = { positions: number[]; normals: number[]; indices: number[] };

export function waterFaces(blocks: readonly WorldBlock[], bounds: MapBounds): WaterFaces {
  const out: WaterFaces = { positions: [], normals: [], indices: [] };
  /** Corners go counter-clockwise as seen from outside. */
  const face = (normal: Vec3, corners: readonly [Vec3, Vec3, Vec3, Vec3]) => {
    const first = out.positions.length / 3;
    for (const corner of corners) {
      out.positions.push(...corner);
      out.normals.push(...normal);
    }
    out.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };
  const eps = 1e-3;
  for (const b of blocks) {
    const x0 = b.x - b.sx / 2, x1 = b.x + b.sx / 2;
    const y0 = b.y - b.sy / 2, y1 = b.y + b.sy / 2;
    const z0 = b.z - b.sz / 2, z1 = b.z + b.sz / 2;
    face([0, 1, 0], [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]]);
    if (x0 <= bounds.minX + eps) face([-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]);
    if (x1 >= bounds.maxX - eps) face([1, 0, 0], [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]);
    if (z0 <= bounds.minZ + eps) face([0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]);
    if (z1 >= bounds.maxZ - eps) face([0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]);
  }
  return out;
}
