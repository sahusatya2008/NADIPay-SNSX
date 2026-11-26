import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type DB = DatabaseSync;

export function id(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString("hex")}`;
}

export function now(): number {
  return Date.now();
}

export function openDb(path = "data/nadi.db"): DB {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      phone TEXT UNIQUE NOT NULL,
      username TEXT UNIQUE,
      name TEXT NOT NULL,
      email TEXT,
      role TEXT NOT NULL DEFAULT 'customer',
      status TEXT NOT NULL DEFAULT 'active',
      kyc_status TEXT NOT NULL DEFAULT 'pending',
      language TEXT NOT NULL DEFAULT 'en',
      avatar_color TEXT NOT NULL DEFAULT '#0f766e',
      trust_score INTEGER NOT NULL DEFAULT 70,
      upi_vpa TEXT,
      bank_name TEXT,
      bank_account TEXT,
      bank_ifsc TEXT,
      bank_balance INTEGER NOT NULL DEFAULT 0,
      merchant_business_name TEXT,
      merchant_category TEXT,
      merchant_city TEXT,
      consent_version TEXT,
      consent_at INTEGER,
      device_pubkey TEXT,
      device_key_id TEXT,
      password_hash TEXT,
      password_salt TEXT,
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      device TEXT
    );

    CREATE TABLE IF NOT EXISTS terminals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      public_key TEXT NOT NULL,
      key_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      last_seen INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      serial INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      payer_key_id TEXT NOT NULL,
      value INTEGER NOT NULL,
      profile TEXT NOT NULL,
      issued_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'available',
      cert_json TEXT NOT NULL,
      spent_payment_id TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      payer_id TEXT NOT NULL,
      merchant_id TEXT NOT NULL,
      terminal_id TEXT,
      amount INTEGER NOT NULL,
      note_ids TEXT NOT NULL,
      memo TEXT,
      channel TEXT NOT NULL,
      offline INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      settled_at INTEGER,
      settlement_ref TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      risk_confidence REAL,
      risk_decision TEXT,
      receipt_json TEXT,
      batch_id TEXT,
      seed INTEGER NOT NULL DEFAULT 0,
      intent_ref TEXT,
      payer_name TEXT,
      payer_email TEXT,
      merchant_name TEXT
    );

    CREATE TABLE IF NOT EXISTS settlements (
      id TEXT PRIMARY KEY,
      merchant_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      payment_count INTEGER NOT NULL,
      ref TEXT NOT NULL,
      rail TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'settled',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      payment_id TEXT,
      severity TEXT NOT NULL DEFAULT 'info',
      read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS disputes (
      id TEXT PRIMARY KEY,
      payment_id TEXT NOT NULL,
      raised_by TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      resolution TEXT,
      created_at INTEGER NOT NULL,
      resolved_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS flags (
      id TEXT PRIMARY KEY,
      payment_id TEXT,
      code TEXT NOT NULL,
      detail TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'high',
      resolved INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      action TEXT NOT NULL,
      target TEXT,
      meta_json TEXT,
      ip TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      phone TEXT NOT NULL,
      code TEXT NOT NULL,
      purpose TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bank_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer',
      holder_name TEXT NOT NULL,
      account_number TEXT NOT NULL UNIQUE,
      upi_id TEXT NOT NULL UNIQUE,
      bank_name TEXT NOT NULL DEFAULT 'SNSX Bank (Demo)',
      ifsc TEXT NOT NULL DEFAULT 'SNSX0000001',
      balance INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bank_links (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      nadi_user_id TEXT NOT NULL,
      linked_by TEXT NOT NULL,
      linked_phone TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      decided_at INTEGER,
      unlinked_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS bank_link_requests (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      nadi_user_id TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reason TEXT,
      created_at INTEGER NOT NULL,
      decided_at INTEGER,
      decided_by TEXT
    );

    CREATE TABLE IF NOT EXISTS bank_money_requests (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reason TEXT,
      admin_note TEXT,
      reference TEXT UNIQUE,
      created_at INTEGER NOT NULL,
      decided_at INTEGER,
      decided_by TEXT
    );

    -- Amanat Pay Gateway identity-link requests. These are deliberately
    -- separate from Nadi↔SNSX bank_link_requests: an Amanat user is not a Nadi
    -- user, and a decision must happen in the SNSX Bank or Nadi Android app.
    CREATE TABLE IF NOT EXISTS amanat_link_requests (
      id TEXT PRIMARY KEY,
      request_ref TEXT NOT NULL UNIQUE,
      amanat_user_id TEXT NOT NULL,
      amanat_name TEXT NOT NULL,
      amanat_phone TEXT NOT NULL,
      provider TEXT NOT NULL,
      nadi_user_id TEXT NOT NULL,
      account_id TEXT,
      account_ref TEXT NOT NULL,
      account_ref_masked TEXT NOT NULL,
      holder_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT,
      reason TEXT,
      created_at INTEGER NOT NULL,
      decided_at INTEGER,
      decided_by TEXT
    );

    CREATE TABLE IF NOT EXISTS amanat_links (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      amanat_user_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      nadi_user_id TEXT NOT NULL,
      account_id TEXT,
      account_ref TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      revoked_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS bank_txns (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      amount INTEGER NOT NULL,
      counterparty TEXT,
      reference TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS note_events (
      id TEXT PRIMARY KEY,
      note_id TEXT NOT NULL,
      event TEXT NOT NULL,
      actor_id TEXT,
      payment_id TEXT,
      meta_json TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_notes_payer ON notes(payer_key_id);
    CREATE INDEX IF NOT EXISTS idx_payments_merchant ON payments(merchant_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_payments_payer ON payments(payer_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_payments_note ON payments(note_ids);
    CREATE INDEX IF NOT EXISTS idx_alerts_user ON alerts(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_bank_accounts_user ON bank_accounts(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_bank_links_account ON bank_links(account_id);
    CREATE INDEX IF NOT EXISTS idx_bank_txns_account ON bank_txns(account_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_note_events_note ON note_events(note_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_bank_link_requests_account ON bank_link_requests(account_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_bank_money_requests_status ON bank_money_requests(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_amanat_requests_user ON amanat_link_requests(amanat_user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_amanat_requests_app ON amanat_link_requests(nadi_user_id, provider, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_amanat_links_user ON amanat_links(amanat_user_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_amanat_links_active
      ON amanat_links(amanat_user_id, provider, COALESCE(account_id, nadi_user_id))
      WHERE status = 'active';

    -- Checkout extension. Forward-only: existing tables and columns are never
    -- rewritten. Every amount below is integer paise and every record is
    -- sandbox-only (no real money, no real bank connection).
    CREATE TABLE IF NOT EXISTS payment_pins (
      user_id TEXT PRIMARY KEY,
      spin_hash TEXT NOT NULL,
      spin_salt TEXT NOT NULL,
      banking_hash TEXT NOT NULL,
      banking_salt TEXT NOT NULL,
      banking_fail_count INTEGER NOT NULL DEFAULT 0,
      banking_fail_reset_at INTEGER,
      banking_locked_until INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    -- sPIN failures are tracked by phone so an unmatched phone cannot be used
    -- to probe the sPIN verifier without hitting the same throttle.
    CREATE TABLE IF NOT EXISTS payment_pin_failures (
      phone TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      reset_at INTEGER NOT NULL,
      locked_until INTEGER
    );

    CREATE TABLE IF NOT EXISTS payment_intents (
      id TEXT PRIMARY KEY,
      intent_ref TEXT NOT NULL UNIQUE,
      nadi_user_id TEXT,
      phone TEXT NOT NULL,
      mode TEXT NOT NULL,
      amount INTEGER NOT NULL,
      payer_name TEXT,
      payer_email TEXT,
      merchant_name TEXT,
      state TEXT NOT NULL,
      approval_ref TEXT UNIQUE,
      reason TEXT,
      note_ids TEXT,
      receipt_ref TEXT,
      paid_at INTEGER,
      change_note_ids TEXT,
      idempotency_key TEXT,
      source TEXT NOT NULL DEFAULT 'INTEGRATION',
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    -- A note code is a bearer reference to one signed digital note. Exactly
    -- one active code may point at a note; spent codes are never reused.
    CREATE TABLE IF NOT EXISTS note_codes (
      code TEXT PRIMARY KEY,
      note_id TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      value INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      issued_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      spent_at INTEGER,
      payment_id TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS note_payments (
      id TEXT PRIMARY KEY,
      intent_ref TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      user_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      paid_amount INTEGER NOT NULL,
      note_ids TEXT NOT NULL,
      change_note_ids TEXT NOT NULL,
      change_paise INTEGER NOT NULL,
      payment_id TEXT NOT NULL,
      receipt_ref TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'PAID',
      source TEXT NOT NULL,
      settled_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (intent_ref, idempotency_key)
    );

    CREATE TABLE IF NOT EXISTS bank_payments (
      id TEXT PRIMARY KEY,
      intent_ref TEXT,
      user_id TEXT NOT NULL,
      account_id TEXT,
      amount INTEGER NOT NULL,
      kind TEXT NOT NULL,
      reference TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_payments_intent
      ON bank_payments(intent_ref) WHERE intent_ref IS NOT NULL;

    CREATE TABLE IF NOT EXISTS offline_outbox (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      user_id TEXT NOT NULL,
      intent_ref TEXT,
      state TEXT NOT NULL,
      error TEXT,
      payload_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      applied_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS payment_audit (
      id TEXT PRIMARY KEY,
      intent_ref TEXT,
      user_id TEXT,
      source TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_payment_intents_user ON payment_intents(nadi_user_id, state, created_at);
    CREATE INDEX IF NOT EXISTS idx_payment_intents_state ON payment_intents(state, expires_at);
    CREATE INDEX IF NOT EXISTS idx_note_codes_user ON note_codes(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_note_payments_user ON note_payments(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_offline_outbox_user ON offline_outbox(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_payment_audit_intent ON payment_audit(intent_ref, created_at);
  `);

  const ensureColumn = (table: string, name: string, definition: string) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!columns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
  };

  ensureColumn("alerts", "dismissed", "INTEGER NOT NULL DEFAULT 0");

  // Existing sandboxes predate the Amanat payer/receipt columns.
  ensureColumn("payments", "intent_ref", "TEXT");
  ensureColumn("payments", "payer_name", "TEXT");
  ensureColumn("payments", "payer_email", "TEXT");
  ensureColumn("payments", "merchant_name", "TEXT");
  ensureColumn("payment_intents", "payer_email", "TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS idx_payments_intent ON payments(intent_ref)");

  const linkColumns = db.prepare("PRAGMA table_info(bank_links)").all() as { name: string }[];
  const addLinkColumn = (name: string, definition: string) => {
    if (!linkColumns.some((c) => c.name === name)) db.exec(`ALTER TABLE bank_links ADD COLUMN ${name} ${definition}`);
  };
  addLinkColumn("linked_phone", "TEXT");
  addLinkColumn("decided_at", "INTEGER");
  addLinkColumn("unlinked_at", "INTEGER");
}

