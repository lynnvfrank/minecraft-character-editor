/** Reads and writes NBT, the format inside .schem and .litematic files (already unzipped). Big-endian. */

export type NbtValue = number | bigint | string | Uint8Array | Int32Array | BigInt64Array | NbtValue[] | NbtCompound;
export type NbtCompound = { [name: string]: NbtValue };

const COMPOUND = 10;

export function readNbt(bytes: Uint8Array): NbtCompound {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = new TextDecoder();
  let at = 0;
  const move = (size: number): number => (at += size) - size;
  const int = () => view.getInt32(move(4));
  const string = () => {
    const length = view.getUint16(move(2));
    return text.decode(bytes.subarray(at, move(length) + length));
  };
  const compound = (): NbtCompound => {
    const out: NbtCompound = {};
    for (let type = view.getUint8(move(1)); type !== 0; type = view.getUint8(move(1))) out[string()] = value(type);
    return out;
  };
  const value = (type: number): NbtValue => {
    switch (type) {
      case 1: return view.getInt8(move(1));
      case 2: return view.getInt16(move(2));
      case 3: return int();
      case 4: return view.getBigInt64(move(8));
      case 5: return view.getFloat32(move(4));
      case 6: return view.getFloat64(move(8));
      case 7: {
        const length = int();
        return bytes.subarray(at, move(length) + length);
      }
      case 8: return string();
      case 9: {
        const of = view.getUint8(move(1));
        return Array.from({ length: int() }, () => value(of));
      }
      case COMPOUND: return compound();
      case 11: return Int32Array.from({ length: int() }, int);
      case 12: return BigInt64Array.from({ length: int() }, () => view.getBigInt64(move(8)));
      default: throw new Error(`Unknown NBT tag ${type}`);
    }
  };
  if (view.getUint8(move(1)) !== COMPOUND) throw new Error('Not an NBT file');
  string();
  return compound();
}

/** A value to write, with the type it has in the file. */
export type NbtField =
  | { short: number } | { int: number } | { string: string } | { bytes: Uint8Array } | { ints: readonly number[] }
  | { compound: Record<string, NbtField> };

export function writeNbt(name: string, root: Record<string, NbtField>): Uint8Array {
  const parts: Uint8Array[] = [];
  const number = (size: 1 | 2 | 4, n: number) => {
    const view = new DataView(new ArrayBuffer(size));
    if (size === 1) view.setUint8(0, n);
    else if (size === 2) view.setUint16(0, n & 0xffff);
    else view.setInt32(0, n);
    parts.push(new Uint8Array(view.buffer));
  };
  const string = (s: string) => {
    const bytes = new TextEncoder().encode(s);
    number(2, bytes.length);
    parts.push(bytes);
  };
  const payload = (field: NbtField): void => {
    if ('short' in field) number(2, field.short);
    else if ('int' in field) number(4, field.int);
    else if ('string' in field) string(field.string);
    else if ('bytes' in field) {
      number(4, field.bytes.length);
      parts.push(field.bytes);
    } else if ('ints' in field) {
      number(4, field.ints.length);
      field.ints.forEach((n) => number(4, n));
    } else compound(field.compound);
  };
  const typeOf = (f: NbtField) => ('short' in f ? 2 : 'int' in f ? 3 : 'string' in f ? 8 : 'bytes' in f ? 7 : 'ints' in f ? 11 : COMPOUND);
  const compound = (fields: Record<string, NbtField>) => {
    for (const [key, field] of Object.entries(fields)) {
      number(1, typeOf(field));
      string(key);
      payload(field);
    }
    number(1, 0);
  };
  number(1, COMPOUND);
  string(name);
  compound(root);
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
