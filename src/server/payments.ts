import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mintCertificates } from "../core/certificate.ts";
import { audit, id, now, type DB } from "./db.ts";
import { isSamePhone, normalizePhone } from "./amanat.ts";
import { debitBankAccount } from "./bank.ts";
import { getIssuer } from "./service.ts";

/**
 * Server side of the Amanat checkout extension.
 *
 * Trust boundary: the integration key only allows Amanat to *request* a
 * payment. Only the matching Android app can approve a bank-funded intent,
 * with the banking PIN verified on this server. Offline note payments settle
 * value that has already been minted into signed notes; they never mint extra
 * value. Everything here is RBI-sandbox ledger data, not real money.
 *
 * The Amanat platform fee on UPI is 0%; no fee is deducted from any amount.
 */

export class PaymentError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "PaymentError";
    this.status = status;
  }
}

const MODES = new Set(["SNSX_BANK", "NADI_PAY", "QR"]);
const DENOMINATIONS = [50_000, 20_000, 10_000]; // Rs 500 / 200 / 100 in paise
const INSTRUMENT_CAP_PAISE = 200_000;
const INTENT_TTL_MS = 15 * 60_000;
const PIN_FAILURE_WINDOW_MS = 15 * 60_000;
const PIN_FAILURE_MAX = 5;
const PIN_DIGITS = /^\d{4,8}$/;

type Row = Record<string, unknown>;

export type NotePaymentInput = {
  userId: string;
  intentRef: string;
  amountPaise: number;
  noteIds: string[];
  idempotencyKey: string;
  source?: string;
  mode?: string;
  payerName?: string;
  payerEmail?: string;
  merchantName?: string;
  outboxEventId?: string;
  outboxKind?: string;
  outboxCreatedAt?: number;
};

export type NotePaymentResult = {
  state: "PAID";
  paidPaise: number;
  changeNoteIds: string[];
  receiptRef: string;
  settledAt: number;
};

function maskPhone(value: unknown): string {
  const phone = normalizePhone(value);
  return phone.length === 10 ? `••••${phone.slice(-4)}` : "—";
}

function maskCode(value: unknown): string {
  const code = String(value ?? "");
  return code.length > 6 ? `${code.slice(0, 2)}…${code.slice(-4)}` : "****";
}

function payerEmail(value: unknown): string | null {
  const email = String(value ?? "").trim().toLowerCase().slice(0, 160);
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new PaymentError("a valid payer email is required for the receipt", 400);
  return email;
}

function merchantLabel(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 120) || "Amanat Pay checkout";
}

function amanatMemo(merchantName: unknown): string {
  return `Amanat Pay checkout · ${merchantLabel(merchantName)} · 0% Amanat platform fee on UPI`;
}

function payerAlert(db: DB, userId: string, merchantName: unknown, amountPaise: number, receiptRef: string, paymentId: string): void {
  const merchant = merchantLabel(merchantName);
  db.prepare(
    `INSERT INTO alerts (id, user_id, kind, title, body, payment_id, severity, read, dismissed, created_at)
     VALUES (?, ?, 'AMANAT_PAYMENT', ?, ?, ?, 'info', 0, 0, ?)`,
  ).run(
    id("alt"),
    userId,
    "Amanat payment settled",
    `₹${(amountPaise / 100).toFixed(2)} paid to ${merchant}. Receipt ${receiptRef}. Sandbox only — no real money moved.`,
    paymentId,
    now(),
  );
}

function digitsOnly(value: unknown): boolean {
  return PIN_DIGITS.test(String(value ?? ""));
}

function hashPin(pin: string, salt = randomBytes(16).toString("hex")): { hash: string; salt: string } {
  return { hash: scryptSync(pin, salt, 32).toString("hex"), salt };
}

function pinMatches(pin: string, hash: string, salt: string): boolean {
  const candidate = scryptSync(pin, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function parseIds(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    return [];
  }
}

function amountFrom(value: unknown): number {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount <= 0) throw new PaymentError("amountPaise must be a positive integer");
  if (amount > INSTRUMENT_CAP_PAISE) throw new PaymentError(`amount cannot exceed the ${INSTRUMENT_CAP_PAISE / 100} rupee sandbox cap`);
  return amount;
}

function requireMode(value: unknown): string {
  const mode = String(value ?? "").toUpperCase();
  if (!MODES.has(mode)) throw new PaymentError("mode must be SNSX_BANK, NADI_PAY or QR");
  return mode;
}

function lookupUserForPhone(db: DB, rawPhone: unknown): Row | null {
  const phone = normalizePhone(rawPhone);
  if (phone.length !== 10) throw new PaymentError("a valid 10-digit registered mobile number is required");
  const rows = db.prepare("SELECT * FROM users WHERE status = 'active'").all() as Row[];
  return rows.find((row) => isSamePhone(row.phone, phone)) ?? null;
}

function userById(db: DB, userId: string): Row {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Row | undefined;
  if (!user) throw new PaymentError("Nadi user not found", 404);
  return user;
}

function paymentAudit(
  db: DB,
  input: { intentRef?: string | null; userId?: string | null; source?: string; action: string; detail?: unknown },
): void {
  const detail = input.detail ?? {};
  db.prepare(
    "INSERT INTO payment_audit (id, intent_ref, user_id, source, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(
    id("pad"),
    input.intentRef ?? null,
    input.userId ?? null,
    input.source ?? "SYSTEM",
    input.action,
    JSON.stringify(detail),
    now(),
  );
  audit(db, input.userId ?? null, input.action, input.intentRef ?? input.userId ?? null, detail);
}

function clearPhoneFailures(db: DB, phone: string): void {
  db.prepare("DELETE FROM payment_pin_failures WHERE phone = ?").run(phone);
}

function recordPhoneFailure(db: DB, phone: string, previous: Row | undefined, t: number): boolean {
  const fresh = !previous || Number(previous.reset_at) <= t;
  const count = (fresh ? 0 : Number(previous?.count ?? 0)) + 1;
  const resetAt = fresh ? t + PIN_FAILURE_WINDOW_MS : Number(previous!.reset_at);
  const lockedUntil = count >= PIN_FAILURE_MAX ? t + PIN_FAILURE_WINDOW_MS : null;
  db.prepare(
    `INSERT INTO payment_pin_failures (phone, count, reset_at, locked_until) VALUES (?, ?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET count = excluded.count, reset_at = excluded.reset_at, locked_until = excluded.locked_until`,
  ).run(phone, count, resetAt, lockedUntil);
  if (lockedUntil) paymentAudit(db, { action: "SPIN_VERIFY_LOCKED", detail: { phoneMasked: maskPhone(phone) } });
  return Boolean(lockedUntil);
}

