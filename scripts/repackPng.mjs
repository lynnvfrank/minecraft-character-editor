/**
 * Packs a PNG tighter without changing a pixel. Browsers write PNGs quickly rather than small, and
 * the flat colours of blocky characters often pack best with no row filter at all, so this tries
 * the usual filter guess and no filter and keeps the smallest. Only the 8-bit RGBA PNGs a canvas
 * makes are repacked; anything else comes back as it was.
 */
import zlib from 'node:zlib';

export const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BYTES_PER_PIXEL = 4;

export function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function paeth(left, up, corner) {
  const p = left + up - corner;
  const a = Math.abs(p - left);
  const b = Math.abs(p - up);
  const c = Math.abs(p - corner);
  return a <= b && a <= c ? left : b <= c ? up : corner;
}

function predict(filter, left, up, corner) {
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return (left + up) >> 1;
  return filter === 4 ? paeth(left, up, corner) : 0;
}

/** Undo the row filters: plain rows, one after another. `step` is the bytes from one pixel to the next. */
export function unfilter(data, stride, height, step = BYTES_PER_PIXEL) {
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x;
      const left = x >= step ? pixels[at - step] : 0;
      const up = y > 0 ? pixels[at - stride] : 0;
      const corner = x >= step && y > 0 ? pixels[at - stride - step] : 0;
      pixels[at] = data[y * (stride + 1) + 1 + x] + predict(filter, left, up, corner);
    }
  }
  return pixels;
}

/** Filter every row with whichever of `filters` leaves the smallest values. */
function filterRows(pixels, stride, height, filters) {
  const out = Buffer.alloc((stride + 1) * height);
  const row = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    let best = Infinity;
    for (const filter of filters) {
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const at = y * stride + x;
        const left = x >= BYTES_PER_PIXEL ? pixels[at - BYTES_PER_PIXEL] : 0;
        const up = y > 0 ? pixels[at - stride] : 0;
        const corner = x >= BYTES_PER_PIXEL && y > 0 ? pixels[at - stride - BYTES_PER_PIXEL] : 0;
        row[x] = pixels[at] - predict(filter, left, up, corner);
        sum += row[x] < 128 ? row[x] : 256 - row[x];
      }
      if (sum < best) {
        best = sum;
        out[y * (stride + 1)] = filter;
        row.copy(out, y * (stride + 1) + 1);
      }
    }
  }
  return out;
}

/** Plain 8-bit RGBA rows as a PNG. */
export function encodePng(pixels, width, height) {
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const data = zlib.deflateSync(filterRows(pixels, width * BYTES_PER_PIXEL, height, [0, 1, 2, 3, 4]));
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]);
}

export function repackPng(png) {
  let header = null;
  const packed = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    const type = png.toString('latin1', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + png.readUInt32BE(at));
    if (type === 'IHDR') header = data;
    if (type === 'IDAT') packed.push(data);
  }
  const plainRgba = header && header[8] === 8 && header[9] === 6 && header[12] === 0;
  if (!plainRgba) return png;
  const stride = header.readUInt32BE(0) * BYTES_PER_PIXEL;
  const height = header.readUInt32BE(4);
  const pixels = unfilter(zlib.inflateSync(Buffer.concat(packed)), stride, height);
  const tries = [[0], [0, 1, 2, 3, 4]].map((filters) => {
    const data = zlib.deflateSync(filterRows(pixels, stride, height, filters), { level: 9 });
    return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]);
  });
  return [png, ...tries].reduce((a, b) => (b.length < a.length ? b : a));
}
