import { randomBytes } from "node:crypto";
import { sha256 } from "../core/canonical.ts";
import { mintCertificates, verifyCertificate, type Issuer } from "../core/certificate.ts";
import { verifyValue } from "../core/crypto.ts";
import { generateKeyPair } from "../core/crypto.ts";
import { formatINR } from "../core/money.ts";
import { PROFILES } from "../core/types.ts";
import type { Certificate, Payment, Receipt } from "../core/types.ts";
import { verifyPaymentSignature } from "../wallet/wallet.ts";
import { audit, id, noteEvent, now, type DB } from "./db.ts";
import { creditBankAccount, debitBankAccount } from "./bank.ts";

const DEMO_OTP = "123456";
const DEMO_PIN = "1234";
export const DEMO = { otp: DEMO_OTP, pin: DEMO_PIN };

export function getIssuer(db: DB): Issuer {
  const row = db.prepare("SELECT value FROM config WHERE key = 'issuer_keys'").get() as { value: string } | undefined;
  if (row) {
    const parsed = JSON.parse(row.value) as { name: string; keyId: string; keyPair: { publicKey: string; privateKey: string; keyId: string } };
    return { name: parsed.name, keyId: parsed.keyId, keyPair: parsed.keyPair };
  }
  const keyPair = generateKeyPair("issuer");
  const issuer: Issuer = { name: "Bharat Bharosa Bank — Nadi Issuer", keyId: keyPair.keyId, keyPair };
  db.prepare("INSERT INTO config (key, value) VALUES ('issuer_keys', ?)").run(JSON.stringify(issuer));
  return issuer;
}

export function issuerRegistry(db: DB) {
  const issuer = getIssuer(db);
  return {
    issuer,
    resolve: (keyId: string) => (keyId === issuer.keyId ? issuer.keyPair.publicKey : null),
  };
}

export function publicUser(db: DB, userId: string) {
  const u = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown> | undefined;
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    phone: u.phone,
    email: u.email,
    role: u.role,
    status: u.status,
    kycStatus: u.kyc_status,
    language: u.language,
    avatarColor: u.avatar_color,
    trustScore: u.trust_score,
    vpa: u.upi_vpa,
    bankName: u.bank_name,
    bankAccount: u.bank_account,
    bankIfsc: u.bank_ifsc,
    bankBalance: u.bank_balance,
    merchantBusinessName: u.merchant_business_name,
    merchantCategory: u.merchant_category,
    merchantCity: u.merchant_city,
    consentVersion: u.consent_version,
    consentAt: u.consent_at,
    deviceKeyId: u.device_key_id,
    createdAt: u.created_at,
    lastSeen: u.last_seen,
  };
}

export function registerDevice(db: DB, userId: string, publicKeyB64: string): { keyId: string } {
  const keyId = sha256(publicKeyB64).slice(0, 16);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown> | undefined;
  if (!user) throw new Error("user not found");

  const previous = user.device_key_id ? String(user.device_key_id) : null;
  if (previous && previous !== keyId) {
    // A new device key cannot spend notes that were signed to the old key.
    // Return that float to the bank balance so the customer is never stuck
    // with unusable value. In production this is a reconciliation event.
    const orphaned = db
      .prepare("SELECT COALESCE(SUM(value),0) AS s, COUNT(*) AS c FROM notes WHERE user_id = ? AND payer_key_id = ? AND status = 'available'")
      .get(userId, previous) as { s: number; c: number };
    if (orphaned.c > 0) {
      db.prepare("UPDATE notes SET status = 'orphaned' WHERE user_id = ? AND payer_key_id = ? AND status = 'available'").run(userId, previous);
      db.prepare("UPDATE users SET bank_balance = bank_balance + ? WHERE id = ?").run(orphaned.s, userId);
      audit(db, userId, "DEVICE_ROTATED", userId, { previousKeyId: previous, newKeyId: keyId, orphanedPaise: orphaned.s, notes: orphaned.c });
    }
  }

  db.prepare("UPDATE users SET device_pubkey = ?, device_key_id = ? WHERE id = ?").run(publicKeyB64, keyId, userId);
  audit(db, userId, "DEVICE_REGISTERED", userId, { keyId });
  return { keyId };
}

