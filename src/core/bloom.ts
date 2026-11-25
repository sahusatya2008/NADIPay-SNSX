import { sha256 } from "./canonical.ts";

export type BloomSnapshot = {
  m: number;
  k: number;
  bits: string; // base64
};

/**
 * Compact probabilistic set of spent note ids.
 *
 * A 256-byte filter with 5 hashes holds ~250 note ids at ~1% false positives.
 * That is small enough to ride in a BLE advertisement or a QR image, which is
 * what lets two shopkeepers who never installed a special app compare notes.
 */
export class Bloom {
  private bytes: Uint8Array;
  readonly m: number;
  readonly k: number;

  constructor(m = 2048, k = 5, bytes?: Uint8Array) {
    this.m = m;
    this.k = k;
    this.bytes = bytes ? new Uint8Array(bytes) : new Uint8Array(Math.ceil(m / 8));
  }

  private hashes(item: string): [number, number] {
    const h = sha256(`nadi-spent-v1|${item}`);
    return [parseInt(h.slice(0, 8), 16), parseInt(h.slice(8, 16), 16)];
  }

  private positions(item: string): number[] {
    const [h1, h2] = this.hashes(item);
    const out: number[] = [];
    for (let i = 0; i < this.k; i += 1) out.push((h1 + i * h2 + i * i) % this.m);
    return out;
  }

  add(item: string): this {
    for (const p of this.positions(item)) {
      this.bytes[p >> 3]! |= 1 << (p & 7);
    }
    return this;
  }

  addAll(items: Iterable<string>): this {
    for (const item of items) this.add(item);
    return this;
  }

  mightContain(item: string): boolean {
    return this.positions(item).every((p) => (this.bytes[p >> 3]! & (1 << (p & 7))) !== 0);
  }

  /** Bitwise OR — safe because both filters use the same m and k. */
  merge(other: Bloom): this {
    if (other.m !== this.m || other.k !== this.k) throw new Error("incompatible bloom filters");
    for (let i = 0; i < this.bytes.length; i += 1) this.bytes[i]! |= other.bytes[i]!;
    return this;
  }

  estimateCount(): number {
    let set = 0;
    for (let i = 0; i < this.m; i += 1) {
      if (this.bytes[i >> 3]! & (1 << (i & 7))) set += 1;
    }
    const zeros = this.m - set;
    if (zeros === 0) return this.m;
    return Math.round((-this.m / this.k) * Math.log(zeros / this.m));
  }

  falsePositiveRate(): number {
    const n = this.estimateCount();
    return Math.pow(1 - Math.exp((-this.k * n) / this.m), this.k);
  }

  toSnapshot(): BloomSnapshot {
    return { m: this.m, k: this.k, bits: Buffer.from(this.bytes).toString("base64") };
  }

  static fromSnapshot(s: BloomSnapshot): Bloom {
    if (s.m % 8 !== 0) throw new Error("filter size must be byte aligned");
    return new Bloom(s.m, s.k, new Uint8Array(Buffer.from(s.bits, "base64")));
  }

  clone(): Bloom {
    return Bloom.fromSnapshot(this.toSnapshot());
  }
}
