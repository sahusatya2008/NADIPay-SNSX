import type { Bloom } from "./bloom.ts";
import type { Decision, RiskResult } from "./types.ts";

export type RiskContext = {
  now: number;
  certCheck: { ok: boolean; reason?: string };
  payerSigValid: boolean;
  tokenId: string;
  amountPaise: number;
  noteValuePaise: number;
  perTxnPaise: number;
  outstandingPaise: number;
  instrumentCapPaise: number;
  merchantDailyPaise: number;
  merchantDailyCapPaise: number;
  /** This merchant's own, exact set of already-accepted note ids. */
  exactSpent: Set<string>;
  /** Merged Bloom filter of note ids seen by nearby merchants. */
  spentBloom: Bloom;
  /** How many independent nearby merchants contributed to the filter. */
  meshPeers: number;
  /** Absolute difference between local clock and the payment timestamp. */
  clockSkewMs: number;
};

/**
 * Runs entirely on the merchant's device. It never contacts a server.
 *
 * The key idea: a definitive double spend is rejected outright, a *possible*
 * one (Bloom hit) is flagged as CAUTION rather than silently accepted, and a
 * merchant with no local peers is told how under-informed it is.
 */
export function evaluate(ctx: RiskContext): RiskResult {
  const reasons: string[] = [];
  let decision: Decision = "ACCEPT";
  let confidence = 0.62 + 0.28 * Math.min(ctx.meshPeers / 6, 1) - 0.1 * ctx.spentBloom.falsePositiveRate();
  confidence = Math.max(0, Math.min(1, confidence));

  if (!ctx.certCheck.ok) {
    return { decision: "REJECT", reasons: [`issuer certificate: ${ctx.certCheck.reason ?? "invalid"}`], confidence: 0 };
  }
  if (!ctx.payerSigValid) {
    return { decision: "REJECT", reasons: ["payer signature invalid"], confidence: 0 };
  }
  if (ctx.amountPaise !== ctx.noteValuePaise) {
    return { decision: "REJECT", reasons: ["payment amount does not match the note's face value"], confidence: 0 };
  }
  if (ctx.amountPaise <= 0 || ctx.amountPaise > ctx.perTxnPaise) {
    return { decision: "REJECT", reasons: ["amount outside permitted offline limit"], confidence: 0 };
  }
  if (ctx.outstandingPaise + ctx.amountPaise > ctx.instrumentCapPaise) {
    return { decision: "REJECT", reasons: ["would breach instrument-wide offline cap"], confidence: 0 };
  }
  if (ctx.merchantDailyPaise + ctx.amountPaise > ctx.merchantDailyCapPaise) {
    return { decision: "REJECT", reasons: ["merchant acceptance limit reached"], confidence: 0 };
  }
  if (ctx.clockSkewMs > 5 * 60 * 1000) {
    decision = "CAUTION";
    reasons.push("device clock differs from payment time by over 5 minutes");
    confidence = Math.min(confidence, 0.55);
  }

  if (ctx.exactSpent.has(ctx.tokenId)) {
    return { decision: "REJECT", reasons: ["note already accepted by this merchant (definitive double spend)"], confidence: 0 };
  }

  if (ctx.spentBloom.mightContain(ctx.tokenId)) {
    decision = "REJECT";
    reasons.push("note appears in nearby merchants' spent-note filter — suspected double spend");
    confidence = 0.08;
  }

  if (decision === "ACCEPT" && ctx.meshPeers === 0 && ctx.amountPaise > ctx.perTxnPaise / 2) {
    decision = "CAUTION";
    reasons.push("no nearby merchant peers — limited double-spend visibility for a large note");
  }

  if (reasons.length === 0) reasons.push("certificate, signature, limits and local spent-note set all clear");
  return { decision, reasons, confidence: Math.round(confidence * 100) / 100 };
}
