import { audit, id, now, type DB } from "./db.ts";

const DEMO_OPENING_BALANCE = 200_000; // Rs 2,000 — virtual ledger only, no real money.

export type BankAccountRow = Record<string, unknown>;

function accountNumber(): string {
  return `SNSX${Math.floor(100_000_000 + Math.random() * 899_999_999)}`;
}

function upiId(name: string): string {
  const handle = String(name)
    .toLowerCase()
    .split(/\s+/)[0]!
    .replace(/[^a-z0-9]/g, "") || "customer";
  return `${handle}${Math.floor(1000 + Math.random() * 8999)}@snsx`;
}

const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

function notify(db: DB, userId: string, kind: string, title: string, body: string, severity = "info") {
  db.prepare(
    "INSERT INTO alerts (id, user_id, kind, title, body, payment_id, severity, read, dismissed, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 0, 0, ?)",
  ).run(id("alr"), userId, kind, title, body, severity, now());
}

/** Nadi Pay and SNSX Bank may only be linked for the same registered mobile number. */
export function assertSamePhone(db: DB, account: BankAccountRow, userId: string) {
  const owner = db.prepare("SELECT id, phone FROM users WHERE id = ?").get(account.user_id) as BankAccountRow | undefined;
  const nadi = db.prepare("SELECT id, phone FROM users WHERE id = ?").get(userId) as BankAccountRow | undefined;
  if (!owner || !nadi || digits(owner.phone) !== digits(nadi.phone)) {
    throw new Error("Nadi Pay and SNSX Bank must be registered with the same mobile number");
  }
  return { owner, nadi };
}

function activeLinkFor(db: DB, userId: string) {
  return db
    .prepare(
      `SELECT l.*, a.account_number, a.holder_name, a.bank_name, a.ifsc, a.balance, a.status AS account_status,
              a.user_id AS owner_id, ou.phone AS owner_phone, nu.phone AS nadi_phone
       FROM bank_links l
       JOIN bank_accounts a ON a.id = l.account_id
       JOIN users ou ON ou.id = a.user_id
       JOIN users nu ON nu.id = l.nadi_user_id
       WHERE l.nadi_user_id = ? AND l.status = 'active' AND a.status = 'active'
       ORDER BY l.created_at DESC LIMIT 1`,
    )
    .get(userId) as BankAccountRow | undefined;
}

function clearNadiBankFields(db: DB, userId: string) {
  db.prepare("UPDATE users SET bank_name = NULL, bank_account = NULL, bank_ifsc = NULL, bank_balance = 0 WHERE id = ?").run(userId);
}

