/**
 * Convert a skin's arm textures between classic (4 pixels wide, "Steve") and slim (3 pixels wide,
 * "Alex"), so an outfit drawn for one arm width fits the other.
 *
 * Arms are the only part laid out differently: the front, back, top and bottom are 4 or 3 pixels
 * wide, and the faces after them shift left. Classic to slim drops the third column of each
 * 4-wide face, keeping both edges; slim to classic repeats the middle column. Sides are copied.
 */
import { detectArmModelFromRGBA, type ArmModel } from './armModel';
import { skinFaces, type SkinFace } from './faces';

/** Every arm and sleeve area on the 64x64 sheet is this big, with either width. */
const ARM_AREA = 16;

function armFaces(model: ArmModel): SkinFace[] {
  return skinFaces(model === 'slim').filter((f) => f.part === 'right arm' || f.part === 'left arm');
}

/** Which source column feeds each destination column when a face changes width. */
function sourceColumns(from: number, to: number): readonly number[] {
  if (from === 4 && to === 3) return [0, 1, 3];
  if (from === 3 && to === 4) return [0, 1, 1, 2];
  return Array.from({ length: to }, (_, i) => i);
}

export type ArmLayoutData = {
  /** Width and height of the sheet: 64, or a multiple of it (the creator works at 128). */
  size?: number;
  /** Values per pixel: 4 for RGBA, 1 for a map of part labels. */
  stride?: number;
};

/** A copy of `data` with the arms and sleeves laid out for `to`; `from` is how they are now. */
export function convertArmLayout<T extends Uint8ClampedArray | Uint8Array>(
  data: T,
  from: ArmModel,
  to: ArmModel,
  { size = 64, stride = 4 }: ArmLayoutData = {},
): T {
  const out = data.slice() as T;
  if (from === to) return out;
  const scale = size / 64;
  const sourceFaces = armFaces(from);
  const targetFaces = armFaces(to);
  for (const face of sourceFaces) {
    if (face.side !== 'right') continue; // the right side starts at each area's left edge
    const left = face.x;
    const top = face.y - 4;
    for (let y = top * scale; y < (top + ARM_AREA) * scale; y++) {
      out.fill(0, (y * size + left * scale) * stride, (y * size + (left + ARM_AREA) * scale) * stride);
    }
  }
  targetFaces.forEach((target, n) => {
    const source = sourceFaces[n]!;
    const columns = sourceColumns(source.width, target.width);
    for (let y = 0; y < target.height * scale; y++) {
      columns.forEach((column, i) => {
        const src = ((source.y * scale + y) * size + (source.x + column) * scale) * stride;
        const dst = ((target.y * scale + y) * size + (target.x + i) * scale) * stride;
        out.set(data.subarray(src, src + scale * stride), dst);
      });
    }
  });
  return out;
}

/** The skin redrawn for `model` arms, or null when it already fits (or its arms can't be told). */
export function fitSkinArms(data: Uint8ClampedArray, model: ArmModel, size = 64): Uint8ClampedArray | null {
  const from = detectArmModelFromRGBA(data, size);
  return from && from !== model ? convertArmLayout(data, from, model, { size }) : null;
}
