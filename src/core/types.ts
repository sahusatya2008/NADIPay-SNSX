/**
 * Shared domain types for the Nadi offline payment rail.
 *
 * All monetary values are integer paise. Never use floating point for money.
 */

export const PROFILES = {
  "rbi-offline": {
    id: "rbi-offline",
    label: "RBI offline framework (non UPI-Lite instrument)",
    perTxnPaise: 50_000, // Rs 500
    instrumentCapPaise: 200_000, // Rs 2,000
    maxValidityMs: 7 * 24 * 60 * 60 * 1000,
  },
  "upi-lite": {
    id: "upi-lite",
    label: "UPI Lite on-device wallet",
    perTxnPaise: 100_000, // Rs 1,000
    instrumentCapPaise: 500_000, // Rs 5,000
    maxValidityMs: 7 * 24 * 60 * 60 * 1000,
  },
} as const;

export type ProfileId = keyof typeof PROFILES;
export type Profile = (typeof PROFILES)[ProfileId];

export type KeyPairB64 = {
  publicKey: string;
  privateKey: string;
  keyId: string;
};

/** A bank/PSP-signed offline spend certificate — a digital note. */
export type Certificate = {
  v: 1;
  kind: "nadi-cert";
  id: string;
  serial: number;
  issuer: string;
  payer: string;
  value: number;
  profile: ProfileId;
  issuedAt: number;
  expiresAt: number;
  sig: string;
};

/** A payer-signed transfer of one certificate to a payee. */
export type Payment = {
  v: 1;
  kind: "nadi-payment";
  id: string;
  token: Certificate;
  amount: number;
  payee: string;
  memo: string;
  ts: number;
  nonce: string;
  payerSig: string;
};

/** Merchant-signed acceptance proof, carried by the gossip mesh. */
export type Receipt = {
  v: 1;
  kind: "nadi-receipt";
  payment: Payment;
  payeeSig: string;
  acceptedAt: number;
  hops: number;
  meshConfidence: number;
};

export type LedgerEntryType = "ISSUE" | "SPEND" | "ACCEPT" | "SETTLE" | "FLAG";

export type LedgerEntry = {
  seq: number;
  prevHash: string;
  hash: string;
  type: LedgerEntryType;
  payload: unknown;
  ts: number;
};

export type Decision = "ACCEPT" | "CAUTION" | "REJECT";

export type RiskResult = {
  decision: Decision;
  reasons: string[];
  /** 0..1 — merchant's confidence that this note has not been spent before. */
  confidence: number;
};

export type ConsentRecord = {
  version: string;
  payer: string;
  acceptedAt: number;
  profile: ProfileId;
  offlineEnabled: boolean;
  alertChannels: string[];
};

export type Alert = {
  id: string;
  payer: string;
  kind: "DEBIT" | "SETTLED" | "DOUBLE_SPEND" | "DISPUTE" | "EXPIRY";
  message: string;
  paymentId?: string;
  ts: number;
  delivered: boolean;
};
