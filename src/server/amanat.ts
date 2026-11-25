import { createHash, timingSafeEqual } from "node:crypto";
import { audit, id, now, type DB } from "./db.ts";

/**
 * Amanat Pay Gateway identity-linking integration.
 *
 * Nadi Admin is the source of truth for which SNSX Bank / Nadi Pay accounts
 * exist and which mobile number owns them. Amanat may only discover accounts
 * whose registered phone matches its own user's phone, and only the matching
 * Android app (SNSX Bank for bank accounts, Nadi Pay for the wallet) can
 * accept or reject a link request. There is intentionally no web partner
 * approval path for these requests.
 */

export type AmanatProvider = "SNSX_BANK" | "NADI_PAY";

const PROVIDERS = new Set<string>(["SNSX_BANK", "NADI_PAY"]);
const PROVIDER_LABEL: Record<string, string> = {
  SNSX_BANK: "SNSX Bank",
  NADI_PAY: "Nadi Pay",
};

function digits(value: unknown): string {
  return String(value ?? "").replace(/\D/g, "");
}

/** The last ten digits are the identity shared by all three products. */
export function normalizePhone(value: unknown): string {
  return digits(value).slice(-10);
}

export function isSamePhone(a: unknown, b: unknown): boolean {
  const left = normalizePhone(a);
  return left.length === 10 && left === normalizePhone(b);
}

function mask(value: unknown): string {
  const text = String(value ?? "");
  if (!text) return "—";
  if (text.length <= 4) return "****";
  return `${text.slice(0, 2)}…${text.slice(-4)}`;
}

function providerLabel(provider: string): string {
  return PROVIDER_LABEL[provider] ?? provider;
}

function publicAccount(row: Record<string, unknown>) {
  const provider = String(row.provider);
  return {
    remoteAccountId: String(row.remote_account_id),
    remoteUserId: String(row.remote_user_id),
    provider,
    providerLabel: providerLabel(provider),
    accountRef: String(row.account_ref),
    accountRefMasked: mask(row.account_ref),
    holderName: String(row.holder_name),
    phone: String(row.phone),
    phoneMasked: mask(row.phone),
    registeredAt: Number(row.registered_at),
    status: "ACTIVE",
    verified: true,
    metadata: row.metadata ?? {},
  };
}

/**
 * Real, active account records held by Nadi Admin. The phone is matched on
 * the final ten digits so +91… and the bare ten-digit form are identical.
 */
export function accountsForPhone(db: DB, rawPhone: unknown) {
  const phone = normalizePhone(rawPhone);
  if (phone.length !== 10) throw new Error("a valid 10-digit registered mobile number is required");

  const users = (db.prepare("SELECT * FROM users WHERE status = 'active' ORDER BY created_at").all() as Record<string, unknown>[])
    .filter((user) => isSamePhone(user.phone, phone));

  const accounts: ReturnType<typeof publicAccount>[] = [];
  for (const user of users) {
    const bankAccounts = db
      .prepare("SELECT * FROM bank_accounts WHERE user_id = ? AND status = 'active' ORDER BY created_at")
      .all(String(user.id)) as Record<string, unknown>[];

    for (const account of bankAccounts) {
      const linked = db
        .prepare(
          `SELECT 1 FROM bank_links
           WHERE account_id = ? AND nadi_user_id = ? AND status = 'active' LIMIT 1`,
        )
        .get(String(account.id), String(user.id));
      accounts.push(
        publicAccount({
          remote_account_id: account.id,
          remote_user_id: user.id,
          provider: "SNSX_BANK",
          account_ref: account.account_number,
          holder_name: account.holder_name,
          phone: user.phone,
          registered_at: account.created_at,
          metadata: {
            bankName: account.bank_name,
            ifsc: account.ifsc,
            upiId: account.upi_id,
            balancePaise: account.balance,
            kycStatus: user.kyc_status,
            linkedToNadi: Boolean(linked),
          },
        }),
      );
    }

    const walletRef = user.upi_vpa
      ? String(user.upi_vpa)
      : `NADI-${String(user.id).slice(-8).toUpperCase()}`;
    accounts.push(
      publicAccount({
        remote_account_id: user.id,
        remote_user_id: user.id,
        provider: "NADI_PAY",
        account_ref: walletRef,
        holder_name: user.name,
        phone: user.phone,
        registered_at: user.created_at,
        metadata: {
          kycStatus: user.kyc_status,
          deviceBound: Boolean(user.device_key_id),
          role: user.role,
        },
      }),
    );
  }

  return {
    phoneMasked: mask(phone),
    accounts: accounts.sort((a, b) => {
      if (a.provider !== b.provider) return a.provider === "SNSX_BANK" ? -1 : 1;
      return b.registeredAt - a.registeredAt;
    }),
  };
}

