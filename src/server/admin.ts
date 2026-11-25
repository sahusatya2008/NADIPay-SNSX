import { formatINR } from "../core/money.ts";
import { audit, noteEvent, now, type DB } from "./db.ts";
import { publicUser } from "./service.ts";

function paymentRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    payerId: row.payer_id,
    payerName: row.payer_name ?? null,
    payerVpa: row.payer_vpa ?? null,
    merchantId: row.merchant_id,
    merchantName: row.merchant_name ?? null,
    amount: row.amount,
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

const PAYMENT_JOIN = `FROM payments p
  LEFT JOIN users pu ON pu.id = p.payer_id
  LEFT JOIN users mu ON mu.id = p.merchant_id`;

const PAYMENT_SELECT = `SELECT p.*, pu.name AS payer_name, pu.upi_vpa AS payer_vpa, mu.name AS merchant_name`;

export function adminOverview(db: DB) {
  const one = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as Record<string, number>) ?? {};
  const users = one("SELECT COUNT(*) AS c FROM users WHERE role IN ('customer','both')");
  const merchants = one("SELECT COUNT(*) AS c FROM users WHERE role IN ('merchant','both')");
  const gmv = one("SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM payments");
  const offline = one("SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM payments WHERE offline = 1");
  const pending = one("SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM payments WHERE status = 'pending'");
  const flags = one("SELECT COUNT(*) AS c FROM flags WHERE resolved = 0");
  const disputes = one("SELECT COUNT(*) AS c FROM disputes WHERE status = 'open'");
  const float = one("SELECT COUNT(*) AS c, COALESCE(SUM(value),0) AS s FROM notes WHERE status = 'available' AND expires_at > ?", now());
  const allNotes = one("SELECT COUNT(*) AS c FROM notes");
  const alerts = one("SELECT COUNT(*) AS c FROM alerts WHERE read = 0 AND dismissed = 0");
  const terminals = one("SELECT COUNT(*) AS c FROM terminals WHERE status = 'active'");
  const bank = one("SELECT COUNT(*) AS c, COALESCE(SUM(balance),0) AS s FROM bank_accounts WHERE status = 'active'");
  const links = one("SELECT COUNT(*) AS c FROM bank_links WHERE status = 'active'");
  const moneyRequests = one("SELECT COUNT(*) AS c FROM bank_money_requests WHERE status = 'pending'");
  const linkRequests = one("SELECT COUNT(*) AS c FROM bank_link_requests WHERE status = 'pending'");

  const since = now() - 13 * 86_400_000;
  const rows = db
    .prepare(
      `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day,
              COUNT(*) AS count, COALESCE(SUM(amount),0) AS paise,
              COALESCE(SUM(CASE WHEN offline = 1 THEN amount ELSE 0 END),0) AS offline_paise
       FROM payments WHERE created_at >= ? GROUP BY day ORDER BY day`,
    )
    .all(since) as Record<string, unknown>[];

  const days: { day: string; count: number; paise: number; offlinePaise: number }[] = [];
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(now() - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const found = rows.find((r) => String(r.day) === key);
    days.push({
      day: key,
      count: Number(found?.count ?? 0),
      paise: Number(found?.paise ?? 0),
      offlinePaise: Number(found?.offline_paise ?? 0),
    });
  }

  const channels = db
    .prepare("SELECT channel, COUNT(*) AS c FROM payments GROUP BY channel ORDER BY c DESC")
    .all() as Record<string, unknown>[];

  const topMerchants = db
    .prepare(
      `SELECT mu.id, mu.name, mu.merchant_business_name, mu.merchant_city, COUNT(p.id) AS count, COALESCE(SUM(p.amount),0) AS paise
       FROM payments p JOIN users mu ON mu.id = p.merchant_id
       GROUP BY mu.id ORDER BY paise DESC LIMIT 5`,
    )
    .all() as Record<string, unknown>[];

  const recent = db
    .prepare(`${PAYMENT_SELECT} ${PAYMENT_JOIN} ORDER BY p.created_at DESC LIMIT 12`)
    .all() as Record<string, unknown>[];

  const recentFlags = db
    .prepare(
      `SELECT f.*, p.amount, pu.name AS payer_name, mu.name AS merchant_name
       FROM flags f LEFT JOIN payments p ON p.id = f.payment_id
       LEFT JOIN users pu ON pu.id = p.payer_id LEFT JOIN users mu ON mu.id = p.merchant_id
       WHERE f.resolved = 0 ORDER BY f.created_at DESC LIMIT 8`,
    )
    .all() as Record<string, unknown>[];

  return {
    kpis: {
      users: users.c ?? 0,
      merchants: merchants.c ?? 0,
      terminals: terminals.c ?? 0,
      gmvPaise: gmv.s ?? 0,
      gmvCount: gmv.c ?? 0,
      offlinePaise: offline.s ?? 0,
      offlineCount: offline.c ?? 0,
      offlineShare: gmv.s ? Math.round(((offline.s ?? 0) / gmv.s) * 100) : 0,
      pendingPaise: pending.s ?? 0,
      pendingCount: pending.c ?? 0,
      openFlags: flags.c ?? 0,
      openDisputes: disputes.c ?? 0,
      floatPaise: float.s ?? 0,
      floatNotes: float.c ?? 0,
      activeNotes: allNotes.c ?? 0,
      openAlerts: alerts.c ?? 0,
      bankAccounts: bank.c ?? 0,
      bankPaise: bank.s ?? 0,
      activeLinks: links.c ?? 0,
      pendingMoneyRequests: moneyRequests.c ?? 0,
      pendingLinkRequests: linkRequests.c ?? 0,
    },
    days,
    channels: channels.map((c) => ({ channel: c.channel, count: c.c })),
    topMerchants: topMerchants.map((m) => ({
      id: m.id,
      name: m.merchant_business_name ?? m.name,
      city: m.merchant_city,
      count: m.count,
      paise: m.paise,
    })),
    recent: recent.map(paymentRow),
    recentFlags: recentFlags.map((f) => ({
      id: f.id,
      paymentId: f.payment_id,
      code: f.code,
      detail: f.detail,
      severity: f.severity,
      createdAt: f.created_at,
      amount: f.amount,
      payerName: f.payer_name,
      merchantName: f.merchant_name,
    })),
    generatedAt: now(),
  };
}