function activateBankLink(db: DB, accountId: string, nadiUserId: string, linkedBy: string, source: string) {
  const account = db.prepare("SELECT * FROM bank_accounts WHERE id = ?").get(accountId) as BankAccountRow | undefined;
  if (!account) throw new Error("bank account not found");
  if (String(account.status) !== "active") throw new Error("bank account is not active");
  assertSamePhone(db, account, nadiUserId);
  const t = now();
  const linkId = id("bln");
  const phone = digits((db.prepare("SELECT phone FROM users WHERE id = ?").get(nadiUserId) as BankAccountRow).phone);
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE bank_links SET status = 'replaced', unlinked_at = ? WHERE nadi_user_id = ? AND status = 'active'").run(t, nadiUserId);
    db.prepare("UPDATE bank_links SET status = 'replaced', unlinked_at = ? WHERE account_id = ? AND status = 'active'").run(t, accountId);
    db.prepare(
      `INSERT INTO bank_links (id, account_id, nadi_user_id, linked_by, linked_phone, status, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run(linkId, accountId, nadiUserId, linkedBy, phone, t, t);
    db.prepare("UPDATE users SET bank_name = ?, bank_account = ?, bank_ifsc = ?, bank_balance = ? WHERE id = ?").run(
      account.bank_name,
      account.account_number,
      account.ifsc,
      account.balance,
      nadiUserId,
    );
    audit(db, linkedBy, "BANK_LINKED", accountId, { nadiUserId, source, phone });
    notify(db, nadiUserId, "BANK_LINK", "SNSX Bank linked", `${account.bank_name} account ${account.account_number} is now linked to Nadi Pay.`);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { id: linkId, accountId, nadiUserId, status: "active", createdAt: t };
}

export function serializeBankAccount(db: DB, row: BankAccountRow) {
  const link = db
    .prepare(
      `SELECT l.*, nu.name AS nadi_name, nu.phone AS nadi_phone
       FROM bank_links l LEFT JOIN users nu ON nu.id = l.nadi_user_id
       WHERE l.account_id = ? AND l.status = 'active' ORDER BY l.created_at DESC LIMIT 1`,
    )
    .get(row.id) as BankAccountRow | undefined;
  return {
    id: row.id,
    userId: row.user_id,
    role: row.role,
    holderName: row.holder_name,
    accountNumber: row.account_number,
    upiId: row.upi_id,
    bankName: row.bank_name,
    ifsc: row.ifsc,
    balancePaise: row.balance,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    linkedNadiUserId: link?.nadi_user_id ?? null,
    linkedNadiName: link?.nadi_name ?? null,
    linkedNadiPhone: link?.nadi_phone ?? null,
    linkId: link?.id ?? null,
    linkStatus: link?.status ?? null,
  };
}

export function createBankAccount(
  db: DB,
  userId: string,
  input: { role?: string; holderName?: string; openingPaise?: number },
) {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as BankAccountRow | undefined;
  if (!user) throw new Error("user not found");
  const role = String(input.role ?? user.role ?? "customer");
  if (!["customer", "merchant", "both"].includes(role)) throw new Error("invalid bank account role");
  const holderName = String(input.holderName ?? user.name ?? "SNSX Customer").trim();
  if (!holderName) throw new Error("holder name is required");

  const existing = db.prepare("SELECT COUNT(*) AS c FROM bank_accounts WHERE user_id = ?").get(userId) as { c: number };
  if (existing.c >= 3) throw new Error("demo bank allows at most three accounts per user");

  const opening = input.openingPaise ?? (Number(user.bank_balance) > 0 ? Number(user.bank_balance) : DEMO_OPENING_BALANCE);
  if (!Number.isInteger(opening) || opening < 0 || opening > 1_000_000) throw new Error("opening balance must be between 0 and 10000 rupees");

  const t = now();
  const accountId = id("bac");
  const newAccountNumber = accountNumber();
  const alreadyLinked = Boolean(activeLinkFor(db, userId));
  db.exec("BEGIN");
  try {
    db.prepare(
      `INSERT INTO bank_accounts
        (id, user_id, role, holder_name, account_number, upi_id, bank_name, ifsc, balance, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run(
      accountId,
      userId,
      role === "both" ? "merchant" : role,
      holderName,
      newAccountNumber,
      upiId(holderName),
      "SNSX Bank (Demo)",
      "SNSX0000001",
      opening,
      t,
      t,
    );
    db.prepare(
      "INSERT INTO bank_txns (id, account_id, user_id, kind, amount, counterparty, reference, created_at) VALUES (?, ?, ?, 'OPENING', ?, 'SNSX demo ledger', ?, ?)",
    ).run(id("btx"), accountId, userId, opening, `OPEN-${t}`, t);
    if (!alreadyLinked) {
      db.prepare(
        "UPDATE users SET bank_name = ?, bank_account = ?, bank_ifsc = ?, bank_balance = ? WHERE id = ?",
      ).run("SNSX Bank (Demo)", newAccountNumber, "SNSX0000001", opening, userId);
    }
    audit(db, userId, "BANK_ACCOUNT_CREATED", accountId, { role, openingPaise: opening });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  const row = db.prepare("SELECT * FROM bank_accounts WHERE id = ?").get(accountId) as BankAccountRow;
  return { account: serializeBankAccount(db, row) };
}

export function listBankAccounts(db: DB, userId: string) {
  const rows = db.prepare("SELECT * FROM bank_accounts WHERE user_id = ? ORDER BY created_at DESC").all(userId) as BankAccountRow[];
  return { accounts: rows.map((r) => serializeBankAccount(db, r)) };
}

export function bankAccountDetail(db: DB, userId: string, accountId: string) {
  const row = db.prepare("SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?").get(accountId, userId) as BankAccountRow | undefined;
  if (!row) return null;
  const txns = db
    .prepare("SELECT * FROM bank_txns WHERE account_id = ? ORDER BY created_at DESC LIMIT 100")
    .all(accountId) as BankAccountRow[];
  const link = db
    .prepare("SELECT l.*, u.name AS nadi_name, u.phone AS nadi_phone FROM bank_links l LEFT JOIN users u ON u.id = l.nadi_user_id WHERE l.account_id = ? AND l.status = 'active' ORDER BY l.created_at DESC LIMIT 1")
    .get(accountId) as BankAccountRow | undefined;
  return {
    account: serializeBankAccount(db, row),
    transactions: txns.map((t) => ({
      id: t.id,
      kind: t.kind,
      amountPaise: t.amount,
      counterparty: t.counterparty,
      reference: t.reference,
      createdAt: t.created_at,
    })),
    link: link
      ? {
          id: link.id,
          nadiUserId: link.nadi_user_id,
          nadiName: link.nadi_name,
          nadiPhone: link.nadi_phone,
          status: link.status,
          createdAt: link.created_at,
        }
      : null,
  };
}

export function bankTransactions(db: DB, userId: string, accountId?: string) {
  const rows = (accountId
    ? db.prepare("SELECT t.* FROM bank_txns t JOIN bank_accounts a ON a.id = t.account_id WHERE t.account_id = ? AND a.user_id = ? ORDER BY t.created_at DESC LIMIT 100").all(accountId, userId)
    : db.prepare("SELECT * FROM bank_txns WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId)) as BankAccountRow[];
  return {
    transactions: rows.map((t) => ({
      id: t.id,
      accountId: t.account_id,
      kind: t.kind,
      amountPaise: t.amount,
      counterparty: t.counterparty,
      reference: t.reference,
      createdAt: t.created_at,
    })),
  };
}

export function bankLinkState(db: DB, userId: string) {
  const user = db.prepare("SELECT id, phone FROM users WHERE id = ?").get(userId) as BankAccountRow | undefined;
  if (!user) throw new Error("user not found");
  const accounts = db
    .prepare("SELECT * FROM bank_accounts WHERE user_id = ? ORDER BY created_at DESC")
    .all(userId) as BankAccountRow[];
  const link = activeLinkFor(db, userId);
  const pending = db
    .prepare(
      `SELECT r.*, a.account_number, a.holder_name, nu.name AS nadi_name, nu.phone AS nadi_phone
       FROM bank_link_requests r
       JOIN bank_accounts a ON a.id = r.account_id
       JOIN users nu ON nu.id = r.nadi_user_id
       WHERE r.nadi_user_id = ? AND r.status = 'pending'
       ORDER BY r.created_at DESC LIMIT 1`,
    )
    .get(userId) as BankAccountRow | undefined;
  return {
    linked: Boolean(link),
    link: link
      ? {
          id: link.id,
          accountId: link.account_id,
          accountNumber: link.account_number,
          holderName: link.holder_name,
          bankName: link.bank_name,
          ifsc: link.ifsc,
          balancePaise: link.balance,
          status: link.status,
          createdAt: link.created_at,
        }
      : null,
    bank: link
      ? {
          name: link.bank_name,
          accountNumber: link.account_number,
          ifsc: link.ifsc,
          balancePaise: link.balance,
          holderName: link.holder_name,
        }
      : null,
    samePhoneAccounts: accounts.map((a) => serializeBankAccount(db, a)),
    pendingRequest: pending
      ? {
          id: pending.id,
          accountId: pending.account_id,
          accountNumber: pending.account_number,
          status: pending.status,
          createdAt: pending.created_at,
        }
      : null,
    canRequest: !link && !pending && accounts.some((a) => String(a.status) === "active"),
    reason: link
      ? null
      : accounts.length === 0
        ? "No SNSX Bank account is registered with this mobile number"
        : pending
          ? "A bank link request is already awaiting approval in SNSX Bank"
          : null,
  };
}

export function requestBankLink(db: DB, userId: string, accountId?: string) {
  const state = bankLinkState(db, userId);
  if (state.linked) throw new Error("SNSX Bank is already linked to Nadi Pay");
  if (state.pendingRequest) return { request: state.pendingRequest, created: false };
  const account = accountId
    ? (db.prepare("SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?").get(accountId, userId) as BankAccountRow | undefined)
    : (db.prepare("SELECT * FROM bank_accounts WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1").get(userId) as BankAccountRow | undefined);
  if (!account) throw new Error("no same-phone SNSX Bank account is available to link");
  if (String(account.status) !== "active") throw new Error("bank account is not active");
  assertSamePhone(db, account, userId);
  const requestId = id("blr");
  db.prepare(
    `INSERT INTO bank_link_requests (id, account_id, nadi_user_id, requested_by, status, reason, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(requestId, account.id, userId, userId, "Request from Nadi Pay for the same registered mobile number", now());
  audit(db, userId, "BANK_LINK_REQUESTED", String(account.id), { requestId });
  notify(db, userId, "BANK_LINK_REQUEST", "Bank link request sent", `Approve the request in SNSX Bank for account ${account.account_number}.`);
  return {
    request: {
      id: requestId,
      accountId: account.id,
      accountNumber: account.account_number,
      nadiUserId: userId,
      status: "pending",
      createdAt: now(),
    },
    created: true,
  };
}

export function bankLinkRequests(db: DB, userId: string) {
  const rows = db
    .prepare(
      `SELECT r.*, a.account_number, a.holder_name, a.status AS account_status,
              nu.name AS nadi_name, nu.phone AS nadi_phone, ou.phone AS owner_phone
       FROM bank_link_requests r
       JOIN bank_accounts a ON a.id = r.account_id
       JOIN users ou ON ou.id = a.user_id
       LEFT JOIN users nu ON nu.id = r.nadi_user_id
       WHERE a.user_id = ?
       ORDER BY r.created_at DESC LIMIT 100`,
    )
    .all(userId) as BankAccountRow[];
  return {
    requests: rows
      .filter((r) => digits(r.nadi_phone ?? r.owner_phone) === digits(r.owner_phone))
      .map((r) => ({
        id: r.id,
        accountId: r.account_id,
        accountNumber: r.account_number,
        holderName: r.holder_name,
        accountStatus: r.account_status,
        nadiUserId: r.nadi_user_id,
        nadiName: r.nadi_name,
        nadiPhone: r.nadi_phone,
        status: r.status,
        reason: r.reason,
        createdAt: r.created_at,
        decidedAt: r.decided_at,
      })),
  };
}

export function respondBankLinkRequest(db: DB, userId: string, requestId: string, accept: boolean, reason?: string) {
  const request = db
    .prepare(
      `SELECT r.*, a.user_id AS owner_id, a.account_number, ou.phone AS owner_phone, nu.phone AS nadi_phone
       FROM bank_link_requests r
       JOIN bank_accounts a ON a.id = r.account_id
       JOIN users ou ON ou.id = a.user_id
       LEFT JOIN users nu ON nu.id = r.nadi_user_id
       WHERE r.id = ?`,
    )
    .get(requestId) as BankAccountRow | undefined;
  if (!request) throw new Error("link request not found");
  if (String(request.owner_id) !== String(userId)) throw new Error("only the SNSX Bank account holder can decide this request");
  if (digits(request.owner_phone) !== digits(request.nadi_phone)) {
    throw new Error("Nadi Pay and SNSX Bank must be registered with the same mobile number");
  }
  if (String(request.status) !== "pending") throw new Error("link request has already been decided");
  let link = null;
  if (accept) {
    link = activateBankLink(db, String(request.account_id), String(request.nadi_user_id), userId, "nadi-request");
  }
  db.prepare("UPDATE bank_link_requests SET status = ?, decided_at = ?, decided_by = ?, reason = COALESCE(?, reason) WHERE id = ?").run(
    accept ? "accepted" : "rejected",
    now(),
    userId,
    reason ? String(reason) : null,
    requestId,
  );
  audit(db, userId, accept ? "BANK_LINK_REQUEST_ACCEPTED" : "BANK_LINK_REQUEST_REJECTED", String(request.account_id), { requestId });
  if (!accept) {
    notify(db, String(request.nadi_user_id), "BANK_LINK_REJECTED", "Bank link request declined", "The SNSX Bank account holder declined this link request.");
  }
  return { requestId, status: accept ? "accepted" : "rejected", link };
}

export function linkBankAccount(db: DB, userId: string, accountId: string, nadiUserId?: string) {
  const account = db.prepare("SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?").get(accountId, userId) as BankAccountRow | undefined;
  if (!account) throw new Error("bank account not found");
  const targetId = String(nadiUserId ?? userId);
  const target = db.prepare("SELECT * FROM users WHERE id = ?").get(targetId) as BankAccountRow | undefined;
  if (!target) throw new Error("Nadi Pay user not found");
  assertSamePhone(db, account, targetId);
  return { link: activateBankLink(db, accountId, targetId, userId, "bank-app") };
}

export function unlinkBankAccount(db: DB, userId: string, accountId: string) {
  const account = db.prepare("SELECT id, user_id FROM bank_accounts WHERE id = ? AND user_id = ?").get(accountId, userId) as BankAccountRow | undefined;
  if (!account) throw new Error("bank account not found");
  const t = now();
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE bank_links SET status = 'unlinked', unlinked_at = ? WHERE account_id = ? AND status = 'active'").run(t, accountId);
    clearNadiBankFields(db, userId);
    db.prepare("UPDATE bank_link_requests SET status = 'cancelled', decided_at = ?, decided_by = ? WHERE account_id = ? AND status = 'pending'").run(t, userId, accountId);
    audit(db, userId, "BANK_UNLINKED", accountId, {});
    notify(db, userId, "BANK_UNLINKED", "SNSX Bank unlinked", "Nadi Pay can no longer load money from this bank account until it is linked again.");
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { ok: true, linkState: bankLinkState(db, userId) };
}

/** Called by the Nadi ledger inside an existing transaction. No BEGIN/COMMIT here. */
export function debitBankAccount(db: DB, userId: string, amountPaise: number, reference: string, counterparty: string, accountId?: string) {
  const account = accountId
    ? (db.prepare("SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?").get(accountId, userId) as BankAccountRow | undefined)
    : (db.prepare("SELECT * FROM bank_accounts WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1").get(userId) as BankAccountRow | undefined);
  db.prepare("UPDATE users SET bank_balance = MAX(0, bank_balance - ?) WHERE id = ?").run(amountPaise, userId);
  if (!account) return;
  db.prepare("UPDATE bank_accounts SET balance = MAX(0, balance - ?), updated_at = ? WHERE id = ?").run(amountPaise, now(), account.id);
  db.prepare(
    "INSERT INTO bank_txns (id, account_id, user_id, kind, amount, counterparty, reference, created_at) VALUES (?, ?, ?, 'DEBIT', ?, ?, ?, ?)",
  ).run(id("btx"), account.id, userId, amountPaise, counterparty, reference, now());
}

/** Called by the Nadi ledger inside an existing transaction. No BEGIN/COMMIT here. */
export function creditBankAccount(db: DB, userId: string, amountPaise: number, reference: string, counterparty: string, accountId?: string) {
  const account = accountId
    ? (db.prepare("SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?").get(accountId, userId) as BankAccountRow | undefined)
    : (db.prepare("SELECT * FROM bank_accounts WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1").get(userId) as BankAccountRow | undefined);
  db.prepare("UPDATE users SET bank_balance = bank_balance + ? WHERE id = ?").run(amountPaise, userId);
  if (!account) return;
  db.prepare("UPDATE bank_accounts SET balance = balance + ?, updated_at = ? WHERE id = ?").run(amountPaise, now(), account.id);
  db.prepare(
    "INSERT INTO bank_txns (id, account_id, user_id, kind, amount, counterparty, reference, created_at) VALUES (?, ?, ?, 'CREDIT', ?, ?, ?, ?)",
  ).run(id("btx"), account.id, userId, amountPaise, counterparty, reference, now());
}

export function adminBankAccounts(db: DB) {
  const rows = db
    .prepare(
      `SELECT a.*, u.name AS user_name, u.phone AS user_phone,
              l.nadi_user_id AS nadi_user_id, nu.name AS nadi_name
       FROM bank_accounts a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN bank_links l ON l.account_id = a.id AND l.status = 'active'
       LEFT JOIN users nu ON nu.id = l.nadi_user_id
       ORDER BY a.created_at DESC LIMIT 300`,
    )
    .all() as BankAccountRow[];
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    userName: r.user_name,
    userPhone: r.user_phone,
    role: r.role,
    holderName: r.holder_name,
    accountNumber: r.account_number,
    upiId: r.upi_id,
    bankName: r.bank_name,
    ifsc: r.ifsc,
    balancePaise: r.balance,
    status: r.status,
    linkedNadiUserId: r.nadi_user_id ?? null,
    linkedNadiName: r.nadi_name ?? null,
    createdAt: r.created_at,
  }));
}

export function adminBankLinks(db: DB) {
  const rows = db
    .prepare(
      `SELECT l.*, a.account_number, a.holder_name, u.name AS owner_name, nu.name AS nadi_name, nu.phone AS nadi_phone
       FROM bank_links l
       JOIN bank_accounts a ON a.id = l.account_id
       LEFT JOIN users u ON u.id = l.linked_by
       LEFT JOIN users nu ON nu.id = l.nadi_user_id
       ORDER BY l.created_at DESC LIMIT 300`,
    )
    .all() as BankAccountRow[];
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    accountNumber: r.account_number,
    holderName: r.holder_name,
    ownerName: r.owner_name,
    nadiUserId: r.nadi_user_id,
    nadiName: r.nadi_name,
    nadiPhone: r.nadi_phone,
    status: r.status,
    createdAt: r.created_at,
  }));
}

export function setBankAccountStatus(db: DB, accountId: string, status: string, adminId: string) {
  if (!["active", "frozen", "closed"].includes(status)) throw new Error("invalid bank account status");
  const account = db.prepare("SELECT id FROM bank_accounts WHERE id = ?").get(accountId);
  if (!account) throw new Error("bank account not found");
  db.prepare("UPDATE bank_accounts SET status = ?, updated_at = ? WHERE id = ?").run(status, now(), accountId);
  if (status === "frozen" || status === "closed") {
    db.prepare("UPDATE bank_links SET status = 'suspended' WHERE account_id = ? AND status = 'active'").run(accountId);
  } else {
    db.prepare("UPDATE bank_links SET status = 'active' WHERE account_id = ? AND status = 'suspended'").run(accountId);
  }
  audit(db, adminId, "BANK_ACCOUNT_STATUS", accountId, { status });
  return { ok: true };
}

export function adminUnlinkBankAccount(db: DB, linkId: string, adminId: string) {
  const link = db.prepare("SELECT * FROM bank_links WHERE id = ?").get(linkId) as BankAccountRow | undefined;
  if (!link) throw new Error("link not found");
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE bank_links SET status = 'revoked', unlinked_at = ? WHERE id = ?").run(now(), linkId);
    clearNadiBankFields(db, String(link.nadi_user_id));
    db.prepare("UPDATE bank_link_requests SET status = 'cancelled', decided_at = ?, decided_by = ? WHERE account_id = ? AND status = 'pending'").run(now(), adminId, link.account_id);
    audit(db, adminId, "BANK_LINK_REVOKED", String(link.account_id), { linkId });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { ok: true };
}

export function adminBankAccountDetail(db: DB, accountId: string) {
  const row = db
    .prepare(
      `SELECT a.*, u.name AS user_name, u.phone AS user_phone, u.email AS user_email, u.role AS user_role,
              u.status AS user_status, u.kyc_status, u.trust_score, u.upi_vpa, u.created_at AS user_created_at,
              u.last_seen AS user_last_seen, u.consent_version, u.consent_at, u.device_key_id
       FROM bank_accounts a LEFT JOIN users u ON u.id = a.user_id WHERE a.id = ?`,
    )
    .get(accountId) as BankAccountRow | undefined;
  if (!row) return null;
  const txns = db.prepare("SELECT * FROM bank_txns WHERE account_id = ? ORDER BY created_at DESC LIMIT 500").all(accountId) as BankAccountRow[];
  const links = db
    .prepare(
      `SELECT l.*, nu.name AS nadi_name, nu.phone AS nadi_phone, au.name AS actor_name
       FROM bank_links l LEFT JOIN users nu ON nu.id = l.nadi_user_id LEFT JOIN users au ON au.id = l.linked_by
       WHERE l.account_id = ? ORDER BY l.created_at DESC`,
    )
    .all(accountId) as BankAccountRow[];
  const requests = db
    .prepare("SELECT * FROM bank_money_requests WHERE account_id = ? ORDER BY created_at DESC LIMIT 100")
    .all(accountId) as BankAccountRow[];
  const linkRequests = db
    .prepare("SELECT * FROM bank_link_requests WHERE account_id = ? ORDER BY created_at DESC LIMIT 100")
    .all(accountId) as BankAccountRow[];
  const auditRows = db
    .prepare("SELECT * FROM audit_log WHERE target = ? ORDER BY created_at DESC LIMIT 100")
    .all(accountId) as BankAccountRow[];
  return {
    account: serializeBankAccount(db, row),
    holder: {
      id: row.user_id,
      name: row.user_name,
      phone: row.user_phone,
      email: row.user_email,
      role: row.user_role,
      status: row.user_status,
      kycStatus: row.kyc_status,
      trustScore: row.trust_score,
      vpa: row.upi_vpa,
      consentVersion: row.consent_version,
      consentAt: row.consent_at,
      deviceKeyId: row.device_key_id,
      createdAt: row.user_created_at,
      lastSeen: row.user_last_seen,
    },
    transactions: txns.map((t) => ({
      id: t.id,
      kind: t.kind,
      amountPaise: t.amount,
      counterparty: t.counterparty,
      reference: t.reference,
      createdAt: t.created_at,
    })),
    links: links.map((l) => ({
      id: l.id,
      nadiUserId: l.nadi_user_id,
      nadiName: l.nadi_name,
      nadiPhone: l.nadi_phone,
      linkedByName: l.actor_name,
      linkedPhone: l.linked_phone,
      status: l.status,
      createdAt: l.created_at,
      decidedAt: l.decided_at,
      unlinkedAt: l.unlinked_at,
    })),
    moneyRequests: requests.map((r) => ({
      id: r.id,
      amountPaise: r.amount,
      status: r.status,
      reason: r.reason,
      adminNote: r.admin_note,
      reference: r.reference,
      createdAt: r.created_at,
      decidedAt: r.decided_at,
      decidedBy: r.decided_by,
    })),
    linkRequests: linkRequests.map((r) => ({
      id: r.id,
      nadiUserId: r.nadi_user_id,
      status: r.status,
      reason: r.reason,
      createdAt: r.created_at,
      decidedAt: r.decided_at,
    })),
    audit: auditRows.map((a) => ({
      id: a.id,
      action: a.action,
      actorId: a.actor_id,
      meta: JSON.parse(String(a.meta_json ?? "{}")),
      createdAt: a.created_at,
    })),
  };
}

export function createMoneyRequest(db: DB, userId: string, input: { accountId?: string; amountPaise?: number; reason?: string }) {
  const account = input.accountId
    ? (db.prepare("SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?").get(input.accountId, userId) as BankAccountRow | undefined)
    : (db.prepare("SELECT * FROM bank_accounts WHERE user_id = ? ORDER BY created_at DESC LIMIT 1").get(userId) as BankAccountRow | undefined);
  if (!account) throw new Error("bank account not found");
  if (String(account.status) !== "active") throw new Error("bank account is not active");
  if (String(account.role) !== "customer") throw new Error("add money is available only for customer bank accounts");
  const amount = Number(input.amountPaise ?? 0);
  if (!Number.isInteger(amount) || amount < 10_000) throw new Error("enter at least Rs 100");
  if (amount > 1_000_000) throw new Error("admin credit is capped at Rs 10,000 in this sandbox");
  if (amount % 10_000 !== 0) throw new Error("amount must be in multiples of Rs 100");
  const requestId = id("bmr");
  const reference = `BMR-${now().toString(36).toUpperCase()}-${requestId.slice(-6).toUpperCase()}`;
  db.exec("BEGIN");
  try {
    db.prepare(
      `INSERT INTO bank_money_requests (id, account_id, user_id, amount, status, reason, reference, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
    ).run(requestId, account.id, userId, amount, String(input.reason ?? "Customer requested a virtual bank credit").slice(0, 500), reference, now());
    audit(db, userId, "BANK_MONEY_REQUESTED", String(account.id), { requestId, amountPaise: amount });
    notify(db, userId, "BANK_MONEY_REQUEST", "Add-money request sent", `${formatMoney(amount)} is awaiting admin approval.`);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { request: { id: requestId, accountId: account.id, amountPaise: amount, status: "pending", reference, createdAt: now() } };
}

const formatMoney = (paise: number) => `Rs ${(Number(paise) / 100).toLocaleString("en-IN")}`;

export function bankMoneyRequests(db: DB, userId: string) {
  const rows = db
    .prepare(
      `SELECT r.*, a.account_number, a.holder_name, au.name AS admin_name
       FROM bank_money_requests r JOIN bank_accounts a ON a.id = r.account_id
       LEFT JOIN users au ON au.id = r.decided_by
       WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 100`,
    )
    .all(userId) as BankAccountRow[];
  return {
    requests: rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      accountNumber: r.account_number,
      holderName: r.holder_name,
      amountPaise: r.amount,
      status: r.status,
      reason: r.reason,
      adminNote: r.admin_note,
      reference: r.reference,
      createdAt: r.created_at,
      decidedAt: r.decided_at,
      decidedByName: r.admin_name,
    })),
  };
}

export function adminMoneyRequests(db: DB, filter = "pending") {
  const where = filter && filter !== "all" ? "WHERE r.status = ?" : "";
  const args = filter && filter !== "all" ? [filter] : [];
  const rows = db
    .prepare(
      `SELECT r.*, a.account_number, a.holder_name, a.ifsc, a.user_id, u.name AS user_name, u.phone AS user_phone,
              au.name AS admin_name
       FROM bank_money_requests r
       JOIN bank_accounts a ON a.id = r.account_id
       LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN users au ON au.id = r.decided_by
       ${where} ORDER BY r.created_at DESC LIMIT 300`,
    )
    .all(...args) as BankAccountRow[];
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    accountNumber: r.account_number,
    ifsc: r.ifsc,
    holderName: r.holder_name,
    userId: r.user_id,
    userName: r.user_name,
    userPhone: r.user_phone,
    amountPaise: r.amount,
    status: r.status,
    reason: r.reason,
    adminNote: r.admin_note,
    reference: r.reference,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
    decidedByName: r.admin_name,
  }));
}