function publicRequest(db: DB, row: Record<string, unknown>) {
  const link = dbLinkForRequest(db, row);
  return {
    id: String(row.id),
    requestRef: String(row.request_ref),
    amanatUserId: String(row.amanat_user_id),
    amanatName: String(row.amanat_name),
    amanatPhoneMasked: mask(row.amanat_phone),
    provider: String(row.provider),
    providerLabel: providerLabel(String(row.provider)),
    nadiUserId: String(row.nadi_user_id),
    accountId: row.account_id ? String(row.account_id) : null,
    accountRef: String(row.account_ref),
    accountRefMasked: String(row.account_ref_masked),
    holderName: String(row.holder_name),
    status: String(row.status),
    note: row.note ? String(row.note) : null,
    reason: row.reason ? String(row.reason) : null,
    createdAt: Number(row.created_at),
    decidedAt: row.decided_at ? Number(row.decided_at) : null,
    decidedBy: row.decided_by ? String(row.decided_by) : null,
    link: link
      ? {
          id: String(link.id),
          status: String(link.status),
          createdAt: Number(link.created_at),
          revokedAt: link.revoked_at ? Number(link.revoked_at) : null,
        }
      : null,
  };
}

function dbLinkForRequest(db: DB, row: Record<string, unknown>) {
  return db
    .prepare("SELECT * FROM amanat_links WHERE request_id = ?")
    .get(String(row.id)) as Record<string, unknown> | undefined;
}

function serializeRequest(db: DB, row: Record<string, unknown>) {
  return publicRequest(db, row);
}

function requireProvider(value: unknown): AmanatProvider {
  const provider = String(value ?? "").toUpperCase();
  if (!PROVIDERS.has(provider)) throw new Error("provider must be SNSX_BANK or NADI_PAY");
  return provider as AmanatProvider;
}

function targetAccount(db: DB, provider: AmanatProvider, userId: string, accountId: unknown) {
  const user = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'active'").get(userId) as Record<string, unknown> | undefined;
  if (!user) throw new Error("Nadi user not found or inactive");

  if (provider === "NADI_PAY") {
    return {
      user,
      accountId: null as string | null,
      accountRef: user.upi_vpa ? String(user.upi_vpa) : `NADI-${String(user.id).slice(-8).toUpperCase()}`,
      holderName: String(user.name),
    };
  }

  const account = accountId
    ? (db.prepare("SELECT * FROM bank_accounts WHERE id = ? AND user_id = ? AND status = 'active'").get(String(accountId), userId) as Record<string, unknown> | undefined)
    : (db.prepare("SELECT * FROM bank_accounts WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1").get(userId) as Record<string, unknown> | undefined);
  if (!account) throw new Error("active SNSX Bank account not found for this Nadi user");
  return {
    user,
    accountId: String(account.id),
    accountRef: String(account.account_number),
    holderName: String(account.holder_name),
  };
}

/**
 * Create a link request addressed to the SNSX Bank / Nadi Android app.
 * Same final-ten-digit phone matching is enforced on the server, regardless
 * of what the caller supplies. Repeating the same client request ref returns
 * the original request instead of creating a duplicate.
 */