export function adminUsers(db: DB, query: string, role: string, limit = 50, offset = 0) {
  const clauses: string[] = [];
  const args: unknown[] = [];
  if (query) {
    clauses.push("(name LIKE ? OR phone LIKE ? OR upi_vpa LIKE ? OR merchant_business_name LIKE ?)");
    const q = `%${query}%`;
    args.push(q, q, q, q);
  }
  if (role && role !== "all") {
    clauses.push("role = ?");
    args.push(role);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const total = db.prepare(`SELECT COUNT(*) AS c FROM users ${where}`).get(...args) as { c: number };
  const rows = db
    .prepare(`SELECT * FROM users ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset) as Record<string, unknown>[];
  return {
    total: total.c,
    users: rows.map((u) => ({
      ...publicUser(db, String(u.id)),
      hasPassword: Boolean(u.password_hash),
    })),
  };
}

export function adminUserDetail(db: DB, userId: string) {
  const user = publicUser(db, userId);
  if (!user) return null;
  const notes = db.prepare("SELECT * FROM notes WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").all(userId) as Record<string, unknown>[];
  const asPayer = db.prepare(`${PAYMENT_SELECT} ${PAYMENT_JOIN} WHERE p.payer_id = ? ORDER BY p.created_at DESC LIMIT 50`).all(userId) as Record<string, unknown>[];
  const asMerchant = db.prepare(`${PAYMENT_SELECT} ${PAYMENT_JOIN} WHERE p.merchant_id = ? ORDER BY p.created_at DESC LIMIT 50`).all(userId) as Record<string, unknown>[];
  const alerts = db.prepare("SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC LIMIT 30").all(userId) as Record<string, unknown>[];
  const terminals = db.prepare("SELECT * FROM terminals WHERE user_id = ? ORDER BY created_at").all(userId) as Record<string, unknown>[];
  return {
    user,
    notes: notes.map((n) => ({
      id: n.id,
      serial: n.serial,
      value: n.value,
      status: n.status,
      issuedAt: n.issued_at,
      expiresAt: n.expires_at,
      profile: n.profile,
    })),
    paymentsAsPayer: asPayer.map(paymentRow),
    paymentsAsMerchant: asMerchant.map(paymentRow),
    alerts: alerts.map((a) => ({ id: a.id, kind: a.kind, title: a.title, body: a.body, severity: a.severity, createdAt: a.created_at })),
    terminals: terminals.map((t) => ({ id: t.id, name: t.name, keyId: t.key_id, status: t.status, lastSeen: t.last_seen })),
  };
}

export function adminTransactions(
  db: DB,
  filters: { query?: string; status?: string; offline?: string; channel?: string; limit?: number; offset?: number },
) {
  const clauses: string[] = [];
  const args: unknown[] = [];
  if (filters.query) {
    clauses.push("(p.id LIKE ? OR pu.name LIKE ? OR mu.name LIKE ? OR p.memo LIKE ?)");
    const q = `%${filters.query}%`;
    args.push(q, q, q, q);
  }
  if (filters.status && filters.status !== "all") {
    clauses.push("p.status = ?");
    args.push(filters.status);
  }
  if (filters.offline === "1") clauses.push("p.offline = 1");
  if (filters.offline === "0") clauses.push("p.offline = 0");
  if (filters.channel && filters.channel !== "all") {
    clauses.push("p.channel = ?");
    args.push(filters.channel);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const total = db.prepare(`SELECT COUNT(*) AS c FROM payments p LEFT JOIN users pu ON pu.id = p.payer_id LEFT JOIN users mu ON mu.id = p.merchant_id ${where}`).get(...args) as { c: number };
  const rows = db
    .prepare(`${PAYMENT_SELECT} ${PAYMENT_JOIN} ${where} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`)
    .all(...args, filters.limit ?? 50, filters.offset ?? 0) as Record<string, unknown>[];
  return { total: total.c, payments: rows.map(paymentRow) };
}

export function adminFlags(db: DB, resolved: string) {
  const where = resolved === "all" ? "" : "WHERE f.resolved = ?";
  const args = resolved === "all" ? [] : [resolved === "1" ? 1 : 0];
  const rows = db
    .prepare(
      `SELECT f.*, p.amount, p.status AS payment_status, pu.name AS payer_name, mu.name AS merchant_name
       FROM flags f LEFT JOIN payments p ON p.id = f.payment_id
       LEFT JOIN users pu ON pu.id = p.payer_id LEFT JOIN users mu ON mu.id = p.merchant_id
       ${where} ORDER BY f.created_at DESC LIMIT 200`,
    )
    .all(...args) as Record<string, unknown>[];
  return rows.map((f) => ({
    id: f.id,
    paymentId: f.payment_id,
    code: f.code,
    detail: f.detail,
    severity: f.severity,
    resolved: Boolean(f.resolved),
    createdAt: f.created_at,
    amount: f.amount,
    paymentStatus: f.payment_status,
    payerName: f.payer_name,
    merchantName: f.merchant_name,
  }));
}

export function adminDisputes(db: DB) {
  const rows = db
    .prepare(
      `SELECT d.*, p.amount, pu.name AS payer_name, mu.name AS merchant_name
       FROM disputes d LEFT JOIN payments p ON p.id = d.payment_id
       LEFT JOIN users pu ON pu.id = p.payer_id LEFT JOIN users mu ON mu.id = p.merchant_id
       ORDER BY d.created_at DESC LIMIT 200`,
    )
    .all() as Record<string, unknown>[];
  return rows.map((d) => ({
    id: d.id,
    paymentId: d.payment_id,
    raisedBy: d.raised_by,
    reason: d.reason,
    status: d.status,
    resolution: d.resolution,
    createdAt: d.created_at,
    resolvedAt: d.resolved_at,
    amount: d.amount,
    payerName: d.payer_name,
    merchantName: d.merchant_name,
  }));
}

export function adminSettlements(db: DB) {
  const rows = db
    .prepare(
      `SELECT s.*, u.name AS merchant_name, u.merchant_business_name
       FROM settlements s LEFT JOIN users u ON u.id = s.merchant_id
       ORDER BY s.created_at DESC LIMIT 200`,
    )
    .all() as Record<string, unknown>[];
  return rows.map((s) => ({
    id: s.id,
    merchantId: s.merchant_id,
    merchantName: s.merchant_business_name ?? s.merchant_name,
    amount: s.amount,
    paymentCount: s.payment_count,
    ref: s.ref,
    rail: s.rail,
    status: s.status,
    createdAt: s.created_at,
  }));
}

export function adminAudit(db: DB, limit = 200) {
  const rows = db.prepare("SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?").all(limit) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: r.id,
    actorId: r.actor_id,
    action: r.action,
    target: r.target,
    meta: JSON.parse(String(r.meta_json ?? "{}")),
    ip: r.ip,
    createdAt: r.created_at,
  }));
}

export function resolveFlag(db: DB, flagId: string, adminId: string, resolution: string) {
  const flag = db.prepare("SELECT * FROM flags WHERE id = ?").get(flagId) as Record<string, unknown> | undefined;
  if (!flag) throw new Error("flag not found");
  db.prepare("UPDATE flags SET resolved = 1 WHERE id = ?").run(flagId);
  audit(db, adminId, "FLAG_RESOLVED", flagId, { resolution });
}

export function resolveDispute(db: DB, disputeId: string, adminId: string, resolution: string) {
  const dispute = db.prepare("SELECT * FROM disputes WHERE id = ?").get(disputeId) as Record<string, unknown> | undefined;
  if (!dispute) throw new Error("dispute not found");
  db.prepare("UPDATE disputes SET status = 'resolved', resolution = ?, resolved_at = ? WHERE id = ?").run(resolution, now(), disputeId);
  audit(db, adminId, "DISPUTE_RESOLVED", disputeId, { resolution });
}

export function adminConfig(db: DB) {
  const rows = db.prepare("SELECT * FROM config WHERE key NOT LIKE 'issuer_keys'").all() as Record<string, unknown>[];
  return rows.map((r) => ({ key: r.key, value: r.value }));
}

export function setConfig(db: DB, key: string, value: string, adminId: string) {
  if (key === "issuer_keys") throw new Error("issuer keys are managed by the HSM boundary");
  db.prepare("INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  audit(db, adminId, "CONFIG_UPDATED", key, { value });
}

export function exportCsv(db: DB, type: string) {
  if (type === "transactions") {
    const rows = db.prepare(`${PAYMENT_SELECT} ${PAYMENT_JOIN} ORDER BY p.created_at DESC`).all() as Record<string, unknown>[];
    const header = "payment_id,payer,merchant,amount_paise,channel,offline,status,created_at,settlement_ref";
    return [
      header,
      ...rows.map((r) =>
        [r.id, r.payer_name, r.merchant_name, r.amount, r.channel, r.offline, r.status, r.created_at, r.settlement_ref]
          .map((v) => `"${String(v ?? "").replaceAll('"', '""')}"`)
          .join(","),
      ),
    ].join("\n");
  }
  if (type === "users") {
    const rows = db.prepare("SELECT * FROM users ORDER BY created_at DESC").all() as Record<string, unknown>[];
    const header = "user_id,name,phone,role,kyc,status,vpa,bank_balance,trust_score,created_at";
    return [
      header,
      ...rows.map((r) =>
        [r.id, r.name, r.phone, r.role, r.kyc_status, r.status, r.upi_vpa, r.bank_balance, r.trust_score, r.created_at]
          .map((v) => `"${String(v ?? "").replaceAll('"', '""')}"`)
          .join(","),
      ),
    ].join("\n");
  }
  if (type === "flags") {
    const rows = db.prepare("SELECT * FROM flags ORDER BY created_at DESC").all() as Record<string, unknown>[];
    const header = "flag_id,payment_id,code,detail,severity,resolved,created_at";
    return [
      header,
      ...rows.map((r) =>
        [r.id, r.payment_id, r.code, r.detail, r.severity, r.resolved, r.created_at]
          .map((v) => `"${String(v ?? "").replaceAll('"', '""')}"`)
          .join(","),
      ),
    ].join("\n");
  }
  const csv = (header: string, rows: unknown[][]) =>
    [header, ...rows.map((r) => r.map((v) => `"${String(v ?? "").replaceAll('"', '""')}"`).join(","))].join("\n");

  if (type === "notes") {
    const rows = db
      .prepare(
        `SELECT n.*, u.name AS owner_name FROM notes n LEFT JOIN users u ON u.id = n.user_id ORDER BY n.created_at DESC`,
      )
      .all() as Record<string, unknown>[];
    return csv("note_id,serial,value_paise,profile,status,owner,issued_at,expires_at,spent_payment_id", rows.map((r) => [r.id, r.serial, r.value, r.profile, r.status, r.owner_name, r.issued_at, r.expires_at, r.spent_payment_id]));
  }
  if (type === "alerts") {
    const rows = db
      .prepare(`SELECT a.*, u.name AS user_name FROM alerts a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.created_at DESC`)
      .all() as Record<string, unknown>[];
    return csv("alert_id,user,kind,title,body,payment_id,severity,read,dismissed,created_at", rows.map((r) => [r.id, r.user_name, r.kind, r.title, r.body, r.payment_id, r.severity, r.read, r.dismissed, r.created_at]));
  }
  if (type === "disputes") {
    const rows = db.prepare("SELECT * FROM disputes ORDER BY created_at DESC").all() as Record<string, unknown>[];
    return csv("dispute_id,payment_id,raised_by,reason,status,resolution,created_at,resolved_at", rows.map((r) => [r.id, r.payment_id, r.raised_by, r.reason, r.status, r.resolution, r.created_at, r.resolved_at]));
  }
  if (type === "settlements") {
    const rows = db.prepare("SELECT * FROM settlements ORDER BY created_at DESC").all() as Record<string, unknown>[];
    return csv("settlement_id,merchant_id,amount_paise,payment_count,ref,rail,status,created_at", rows.map((r) => [r.id, r.merchant_id, r.amount, r.payment_count, r.ref, r.rail, r.status, r.created_at]));
  }
  if (type === "audit") {
    const rows = db.prepare("SELECT * FROM audit_log ORDER BY created_at DESC").all() as Record<string, unknown>[];
    return csv("audit_id,actor,action,target,metadata,ip,created_at", rows.map((r) => [r.id, r.actor_id, r.action, r.target, r.meta_json, r.ip, r.created_at]));
  }
  if (type === "bankaccounts") {
    const rows = db.prepare("SELECT * FROM bank_accounts ORDER BY created_at DESC").all() as Record<string, unknown>[];
    return csv("account_id,user_id,role,holder,account_number,upi_id,balance_paise,status,created_at", rows.map((r) => [r.id, r.user_id, r.role, r.holder_name, r.account_number, r.upi_id, r.balance, r.status, r.created_at]));
  }
  if (type === "banklinks") {
    const rows = db.prepare("SELECT * FROM bank_links ORDER BY created_at DESC").all() as Record<string, unknown>[];
    return csv("link_id,account_id,nadi_user_id,status,created_at", rows.map((r) => [r.id, r.account_id, r.nadi_user_id, r.status, r.created_at]));
  }
  if (type === "moneyrequests") {
    const rows = db
      .prepare(
        `SELECT r.*, a.account_number, u.name AS holder_name FROM bank_money_requests r
         JOIN bank_accounts a ON a.id = r.account_id LEFT JOIN users u ON u.id = r.user_id ORDER BY r.created_at DESC`,
      )
      .all() as Record<string, unknown>[];
    return csv(
      "request_id,account_number,holder,amount_paise,status,reason,reference,admin_note,created_at,decided_at",
      rows.map((r) => [r.id, r.account_number, r.holder_name, r.amount, r.status, r.reason, r.reference, r.admin_note, r.created_at, r.decided_at]),
    );
  }
  if (type === "banklinkrequests") {
    const rows = db
      .prepare("SELECT * FROM bank_link_requests ORDER BY created_at DESC")
      .all() as Record<string, unknown>[];
    return csv(
      "request_id,account_id,nadi_user_id,status,reason,created_at,decided_at",
      rows.map((r) => [r.id, r.account_id, r.nadi_user_id, r.status, r.reason, r.created_at, r.decided_at]),
    );
  }
  throw new Error("unknown export type");
}

