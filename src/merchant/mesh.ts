import { Bloom } from "../core/bloom.ts";
import type { Receipt, Terminal } from "./terminal.ts";

const FILTER_CAPACITY = 300;
const MAX_HOPS = 3;

export type EncounterResult = {
  mergedFilter: boolean;
  receiptsLearned: number;
  aPeerCount: number;
  bPeerCount: number;
};

/**
 * Simulated BLE proximity encounter between two shopkeepers.
 *
 * In production this is a BLE advertisement + short GATT exchange. Both sides
 * swap a 256-byte spent-note filter and any settlement receipts they are
 * carrying. No internet, no central server, no special hardware beyond BLE.
 */
export function encounter(a: Terminal, b: Terminal): EncounterResult {
  const beforeA = a.receipts.size;
  const beforeB = b.receipts.size;

  for (const [source, target] of [
    [a, b],
    [b, a],
  ] as const) {
    const incoming = Bloom.fromSnapshot(source.spentBloom.toSnapshot());
    const candidate = target.spentBloom.clone().merge(incoming);
    if (candidate.estimateCount() <= FILTER_CAPACITY) {
      target.spentBloom = candidate;
      target.peerIds.add(source.id);
      for (const peer of source.peerIds) target.peerIds.add(peer);
    }

    for (const [id, receipt] of source.receipts) {
      if (!target.receipts.has(id) && receipt.hops < MAX_HOPS) {
        target.receipts.set(id, { ...receipt, hops: receipt.hops + 1 });
      }
    }
  }

  return {
    mergedFilter: true,
    receiptsLearned: b.receipts.size - beforeB + (a.receipts.size - beforeA),
    aPeerCount: a.peerIds.size,
    bPeerCount: b.peerIds.size,
  };
}

/** Everyone at the same market meets everyone — used at market open. */
export function marketSync(terminals: Terminal[]): void {
  for (let i = 0; i < terminals.length; i += 1) {
    for (let j = i + 1; j < terminals.length; j += 1) encounter(terminals[i]!, terminals[j]!);
  }
}

/** All unique receipts held by a set of devices, ready for one online upload. */
export function collectReceipts(terminals: Terminal[]): Receipt[] {
  const all = new Map<string, Receipt>();
  for (const terminal of terminals) {
    for (const [id, receipt] of terminal.receipts) {
      const existing = all.get(id);
      if (!existing || receipt.hops < existing.hops) all.set(id, receipt);
    }
  }
  return [...all.values()];
}