export function createLinkRequest(db: DB, input: Record<string, unknown>) {
  const provider = requireProvider(input.provider);
  const amanatUserId = String(input.amanatUserId ?? "").trim();
  const amanatName = String(input.amanatName ?? "").trim().slice(0, 120);
  const amanatPhone = normalizePhone(input.amanatPhone);
  const nadiUserId = String(input.remoteUserId ?? input.nadiUserId ?? "").trim();
  const clientRef = String(input.requestRef ?? "").trim().slice(0, 80);

  if (!amanatUserId) throw new Error("amanatUserId is required");
  if (!amanatName) throw new Error("amanatName is required");
  if (amanatPhone.length !== 10) throw new Error("a valid Amanat registered mobile number is required");
  if (!nadiUserId) throw new Error("remoteUserId is required");

  if (clientRef) {
    const replay = db.prepare("SELECT * FROM amanat_link_requests WHERE request_ref = ?").get(clientRef) as Record<string, unknown> | undefined;
    if (replay) {
      if (
        String(replay.amanat_user_id) !== amanatUserId ||
        String(replay.provider) !== provider ||
        String(replay.nadi_user_id) !== nadiUserId
      ) {
        throw new Error("requestRef is already used by a different link request");
      }
      return { request: serializeRequest(db, replay), created: false };
    }
  }

  const target = targetAccount(db, provider, nadiUserId, input.accountId);
  if (!isSamePhone(target.user.phone, amanatPhone)) {
    throw new Error("the Nadi Admin account is not registered with the Amanat user's mobile number");
  }

  const linked = db
    .prepare("SELECT * FROM amanat_links WHERE amanat_user_id = ? AND provider = ? AND status = 'active' LIMIT 1")
    .get(amanatUserId, provider) as Record<string, unknown> | undefined;
  if (linked) throw new Error("this Amanat account already has an active link for the provider");

  const pending = db
    .prepare(
      "SELECT * FROM amanat_link_requests WHERE amanat_user_id = ? AND provider = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
    )
    .get(amanatUserId, provider) as Record<string, unknown> | undefined;
  if (pending) return { request: serializeRequest(db, pending), created: false };

  const requestId = id("alr");
  const requestRef = clientRef || `AMR-${id("ref").slice(4).toUpperCase()}`;
  const note = String(input.note ?? "").slice(0, 280) || null;
  const t = now();
  db.prepare(
    `INSERT INTO amanat_link_requests
      (id, request_ref, amanat_user_id, amanat_name, amanat_phone, provider, nadi_user_id,
       account_id, account_ref, account_ref_masked, holder_name, status, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(
    requestId,
    requestRef,
    amanatUserId,
    amanatName,
    amanatPhone,
    provider,
    nadiUserId,
    target.accountId,
    target.accountRef,
    mask(target.accountRef),
    target.holderName,
    note,
    t,
  );
  audit(db, nadiUserId, "AMANAT_LINK_REQUESTED", requestId, {
    provider,
    amanatUserId,
    accountId: target.accountId,
  });
  db.prepare(
    "INSERT INTO alerts (id, user_id, kind, title, body, payment_id, severity, read, dismissed, created_at) VALUES (?, ?, ?, ?, ?, NULL, 'info', 0, 0, ?)",
  ).run(
    id("alr"),
    nadiUserId,
    "AMANAT_LINK_REQUEST",
    "Amanat connection request",
    `${amanatName} wants to connect their Amanat Pay account to ${providerLabel(provider)} ${mask(target.accountRef)}. Approve or reject it in this app.`,
    t,
  );
  const row = db.prepare("SELECT * FROM amanat_link_requests WHERE id = ?").get(requestId) as Record<string, unknown>;
  return { request: serializeRequest(db, row), created: true };
}

export function listLinkRequests(db: DB, amanatUserId: string) {
  const rows = db
    .prepare("SELECT * FROM amanat_link_requests WHERE amanat_user_id = ? ORDER BY created_at DESC LIMIT 200")
    .all(amanatUserId) as Record<string, unknown>[];
  return { requests: rows.map((row) => serializeRequest(db, row)) };
}

export function cancelLinkRequest(db: DB, requestId: string) {
  const row = db.prepare("SELECT * FROM amanat_link_requests WHERE id = ?").get(requestId) as Record<string, unknown> | undefined;
  if (!row) throw new Error("Amanat link request not found");
  if (String(row.status) !== "pending") return { request: serializeRequest(db, row), cancelled: false };
  db.prepare("UPDATE amanat_link_requests SET status = 'cancelled', decided_at = ?, decided_by = 'AMANAT' WHERE id = ?").run(now(), requestId);
  audit(db, String(row.nadi_user_id), "AMANAT_LINK_CANCELLED", requestId, {});
  const updated = db.prepare("SELECT * FROM amanat_link_requests WHERE id = ?").get(requestId) as Record<string, unknown>;
  return { request: serializeRequest(db, updated), cancelled: true };
}

export function revokeLink(db: DB, requestId: string, actor = "AMANAT") {
  const row = db.prepare("SELECT * FROM amanat_link_requests WHERE id = ?").get(requestId) as Record<string, unknown> | undefined;
  if (!row) throw new Error("Amanat link request not found");
  const link = db.prepare("SELECT * FROM amanat_links WHERE request_id = ? AND status = 'active'").get(requestId) as Record<string, unknown> | undefined;
  if (!link) return { request: serializeRequest(db, row), revoked: false };
  const t = now();
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE amanat_links SET status = 'revoked', revoked_at = ? WHERE id = ?").run(t, String(link.id));
    db.prepare("UPDATE amanat_link_requests SET status = 'revoked', decided_at = ?, decided_by = ?, reason = ? WHERE id = ?").run(
      t,
      actor,
      "link revoked",
      requestId,
    );
    audit(db, String(row.nadi_user_id), "AMANAT_LINK_REVOKED", requestId, { actor });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  const updated = db.prepare("SELECT * FROM amanat_link_requests WHERE id = ?").get(requestId) as Record<string, unknown>;
  return { request: serializeRequest(db, updated), revoked: true };
}

/** Requests shown inside the SNSX Bank or Nadi Pay Android app. */
export function appLinkRequests(db: DB, userId: string, rawProvider: unknown) {
  const provider = rawProvider ? requireProvider(rawProvider) : null;
  const rows = provider
    ? (db
        .prepare("SELECT * FROM amanat_link_requests WHERE nadi_user_id = ? AND provider = ? ORDER BY created_at DESC LIMIT 100")
        .all(userId, provider) as Record<string, unknown>[])
    : (db
        .prepare("SELECT * FROM amanat_link_requests WHERE nadi_user_id = ? ORDER BY created_at DESC LIMIT 100")
        .all(userId) as Record<string, unknown>[]);
  return { requests: rows.map((row) => serializeRequest(db, row)) };
}

/**
 * Accept/reject in the owning Android app. The authenticated Nadi user must
 * own the requested account, and the account must still be active.
 */
export function decideAppLinkRequest(
  db: DB,
  userId: string,
  requestId: string,
  accept: boolean,
  reason?: string,
  rawProvider?: unknown,
) {
  const row = db.prepare("SELECT * FROM amanat_link_requests WHERE id = ?").get(requestId) as Record<string, unknown> | undefined;
  if (!row) throw new Error("Amanat link request not found");
  if (String(row.nadi_user_id) !== String(userId)) throw new Error("only the account holder can decide this request");
  if (rawProvider && String(row.provider) !== String(rawProvider).toUpperCase()) {
    throw new Error("this request belongs to a different app");
  }
  if (String(row.status) !== "pending") throw new Error("link request has already been decided");

  const provider = requireProvider(row.provider);
  const user = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'active'").get(userId) as Record<string, unknown> | undefined;
  if (!user) throw new Error("Nadi user is not active");
  let accountRef = String(row.account_ref);
  if (provider === "SNSX_BANK") {
    const account = db
      .prepare("SELECT * FROM bank_accounts WHERE id = ? AND user_id = ? AND status = 'active'")
      .get(String(row.account_id), userId) as Record<string, unknown> | undefined;
    if (!account) throw new Error("the SNSX Bank account is no longer active");
    if (!isSamePhone(user.phone, row.amanat_phone)) throw new Error("registered mobile numbers no longer match");
    accountRef = String(account.account_number);
  } else {
    if (!isSamePhone(user.phone, row.amanat_phone)) throw new Error("registered mobile numbers no longer match");
  }

  const t = now();
  let linkId: string | null = null;
  db.exec("BEGIN");
  try {
    if (accept) {
      const existing = db
        .prepare("SELECT id FROM amanat_links WHERE amanat_user_id = ? AND provider = ? AND status = 'active' LIMIT 1")
        .get(String(row.amanat_user_id), provider);
      if (existing) throw new Error("this Amanat account already has an active link for the provider");
      linkId = id("aml");
      db.prepare(
        `INSERT INTO amanat_links
          (id, request_id, amanat_user_id, provider, nadi_user_id, account_id, account_ref, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
      ).run(
        linkId,
        requestId,
        String(row.amanat_user_id),
        provider,
        userId,
        row.account_id ? String(row.account_id) : null,
        accountRef,
        t,
      );
    }
    db.prepare(
      `UPDATE amanat_link_requests
       SET status = ?, decided_at = ?, decided_by = ?, reason = ?, account_ref = ?, account_ref_masked = ?
       WHERE id = ?`,
    ).run(
      accept ? "accepted" : "rejected",
      t,
      "ANDROID_APP",
      reason ? String(reason).slice(0, 280) : null,
      accountRef,
      mask(accountRef),
      requestId,
    );
    audit(db, userId, accept ? "AMANAT_LINK_ACCEPTED" : "AMANAT_LINK_REJECTED", requestId, {
      provider,
      linkId,
    });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  const updated = db.prepare("SELECT * FROM amanat_link_requests WHERE id = ?").get(requestId) as Record<string, unknown>;
  return {
    request: serializeRequest(db, updated),
    linkId,
    status: accept ? "accepted" : "rejected",
  };
}

