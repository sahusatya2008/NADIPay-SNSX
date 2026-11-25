import { sha256, stableStringify } from "./canonical.ts";
import { signValue, verifyValue } from "./crypto.ts";
import { planDenominations } from "./money.ts";
import { PROFILES } from "./types.ts";
import type { Certificate, KeyPairB64, ProfileId } from "./types.ts";

export type Issuer = {
  name: string;
  keyId: string;
  keyPair: KeyPairB64;
};

export type IssuerRegistry = {
  resolve: (keyId: string) => string | null; // keyId -> Ed25519 public key (base64 DER)
};

export function createIssuer(name: string, keyPair: KeyPairB64): Issuer {
  return { name, keyId: keyPair.keyId, keyPair };
}

function unsigned(cert: Certificate) {
  const { sig: _sig, id: _id, ...rest } = cert;
  void _sig;
  void _id;
  return rest;
}

/**
 * Mint a set of fixed-value offline notes. This is the ONLY place value enters
 * the offline world, and it runs online with an additional factor of
 * authentication (the caller is expected to have checked AFA + consent).
 */
export function mintCertificates(
  issuer: Issuer,
  payerKeyId: string,
  profile: ProfileId,
  amountPaise: number,
  now: number,
  startSerial: number,
): Certificate[] {
  const limits = PROFILES[profile];
  if (amountPaise > limits.instrumentCapPaise) {
    throw new Error(`top-up ${amountPaise} exceeds instrument cap ${limits.instrumentCapPaise}`);
  }

  return planDenominations(amountPaise, profile).map((value, index) => {
    const serial = startSerial + index;
    const base = {
      v: 1 as const,
      kind: "nadi-cert" as const,
      serial,
      issuer: issuer.keyId,
      payer: payerKeyId,
      value,
      profile,
      issuedAt: now,
      expiresAt: now + limits.maxValidityMs,
    };
    const id = sha256(stableStringify({ ...base, domain: "nadi-cert-id-v1" }));
    const cert: Certificate = { ...base, id, sig: "" };
    cert.sig = signValue(unsigned(cert), issuer.keyPair.privateKey);
    return cert;
  });
}

/** Full offline verification — no network, no database, just the issuer key. */
export function verifyCertificate(cert: Certificate, registry: IssuerRegistry, now: number): { ok: boolean; reason?: string } {
  if (cert.v !== 1 || cert.kind !== "nadi-cert") return { ok: false, reason: "bad certificate shape" };
  if (!Number.isInteger(cert.value) || cert.value <= 0) return { ok: false, reason: "bad value" };
  if (cert.expiresAt <= now) return { ok: false, reason: "certificate expired" };
  if (cert.issuedAt > now + 60_000) return { ok: false, reason: "certificate issued in the future" };

  const profile = PROFILES[cert.profile];
  if (!profile) return { ok: false, reason: "unknown profile" };
  if (cert.value > profile.perTxnPaise) return { ok: false, reason: "note exceeds per-transaction limit" };

  const expectedId = sha256(stableStringify({ ...unsigned(cert), domain: "nadi-cert-id-v1" }));
  if (expectedId !== cert.id) return { ok: false, reason: "certificate id mismatch" };

  const publicKey = registry.resolve(cert.issuer);
  if (!publicKey) return { ok: false, reason: "unknown issuer" };
  if (!verifyValue(unsigned(cert), cert.sig, publicKey)) return { ok: false, reason: "invalid issuer signature" };

  return { ok: true };
}

export function certificateFingerprint(cert: Certificate): string {
  return sha256(cert.id);
}
