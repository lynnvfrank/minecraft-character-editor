import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { WorldBlock } from '../domain/blockWorld';
import { waterFaces } from './waterFaces';

const water = (x: number, z: number): WorldBlock => ({ kind: 'water', x, y: -0.575, z, sx: 1, sy: 0.85, sz: 1 });
const bounds = { minX: -5, maxX: 5, minZ: -5, maxZ: 5 };
const faceCount = (f: ReturnType<typeof waterFaces>) => f.indices.length / 6;

describe('water faces', () => {
  it('neighbouring water tiles only draw their surface, no walls between them', () => {
    const faces = waterFaces([water(0.5, 0.5), water(1.5, 0.5), water(0.5, 1.5)], bounds);
    assert.equal(faceCount(faces), 3);
    for (let i = 0; i < faces.normals.length; i += 3) assert.deepEqual(faces.normals.slice(i, i + 3), [0, 1, 0]);
    for (let i = 1; i < faces.positions.length; i += 3) assert.ok(Math.abs(faces.positions[i]! + 0.15) < 1e-9);
  });

  it('closes the side where water reaches the edge of the map', () => {
    assert.equal(faceCount(waterFaces([water(4.5, 0.5)], bounds)), 2);
    assert.equal(faceCount(waterFaces([water(-4.5, -4.5)], bounds)), 3);
  });

  it('every face winds toward its normal, so it is seen from outside', () => {
    const { positions: p, normals: n, indices } = waterFaces([water(4.5, 4.5), water(-4.5, -4.5)], bounds);
    const at = (a: number[], i: number) => a.slice(i * 3, i * 3 + 3) as [number, number, number];
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(p, indices[i + k]!)) as unknown as [number[], number[], number[]];
      const u = b.map((v, k) => v - a[k]!) as number[];
      const w = c.map((v, k) => v - a[k]!) as number[];
      const cross = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      const normal = at(n, indices[i]!);
      assert.ok(cross.reduce((s, v, k) => s + v * normal[k]!, 0) > 0);
    }
  });
});
