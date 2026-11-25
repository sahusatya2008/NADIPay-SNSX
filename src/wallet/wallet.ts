import { sha256, stableStringify } from "../core/canonical.ts";
import { mintCertificates, type Issuer } from "../core/certificate.ts";
import { signValue, verifyValue } from "../core/crypto.ts";
import { HashLedger } from "../core/ledger.ts";
import { formatINR, selectExact } from "../core/money.ts";
import { PROFILES } from "../core/types.ts";
import type { Certificate, ConsentRecord, KeyPairB64, Payment, ProfileId } from "../core/types.ts";

export type Wallet = {
  keyPair: KeyPairB64;
  keyId: string;
  profile: ProfileId;
  consent: ConsentRecord | null;
  notes: Certificate[];
  spentIds: Set<string>;
  unsettled: Map<string, number>; // paymentId -> paise
  nextSerial: number;
  ledger: HashLedger;
  alerts: string[];
};

export function createWallet(keyPair: KeyPairB64, profile: ProfileId): Wallet {
  return {
    keyPair,
    keyId: keyPair.keyId,
    profile,
    consent: null,
    notes: [],
    spentIds: new Set(),
    unsettled: new Map(),
    nextSerial: 1,
    ledger: new HashLedger(),
    alerts: [],
  };
}

/** Explicit, versioned consent is mandatory before offline spending is enabled. */
export function enableOffline(wallet: Wallet, termsVersion: string, now = Date.now()): ConsentRecord {
  const consent: ConsentRecord = {
    version: termsVersion,
    payer: wallet.keyId,
    acceptedAt: now,
    profile: wallet.profile,
    offlineEnabled: true,
    alertChannels: ["in-app", "sms"],
  };
  wallet.consent = consent;
  wallet.ledger.append("ISSUE", { kind: "CONSENT", consent }, now);
  return consent;
}

/**
 * ONLINE-ONLY. Adds value to the offline float. `afaOk` represents the bank's
 * additional factor of authentication (UPI PIN / biometric) at top-up.
 */
export function topUp(wallet: Wallet, issuer: Issuer, amountPaise: number, now: number, afaOk: boolean): Certificate[] {
  if (!wallet.consent?.offlineEnabled) throw new Error("offline payments not enabled — consent required");
  if (!afaOk) throw new Error("AFA required for replenishment (RBI offline framework, clause v)");
  const fresh = mintCertificates(issuer, wallet.keyId, wallet.profile, amountPaise, now, wallet.nextSerial);
  wallet.nextSerial += fresh.length;
  wallet.notes.push(...fresh);
  wallet.ledger.append("ISSUE", { amountPaise, count: fresh.length, issuer: issuer.keyId }, now);
  return fresh;
}

/**
 * OFFLINE. Spends one or more notes to make the exact amount.
 * Notes are selected in ascending serial order — a bill payer cannot cherry-pick
 * which certificate to reuse, which bounds deterministic double-spend attacks.
 */
export function pay(wallet: Wallet, payeeKeyId: string, amountPaise: number, memo: string, now = Date.now()): Payment[] {
  if (!wallet.consent?.offlineEnabled) throw new Error("offline payments not enabled");
  const amounts = wallet.notes.map((n) => n.value);
  const chosen = selectExact(amountPaise, amounts);
  if (!chosen) throw new Error(`cannot make exact change for ${formatINR(amountPaise)} offline`);

  const used = new Map<string, Certificate>();
  for (const value of chosen) {
    const cert = wallet.notes
      .filter((n) => n.value === value && !used.has(n.id))
      .sort((a, b) => a.serial - b.serial)[0];
    if (cert) used.set(cert.id, cert);
  }
  if ([...used.values()].reduce((s, c) => s + c.value, 0) !== amountPaise) throw new Error("change selection failed");

  const payments: Payment[] = [];
  for (const cert of [...used.values()].sort((a, b) => a.serial - b.serial)) {
    const payment = createPayment(wallet, cert, payeeKeyId, memo, now);
    payments.push(payment);

    wallet.notes = wallet.notes.filter((n) => n.id !== cert.id);
    wallet.spentIds.add(cert.id);
    wallet.unsettled.set(payment.id, cert.value);
    wallet.ledger.append("SPEND", { paymentId: payment.id, tokenId: cert.id, payee: payeeKeyId, amountPaise }, now);
  }
  return payments;
}

/** Sign a transfer of a specific note. Exported so tests can model a dishonest wallet. */
export function createPayment(wallet: Wallet, cert: Certificate, payeeKeyId: string, memo: string, now = Date.now()): Payment {
  const base = {
    v: 1 as const,
    kind: "nadi-payment" as const,
    token: cert,
    amount: cert.value,
    payee: payeeKeyId,
    memo,
    ts: now,
    nonce: sha256(stableStringify({ serial: cert.serial, payee: payeeKeyId, ts: now, memo })).slice(0, 24),
  };
  const id = sha256(stableStringify({ ...base, domain: "nadi-payment-id-v1" }));
  const payment: Payment = { ...base, id, payerSig: "" };
  payment.payerSig = signValue(unsigned(payment), wallet.keyPair.privateKey);
  return payment;
}

function unsigned(payment: Payment) {
  const { payerSig: _sig, id: _id, ...rest } = payment;
  void _sig;
  void _id;
  return rest;
}

export function verifyPaymentSignature(payment: Payment, payerPublicKey: string): boolean {
  return verifyValue(unsigned(payment), payment.payerSig, payerPublicKey);
}

export function walletFloat(wallet: Wallet): number {
  return wallet.notes.reduce((sum, n) => sum + n.value, 0);
}

export function walletOutstanding(wallet: Wallet): number {
  return [...wallet.unsettled.values()].reduce((sum, v) => sum + v, 0);
}

export function markSettled(wallet: Wallet, paymentIds: string[]): void {
  for (const id of paymentIds) wallet.unsettled.delete(id);
}