export function walletSummary(db: DB, userId: string) {
  const user = publicUser(db, userId);
  if (!user) throw new Error("user not found");
  const notes = db
    .prepare("SELECT * FROM notes WHERE user_id = ? AND status = 'available' AND expires_at > ? ORDER BY value DESC, serial ASC")
    .all(userId, now()) as Record<string, unknown>[];
  const float = notes.reduce((sum, n) => sum + Number(n.value), 0);
  const profile = PROFILES["rbi-offline"];
  const pending = db
    .prepare("SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM payments WHERE payer_id = ? AND status = 'pending'")
    .get(userId) as { c: number; s: number };
  return {
    user,
    notes: notes.map((n) => ({
      id: n.id,
      serial: n.serial,
      value: n.value,
      expiresAt: n.expires_at,
      profile: n.profile,
      cert: JSON.parse(String(n.cert_json)),
    })),
    floatPaise: float,
    bankBalancePaise: user.bankBalance,
    limits: { perTxnPaise: profile.perTxnPaise, instrumentCapPaise: profile.instrumentCapPaise },
    pending: { count: pending.c, paise: pending.s },
  };
}

export function topUp(db: DB, userId: string, amountPaise: number, pin: string) {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown>;
  if (!user.device_key_id) throw new Error("register a device key first");
  if (!user.consent_version) throw new Error("offline consent is required before loading notes");
  if (user.kyc_status !== "verified") throw new Error("complete KYC before loading notes");
  if (pin !== DEMO_PIN) throw new Error("incorrect UPI PIN");
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new Error("invalid amount");
  if (amountPaise % 10_000 !== 0) throw new Error("amount must be in multiples of Rs 100");

  const profile = "rbi-offline" as const;
  const limits = PROFILES[profile];
  if (amountPaise > limits.instrumentCapPaise) throw new Error(`offline float is capped at ${formatINR(limits.instrumentCapPaise)}`);

  // Money can only be loaded from an active, same-mobile SNSX Bank account.
  const link = db
    .prepare(
      `SELECT l.account_id, a.balance, a.status AS account_status, ou.phone AS owner_phone, nu.phone AS nadi_phone
       FROM bank_links l
       JOIN bank_accounts a ON a.id = l.account_id
       JOIN users ou ON ou.id = a.user_id
       JOIN users nu ON nu.id = l.nadi_user_id
       WHERE l.nadi_user_id = ? AND l.status = 'active'
       ORDER BY l.created_at DESC LIMIT 1`,
    )
    .get(userId) as Record<string, unknown> | undefined;
  if (!link) throw new Error("link your SNSX Bank account in Nadi Pay before adding money");
  if (String(link.account_status) !== "active") throw new Error("the linked SNSX Bank account is not active");
  if (String(link.owner_phone ?? "").replace(/\D/g, "") !== String(link.nadi_phone ?? "").replace(/\D/g, "")) {
    throw new Error("Nadi Pay and SNSX Bank must be registered with the same mobile number");
  }
  if (Number(link.balance) < amountPaise) throw new Error("insufficient bank balance");

  const existing = db
    .prepare("SELECT COALESCE(SUM(value),0) AS s FROM notes WHERE user_id = ? AND payer_key_id = ? AND status = 'available' AND expires_at > ?")
    .get(userId, String(user.device_key_id), now()) as { s: number };
  if (existing.s + amountPaise > limits.instrumentCapPaise) {
    throw new Error(`this would exceed the ${formatINR(limits.instrumentCapPaise)} offline instrument cap`);
  }

  const maxSerial = db.prepare("SELECT COALESCE(MAX(serial), 0) AS m FROM notes WHERE user_id = ?").get(userId) as { m: number };
  const issuer = getIssuer(db);
  const certs = mintCertificates(issuer, String(user.device_key_id), profile, amountPaise, now(), maxSerial.m + 1);

  const codes: string[] = [];
  db.exec("BEGIN");
  try {
    for (const cert of certs) {
      db.prepare(
        `INSERT INTO notes (id, serial, user_id, payer_key_id, value, profile, issued_at, expires_at, status, cert_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, ?)`,
      ).run(cert.id, cert.serial, userId, String(user.device_key_id), cert.value, profile, cert.issuedAt, cert.expiresAt, JSON.stringify(cert), now());
      // Register a short, unique spendable code alongside the signed note ID
      // at mint time. Amanat can display/verify either form; both resolve to
      // the same signed note on this server.
      let code = `ND${randomBytes(7).toString("hex").toUpperCase()}`;
      while (db.prepare("SELECT 1 FROM note_codes WHERE code = ?").get(code)) {
        code = `ND${randomBytes(7).toString("hex").toUpperCase()}`;
      }
      db.prepare(
        `INSERT INTO note_codes (code, note_id, user_id, value, status, issued_at, expires_at, created_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
      ).run(code, cert.id, userId, cert.value, cert.issuedAt, cert.expiresAt, now());
      codes.push(code);
      noteEvent(db, cert.id, "ISSUED", { issuer: issuer.keyId, value: cert.value, serial: cert.serial, code }, userId);
    }
    debitBankAccount(db, userId, amountPaise, `TOPUP-${now()}`, "Nadi offline float", String(link.account_id));
    audit(db, userId, "OFFLINE_FLOAT_LOADED", userId, { amountPaise, notes: certs.length, issuer: issuer.keyId });
    db.prepare(
      "INSERT INTO alerts (id, user_id, kind, title, body, severity, read, created_at) VALUES (?, ?, 'TOPUP', ?, ?, 'info', 0, ?)",
    ).run(
      id("alr"),
      userId,
      "Offline notes loaded",
      `${formatINR(amountPaise)} loaded as ${certs.length} signed notes. You can now pay without internet.`,
      now(),
    );
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return {
    notes: certs.map((cert, index) => ({ ...cert, code: codes[index] })),
    balancePaise: walletSummary(db, userId).floatPaise,
  };
}

export function registerTerminal(db: DB, userId: string, name: string, publicKeyB64: string) {
  const keyId = sha256(publicKeyB64).slice(0, 16);
  const existing = db.prepare("SELECT id FROM terminals WHERE key_id = ?").get(keyId) as { id: string } | undefined;
  if (existing) return { id: existing.id, keyId };
  const terminalId = id("trm");
  db.prepare(
    "INSERT INTO terminals (id, user_id, name, public_key, key_id, status, last_seen, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)",
  ).run(terminalId, userId, name, publicKeyB64, keyId, now(), now());
  audit(db, userId, "TERMINAL_REGISTERED", terminalId, { name, keyId });
  return { id: terminalId, keyId };
}

export function merchantSummary(db: DB, merchantId: string) {
  const user = publicUser(db, merchantId);
  if (!user) throw new Error("merchant not found");
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const today = db
    .prepare("SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM payments WHERE merchant_id = ? AND created_at >= ?")
    .get(merchantId, startOfDay.getTime()) as { c: number; s: number };
  const pending = db
    .prepare("SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM payments WHERE merchant_id = ? AND status = 'pending'")
    .get(merchantId) as { c: number; s: number };
  const settled = db
    .prepare("SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM payments WHERE merchant_id = ? AND status = 'settled'")
    .get(merchantId) as { c: number; s: number };
  const offline = db
    .prepare("SELECT COUNT(*) AS c FROM payments WHERE merchant_id = ? AND offline = 1")
    .get(merchantId) as { c: number };
  const terminals = db.prepare("SELECT * FROM terminals WHERE user_id = ? ORDER BY created_at").all(merchantId) as Record<string, unknown>[];
  const recent = db
    .prepare(
      `SELECT p.*, u.name AS payer_name, u.upi_vpa AS payer_vpa FROM payments p JOIN users u ON u.id = p.payer_id
       WHERE p.merchant_id = ? ORDER BY p.created_at DESC LIMIT 20`,
    )
    .all(merchantId) as Record<string, unknown>[];
  return {
    user,
    today: { count: today.c, paise: today.s },
    pending: { count: pending.c, paise: pending.s },
    settled: { count: settled.c, paise: settled.s },
    offlineCount: offline.c,
    terminals: terminals.map((t) => ({ id: t.id, name: t.name, keyId: t.key_id, status: t.status, lastSeen: t.last_seen })),
    recent: recent.map(serializePayment),
  };
}

function serializePayment(row: Record<string, unknown>) {
  const notes = (() => {
    try {
      return JSON.parse(String(row.note_ids)) as string[];
    } catch {
      return [];
    }
  })();
  return {
    id: row.id,
    payerId: row.payer_id,
    payerName: row.payer_name ?? null,
    payerVpa: row.payer_vpa ?? null,
    merchantId: row.merchant_id,
    merchantName: row.merchant_name ?? null,
    amount: row.amount,
    noteIds: notes,
    memo: row.memo,
    channel: row.channel,
    offline: Boolean(row.offline),
    createdAt: row.created_at,
    settledAt: row.settled_at,
    settlementRef: row.settlement_ref,
    status: row.status,
    riskConfidence: row.risk_confidence,
    riskDecision: row.risk_decision,
  };
}

export type SyncReceipt = Receipt;

export function syncReceipts(db: DB, receipts: SyncReceipt[], actorId?: string) {
  const issuer = issuerRegistry(db);
  const actor = actorId ? (db.prepare("SELECT role FROM users WHERE id = ?").get(actorId) as { role: string } | undefined) : undefined;
  const result = {
    submitted: receipts.length,
    accepted: 0,
    duplicates: 0,
    flagged: 0,
    settledPaise: 0,
    refs: [] as string[],
    acceptedIds: [] as string[],
    duplicateIds: [] as string[],
    flaggedIds: [] as string[],
    errors: [] as string[],
  };

  for (const receipt of receipts) {
    const payment = receipt?.payment;
    try {
      if (!payment || typeof payment !== "object") throw new Error("receipt has no payment");
      if (!payment.token || typeof payment.token !== "object") throw new Error("payment has no note");
      if (payment.v !== 1 || payment.kind !== "nadi-payment") throw new Error("unsupported payment");
      if (receipt.kind !== "nadi-receipt") throw new Error("unsupported receipt");

      const payer = db.prepare("SELECT * FROM users WHERE device_key_id = ?").get(payment.token.payer) as Record<string, unknown> | undefined;
      if (!payer || !payer.device_pubkey) throw new Error("unknown payer device");
      const terminal = db.prepare("SELECT * FROM terminals WHERE key_id = ?").get(payment.payee) as Record<string, unknown> | undefined;
      if (!terminal) throw new Error("unknown merchant terminal");
      if (actorId && actor?.role !== "admin" && String(payer.id) !== actorId && String(terminal.user_id) !== actorId) {
        throw new Error("receipt does not belong to this account");
      }

      if (!verifyPaymentSignature(payment, String(payer.device_pubkey))) throw new Error("payer signature invalid");
      if (!verifyValue({ v: receipt.v, kind: receipt.kind, payment, acceptedAt: receipt.acceptedAt }, receipt.payeeSig, String(terminal.public_key))) {
        throw new Error("merchant receipt signature invalid");
      }
      const certCheck = verifyCertificate(payment.token, { resolve: issuer.resolve }, now());
      if (!certCheck.ok) throw new Error(`certificate: ${certCheck.reason}`);
      if (payment.amount !== payment.token.value) throw new Error("amount does not match note value");

      const existingPayment = db.prepare("SELECT id FROM payments WHERE id = ?").get(payment.id);
      if (existingPayment) {
        result.duplicates += 1;
        result.duplicateIds.push(payment.id);
        continue;
      }

      const note = db.prepare("SELECT * FROM notes WHERE id = ?").get(payment.token.id) as Record<string, unknown> | undefined;
      if (!note || note.user_id !== payer.id) throw new Error("note not issued to this payer");
      if (note.status === "orphaned") throw new Error("note was invalidated by a device key rotation");
      if (note.status === "spent" && note.spent_payment_id !== payment.id) {
        db.exec("BEGIN");
        try {
          db.prepare(
            `INSERT INTO payments (id, payer_id, merchant_id, terminal_id, amount, note_ids, memo, channel, offline, created_at, status, risk_confidence, risk_decision, receipt_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'qr', 1, ?, 'flagged', ?, 'REJECT', ?)`,
          ).run(
            payment.id,
            payer.id,
            terminal.user_id,
            terminal.id,
            payment.amount,
            JSON.stringify([payment.token.id]),
            payment.memo ?? "",
            payment.ts,
            receipt.meshConfidence ?? 0.8,
            JSON.stringify(receipt),
          );
          db.prepare(
            "INSERT INTO flags (id, payment_id, code, detail, severity, resolved, created_at) VALUES (?, ?, 'DOUBLE_SPEND', ?, 'critical', 0, ?)",
          ).run(id("flg"), payment.id, `Note ${payment.token.id} was already spent by payment ${note.spent_payment_id}.`, now());
          db.prepare(
            "INSERT INTO alerts (id, user_id, kind, title, body, payment_id, severity, read, created_at) VALUES (?, ?, 'DOUBLE_SPEND', ?, ?, ?, 'critical', 0, ?)",
          ).run(
            id("alr"),
            payer.id,
            "Double-spend attempt blocked",
            "A note you already spent was presented again. The second acceptance was flagged for review.",
            payment.id,
            now(),
          );
          db.prepare("UPDATE users SET trust_score = MAX(0, trust_score - 8) WHERE id = ?").run(payer.id);
          noteEvent(db, payment.token.id, "DOUBLE_SPEND", { paymentId: payment.id, firstPayment: note.spent_payment_id }, terminal.user_id, payment.id);
          audit(db, payer.id, "DOUBLE_SPEND_BLOCKED", payment.id, { noteId: payment.token.id, firstPayment: note.spent_payment_id });
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
        result.flagged += 1;
        result.flaggedIds.push(payment.id);
        result.errors.push(`double spend: ${payment.id}`);
        continue;
      }
      if (note.status !== "available") throw new Error(`note is ${String(note.status)}`);

      const settlementRef = `NADI${String(now()).slice(-8)}${Math.floor(Math.random() * 90 + 10)}`;
      db.exec("BEGIN");
      try {
        db.prepare(
          `INSERT INTO payments (id, payer_id, merchant_id, terminal_id, amount, note_ids, memo, channel, offline, created_at, settled_at, settlement_ref, status, risk_confidence, risk_decision, receipt_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'settled', ?, 'ACCEPT', ?)`,
        ).run(
          payment.id,
          payer.id,
          terminal.user_id,
          terminal.id,
          payment.amount,
          JSON.stringify([payment.token.id]),
          payment.memo ?? "",
          "qr",
          1,
          payment.ts,
          now(),
          settlementRef,
          receipt.meshConfidence ?? 0.8,
          JSON.stringify(receipt),
        );
        db.prepare("UPDATE notes SET status = 'spent', spent_payment_id = ? WHERE id = ?").run(payment.id, payment.token.id);
        noteEvent(db, payment.token.id, "SPENT", { paymentId: payment.id, terminal: terminal.name }, terminal.user_id, payment.id);
        creditBankAccount(db, String(terminal.user_id), payment.amount, settlementRef, String(payer.name));
        noteEvent(db, payment.token.id, "SETTLED", { paymentId: payment.id, settlementRef }, terminal.user_id, payment.id);
        db.prepare(
          "INSERT INTO settlements (id, merchant_id, amount, payment_count, ref, rail, status, created_at) VALUES (?, ?, ?, 1, ?, 'UPI', 'settled', ?)",
        ).run(id("stl"), terminal.user_id, payment.amount, settlementRef, now());
        db.prepare(
          "INSERT INTO alerts (id, user_id, kind, title, body, payment_id, severity, read, created_at) VALUES (?, ?, 'SETTLED', ?, ?, ?, 'info', 0, ?)",
        ).run(
          id("alr"),
          payer.id,
          "Offline payment settled",
          `${formatINR(payment.amount)} was settled to ${String(terminal.name)}.`,
          payment.id,
          now(),
        );
        db.prepare(
          "INSERT INTO alerts (id, user_id, kind, title, body, payment_id, severity, read, created_at) VALUES (?, ?, 'CREDIT', ?, ?, ?, 'info', 0, ?)",
        ).run(
          id("alr"),
          terminal.user_id,
          "Payment received",
          `${formatINR(payment.amount)} settled from ${String(payer.name)}. Ref ${settlementRef}.`,
          payment.id,
          now(),
        );
        audit(db, terminal.user_id, "RECEIPT_SETTLED", payment.id, { settlementRef, amount: payment.amount });
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }

      result.accepted += 1;
      result.settledPaise += payment.amount;
      result.refs.push(settlementRef);
      result.acceptedIds.push(payment.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : "unknown error";
      result.errors.push(message);
      db.prepare(
        "INSERT INTO flags (id, payment_id, code, detail, severity, resolved, created_at) VALUES (?, ?, 'INVALID_SIGNATURE', ?, 'high', 0, ?)",
      ).run(id("flg"), payment?.id ?? "unknown", message, now());
    }
  }
  return result;
}

export function alertsFor(db: DB, userId: string) {
  return (db.prepare("SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC LIMIT 40").all(userId) as Record<string, unknown>[]).map((a) => ({
    id: a.id,
    kind: a.kind,
    title: a.title,
    body: a.body,
    paymentId: a.payment_id,
    severity: a.severity,
    read: Boolean(a.read),
    createdAt: a.created_at,
  }));
}

export function markAlertsRead(db: DB, userId: string) {
  db.prepare("UPDATE alerts SET read = 1 WHERE user_id = ?").run(userId);
}

export function createDispute(db: DB, paymentId: string, raisedBy: string, reason: string) {
  const payment = db.prepare("SELECT * FROM payments WHERE id = ?").get(paymentId);
  if (!payment) throw new Error("payment not found");
  const disputeId = id("dsp");
  db.prepare("INSERT INTO disputes (id, payment_id, raised_by, reason, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)").run(
    disputeId,
    paymentId,
    raisedBy,
    reason,
    now(),
  );
  db.prepare("UPDATE payments SET status = 'disputed' WHERE id = ?").run(paymentId);
  audit(db, raisedBy, "DISPUTE_OPENED", disputeId, { paymentId, reason });
  return disputeId;
}