/* ── PIN setup and verification ─────────────────────────────────────────── */

export function pinStatus(db: DB, userId: string) {
  const user = userById(db, userId);
  const pin = db.prepare("SELECT * FROM payment_pins WHERE user_id = ?").get(userId) as Row | undefined;
  const failure = db.prepare("SELECT * FROM payment_pin_failures WHERE phone = ?").get(normalizePhone(user.phone)) as Row | undefined;
  const lockedUntil = Math.max(Number(pin?.banking_locked_until ?? 0), Number(failure?.locked_until ?? 0));
  return {
    spinSet: Boolean(pin?.spin_hash),
    bankingPinSet: Boolean(pin?.banking_hash),
    updatedAt: pin ? Number(pin.updated_at) : null,
    ...(lockedUntil > now() ? { lockedUntil } : {}),
  };
}

/** Set or replace both checkout PINs. Raw PINs never enter the database or logs. */
export function setupPins(db: DB, userId: string, input: Record<string, unknown>) {
  const spin = String(input.spin ?? "");
  const bankingPin = String(input.bankingPin ?? "");
  if (!digitsOnly(spin)) throw new PaymentError("sPIN must be 4 to 8 digits");
  if (!digitsOnly(bankingPin)) throw new PaymentError("banking PIN must be 4 to 8 digits");

  const user = userById(db, userId);
  const spinHash = hashPin(spin);
  const bankingHash = hashPin(bankingPin);
  const t = now();
  db.prepare(
    `INSERT INTO payment_pins
       (user_id, spin_hash, spin_salt, banking_hash, banking_salt, banking_fail_count,
        banking_fail_reset_at, banking_locked_until, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       spin_hash = excluded.spin_hash, spin_salt = excluded.spin_salt,
       banking_hash = excluded.banking_hash, banking_salt = excluded.banking_salt,
       banking_fail_count = 0, banking_fail_reset_at = NULL, banking_locked_until = NULL,
       updated_at = excluded.updated_at`,
  ).run(userId, spinHash.hash, spinHash.salt, bankingHash.hash, bankingHash.salt, t, t);
  clearPhoneFailures(db, normalizePhone(user.phone));
  paymentAudit(db, { userId, source: "APP", action: "PAYMENT_PINS_SET", detail: { phoneMasked: maskPhone(user.phone) } });
  return { ok: true, status: pinStatus(db, userId) };
}

/**
 * Integration-only sPIN check. This authorises starting the Amanat flow; it is
 * deliberately never consulted by an approval or settlement path.
 */
export function verifySpinForPhone(db: DB, input: Record<string, unknown>) {
  const phone = normalizePhone(input.phone);
  if (phone.length !== 10) throw new PaymentError("a valid 10-digit mobile number is required");
  const failure = db.prepare("SELECT * FROM payment_pin_failures WHERE phone = ?").get(phone) as Row | undefined;
  const t = now();
  if (Number(failure?.locked_until ?? 0) > t) {
    throw new PaymentError("too many sPIN attempts; try again later", 429);
  }

  const user = lookupUserForPhone(db, phone);
  const pin = user ? (db.prepare("SELECT * FROM payment_pins WHERE user_id = ?").get(user.id) as Row | undefined) : undefined;
  if (!user || !pin?.spin_hash || !pinMatches(String(input.spin ?? ""), String(pin.spin_hash), String(pin.spin_salt))) {
    recordPhoneFailure(db, phone, failure, t);
    paymentAudit(db, { userId: user ? String(user.id) : null, source: "INTEGRATION", action: "SPIN_VERIFY_FAILED", detail: { phoneMasked: maskPhone(phone) } });
    return { ok: false };
  }

  clearPhoneFailures(db, phone);
  paymentAudit(db, { userId: String(user.id), source: "INTEGRATION", action: "SPIN_VERIFIED", detail: { phoneMasked: maskPhone(phone) } });
  return { ok: true, verifiedAt: t };
}

/** App-only banking PIN verification, used exclusively by payment approvals. */
function verifyBankingPin(db: DB, userId: string, presented: unknown, intentRef?: string): void {
  const pin = db.prepare("SELECT * FROM payment_pins WHERE user_id = ?").get(userId) as Row | undefined;
  if (!pin?.banking_hash) throw new PaymentError("set a banking PIN in the app before approving payments");
  const t = now();
  if (Number(pin.banking_locked_until ?? 0) > t) throw new PaymentError("too many banking PIN attempts; try again later", 429);

  if (!digitsOnly(presented) || !pinMatches(String(presented), String(pin.banking_hash), String(pin.banking_salt))) {
    const fresh = !pin.banking_fail_reset_at || Number(pin.banking_fail_reset_at) <= t;
    const count = (fresh ? 0 : Number(pin.banking_fail_count ?? 0)) + 1;
    const lockedUntil = count >= PIN_FAILURE_MAX ? t + PIN_FAILURE_WINDOW_MS : null;
    db.prepare(
      `UPDATE payment_pins SET banking_fail_count = ?, banking_fail_reset_at = ?, banking_locked_until = ? WHERE user_id = ?`,
    ).run(count, fresh ? t + PIN_FAILURE_WINDOW_MS : Number(pin.banking_fail_reset_at), lockedUntil, userId);
    paymentAudit(db, { intentRef, userId, source: "APP", action: "BANKING_PIN_VERIFY_FAILED", detail: {} });
    if (lockedUntil) throw new PaymentError("too many banking PIN attempts; try again later", 429);
    throw new PaymentError("incorrect banking PIN");
  }

  db.prepare("UPDATE payment_pins SET banking_fail_count = 0, banking_fail_reset_at = NULL, banking_locked_until = NULL WHERE user_id = ?").run(userId);
  paymentAudit(db, { intentRef, userId, source: "APP", action: "BANKING_PIN_VERIFIED", detail: {} });
}

/* ── Payment intents ────────────────────────────────────────────────────── */

function intentSummary(row: Row) {
  return {
    intentRef: String(row.intent_ref),
    state: String(row.state),
    ...(row.nadi_user_id ? { nadiUserId: String(row.nadi_user_id) } : {}),
    ...(row.approval_ref ? { approvalRef: String(row.approval_ref) } : {}),
    ...(row.reason ? { reason: String(row.reason) } : {}),
  };
}

function findIntent(db: DB, intentRef: string): Row | undefined {
  return db.prepare("SELECT * FROM payment_intents WHERE intent_ref = ?").get(intentRef) as Row | undefined;
}