export function revokeAppLink(db: DB, userId: string, requestId: string, rawProvider?: unknown) {
  const row = db.prepare("SELECT * FROM amanat_link_requests WHERE id = ?").get(requestId) as Record<string, unknown> | undefined;
  if (!row) throw new Error("Amanat link request not found");
  if (String(row.nadi_user_id) !== String(userId)) throw new Error("only the account holder can revoke this link");
  if (rawProvider && String(row.provider) !== String(rawProvider).toUpperCase()) {
    throw new Error("this request belongs to a different app");
  }
  return revokeLink(db, requestId, "ANDROID_APP");
}

export function integrationHealth(db: DB) {
  const accounts = db.prepare("SELECT COUNT(*) AS n FROM bank_accounts WHERE status = 'active'").get() as { n: number };
  const nadiUsers = db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").get() as { n: number };
  const pending = db.prepare("SELECT COUNT(*) AS n FROM amanat_link_requests WHERE status = 'pending'").get() as { n: number };
  const links = db.prepare("SELECT COUNT(*) AS n FROM amanat_links WHERE status = 'active'").get() as { n: number };
  return {
    ok: true,
    service: "nadi-amanat-integration",
    accounts: accounts.n,
    nadiUsers: nadiUsers.n,
    pendingRequests: pending.n,
    activeLinks: links.n,
    phoneMatch: "last-10-digits",
    approvals: "SNSX Bank app / Nadi Pay app only",
  };
}

/** Constant-time key check. A missing or short configured key disables the API. */
export function integrationKeyValid(presented: unknown): boolean {
  const expected = String(process.env.AMANAT_INTEGRATION_KEY ?? "");
  const supplied = String(presented ?? "");
  if (expected.length < 24 || supplied.length < 24) return false;
  const left = createHash("sha256").update(expected).digest();
  const right = createHash("sha256").update(supplied).digest();
  return timingSafeEqual(left, right);
}
