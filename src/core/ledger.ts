import { sha256, stableStringify } from "./canonical.ts";
import type { LedgerEntry, LedgerEntryType } from "./types.ts";

const GENESIS = "0".repeat(64);

function entryHash(entry: Omit<LedgerEntry, "hash">): string {
  return sha256(
    stableStringify({
      seq: entry.seq,
      prevHash: entry.prevHash,
      type: entry.type,
      payload: entry.payload,
      ts: entry.ts,
    }),
  );
}

/** Append-only, tamper-evident local log. One per device. */
export class HashLedger {
  entries: LedgerEntry[] = [];

  append(type: LedgerEntryType, payload: unknown, ts = Date.now()): LedgerEntry {
    const prevHash = this.entries.at(-1)?.hash ?? GENESIS;
    const entry = { seq: this.entries.length, prevHash, type, payload, ts, hash: "" };
    entry.hash = entryHash(entry);
    this.entries.push(entry);
    return entry;
  }

  get head(): string {
    return this.entries.at(-1)?.hash ?? GENESIS;
  }

  verify(): boolean {
    return verifyChain(this.entries);
  }
}

export function verifyChain(entries: LedgerEntry[]): boolean {
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    if (e.seq !== i || e.prevHash !== prev) return false;
    if (entryHash(e) !== e.hash) return false;
    prev = e.hash;
  }
  return true;
}
