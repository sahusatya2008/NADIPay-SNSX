/**
 * Nadi browser crypto — a faithful, dependency-light mirror of the Node core.
 *
 * Everything here runs locally. A payment signed by this module can be verified
 * by the server weeks later because the canonical encoding and Ed25519 message
 * format are identical.
 */
const nacl = globalThis.nacl;
const enc = new TextEncoder();
const dec = new TextDecoder();

const ED25519_SPKI_PREFIX = Uint8Array.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00]);

export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

export function bytesToB64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

export function b64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function b64url(bytes) {
  return bytesToB64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function b64urlToBytes(value) {
  const b64 = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (value.length % 4)) % 4);
  return b64ToBytes(b64);
}

export async function sha256Hex(data) {
  const bytes = typeof data === "string" ? enc.encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function rawToSpki(raw) {
  const der = new Uint8Array(ED25519_SPKI_PREFIX.length + raw.length);
  der.set(ED25519_SPKI_PREFIX, 0);
  der.set(raw, ED25519_SPKI_PREFIX.length);
  return bytesToB64(der);
}

export function spkiToRaw(spkiB64) {
  const der = b64ToBytes(spkiB64);
  return der.subarray(der.length - 32);
}

export function generateDeviceKey() {
  const pair = nacl.sign.keyPair();
  return {
    publicKey: rawToSpki(pair.publicKey),
    secretKey: bytesToB64(pair.secretKey),
    publicKeyRaw: bytesToB64(pair.publicKey),
  };
}

export async function keyIdFromSpki(spkiB64) {
  return (await sha256Hex(spkiB64)).slice(0, 16);
}

export function signValue(value, secretKeyB64) {
  return bytesToB64(nacl.sign.detached(enc.encode(stableStringify(value)), b64ToBytes(secretKeyB64)));
}

export function verifyValue(value, signatureB64, spkiB64) {
  try {
    return nacl.sign.detached.verify(enc.encode(stableStringify(value)), b64ToBytes(signatureB64), spkiToRaw(spkiB64));
  } catch {
    return false;
  }
}

// ── Notes ────────────────────────────────────────────────────────────────────
export function unsignedCert(cert) {
  const { sig, id, ...rest } = cert;
  return rest;
}

export function unsignedPayment(payment) {
  const { payerSig, id, ...rest } = payment;
  return rest;
}

export async function verifyCertificate(cert, issuerPublicKeyB64, nowMs = Date.now()) {
  if (cert?.v !== 1 || cert?.kind !== "nadi-cert") return { ok: false, reason: "Malformed certificate" };
  if (!Number.isInteger(cert.value) || cert.value <= 0) return { ok: false, reason: "Invalid note value" };
  if (cert.expiresAt <= nowMs) return { ok: false, reason: "This note has expired" };
  if (cert.issuedAt > nowMs + 60_000) return { ok: false, reason: "Note is not valid yet" };
  const expected = await sha256Hex(stableStringify({ ...unsignedCert(cert), domain: "nadi-cert-id-v1" }));
  if (expected !== cert.id) return { ok: false, reason: "Certificate id mismatch" };
  if (!verifyValue(unsignedCert(cert), cert.sig, issuerPublicKeyB64)) return { ok: false, reason: "Issuer signature invalid" };
  return { ok: true };
}

export async function verifyPaymentSignature(payment, payerPublicKeyB64) {
  const expected = await sha256Hex(stableStringify({ ...unsignedPayment(payment), domain: "nadi-payment-id-v1" }));
  if (expected !== payment.id) return false;
  return verifyValue(unsignedPayment(payment), payment.payerSig, payerPublicKeyB64);
}

export async function createPayment({ note, payeeKeyId, payerSecretKey, memo = "", nowMs = Date.now() }) {
  const cert = note.cert;
  const nonce = (await sha256Hex(stableStringify({ serial: cert.serial, payee: payeeKeyId, ts: nowMs, memo }))).slice(0, 24);
  const base = {
    v: 1,
    kind: "nadi-payment",
    token: cert,
    amount: cert.value,
    payee: payeeKeyId,
    memo,
    ts: nowMs,
    nonce,
  };
  const id = await sha256Hex(stableStringify({ ...base, domain: "nadi-payment-id-v1" }));
  const payment = { ...base, id };
  payment.payerSig = signValue(base, payerSecretKey);
  return payment;
}

export function createReceipt(terminal, payment, acceptedAt, confidence) {
  const body = { v: 1, kind: "nadi-receipt", payment, acceptedAt };
  const payeeSig = signValue(body, terminal.secretKey);
  return { ...body, payeeSig, hops: 0, meshConfidence: confidence };
}

export function verifyReceiptSignature(receipt, terminalPublicKeyB64) {
  const body = { v: 1, kind: "nadi-receipt", payment: receipt.payment, acceptedAt: receipt.acceptedAt };
  return verifyValue(body, receipt.payeeSig, terminalPublicKeyB64);
}

// ── Intent codec ─────────────────────────────────────────────────────────────
const INTENT_PREFIX = "NADIWEB1.";

export async function encodeIntent(payments, payerPublicKey) {
  const list = Array.isArray(payments) ? payments : [payments];
  const payload = JSON.stringify({ ps: list, k: payerPublicKey });
  const bytes = enc.encode(payload);
  const check = (await sha256Hex(bytes)).slice(0, 8);
  return `${INTENT_PREFIX}${check}.${b64url(bytes)}`;
}

export function decodeIntent(encoded) {
  if (!encoded.startsWith(INTENT_PREFIX)) throw new Error("This is not a Nadi payment code");
  const rest = encoded.slice(INTENT_PREFIX.length);
  const dot = rest.indexOf(".");
  if (dot < 0) throw new Error("Malformed payment code");
  const check = rest.slice(0, dot);
  const payload = rest.slice(dot + 1);
  return { check, payload };
}

export async function readIntent(encoded) {
  const { check, payload } = decodeIntent(encoded);
  const bytes = b64urlToBytes(payload);
  const actual = (await sha256Hex(bytes)).slice(0, 8);
  if (actual !== check) throw new Error("Payment code checksum failed");
  const parsed = JSON.parse(dec.decode(bytes));
  const payments = parsed?.ps ?? (parsed?.p ? [parsed.p] : []);
  if (!Array.isArray(payments) || payments.length === 0 || payments.some((p) => p.kind !== "nadi-payment")) {
    throw new Error("Unsupported payment code");
  }
  return { payments, payerPublicKey: parsed.k };
}

// ── Change-making ────────────────────────────────────────────────────────────
export function selectExact(amountPaise, availableValues) {
  if (amountPaise % 1000 !== 0) return null;
  const counts = new Map();
  for (const v of availableValues) counts.set(v, (counts.get(v) ?? 0) + 1);
  const values = [...counts.keys()].sort((a, b) => b - a);
  const picked = [];
  let left = amountPaise;
  for (const v of values) {
    const take = Math.min(counts.get(v) ?? 0, Math.floor(left / v));
    for (let i = 0; i < take; i += 1) {
      picked.push(v);
      left -= v;
    }
  }
  return left === 0 ? picked.sort((a, b) => a - b) : null;
}

// ── Offline risk engine (mirrors src/core/risk.ts) ───────────────────────────
export async function evaluateOffline({ payment, payerPublicKey, issuerPublicKey, spentIds, bloom, meshPeers, perTxnPaise, instrumentCapPaise, outstandingPaise = 0, merchantDailyPaise = 0, merchantDailyCapPaise, nowMs = Date.now() }) {
  const reasons = [];
  let confidence = 0.62 + 0.28 * Math.min(meshPeers / 6, 1) - 0.1 * (bloom ? bloom.falsePositiveRate() : 0);
  confidence = Math.max(0, Math.min(1, confidence));

  if ((await keyIdFromSpki(payerPublicKey)) !== payment.token.payer) {
    return { decision: "REJECT", reasons: ["Device key does not match the note's payer binding"], confidence: 0 };
  }
  const cert = await verifyCertificate(payment.token, issuerPublicKey, nowMs);
  if (!cert.ok) return { decision: "REJECT", reasons: [cert.reason], confidence: 0 };
  if (!(await verifyPaymentSignature(payment, payerPublicKey))) {
    return { decision: "REJECT", reasons: ["Payer signature invalid"], confidence: 0 };
  }
  if (payment.amount !== payment.token.value) {
    return { decision: "REJECT", reasons: ["Amount does not match the note's face value"], confidence: 0 };
  }
  if (payment.amount <= 0 || payment.amount > perTxnPaise) {
    return { decision: "REJECT", reasons: ["Amount exceeds the RBI per-transaction offline limit"], confidence: 0 };
  }
  if (outstandingPaise + payment.amount > instrumentCapPaise) {
    return { decision: "REJECT", reasons: ["This would breach the instrument-wide offline cap"], confidence: 0 };
  }
  if (merchantDailyPaise + payment.amount > merchantDailyCapPaise) {
    return { decision: "REJECT", reasons: ["Merchant daily acceptance limit reached"], confidence: 0 };
  }
  if (spentIds.includes(payment.token.id)) {
    return { decision: "REJECT", reasons: ["This exact note was already accepted by this terminal (definitive double spend)"], confidence: 0 };
  }
  if (bloom && (await bloom.mightContain(payment.token.id))) {
    return { decision: "REJECT", reasons: ["Note appears in a nearby terminal's spent-note filter — suspected double spend"], confidence: 0.08 };
  }
  if (Math.abs(nowMs - payment.ts) > 5 * 60 * 1000) {
    reasons.push("Device clock differs from payment time by over 5 minutes");
    confidence = Math.min(confidence, 0.55);
  }
  if (meshPeers === 0 && payment.amount > perTxnPaise / 2) {
    reasons.push("No nearby terminal peers — limited double-spend visibility for a large note");
  }
  if (reasons.length === 0) reasons.push("Certificate, signature, limits and local spent-note set all clear");
  return { decision: "ACCEPT", reasons, confidence: Math.round(confidence * 100) / 100 };
}

// ── Bloom filter for the Sathi mesh ──────────────────────────────────────────
export class Bloom {
  constructor(m = 2048, k = 5, bytes) {
    this.m = m;
    this.k = k;
    this.bytes = bytes ? new Uint8Array(bytes) : new Uint8Array(Math.ceil(m / 8));
  }

  async _positions(item) {
    const h = await sha256Hex(`nadi-spent-v1|${item}`);
    const h1 = parseInt(h.slice(0, 8), 16);
    const h2 = parseInt(h.slice(8, 16), 16);
    const out = [];
    for (let i = 0; i < this.k; i += 1) out.push((h1 + i * h2 + i * i) % this.m);
    return out;
  }

  async add(item) {
    for (const p of await this._positions(item)) this.bytes[p >> 3] |= 1 << (p & 7);
    return this;
  }

  async mightContain(item) {
    for (const p of await this._positions(item)) if ((this.bytes[p >> 3] & (1 << (p & 7))) === 0) return false;
    return true;
  }

  merge(other) {
    if (other.m !== this.m) throw new Error("incompatible filters");
    for (let i = 0; i < this.bytes.length; i += 1) this.bytes[i] |= other.bytes[i];
    return this;
  }

  estimateCount() {
    let set = 0;
    for (let i = 0; i < this.m; i += 1) if (this.bytes[i >> 3] & (1 << (i & 7))) set += 1;
    const zeros = this.m - set;
    if (zeros === 0) return this.m;
    return Math.round((-this.m / this.k) * Math.log(zeros / this.m));
  }

  falsePositiveRate() {
    return Math.pow(1 - Math.exp((-this.k * this.estimateCount()) / this.m), this.k);
  }

  toBase64() { return bytesToB64(this.bytes); }
  static fromBase64(b64, m = 2048, k = 5) { return new Bloom(m, k, b64ToBytes(b64)); }
}

export async function buildBloom(items, m = 2048, k = 5) {
  const b = new Bloom(m, k);
  for (const item of items) await b.add(item);
  return b;
}

// ── Formatting ───────────────────────────────────────────────────────────────
export function formatINR(paise, opts = {}) {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const body = rupees.toLocaleString("en-IN");
  if (opts.compact && rupees >= 10_000_000) return `${sign}₹${(rupees / 10_000_000).toFixed(1)}Cr`;
  if (opts.compact && rupees >= 100_000) return `${sign}₹${(rupees / 100_000).toFixed(1)}L`;
  return `${sign}₹${body}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}

export function formatPaisePlain(paise) {
  return (Math.abs(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function timeAgo(ts) {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function formatDateTime(ts) {
  return new Date(ts).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function initials(name) {
  return String(name || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}