export function createPaymentIntent(db: DB, input: Record<string, unknown>) {
  const intentRef = String(input.intentRef ?? "").trim().slice(0, 120);
  if (!intentRef) throw new PaymentError("intentRef is required");
  const mode = requireMode(input.mode);
  const amount = amountFrom(input.amountPaise);
  const phone = normalizePhone(input.phone);
  if (phone.length !== 10) throw new PaymentError("a valid 10-digit registered mobile number is required");
  const payerName = String(input.payerName ?? "").trim().replace(/\s+/g, " ").slice(0, 120) || null;
  const email = payerEmail(input.payerEmail);
  const merchantName = merchantLabel(input.merchantName);
  const noteIds = Array.isArray(input.noteIds) ? input.noteIds.map((code) => String(code).trim()).filter(Boolean) : [];

  const existing = findIntent(db, intentRef);
  if (existing) {
    const same =
      String(existing.mode) === mode &&
      Number(existing.amount) === amount &&
      isSamePhone(existing.phone, phone) &&
      String(existing.payer_name ?? "") === String(payerName ?? "") &&
      (!existing.payer_email || !email || String(existing.payer_email) === email);
    if (!same) throw new PaymentError("intentRef is already used by a different payment intent", 409);
    return intentSummary(existing);
  }

  const user = lookupUserForPhone(db, phone);
  const t = now();
  const intentId = id("ppi");
  const approvalRef = id("apr");
  const immediate = noteIds.length > 0 && (mode === "NADI_PAY" || mode === "QR");
  const state = !user ? "NO_MATCH" : immediate ? "PROCESSING" : "PENDING_APPROVAL";
  const idempotencyKey = immediate ? `intent:${intentRef}` : null;

  db.prepare(
    `INSERT INTO payment_intents
       (id, intent_ref, nadi_user_id, phone, mode, amount, payer_name, payer_email, merchant_name, state,
        approval_ref, reason, note_ids, receipt_ref, paid_at, change_note_ids, idempotency_key,
        source, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 'INTEGRATION', ?, ?, ?)`,
  ).run(
    intentId,
    intentRef,
    user ? String(user.id) : null,
    phone,
    mode,
    amount,
    payerName,
    email,
    merchantName,
    state,
    immediate ? null : approvalRef,
    user ? null : "no active Nadi user is registered with this mobile number",
    noteIds.length ? JSON.stringify(noteIds) : null,
    idempotencyKey,
    t + INTENT_TTL_MS,
    t,
    t,
  );
  paymentAudit(db, {
    intentRef,
    userId: user ? String(user.id) : null,
    source: "INTEGRATION",
    action: "PAYMENT_INTENT_CREATED",
    detail: { mode, amountPaise: amount, phoneMasked: maskPhone(phone), immediate },
  });

  const row = findIntent(db, intentRef)!;
  if (!user) return intentSummary(row);

  if (immediate) {
    try {
      const result = settleNotePayment(db, {
        userId: String(user.id),
        intentRef,
        amountPaise: amount,
        noteIds,
        idempotencyKey: idempotencyKey!,
        mode,
        payerName: payerName ?? undefined,
        payerEmail: email ?? undefined,
        merchantName,
        source: "INTEGRATION",
      });
      return { ...intentSummary(findIntent(db, intentRef)!), ...result };
    } catch (err) {
      const reason = err instanceof Error ? err.message : "note settlement failed";
      db.prepare("UPDATE payment_intents SET state = 'FAILED', reason = ?, updated_at = ? WHERE intent_ref = ?").run(reason, now(), intentRef);
      paymentAudit(db, { intentRef, userId: String(user.id), source: "INTEGRATION", action: "PAYMENT_INTENT_FAILED", detail: { reason } });
      throw err;
    }
  }

  return intentSummary(row);
}

export function getPaymentIntent(db: DB, intentRef: string) {
  const row = findIntent(db, intentRef);
  if (!row) return null;
  const events = (
    db.prepare("SELECT * FROM payment_audit WHERE intent_ref = ? ORDER BY created_at ASC, id ASC LIMIT 100").all(intentRef) as Row[]
  ).map((event) => ({
    action: String(event.action),
    actor: event.user_id ? String(event.user_id) : String(event.source),
    createdAt: Number(event.created_at),
    detail: (() => {
      try {
        return JSON.parse(String(event.detail ?? "{}"));
      } catch {
        return {};
      }
    })(),
  }));
  return {
    intentRef: String(row.intent_ref),
    state: String(row.state),
    ...(row.payer_name ? { payerName: String(row.payer_name) } : {}),
    ...(row.payer_email ? { payerEmail: String(row.payer_email) } : {}),
    merchantName: merchantLabel(row.merchant_name),
    ...(row.paid_at ? { paidAt: Number(row.paid_at) } : {}),
    ...(row.receipt_ref ? { receiptRef: String(row.receipt_ref) } : {}),
    ...(row.change_note_ids ? { changeNoteIds: parseIds(row.change_note_ids) } : {}),
    ...(row.reason ? { reason: String(row.reason) } : {}),
    events,
  };
}

/** Pending intents shown in the authenticated user's Android app. */
export function listPaymentRequests(db: DB, userId: string) {
  const rows = db
    .prepare(
      `SELECT * FROM payment_intents
       WHERE nadi_user_id = ? AND state = 'PENDING_APPROVAL' AND expires_at > ?
       ORDER BY created_at DESC LIMIT 100`,
    )
    .all(userId, now()) as Row[];
  return {
    requests: rows.map((row) => ({
      id: String(row.approval_ref),
      intentRef: String(row.intent_ref),
      amountPaise: Number(row.amount),
      mode: String(row.mode),
      provider: String(row.mode),
      merchantName: merchantLabel(row.merchant_name),
      payerName: row.payer_name ? String(row.payer_name) : null,
      payerEmail: row.payer_email ? String(row.payer_email) : null,
      state: String(row.state),
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
    })),
  };
}

/* ── App-only bank approval ─────────────────────────────────────────────── */

function activeBankAccountFor(db: DB, userId: string): Row {
  const account = db
    .prepare(
      `SELECT a.*, ou.phone AS owner_phone, nu.phone AS nadi_phone
       FROM bank_links l
       JOIN bank_accounts a ON a.id = l.account_id
       JOIN users ou ON ou.id = a.user_id
       JOIN users nu ON nu.id = l.nadi_user_id
       WHERE l.nadi_user_id = ? AND l.status = 'active' AND a.status = 'active'
       ORDER BY l.created_at DESC LIMIT 1`,
    )
    .get(userId) as Row | undefined;
  if (!account) throw new PaymentError("an active same-mobile SNSX Bank account is required", 409);
  if (!isSamePhone(account.owner_phone, account.nadi_phone)) {
    throw new PaymentError("Nadi Pay and SNSX Bank must have the same registered mobile number", 409);
  }
  return account;
}