/* ── Global note, alert and terminal controls ─────────────────── */

export function adminNotes(
  db: DB,
  filters: { query?: string; status?: string; limit?: number; offset?: number } = {},
) {
  const clauses: string[] = [];
  const args: unknown[] = [];
  if (filters.query) {
    clauses.push("(n.id LIKE ? OR CAST(n.serial AS TEXT) LIKE ? OR u.name LIKE ? OR p.id LIKE ?)");
    const q = `%${filters.query}%`;
    args.push(q, q, q, q);
  }
  if (filters.status && filters.status !== "all") {
    clauses.push("n.status = ?");
    args.push(filters.status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const total = db.prepare(`SELECT COUNT(*) AS c FROM notes n LEFT JOIN users u ON u.id = n.user_id LEFT JOIN payments p ON p.id = n.spent_payment_id ${where}`).get(...args) as { c: number };
  const rows = db
    .prepare(
      `SELECT n.*, u.name AS owner_name, u.phone AS owner_phone, p.amount AS payment_amount, p.status AS payment_status
       FROM notes n LEFT JOIN users u ON u.id = n.user_id LEFT JOIN payments p ON p.id = n.spent_payment_id
       ${where} ORDER BY n.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, filters.limit ?? 50, filters.offset ?? 0) as Record<string, unknown>[];
  return {
    total: total.c,
    notes: rows.map((n) => ({
      id: n.id,
      serial: n.serial,
      value: n.value,
      profile: n.profile,
      status: n.status,
      issuedAt: n.issued_at,
      expiresAt: n.expires_at,
      ownerId: n.user_id,
      ownerName: n.owner_name,
      ownerPhone: n.owner_phone,
      payerKeyId: n.payer_key_id,
      spentPaymentId: n.spent_payment_id ?? null,
      paymentAmount: n.payment_amount ?? null,
      paymentStatus: n.payment_status ?? null,
    })),
  };
}

export function adminNoteDetail(db: DB, noteId: string) {
  const n = db
    .prepare(
      `SELECT n.*, u.name AS owner_name, u.phone AS owner_phone, p.amount AS payment_amount, p.status AS payment_status
       FROM notes n LEFT JOIN users u ON u.id = n.user_id LEFT JOIN payments p ON p.id = n.spent_payment_id
       WHERE n.id = ?`,
    )
    .get(noteId) as Record<string, unknown> | undefined;
  if (!n) return null;
  const events = db
    .prepare(
      `SELECT e.*, a.name AS actor_name FROM note_events e LEFT JOIN users a ON a.id = e.actor_id
       WHERE e.note_id = ? ORDER BY e.created_at DESC`,
    )
    .all(noteId) as Record<string, unknown>[];
  let cert: unknown = null;
  try {
    cert = JSON.parse(String(n.cert_json));
  } catch {
    cert = null;
  }
  return {
    note: {
      id: n.id,
      serial: n.serial,
      value: n.value,
      profile: n.profile,
      status: n.status,
      issuedAt: n.issued_at,
      expiresAt: n.expires_at,
      ownerId: n.user_id,
      ownerName: n.owner_name,
      ownerPhone: n.owner_phone,
      payerKeyId: n.payer_key_id,
      spentPaymentId: n.spent_payment_id ?? null,
      cert,
    },
    events: events.map((e) => ({
      id: e.id,
      event: e.event,
      actorId: e.actor_id,
      actorName: e.actor_name,
      paymentId: e.payment_id,
      meta: JSON.parse(String(e.meta_json ?? "{}")),
      createdAt: e.created_at,
    })),
  };
}

export function setNoteStatus(db: DB, noteId: string, status: string, adminId: string, reason = "") {
  if (!["available", "blocked", "released", "void"].includes(status)) throw new Error("invalid note status");
  const note = db.prepare("SELECT id, status FROM notes WHERE id = ?").get(noteId) as { id: string; status: string } | undefined;
  if (!note) throw new Error("note not found");
  const next = status === "released" ? "available" : status;
  db.prepare("UPDATE notes SET status = ? WHERE id = ?").run(next, noteId);
  noteEvent(db, noteId, `ADMIN_${next.toUpperCase()}`, { previous: note.status, reason }, adminId);
  audit(db, adminId, "NOTE_STATUS_CHANGED", noteId, { from: note.status, to: next, reason });
  return { ok: true, status: next };
}

export function adminAlerts(db: DB, filters: { query?: string; unread?: string } = {}) {
  const clauses: string[] = [];
  const args: unknown[] = [];
  if (filters.query) {
    clauses.push("(a.title LIKE ? OR a.body LIKE ? OR u.name LIKE ?)");
    const q = `%${filters.query}%`;
    args.push(q, q, q);
  }
  if (filters.unread === "1") clauses.push("a.read = 0");
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .prepare(
      `SELECT a.*, u.name AS user_name FROM alerts a LEFT JOIN users u ON u.id = a.user_id
       ${where} ORDER BY a.created_at DESC LIMIT 200`,
    )
    .all(...args) as Record<string, unknown>[];
  return rows.map((a) => ({
    id: a.id,
    userId: a.user_id,
    userName: a.user_name,
    kind: a.kind,
    title: a.title,
    body: a.body,
    paymentId: a.payment_id ?? null,
    severity: a.severity,
    read: Boolean(a.read),
    dismissed: Boolean(a.dismissed),
    createdAt: a.created_at,
  }));
}

export function setAlertState(db: DB, alertId: string, state: string, adminId: string) {
  if (!["read", "unread", "dismissed"].includes(state)) throw new Error("invalid alert state");
  const alert = db.prepare("SELECT id FROM alerts WHERE id = ?").get(alertId);
  if (!alert) throw new Error("alert not found");
  if (state === "read") db.prepare("UPDATE alerts SET read = 1 WHERE id = ?").run(alertId);
  if (state === "unread") db.prepare("UPDATE alerts SET read = 0, dismissed = 0 WHERE id = ?").run(alertId);
  if (state === "dismissed") db.prepare("UPDATE alerts SET read = 1, dismissed = 1 WHERE id = ?").run(alertId);
  audit(db, adminId, "ALERT_STATE_CHANGED", alertId, { state });
  return { ok: true };
}

export function adminTerminals(db: DB) {
  const rows = db
    .prepare(
      `SELECT t.*, u.name AS owner_name, u.merchant_business_name
       FROM terminals t LEFT JOIN users u ON u.id = t.user_id
       ORDER BY t.created_at DESC LIMIT 200`,
    )
    .all() as Record<string, unknown>[];
  return rows.map((t) => ({
    id: t.id,
    userId: t.user_id,
    ownerName: t.merchant_business_name ?? t.owner_name,
    name: t.name,
    keyId: t.key_id,
    status: t.status,
    lastSeen: t.last_seen,
    createdAt: t.created_at,
  }));
}

export function setTerminalStatus(db: DB, terminalId: string, status: string, adminId: string) {
  if (!["active", "suspended"].includes(status)) throw new Error("invalid terminal status");
  const terminal = db.prepare("SELECT id FROM terminals WHERE id = ?").get(terminalId);
  if (!terminal) throw new Error("terminal not found");
  db.prepare("UPDATE terminals SET status = ? WHERE id = ?").run(status, terminalId);
  audit(db, adminId, "TERMINAL_STATUS_CHANGED", terminalId, { status });
  return { ok: true };
}

export function formatPaise(paise: number): string {
  return formatINR(paise);
}
