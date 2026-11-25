import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as edSign,
  verify as edVerify,
} from "node:crypto";
import { sha256, stableStringify } from "./canonical.ts";
import type { KeyPairB64 } from "./types.ts";

/** Ed25519 — small keys, fast verification, safe on low-end devices. */
export function generateKeyPair(label: string): KeyPairB64 {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyB64 = publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const privateKeyB64 = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
  void label; // label is for human debug output only; keyId is content-derived.
  return {
    publicKey: publicKeyB64,
    privateKey: privateKeyB64,
    keyId: sha256(publicKeyB64).slice(0, 16),
  };
}

function privateKeyFrom(b64: string) {
  return createPrivateKey({ key: Buffer.from(b64, "base64"), format: "der", type: "pkcs8" });
}

function publicKeyFrom(b64: string) {
  return createPublicKey({ key: Buffer.from(b64, "base64"), format: "der", type: "spki" });
}

/** Sign the canonical (stable-serialized) representation of any value. */
export function signValue(value: unknown, privateKeyB64: string): string {
  return edSign(null, Buffer.from(stableStringify(value), "utf8"), privateKeyFrom(privateKeyB64)).toString("base64");
}

/** Verify a signature produced by signValue. Never throws on bad input. */
export function verifyValue(value: unknown, signature: string, publicKeyB64: string): boolean {
  try {
    return edVerify(
      null,
      Buffer.from(stableStringify(value), "utf8"),
      publicKeyFrom(publicKeyB64),
      Buffer.from(signature, "base64"),
    );
  } catch {
    return false;
  }
}

export function nonce(bytes = 12): string {
  return randomBytes(bytes).toString("base64url");
}