export function noteEvent(
  db: DB,
  noteId: string,
  event: string,
  meta: unknown = {},
  actorId: string | null = null,
  paymentId: string | null = null,
): void {
  db.prepare(
    "INSERT INTO note_events (id, note_id, event, actor_id, payment_id, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(id("nte"), noteId, event, actorId, paymentId, JSON.stringify(meta ?? {}), now());
}

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")): { hash: string; salt: string } {
  return { hash: scryptSync(password, salt, 64).toString("hex"), salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function sessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function audit(db: DB, actorId: string | null, action: string, target: string | null, meta: unknown, ip = "local"): void {
  db.prepare(
    "INSERT INTO audit_log (id, actor_id, action, target, meta_json, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(id("aud"), actorId, action, target, JSON.stringify(meta ?? {}), ip, now());
}

export function createUser(
  db: DB,
  input: {
    phone: string;
    name: string;
    role?: string;
    kyc?: string;
    language?: string;
    upiVpa?: string;
    bankName?: string;
    bankBalance?: number;
    avatarColor?: string;
    username?: string;
    password?: string;
  },
): string {
  const userId = id("usr");
  const t = now();
  const color = input.avatarColor ?? ["#0f766e", "#b45309", "#4338ca", "#be123c", "#0369a1", "#4d7c0f"][Math.floor(Math.random() * 6)]!;
  let passwordHash: string | null = null;
  let passwordSalt: string | null = null;
  if (input.password) {
    const hashed = hashPassword(input.password);
    passwordHash = hashed.hash;
    passwordSalt = hashed.salt;
  }
  db.prepare(
    `INSERT INTO users (id, phone, username, name, role, status, kyc_status, language, avatar_color, trust_score,
      upi_vpa, bank_name, bank_account, bank_ifsc, bank_balance, created_at, last_seen, password_hash, password_salt)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId,
    input.phone,
    input.username ?? null,
    input.name,
    input.role ?? "customer",
    input.kyc ?? "verified",
    input.language ?? "en",
    color,
    input.role === "merchant" ? 82 : 74,
    input.upiVpa ?? null,
    input.bankName ?? "Bharat Bharosa Bank",
    "•••• " + String(Math.floor(1000 + Math.random() * 8999)),
    "BBIN0001234",
    input.bankBalance ?? 0,
    t,
    t,
    passwordHash,
    passwordSalt,
  );
  return userId;
}

const MERCHANT_NAMES = ["Meera Kirana Store", "Ravi Tea Stall", "Sunita Fruit Cart", "Sharma Dairy", "Anand Mobile Point"];
const CATEGORIES = ["Grocery", "Food & Beverage", "Fresh Produce", "Dairy", "Electronics"];

export function seed(db: DB): void {
  const existing = db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number };
  if (existing.c > 0) return;

  const adminId = createUser(db, {
    phone: "9999999999",
    username: "admin",
    password: "nadi-admin",
    name: "Nadi Operations",
    role: "admin",
    upiVpa: "ops@nadi",
    bankBalance: 0,
    avatarColor: "#0b1220",
  });

  const demoCustomerId = createUser(db, {
    phone: "9876500001",
    name: "Aarav Sharma",
    role: "customer",
    upiVpa: "aarav@nadi",
    bankBalance: 1_240_000,
    avatarColor: "#0f766e",
  });
  db.prepare("UPDATE users SET trust_score = 86 WHERE id = ?").run(demoCustomerId);

  const customers: string[] = [demoCustomerId];
  for (let i = 0; i < 9; i += 1) {
    customers.push(
      createUser(db, {
        phone: `98765${String(100 + i).padStart(5, "0")}`,
        name: ["Priya Nair", "Rohan Patel", "Kavya Iyer", "Vikram Singh", "Ananya Bose", "Imran Khan", "Neha Gupta", "Arjun Reddy", "Sneha Kulkarni"][i]!,
        role: "customer",
        upiVpa: ["priya", "rohan", "kavya", "vikram", "ananya", "imran", "neha", "arjun", "sneha"][i] + "@nadi",
        bankBalance: 300_000 + Math.floor(Math.random() * 5_000_000),
      }),
    );
  }

  const merchants: string[] = [];
  for (let i = 0; i < MERCHANT_NAMES.length; i += 1) {
    const userId = createUser(db, {
      phone: `98766${String(100 + i).padStart(5, "0")}`,
      name: MERCHANT_NAMES[i]!,
      role: "merchant",
      upiVpa: ["meera.kirana", "ravi.chai", "sunita.fruit", "sharma.dairy", "anand.mobile"][i] + "@nadi",
      bankName: "Bharat Bharosa Bank",
      bankBalance: 50_000 + Math.floor(Math.random() * 1_000_000),
      avatarColor: ["#b45309", "#4338ca", "#be123c", "#0369a1", "#4d7c0f"][i]!,
    });
    merchants.push(userId);
    db.prepare(
      "UPDATE users SET merchant_business_name = ?, merchant_category = ?, merchant_city = ?, trust_score = ? WHERE id = ?",
    ).run(MERCHANT_NAMES[i], CATEGORIES[i], ["Jaipur", "Jaipur", "Jaipur", "Ajmer", "Udaipur"][i], 78 + i * 2, userId);
  }

  const t = now();
  const day = 86_400_000;

  // A realistic two-week transaction history for the admin control room.
  for (let d = 13; d >= 0; d -= 1) {
    const count = 8 + Math.floor(Math.random() * 12);
    for (let i = 0; i < count; i += 1) {
      const payer = customers[Math.floor(Math.random() * customers.length)]!;
      const merchant = merchants[Math.floor(Math.random() * merchants.length)]!;
      const amount = [5_000, 10_000, 15_000, 20_000, 25_000, 30_000, 40_000, 50_000][Math.floor(Math.random() * 8)]!;
      const offline = Math.random() < 0.72 ? 1 : 0;
      const settled = Math.random() < 0.86;
      const created = t - d * day + Math.floor(Math.random() * day * 0.7);
      const noteId = id("not");
      const paymentId = id("pay");
      const serial = 1000 + Math.floor(Math.random() * 90000);
      const cert = JSON.stringify({ v: 1, kind: "nadi-cert", id: noteId, serial, value: amount, demo: true });
      db.prepare(
        `INSERT INTO notes (id, serial, user_id, payer_key_id, value, profile, issued_at, expires_at, status, cert_json, spent_payment_id, created_at)
         VALUES (?, ?, ?, 'seed-device', ?, 'rbi-offline', ?, ?, 'spent', ?, ?, ?)`,
      ).run(noteId, serial, payer, amount, created - 60_000, created + 7 * day, cert, paymentId, created - 60_000);
      db.prepare(
        `INSERT INTO payments (id, payer_id, merchant_id, amount, note_ids, memo, channel, offline, created_at, settled_at, settlement_ref, status, risk_confidence, risk_decision, seed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACCEPT', 1)`,
      ).run(
        paymentId,
        payer,
        merchant,
        amount,
        JSON.stringify([noteId]),
        ["chai", "groceries", "milk", "fruit", "snacks", "recharge"][Math.floor(Math.random() * 6)],
        ["qr", "ble", "nfc", "qr"][Math.floor(Math.random() * 4)],
        offline,
        created,
        settled ? created + 3_600_000 : null,
        settled ? `SETL${String(100000 + Math.floor(Math.random() * 899999))}` : null,
        settled ? "settled" : "pending",
        0.62 + Math.random() * 0.3,
      );
    }
  }

  // A double-spend incident and a dispute for the risk console.
  const recent = db.prepare("SELECT * FROM payments ORDER BY created_at DESC LIMIT 4").all() as Record<string, unknown>[];
  if (recent[0]) {
    db.prepare(
      "INSERT INTO flags (id, payment_id, code, detail, severity, resolved, created_at) VALUES (?, ?, 'DOUBLE_SPEND', ?, 'critical', 0, ?)",
    ).run(id("flg"), recent[0].id, "Same note id presented at a second terminal before settlement sync.", t - 1_800_000);
    db.prepare(
      "UPDATE payments SET status = 'flagged' WHERE id = ?",
    ).run(recent[0].id);
  }
  if (recent[1]) {
    db.prepare(
      "INSERT INTO disputes (id, payment_id, raised_by, reason, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)",
    ).run(id("dsp"), recent[1].id, recent[1].payer_id, "Goods not delivered as described", t - 900_000);
  }
  if (recent[2]) {
    db.prepare(
      "INSERT INTO flags (id, payment_id, code, detail, severity, resolved, created_at) VALUES (?, ?, 'CLOCK_SKEW', ?, 'medium', 0, ?)",
    ).run(id("flg"), recent[2].id, "Device clock differed by 7 minutes at acceptance.", t - 600_000);
  }

  // Alerts for the demo customer.
  for (const row of db.prepare("SELECT * FROM payments WHERE payer_id = ? ORDER BY created_at DESC LIMIT 3").all(demoCustomerId) as Record<string, unknown>[]) {
    db.prepare(
      "INSERT INTO alerts (id, user_id, kind, title, body, payment_id, severity, read, created_at) VALUES (?, ?, 'SETTLED', ?, ?, ?, 'info', 0, ?)",
    ).run(
      id("alr"),
      demoCustomerId,
      "Offline payment settled",
      `A ${Number(row.amount) / 100} rupee offline payment was settled successfully.`,
      row.id,
      Number(row.created_at) + 300_000,
    );
  }

  db.prepare("INSERT INTO config (key, value) VALUES ('demo_seeded', '1')").run();
  db.prepare("INSERT INTO config (key, value) VALUES ('terms_version', 'nadi-offline-terms-v1.2')").run();
  db.prepare("INSERT INTO config (key, value) VALUES ('launch_mode', 'RBI_SANDBOX')").run();

  audit(db, adminId, "SYSTEM_SEEDED", "database", { customers: customers.length, merchants: merchants.length });
  audit(db, adminId, "CONFIG_UPDATED", "launch_mode", { value: "RBI_SANDBOX" });
}