export function decideMoneyRequest(db: DB, requestId: string, adminId: string, approve: boolean, note?: string) {
  const request = db.prepare("SELECT * FROM bank_money_requests WHERE id = ?").get(requestId) as BankAccountRow | undefined;
  if (!request) throw new Error("money request not found");
  if (String(request.status) !== "pending") throw new Error("money request has already been decided");
  const account = db.prepare("SELECT * FROM bank_accounts WHERE id = ?").get(request.account_id) as BankAccountRow | undefined;
  if (!account) throw new Error("bank account not found");
  const reference = String(request.reference ?? `ADMIN-${requestId}`);
  db.exec("BEGIN");
  try {
    if (approve) {
      if (String(account.status) !== "active") throw new Error("bank account is not active");
      creditBankAccount(db, String(account.user_id), Number(request.amount), reference, "Admin-approved virtual credit", String(account.id));
    }
    db.prepare("UPDATE bank_money_requests SET status = ?, admin_note = ?, decided_at = ?, decided_by = ? WHERE id = ?").run(
      approve ? "approved" : "rejected",
      note ? String(note).slice(0, 500) : null,
      now(),
      adminId,
      requestId,
    );
    audit(db, adminId, approve ? "BANK_MONEY_REQUEST_APPROVED" : "BANK_MONEY_REQUEST_REJECTED", String(account.id), {
      requestId,
      amountPaise: request.amount,
      note: note ?? null,
    });
    notify(
      db,
      String(account.user_id),
      approve ? "BANK_MONEY_APPROVED" : "BANK_MONEY_REJECTED",
      approve ? "Add-money request approved" : "Add-money request declined",
      approve
        ? `${formatMoney(Number(request.amount))} was credited to SNSX Bank account ${account.account_number}.`
        : `The admin declined the ${formatMoney(Number(request.amount))} credit request.`,
      approve ? "info" : "warning",
    );
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return {
    request: {
      id: requestId,
      status: approve ? "approved" : "rejected",
      amountPaise: Number(request.amount),
      accountId: account.id,
    },
    account: serializeBankAccount(db, db.prepare("SELECT * FROM bank_accounts WHERE id = ?").get(account.id) as BankAccountRow),
  };
}

export function adminBankLinkRequests(db: DB) {
  const rows = db
    .prepare(
      `SELECT r.*, a.account_number, a.holder_name, ou.name AS owner_name, ou.phone AS owner_phone,
              nu.name AS nadi_name, nu.phone AS nadi_phone
       FROM bank_link_requests r
       JOIN bank_accounts a ON a.id = r.account_id
       LEFT JOIN users ou ON ou.id = a.user_id
       LEFT JOIN users nu ON nu.id = r.nadi_user_id
       ORDER BY r.created_at DESC LIMIT 300`,
    )
    .all() as BankAccountRow[];
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    accountNumber: r.account_number,
    holderName: r.holder_name,
    ownerName: r.owner_name,
    ownerPhone: r.owner_phone,
    nadiUserId: r.nadi_user_id,
    nadiName: r.nadi_name,
    nadiPhone: r.nadi_phone,
    status: r.status,
    reason: r.reason,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  }));
}
