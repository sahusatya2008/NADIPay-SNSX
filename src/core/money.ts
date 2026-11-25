import type { ProfileId } from "./types.ts";

export const PAISE_PER_RUPEE = 100;

/** Rs 250.75 -> "Rs 250.75" (always paise-exact, never rounded). */
export function formatINR(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / PAISE_PER_RUPEE);
  const rest = abs % PAISE_PER_RUPEE;
  return `${sign}Rs ${rupees.toLocaleString("en-IN")}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}

/**
 * Decide which fixed-value digital notes to mint at top-up.
 *
 * Fixed denominations (not a divisible balance) are what make offline double
 * spend bounded: each note is a bearer instrument with its own id, serial and
 * short expiry. A deliberately mixed make-up means a user can form almost any
 * whole-rupee amount exactly, without the merchant having to mint "change".
 */
export function planDenominations(amountPaise: number, profile: ProfileId): number[] {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new Error("amount must be positive integer paise");
  if (amountPaise % 1000 !== 0) throw new Error("offline notes are issued in Rs 10 steps");

  const fiveHundred = 50_000;
  const twoHundred = 20_000;
  const oneHundred = 10_000;

  const n500 = Math.floor(amountPaise / (2 * fiveHundred));
  let remaining = amountPaise - n500 * fiveHundred;
  const n200 = Math.floor(remaining / (2 * twoHundred));
  remaining -= n200 * twoHundred;

  const n100 = Math.floor(remaining / oneHundred);
  remaining -= n100 * oneHundred;
  if (remaining !== 0) throw new Error("amount cannot be decomposed into Rs 100 / 200 / 500 notes");

  // UPI Lite is allowed larger notes; the RBI offline profile stays conservative.
  const notes = [...Array(n500).fill(fiveHundred), ...Array(n200).fill(twoHundred), ...Array(n100).fill(oneHundred)];
  if (profile === "upi-lite" && notes.length > 0) {
    // Merge small change into fewer Rs 1,000-equivalents where possible.
    const merged: number[] = [];
    let i = 0;
    while (i < notes.length) {
      if (i + 9 < notes.length && notes.slice(i, i + 10).every((v) => v === oneHundred)) {
        merged.push(100_000);
        i += 10;
      } else {
        merged.push(notes[i]!);
        i += 1;
      }
    }
    return merged;
  }
  return notes;
}

/** Greedy exact-change selection. Spends lowest-value notes first to keep change available. */
export function selectExact(amountPaise: number, available: number[]): number[] | null {
  if (amountPaise % 1000 !== 0) return null;
  const counts = new Map<number, number>();
  for (const v of available) counts.set(v, (counts.get(v) ?? 0) + 1);
  const values = [...counts.keys()].sort((a, b) => a - b);
  const picked: number[] = [];
  let left = amountPaise;
  for (const v of values.reverse()) {
    const take = Math.min(counts.get(v) ?? 0, Math.floor(left / v));
    for (let i = 0; i < take; i += 1) {
      picked.push(v);
      left -= v;
    }
  }
  return left === 0 ? picked.sort((a, b) => a - b) : null;
}