export function approvePaymentRequest(db: DB, userId: string, approvalRef: string, input: Record<string, unknown>) {
  const row = db.prepare("SELECT * FROM payment_intents WHERE approval_ref = ?").get(approvalRef) as Row | undefined;
  if (!row) throw new PaymentError("payment request not found", 404);
  if (String(row.nadi_user_id) !== String(userId)) throw new PaymentError("only the matching app user can decide this request", 403);
  if (String(row.state) !== "PENDING_APPROVAL") throw new PaymentError("this payment request has already been decided", 409);
  if (Number(row.expires_at) <= now()) {
    db.prepare("UPDATE payment_intents SET state = 'EXPIRED', reason = ?, updated_at = ? WHERE id = ?").run("approval window expired", now(), row.id);
    throw new PaymentError("this payment request has expired", 409);
  }

  const intentRef = String(row.intent_ref);

  // Never debit on a failed factor check.
  verifyBankingPin(db, userId, input.bankingPin, intentRef);
  const account = activeBankAccountFor(db, userId);
  const amount = Number(row.amount);
  if (Number(account.balance) < amount) throw new PaymentError("insufficient balance in the SNSX Bank demo account", 409);

  const t = now();
  const reference = `AMT${t.toString(36).toUpperCase()}${id("ref").slice(-6).toUpperCase()}`;
  const receiptRef = `RCPT-${id("rcp").slice(4).toUpperCase()}`;
  const paymentId = id("pay");
  const bankPaymentId = id("bkp");

  db.exec("BEGIN");
  try {
    const current = findIntent(db, intentRef);
    if (!current || String(current.state) !== "PENDING_APPROVAL") throw new PaymentError("this payment request has already been decided", 409);
    const currentAccount = activeBankAccountFor(db, userId);
    if (Number(currentAccount.balance) < amount) throw new PaymentError("insufficient balance in the SNSX Bank demo account", 409);

    debitBankAccount(db, userId, amount, reference, `Amanat ${String(row.mode)} checkout`, String(currentAccount.id));
    db.prepare(
      `INSERT INTO bank_payments (id, intent_ref, user_id, account_id, amount, kind, reference, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'BANK_DEBIT', ?, 'DEBITED', ?)`,
    ).run(bankPaymentId, intentRef, userId, String(currentAccount.id), amount, reference, t);

    const merchantName = merchantLabel(row.merchant_name);
    db.prepare(
      `INSERT INTO payments
         (id, payer_id, merchant_id, amount, note_ids, memo, channel, offline, created_at,
          settled_at, settlement_ref, status, receipt_json, intent_ref, payer_name, payer_email, merchant_name)
       VALUES (?, ?, ?, ?, '[]', ?, ?, 0, ?, ?, ?, 'settled', ?, ?, ?, ?, ?)`,
    ).run(
      paymentId,
      userId,
      userId,
      amount,
      amanatMemo(merchantName),
      `amanat-${String(row.mode).toLowerCase()}`,
      t,
      t,
      receiptRef,
      JSON.stringify({
        kind: "amanat-receipt",
        intentRef,
        receiptRef,
        amountPaise: amount,
        mode: row.mode,
        merchantName,
        payerName: row.payer_name ?? null,
        payerEmail: row.payer_email ?? null,
        environment: "RBI_SANDBOX",
      }),
      intentRef,
      row.payer_name ?? null,
      row.payer_email ?? null,
      merchantName,
    );

    db.prepare("UPDATE payment_intents SET state = 'APPROVED', updated_at = ? WHERE id = ?").run(t, row.id);
    paymentAudit(db, { intentRef, userId, source: "APP", action: "PAYMENT_APPROVED", detail: { mode: row.mode, amountPaise: amount } });
    db.prepare(
      "UPDATE payment_intents SET state = 'PAID', receipt_ref = ?, paid_at = ?, updated_at = ? WHERE id = ?",
    ).run(receiptRef, t, t, row.id);
    paymentAudit(db, { intentRef, userId, source: "APP", action: "PAYMENT_SETTLED", detail: { receiptRef, amountPaise: amount, paymentId } });
    payerAlert(db, userId, merchantName, amount, receiptRef, paymentId);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return { id: approvalRef, intentRef, state: "PAID", receiptRef, paidAt: t };
}

export function rejectPaymentRequest(db: DB, userId: string, approvalRef: string, input: Record<string, unknown>) {
  const row = db.prepare("SELECT * FROM payment_intents WHERE approval_ref = ?").get(approvalRef) as Row | undefined;
  if (!row) throw new PaymentError("payment request not found", 404);
  if (String(row.nadi_user_id) !== String(userId)) throw new PaymentError("only the matching app user can decide this request", 403);
  if (String(row.state) !== "PENDING_APPROVAL") throw new PaymentError("this payment request has already been decided", 409);
  const reason = String(input.reason ?? "").trim().slice(0, 280) || "declined in the app";
  const t = now();
  db.exec("BEGIN");
  try {
    const current = findIntent(db, String(row.intent_ref));
    if (!current || String(current.state) !== "PENDING_APPROVAL") throw new PaymentError("this payment request has already been decided", 409);
    db.prepare("UPDATE payment_intents SET state = 'REJECTED', reason = ?, updated_at = ? WHERE id = ?").run(reason, t, row.id);
    paymentAudit(db, { intentRef: String(row.intent_ref), userId, source: "APP", action: "PAYMENT_REJECTED", detail: { reason } });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { id: approvalRef, intentRef: String(row.intent_ref), state: "REJECTED", reason };
}

/* ── Note-backed settlement ─────────────────────────────────────────────── */

function makeChange(changePaise: number): number[] {
  if (changePaise === 0) return [];
  if (changePaise % 10_000 !== 0) throw new PaymentError("exact change is unavailable: overpayment must be a whole Rs 100 multiple", 409);
  const result: number[] = [];
  let left = changePaise;
  for (const value of DENOMINATIONS) {
    while (left >= value) {
      result.push(value);
      left -= value;
    }
  }
  if (left !== 0 || result.length > 200) throw new PaymentError("exact change is unavailable for these notes", 409);
  return result;
}

function newCode(): string {
  return `ND${randomBytes(7).toString("hex").toUpperCase()}`;
}

function resultFrom(row: Row): NotePaymentResult {
  return {
    state: "PAID",
    paidPaise: Number(row.paid_amount),
    changeNoteIds: parseIds(row.change_note_ids),
    receiptRef: String(row.receipt_ref),
    settledAt: Number(row.settled_at),
  };
}

function checkReplay(row: Row, input: NotePaymentInput): NotePaymentResult {
  const previous = parseIds(row.note_ids);
  const sameNotes =
    previous.length === input.noteIds.length &&
    [...previous].sort().join("|") === [...input.noteIds].sort().join("|");
  if (Number(row.amount) !== input.amountPaise || !sameNotes) {
    throw new PaymentError("idempotencyKey was already used for a different note payment", 409);
  }
  return resultFrom(row);
}

/** Settle an overpayment into fresh change notes. No partial settlement. */
export function settleNotePayment(db: DB, input: NotePaymentInput): NotePaymentResult {
  const intentRef = String(input.intentRef ?? "").trim();
  const idempotencyKey = String(input.idempotencyKey ?? "").trim();
  if (!intentRef) throw new PaymentError("intentRef is required");
  if (!idempotencyKey) throw new PaymentError("idempotencyKey is required");
  const amount = amountFrom(input.amountPaise);
  if (!Array.isArray(input.noteIds) || input.noteIds.length === 0) throw new PaymentError("at least one note code is required");
  const codes = [...new Set(input.noteIds.map((code) => String(code).trim()).filter(Boolean))];
  if (codes.length !== input.noteIds.length || codes.length === 0) throw new PaymentError("duplicate or empty note codes are not accepted");

  const prior = db
    .prepare("SELECT * FROM note_payments WHERE intent_ref = ? AND idempotency_key = ?")
    .get(intentRef, idempotencyKey) as Row | undefined;
  if (prior) return checkReplay(prior, input);

  const existingIntent = findIntent(db, intentRef);
  const amanatPayment = String(input.source ?? existingIntent?.source ?? "") === "INTEGRATION";
  const merchantName = merchantLabel(input.merchantName ?? existingIntent?.merchant_name);
  const email = payerEmail(input.payerEmail ?? existingIntent?.payer_email);
  if (existingIntent && String(existingIntent.state) === "PAID") {
    const settled = db.prepare("SELECT * FROM note_payments WHERE intent_ref = ?").get(intentRef) as Row | undefined;
    // Only the exact (intentRef, idempotencyKey) pair is a replay. A new key
    // against a settled intent is a second spend attempt and must fail closed.
    if (settled && String(settled.idempotency_key) === idempotencyKey) return resultFrom(settled);
    throw new PaymentError(
      settled ? "this intent was already settled with a different idempotency key" : "this intent was already settled by bank approval",
      409,
    );
  }

  const user = userById(db, input.userId);
  const t = now();
  const paymentId = id("pay");
  const receiptRef = `RCPT-${id("rcp").slice(4).toUpperCase()}`;
  const outboxEventId = input.outboxEventId ?? `evt_${paymentId}`;

  db.exec("BEGIN");
  try {
    const replay = db
      .prepare("SELECT * FROM note_payments WHERE intent_ref = ? AND idempotency_key = ?")
      .get(intentRef, idempotencyKey) as Row | undefined;
    if (replay) return checkReplay(replay, input);

    const selected: { code: string; codeRow: Row; note: Row }[] = [];
    for (const code of codes) {
      // Short codes are uppercase ND..., while signed certificate IDs are
      // lowercase SHA-256 hex. Look both forms up case-insensitively so a
      // typed note ID resolves to the same signed note.
      let codeRow = db.prepare("SELECT * FROM note_codes WHERE code = ? COLLATE NOCASE").get(code) as Row | undefined;
      if (!codeRow) {
        // Android wallets hold signed note ids. They may already have a short
        // code registered at mint time; reuse it instead of creating a second
        // row for the same signed note.
        const note = db.prepare("SELECT * FROM notes WHERE id = ? COLLATE NOCASE AND user_id = ?").get(code, input.userId) as Row | undefined;
        if (!note) throw new PaymentError(`unknown note code: ${maskCode(code)}`);
        codeRow = db.prepare("SELECT * FROM note_codes WHERE note_id = ? AND user_id = ?").get(String(note.id), input.userId) as Row | undefined;
        if (!codeRow) {
          db.prepare(
            `INSERT INTO note_codes (code, note_id, user_id, value, status, issued_at, expires_at, created_at)
             VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
          ).run(code, String(note.id), input.userId, Number(note.value), Number(note.issued_at), Number(note.expires_at), t);
          codeRow = db.prepare("SELECT * FROM note_codes WHERE code = ? COLLATE NOCASE").get(code) as Row;
        }
      }
      if (String(codeRow.user_id) !== String(input.userId)) throw new PaymentError("note code does not belong to this account", 403);
      if (String(codeRow.status) !== "active" || Number(codeRow.expires_at) <= t) {
        throw new PaymentError("note code is already spent or expired", 409);
      }
      const note = db.prepare("SELECT * FROM notes WHERE id = ?").get(codeRow.note_id) as Row | undefined;
      if (!note || String(note.user_id) !== String(input.userId) || String(note.status) !== "available" || Number(note.expires_at) <= t) {
        throw new PaymentError("the signed note is unavailable or expired", 409);
      }
      selected.push({ code, codeRow, note });
    }

    const noteTotal = selected.reduce((sum, item) => sum + Number(item.note.value), 0);
    if (noteTotal > INSTRUMENT_CAP_PAISE) throw new PaymentError("the presented notes exceed the sandbox offline cap", 409);
    if (noteTotal < amount) throw new PaymentError("the presented notes do not cover the amount", 409);
    const changePaise = noteTotal - amount;
    const changeValues = makeChange(changePaise);

    let intent = findIntent(db, intentRef);
    if (!intent) {
      const mode = input.mode ? requireMode(input.mode) : "QR";
      db.prepare(
        `INSERT INTO payment_intents
           (id, intent_ref, nadi_user_id, phone, mode, amount, payer_name, payer_email, merchant_name, state,
            approval_ref, reason, note_ids, receipt_ref, paid_at, change_note_ids, idempotency_key,
            source, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROCESSING', NULL, NULL, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?)`,
      ).run(
        id("ppi"),
        intentRef,
        input.userId,
        normalizePhone(user.phone),
        mode,
        amount,
        input.payerName ? String(input.payerName).trim().slice(0, 120) : null,
        email,
        merchantName,
        JSON.stringify(codes),
        idempotencyKey,
        String(input.source ?? "APP"),
        t + INTENT_TTL_MS,
        t,
        t,
      );
      intent = findIntent(db, intentRef)!;
      paymentAudit(db, { intentRef, userId: input.userId, source: input.source ?? "APP", action: "PAYMENT_INTENT_CREATED", detail: { mode, amountPaise: amount } });
    }

    for (const item of selected) {
      const spent = db
        .prepare("UPDATE notes SET status = 'spent', spent_payment_id = ? WHERE id = ? AND status = 'available'")
        .run(paymentId, item.note.id);
      if (Number(spent.changes) !== 1) throw new PaymentError("a note was spent concurrently", 409);
      db.prepare("UPDATE note_codes SET status = 'spent', spent_at = ?, payment_id = ? WHERE code = ? AND status = 'active'").run(t, paymentId, String(item.codeRow.code));
    }

    const changeCodes: string[] = [];
    if (changeValues.length > 0) {
      const issuer = getIssuer(db);
      const payerKeyId = String(selected[0]!.note.payer_key_id || user.device_key_id || `NADI-${String(user.id).slice(-8)}`);
      const maxSerial = db.prepare("SELECT COALESCE(MAX(serial), 0) AS m FROM notes WHERE user_id = ?").get(input.userId) as { m: number };
      const certs = mintCertificates(issuer, payerKeyId, "rbi-offline", changePaise, t, Number(maxSerial.m) + 1);
      for (const cert of certs) {
        let code = newCode();
        while (db.prepare("SELECT 1 FROM note_codes WHERE code = ?").get(code)) code = newCode();
        db.prepare(
          `INSERT INTO notes (id, serial, user_id, payer_key_id, value, profile, issued_at, expires_at, status, cert_json, created_at)
           VALUES (?, ?, ?, ?, ?, 'rbi-offline', ?, ?, 'available', ?, ?)`,
        ).run(cert.id, cert.serial, input.userId, payerKeyId, cert.value, cert.issuedAt, cert.expiresAt, JSON.stringify(cert), t);
        db.prepare(
          `INSERT INTO note_codes (code, note_id, user_id, value, status, issued_at, expires_at, created_at)
           VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
        ).run(code, cert.id, input.userId, cert.value, cert.issuedAt, cert.expiresAt, t);
        changeCodes.push(code);
      }
    }

    db.prepare(
      `INSERT INTO payments
         (id, payer_id, merchant_id, amount, note_ids, memo, channel, offline, created_at,
          settled_at, settlement_ref, status, receipt_json, intent_ref, payer_name, payer_email, merchant_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'settled', ?, ?, ?, ?, ?)`,
    ).run(
      paymentId,
      input.userId,
      input.userId,
      amount,
      JSON.stringify(selected.map((item) => String(item.note.id))),
      amanatPayment ? amanatMemo(merchantName) : "Amanat Pay checkout · 0% Amanat platform fee on UPI",
      "amanat-note",
      t,
      t,
      receiptRef,
      JSON.stringify({
        kind: "amanat-receipt",
        intentRef,
        receiptRef,
        amountPaise: amount,
        changePaise,
        changeNoteIds: changeCodes,
        merchantName: amanatPayment ? merchantName : null,
        payerName: input.payerName ? String(input.payerName).trim().slice(0, 120) : null,
        payerEmail: email,
        environment: "RBI_SANDBOX",
      }),
      intentRef,
      input.payerName ? String(input.payerName).trim().slice(0, 120) : null,
      email,
      amanatPayment ? merchantName : null,
    );
    db.prepare(
      `INSERT INTO bank_payments (id, intent_ref, user_id, account_id, amount, kind, reference, status, created_at)
       VALUES (?, ?, ?, NULL, ?, 'NOTE_PAYMENT', ?, 'SETTLED', ?)`,
    ).run(id("bkp"), intentRef, input.userId, amount, receiptRef, t);

    db.prepare(
      `INSERT INTO note_payments
         (id, intent_ref, idempotency_key, user_id, amount, paid_amount, note_ids, change_note_ids,
          change_paise, payment_id, receipt_ref, state, source, settled_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PAID', ?, ?, ?)`,
    ).run(
      id("npy"),
      intentRef,
      idempotencyKey,
      input.userId,
      amount,
      amount,
      JSON.stringify(codes),
      JSON.stringify(changeCodes),
      changePaise,
      paymentId,
      receiptRef,
      String(input.source ?? "APP"),
      t,
      t,
    );

    db.prepare(
      `INSERT INTO offline_outbox (id, event_id, kind, user_id, intent_ref, state, error, payload_json, created_at, applied_at)
       VALUES (?, ?, ?, ?, ?, 'APPLIED', NULL, ?, ?, ?)`,
    ).run(
      id("obx"),
      outboxEventId,
      input.outboxKind ?? "NOTE_PAYMENT",
      input.userId,
      intentRef,
      JSON.stringify({ intentRef, amountPaise: amount, receiptRef, changeNoteIds: changeCodes, source: input.source ?? "APP" }),
      input.outboxCreatedAt ?? t,
      t,
    );

    db.prepare(
      "UPDATE payment_intents SET state = 'PAID', receipt_ref = ?, paid_at = ?, change_note_ids = ?, reason = NULL, updated_at = ? WHERE id = ?",
    ).run(receiptRef, t, JSON.stringify(changeCodes), t, intent!.id);
    paymentAudit(db, {
      intentRef,
      userId: input.userId,
      source: input.source ?? "APP",
      action: "NOTE_PAYMENT_SETTLED",
      detail: { amountPaise: amount, changePaise, changeNotes: changeCodes.length, receiptRef, spentNotes: codes.length },
    });
    if (amanatPayment) payerAlert(db, input.userId, merchantName, amount, receiptRef, paymentId);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return resultFrom(db.prepare("SELECT * FROM note_payments WHERE intent_ref = ? AND idempotency_key = ?").get(intentRef, idempotencyKey) as Row);
}

/** Authenticated app path: the session user is authoritative, never a phone claim. */
export function payWithNotes(db: DB, userId: string, input: Record<string, unknown>) {
  const idempotencyKey = String(input.idempotencyKey ?? "").trim();
  if (!idempotencyKey) throw new PaymentError("idempotencyKey is required");
  const intentRef = String(input.intentRef ?? "").trim() || `app-${idempotencyKey}`;
  return settleNotePayment(db, {
    userId,
    intentRef,
    amountPaise: input.amountPaise,
    noteIds: Array.isArray(input.noteIds) ? (input.noteIds as unknown[]) : [],
    idempotencyKey,
    source: "APP",
    mode: "QR",
  });
}

/** Integration path: resolve the payer strictly by the final ten phone digits. */
export function integrationNotePayment(db: DB, input: Record<string, unknown>) {
  const user = lookupUserForPhone(db, input.phone);
  if (!user) throw new PaymentError("no active Nadi user is registered with this mobile number", 404);
  const intentRef = String(input.intentRef ?? "").trim();
  if (!intentRef) throw new PaymentError("intentRef is required");
  return settleNotePayment(db, {
    userId: String(user.id),
    intentRef,
    amountPaise: input.amountPaise,
    noteIds: Array.isArray(input.noteIds) ? (input.noteIds as unknown[]) : [],
    idempotencyKey: String(input.idempotencyKey ?? ""),
    source: "INTEGRATION",
    mode: input.mode ? requireMode(input.mode) : "QR",
    payerName: input.payerName ? String(input.payerName) : undefined,
    payerEmail: input.payerEmail ?? undefined,
    merchantName: input.merchantName ?? undefined,
  });
}

/* ── Offline reconnect sync ─────────────────────────────────────────────── */

function outboxFailure(db: DB, eventId: string, kind: string, userId: string, message: string, intentRef: string | null): void {
  db.prepare(
    `INSERT INTO offline_outbox (id, event_id, kind, user_id, intent_ref, state, error, payload_json, created_at, applied_at)
     VALUES (?, ?, ?, ?, ?, 'FAILED', ?, ?, ?, NULL)
     ON CONFLICT(event_id) DO UPDATE SET state = 'FAILED', error = excluded.error, applied_at = NULL`,
  ).run(id("obx"), eventId, kind, userId, intentRef, message.slice(0, 280), JSON.stringify({ eventId, error: message }), now());
  paymentAudit(db, { intentRef, userId, source: "OFFLINE", action: "OFFLINE_EVENT_FAILED", detail: { eventId, kind, error: message.slice(0, 280) } });
}

export function syncOfflineEvents(db: DB, userId: string, input: Record<string, unknown>) {
  if (!Array.isArray(input.events)) throw new PaymentError("events array is required");
  const results: { id: string; state: string; error?: string }[] = [];

  for (const raw of input.events as unknown[]) {
    const event = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const eventId = String(event.id ?? "").trim();
    const kind = String(event.kind ?? "");
    const payload = (event.payload && typeof event.payload === "object" ? event.payload : {}) as Record<string, unknown>;

    if (!eventId) {
      results.push({ id: "", state: "REJECTED", error: "event id is required" });
      continue;
    }

    const existing = db.prepare("SELECT * FROM offline_outbox WHERE event_id = ?").get(eventId) as Row | undefined;
    if (existing && String(existing.user_id) !== String(userId)) {
      results.push({ id: eventId, state: "REJECTED", error: "event id already belongs to another account" });
      continue;
    }
    if (existing && String(existing.state) === "APPLIED") {
      results.push({ id: eventId, state: "APPLIED" });
      continue;
    }

    try {
      if (kind === "NOTE_PAYMENT") {
        const intentRef = String(payload.intentRef ?? "").trim() || `offline-${eventId}`;
        const idempotencyKey = String(payload.idempotencyKey ?? "").trim() || `offline:${eventId}`;
        settleNotePayment(db, {
          userId,
          intentRef,
          amountPaise: payload.amountPaise,
          noteIds: Array.isArray(payload.noteIds) ? (payload.noteIds as unknown[]) : [],
          idempotencyKey,
          source: "OFFLINE",
          mode: "QR",
          outboxEventId: eventId,
          outboxKind: kind,
          outboxCreatedAt: Number(event.createdAt) || now(),
        });
      } else if (kind === "RECEIPT") {
        const receiptRef = String(payload.receiptRef ?? "");
        const paymentId = String(payload.paymentId ?? "");
        const intentRefHint = String(payload.intentRef ?? "");
        const intent = intentRefHint ? findIntent(db, intentRefHint) : undefined;
        const linkedPayment = paymentId
          ? (db.prepare("SELECT * FROM payments WHERE id = ? AND payer_id = ?").get(paymentId, userId) as Row | undefined)
          : undefined;
        const payment =
          linkedPayment ??
          (db.prepare("SELECT * FROM payments WHERE settlement_ref = ? AND payer_id = ?").get(receiptRef || String(intent?.receipt_ref ?? ""), userId) as Row | undefined);
        if (!payment) throw new PaymentError("receipt does not belong to this account", 404);
        db.prepare(
          `INSERT INTO offline_outbox (id, event_id, kind, user_id, intent_ref, state, error, payload_json, created_at, applied_at)
           VALUES (?, ?, ?, ?, ?, 'APPLIED', NULL, ?, ?, ?)`,
        ).run(
          id("obx"),
          eventId,
          kind,
          userId,
          String(intent?.intent_ref ?? payment.id),
          JSON.stringify({ receiptRef: payment.settlement_ref, paymentId: payment.id }),
          Number(event.createdAt) || now(),
          now(),
        );
        paymentAudit(db, { intentRef: intent ? String(intent.intent_ref) : String(payment.id), userId, source: "OFFLINE", action: "OFFLINE_RECEIPT_SYNCED", detail: { paymentId: payment.id } });
      } else {
        throw new PaymentError("unsupported offline event kind");
      }
      results.push({ id: eventId, state: "APPLIED" });
    } catch (err) {
      const message = err instanceof Error ? err.message : "offline event failed";
      if (!(err instanceof PaymentError)) outboxFailure(db, eventId, kind, userId, message, null);
      else outboxFailure(db, eventId, kind, userId, message, String(payload.intentRef ?? "") || null);
      results.push({ id: eventId, state: "REJECTED", error: message });
    }
  }

  return { results };
}

/* ── Optional sandbox helper: issue spendable note codes ────────────────── */

/** Used by the Android issuance flow and by integration tests, not by web clients. */
export function issueNoteCodes(db: DB, userId: string, values: number[]): string[] {
  const user = userById(db, userId);
  if (!Array.isArray(values) || values.length === 0) throw new PaymentError("at least one note value is required");
  if (values.some((value) => !Number.isInteger(value) || Number(value) % 10_000 !== 0 || Number(value) <= 0)) {
    throw new PaymentError("note values must be positive whole Rs 100 multiples");
  }
  const total = values.reduce((sum, value) => sum + Number(value), 0);
  if (total > INSTRUMENT_CAP_PAISE) throw new PaymentError("note values exceed the sandbox offline cap");

  const t = now();
  const issuer = getIssuer(db);
  const payerKeyId = String(user.device_key_id || `NADI-${String(user.id).slice(-8)}`);
  const maxSerial = db.prepare("SELECT COALESCE(MAX(serial), 0) AS m FROM notes WHERE user_id = ?").get(userId) as { m: number };
  const certs = mintCertificates(issuer, payerKeyId, "rbi-offline", total, t, Number(maxSerial.m) + 1);
  if (certs.map((cert) => cert.value).join("|") !== values.map((value) => Number(value)).sort((a, b) => b - a).join("|")) {
    throw new PaymentError("note values cannot be minted in these denominations");
  }

  const codes: string[] = [];
  db.exec("BEGIN");
  try {
    for (const cert of certs) {
      let code = newCode();
      while (db.prepare("SELECT 1 FROM note_codes WHERE code = ?").get(code)) code = newCode();
      db.prepare(
        `INSERT INTO notes (id, serial, user_id, payer_key_id, value, profile, issued_at, expires_at, status, cert_json, created_at)
         VALUES (?, ?, ?, ?, ?, 'rbi-offline', ?, ?, 'available', ?, ?)`,
      ).run(cert.id, cert.serial, userId, payerKeyId, cert.value, cert.issuedAt, cert.expiresAt, JSON.stringify(cert), t);
      db.prepare(
        `INSERT INTO note_codes (code, note_id, user_id, value, status, issued_at, expires_at, created_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
      ).run(code, cert.id, userId, cert.value, cert.issuedAt, cert.expiresAt, t);
      codes.push(code);
    }
    paymentAudit(db, { userId, source: "SANDBOX", action: "NOTE_CODES_ISSUED", detail: { count: codes.length, totalPaise: total } });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return codes;
}

/* ── Admin read-only views ──────────────────────────────────────────────── */

function recentPaymentAudit(db: DB, limit = 200): Row[] {
  return db.prepare("SELECT * FROM payment_audit ORDER BY created_at DESC, id DESC LIMIT ?").all(limit) as Row[];
}

function auditView(rows: Row[]) {
  return rows.map((row) => ({
    id: String(row.id),
    intentRef: row.intent_ref ? String(row.intent_ref) : null,
    actorId: row.user_id ? String(row.user_id) : null,
    action: String(row.action),
    source: String(row.source),
    detail: (() => {
      try {
        return JSON.parse(String(row.detail ?? "{}"));
      } catch {
        return {};
      }
    })(),
    createdAt: Number(row.created_at),
  }));
}

export function adminPaymentIntents(db: DB) {
  const rows = db
    .prepare(
      `SELECT i.*, u.name AS user_name FROM payment_intents i
       LEFT JOIN users u ON u.id = i.nadi_user_id
       ORDER BY i.created_at DESC LIMIT 300`,
    )
    .all() as Row[];
  return {
    intents: rows.map((row) => ({
      id: String(row.id),
      intentRef: String(row.intent_ref),
      state: String(row.state),
      mode: String(row.mode),
      provider: String(row.mode),
      amountPaise: Number(row.amount),
      phoneMasked: maskPhone(row.phone),
      nadiUserId: row.nadi_user_id ? String(row.nadi_user_id) : null,
      holderName: row.user_name ? String(row.user_name) : null,
      payerName: row.payer_name ? String(row.payer_name) : null,
      payerEmail: row.payer_email ? String(row.payer_email) : null,
      merchantName: merchantLabel(row.merchant_name),
      approvalRef: row.approval_ref ? String(row.approval_ref) : null,
      receiptRef: row.receipt_ref ? String(row.receipt_ref) : null,
      reason: row.reason ? String(row.reason) : null,
      source: String(row.source),
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      paidAt: row.paid_at ? Number(row.paid_at) : null,
      updatedAt: Number(row.updated_at),
    })),
    audit: auditView(recentPaymentAudit(db)),
  };
}

export function adminNotePayments(db: DB) {
  const rows = db
    .prepare(
      `SELECT n.*, u.phone AS user_phone, u.name AS user_name,
        i.merchant_name AS intent_merchant_name, i.payer_email AS intent_payer_email
       FROM note_payments n
       LEFT JOIN users u ON u.id = n.user_id
       LEFT JOIN payment_intents i ON i.intent_ref = n.intent_ref
       ORDER BY n.created_at DESC LIMIT 300`,
    )
    .all() as Row[];
  return {
    payments: rows.map((row) => ({
      id: String(row.id),
      intentRef: String(row.intent_ref),
      idempotencyKeyMasked: maskCode(row.idempotency_key),
      userId: String(row.user_id),
      userName: row.user_name ? String(row.user_name) : null,
      phoneMasked: maskPhone(row.user_phone),
      payerEmail: row.intent_payer_email ? String(row.intent_payer_email) : null,
      merchantName: row.intent_merchant_name ? merchantLabel(row.intent_merchant_name) : null,
      amountPaise: Number(row.amount),
      paidPaise: Number(row.paid_amount),
      changePaise: Number(row.change_paise),
      noteCodesMasked: parseIds(row.note_ids).map(maskCode),
      changeNoteIdsMasked: parseIds(row.change_note_ids).map(maskCode),
      paymentId: String(row.payment_id),
      receiptRef: String(row.receipt_ref),
      state: String(row.state),
      source: String(row.source),
      settledAt: Number(row.settled_at),
    })),
    audit: auditView(recentPaymentAudit(db).filter((row) => String(row.action).includes("NOTE_PAYMENT"))),
  };
}

export function adminOfflineOutbox(db: DB) {
  const rows = db.prepare("SELECT * FROM offline_outbox ORDER BY created_at DESC LIMIT 300").all() as Row[];
  return {
    events: rows.map((row) => ({
      id: String(row.id),
      eventId: String(row.event_id),
      kind: String(row.kind),
      state: String(row.state),
      userId: String(row.user_id),
      intentRef: row.intent_ref ? String(row.intent_ref) : null,
      error: row.error ? String(row.error) : null,
      payloadKeys: Object.keys((() => {
        try {
          return JSON.parse(String(row.payload_json ?? "{}")) as Row;
        } catch {
          return {};
        }
      })()),
      createdAt: Number(row.created_at),
      appliedAt: row.applied_at ? Number(row.applied_at) : null,
    })),
    audit: auditView(recentPaymentAudit(db).filter((row) => String(row.action).startsWith("OFFLINE_"))),
  };
}

export function adminPinStatus(db: DB) {
  const rows = db
    .prepare(
      `SELECT p.*, u.name AS user_name, u.phone AS user_phone, f.locked_until AS spin_locked_until
       FROM payment_pins p
       JOIN users u ON u.id = p.user_id
       LEFT JOIN payment_pin_failures f ON f.phone = u.phone
       ORDER BY p.updated_at DESC LIMIT 300`,
    )
    .all() as Row[];
  return {
    pins: rows.map((row) => {
      const lockedUntil = Math.max(Number(row.banking_locked_until ?? 0), Number(row.spin_locked_until ?? 0));
      return {
        userId: String(row.user_id),
        userName: String(row.user_name),
        phoneMasked: maskPhone(row.user_phone),
        spinSet: Boolean(row.spin_hash),
        bankingPinSet: Boolean(row.banking_hash),
        spinFailureCount: Number(row.spin_locked_until ? 5 : 0),
        bankingFailureCount: Number(row.banking_fail_count ?? 0),
        updatedAt: Number(row.updated_at),
        lockedUntil: lockedUntil > now() ? lockedUntil : null,
      };
    }),
    audit: auditView(recentPaymentAudit(db).filter((row) => String(row.action).includes("PIN"))),
  };
}
