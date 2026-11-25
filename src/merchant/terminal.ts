import { Bloom } from "../core/bloom.ts";
import { verifyCertificate, type IssuerRegistry } from "../core/certificate.ts";
import { signValue, verifyValue } from "../core/crypto.ts";
import { HashLedger } from "../core/ledger.ts";
import { evaluate, type RiskContext } from "../core/risk.ts";
import { PROFILES } from "../core/types.ts";
import type { Payment, ProfileId, Receipt, RiskResult } from "../core/types.ts";
import { verifyPaymentSignature } from "../wallet/wallet.ts";

export type PayerResolver = (keyId: string) => string | null;

export type Terminal = {
  id: string;
  keyId: string;
  keyPair: { publicKey: string; privateKey: string; keyId: string };
  profile: ProfileId;
  issuerRegistry: IssuerRegistry;
  payerResolver: PayerResolver;
  ledger: HashLedger;
  exactSpent: Set<string>;
  spentBloom: Bloom;
  peerIds: Set<string>;
  receipts: Map<string, Receipt>;
  dailyPaise: number;
  outstandingByPayer: Map<string, number>;
};

export function createTerminal(
  id: string,
  keyPair: Terminal["keyPair"],
  profile: ProfileId,
  issuerRegistry: IssuerRegistry,
  payerResolver: PayerResolver,
): Terminal {
  return {
    id,
    keyId: keyPair.keyId,
    keyPair,
    profile,
    issuerRegistry,
    payerResolver,
    ledger: new HashLedger(),
    exactSpent: new Set(),
    spentBloom: new Bloom(2048, 5),
    peerIds: new Set(),
    receipts: new Map(),
    dailyPaise: 0,
    outstandingByPayer: new Map(),
  };
}

export type AcceptOptions = {
  now?: number;
  acceptCaution?: boolean;
};

export type AcceptResult = {
  accepted: boolean;
  risk: RiskResult;
  receipt?: Receipt;
};

/**
 * Fully offline acceptance. Verifies two signatures, the issuer certificate,
 * RBI-mandated limits, the merchant's exact spent set, and the local trust mesh.
 */
export function acceptPayment(terminal: Terminal, payment: Payment, options: AcceptOptions = {}): AcceptResult {
  const now = options.now ?? Date.now();
  const certCheck = verifyCertificate(payment.token, terminal.issuerRegistry, now);
  const payerPublicKey = terminal.payerResolver(payment.token.payer);
  const payerSigValid = payerPublicKey ? verifyPaymentSignature(payment, payerPublicKey) : false;
  const limits = PROFILES[terminal.profile];
  const outstanding = terminal.outstandingByPayer.get(payment.token.payer) ?? 0;

  const ctx: RiskContext = {
    now,
    tokenId: payment.token.id,
    certCheck,
    payerSigValid,
    noteValuePaise: payment.token.value,
    amountPaise: payment.amount,
    perTxnPaise: limits.perTxnPaise,
    outstandingPaise: outstanding,
    instrumentCapPaise: limits.instrumentCapPaise,
    merchantDailyPaise: terminal.dailyPaise,
    merchantDailyCapPaise: limits.instrumentCapPaise * 4,
    exactSpent: terminal.exactSpent,
    spentBloom: terminal.spentBloom,
    meshPeers: terminal.peerIds.size,
    clockSkewMs: Math.abs(now - payment.ts),
  };

  const risk = evaluate(ctx);
  const accepted = risk.decision === "ACCEPT" || (risk.decision === "CAUTION" && options.acceptCaution === true);

  if (!accepted) {
    terminal.ledger.append("FLAG", { paymentId: payment.id, reasons: risk.reasons }, now);
    return { accepted: false, risk };
  }

  const receiptBase = {
    v: 1 as const,
    kind: "nadi-receipt" as const,
    payment,
    acceptedAt: now,
    hops: 0,
    meshConfidence: risk.confidence,
  };
  const receipt: Receipt = { ...receiptBase, payeeSig: "" };
  // Sign only the immutable acceptance facts. `hops` is mutable routing
  // metadata incremented by every device that carries the receipt.
  receipt.payeeSig = signValue(
    { v: receiptBase.v, kind: receiptBase.kind, payment, acceptedAt: now },
    terminal.keyPair.privateKey,
  );

  terminal.receipts.set(payment.id, receipt);
  terminal.exactSpent.add(payment.token.id);
  terminal.spentBloom.add(payment.token.id);
  terminal.dailyPaise += payment.amount;
  terminal.outstandingByPayer.set(payment.token.payer, outstanding + payment.amount);
  terminal.ledger.append("ACCEPT", { paymentId: payment.id, tokenId: payment.token.id, amountPaise: payment.amount }, now);

  return { accepted: true, risk, receipt };
}

/** Verify a receipt carried by gossip without trusting the carrier. */
export function verifyReceipt(receipt: Receipt, payerResolver: PayerResolver, payeeResolver: PayerResolver): boolean {
  if (receipt.hops > 3) return false;
  const payerKey = payerResolver(receipt.payment.token.payer);
  const payeeKey = payeeResolver(receipt.payment.payee);
  if (!payerKey || !payeeKey) return false;
  if (!verifyPaymentSignature(receipt.payment, payerKey)) return false;
  const body = {
    v: receipt.v,
    kind: receipt.kind,
    payment: receipt.payment,
    acceptedAt: receipt.acceptedAt,
  };
  return receipt.kind === "nadi-receipt" && verifyValue(body, receipt.payeeSig, payeeKey);
}
