import { sha256, stableStringify } from "./canonical.ts";
import type { Payment } from "./types.ts";

const PREFIX = "NADI1.";

/**
 * Compact, text-only payment intent. It fits in a QR image, a BLE advert's
 * follow-up packet, an SMS, or can be read aloud in short groups for a
 * feature-phone/IVR flow. No NFC hardware required.
 */
export function encodeIntent(payment: Payment): string {
  const payload = Buffer.from(stableStringify(payment), "utf8").toString("base64url");
  const check = sha256(payload).slice(0, 8);
  return `${PREFIX}${check}.${payload}`;
}

export function decodeIntent(encoded: string): Payment {
  if (!encoded.startsWith(PREFIX)) throw new Error("not a Nadi intent");
  const [check, payload] = encoded.slice(PREFIX.length).split(".");
  if (!check || !payload || sha256(payload).slice(0, 8) !== check) throw new Error("intent checksum failed");
  const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Payment;
  if (value.kind !== "nadi-payment" || value.v !== 1) throw new Error("unsupported intent");
  return value;
}

/** Group a long intent into short spoken/IVR-friendly chunks. */
export function audioChunks(encoded: string, size = 12): string[] {
  const out: string[] = [];
  for (let i = 0; i < encoded.length; i += size) out.push(encoded.slice(i, i + size));
  return out;
}

/** For QR codes that want a URI scheme. */
export function nadiUri(payment: Payment): string {
  return `nadi://pay?d=${encodeIntent(payment)}`;
}
