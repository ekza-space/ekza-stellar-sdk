/**
 * Minimal, dependency-free Borsh reader + base58 codec.
 *
 * Anchor accounts are Borsh-serialized behind an 8-byte discriminator. Rather
 * than pull in `@coral-xyz/anchor` (and `@solana/web3.js`) — which would couple
 * the offline build/test path to a heavy dependency tree — we decode the few
 * account shapes we care about by hand. The layout is taken straight from the
 * regenerated IDL (`solana_ekza_arena.json`).
 *
 * Only the subset of Borsh that the Ekza Arena accounts use is implemented:
 * fixed integers, bool, string, pubkey (32 bytes), vec<T>, and enums.
 */

const BS58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Encode raw bytes to a base58 string (Bitcoin/Solana alphabet). */
export function bs58Encode(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  // Leading zero bytes encode as leading '1's and are excluded from the
  // numeric portion (canonical base58 — avoids a spurious extra digit).
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;

  const digits: number[] = [];
  for (let b = zeros; b < bytes.length; b += 1) {
    let carry = bytes[b];
    for (let i = 0; i < digits.length; i += 1) {
      carry += digits[i] << 8;
      digits[i] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }

  let out = "1".repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i -= 1) out += BS58_ALPHABET[digits[i]];
  return out;
}

/** Decode a base58 string to raw bytes. */
export function bs58Decode(value: string): Uint8Array {
  if (value.length === 0) return new Uint8Array(0);
  // Leading '1's are leading zero bytes; exclude them from the numeric portion.
  let zeros = 0;
  while (zeros < value.length && value[zeros] === "1") zeros += 1;

  const bytes: number[] = [];
  for (let c = zeros; c < value.length; c += 1) {
    let carry = BS58_ALPHABET.indexOf(value[c]);
    if (carry < 0) throw new Error(`invalid base58 char: ${value[c]}`);
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }

  const out = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[zeros + i] = bytes[bytes.length - 1 - i];
  }
  return out;
}

/** Decode a standard base64 string to raw bytes (Node + browser safe). */
export function base64Decode(value: string): Uint8Array {
  if (typeof atob === "function") {
    const bin = atob(value);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  // Node fallback
  return new Uint8Array(Buffer.from(value, "base64"));
}

/** Sequential cursor over a byte buffer with little-endian integer reads. */
export class BorshReader {
  private offset = 0;
  private readonly view: DataView;
  private readonly textDecoder = new TextDecoder();

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get position(): number {
    return this.offset;
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  skip(count: number): void {
    this.offset += count;
  }

  u8(): number {
    const value = this.view.getUint8(this.offset);
    this.offset += 1;
    return value;
  }

  bool(): boolean {
    return this.u8() !== 0;
  }

  i16(): number {
    const value = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return value;
  }

  u16(): number {
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return value;
  }

  u32(): number {
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }

  i32(): number {
    const value = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return value;
  }

  u64(): bigint {
    const value = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    return value;
  }

  /** Read N raw bytes. */
  fixed(length: number): Uint8Array {
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }

  /** Borsh string: u32 length prefix + utf-8 bytes. */
  string(): string {
    const len = this.view.getUint32(this.offset, true);
    this.offset += 4;
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return this.textDecoder.decode(slice);
  }

  /** 32-byte pubkey → base58 string. */
  pubkey(): string {
    return bs58Encode(this.fixed(32));
  }

  /** Borsh vec<T>: u32 length prefix + N elements. */
  vec<T>(readElem: (reader: BorshReader) => T): T[] {
    const len = this.view.getUint32(this.offset, true);
    this.offset += 4;
    const out: T[] = [];
    for (let i = 0; i < len; i += 1) out.push(readElem(this));
    return out;
  }

  /** Enum discriminant (the leading u8 variant index). */
  enumIndex(): number {
    return this.u8();
  }
}
