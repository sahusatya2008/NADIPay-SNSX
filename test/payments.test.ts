import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNadiApp } from "../src/server/index.ts";
import { issueNoteCodes } from "../src/server/payments.ts";
import { planDenominations } from "../src/core/money.ts";

type Json = Record<string, any>;

const KEY = "nadi-amanat-test-key-0123456789abcdef";
const SPIN = "4821";
const BANKING_PIN = "7391";
const PAYER_EMAIL = "checkout.payer@example.com";
const MERCHANT_NAME = "Amanat Test Merchant";

async function boot() {
  const dir = mkdtempSync(join(tmpdir(), "nadi-payments-test-"));
  const app = createNadiApp({ dbPath: join(dir, "test.db") });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;

  async function request(
    path: string,
    options: { method?: string; body?: unknown; token?: string; key?: string | null } = {},
  ): Promise<{ status: number; data: Json }> {
    const headers: Record<string, string> = {};
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.key !== null) headers["x-amanat-key"] = options.key ?? KEY;
    if (options.body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(base + path, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let data: Json = {};
    try {
      data = JSON.parse(text) as Json;
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  async function login(phone: string, name: string) {
    const otp = await request("/api/auth/otp", { method: "POST", body: { phone }, key: null });
    assert.equal(otp.status, 200);
    const verified = await request("/api/auth/verify", {
      method: "POST",
      body: { phone, code: "123456", name },
      key: null,
    });
    assert.equal(verified.status, 200);
    assert.ok(verified.data.token);
    return { token: String(verified.data.token), id: String(verified.data.user.id) };
  }

  return { app, dir, base, request, login };
}

test("Amanat checkout: PINs, app-only approval, note settlement, offline sync and read-only admin", async (t) => {
  const previous = process.env.AMANAT_INTEGRATION_KEY;
  process.env.AMANAT_INTEGRATION_KEY = KEY;
  const { app, dir, request, login } = await boot();
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
    if (previous === undefined) delete process.env.AMANAT_INTEGRATION_KEY;
    else process.env.AMANAT_INTEGRATION_KEY = previous;
  });

  const phone = `98${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
  const outsiderPhone = `96${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
  const payer = await login(phone, "Amanat Checkout Payer");
  const outsider = await login(outsiderPhone, "Checkout Outsider");
  const state: Json = {};

  await t.test("checkout PINs are hashed, phone-scoped and rate limited", async () => {
    assert.equal((await request("/api/pins/status")).status, 401);

    const setup = await request("/api/pins/setup", {
      method: "POST",
      token: payer.token,
      key: null,
      body: { spin: SPIN, bankingPin: BANKING_PIN },
    });
    assert.equal(setup.status, 200);
    assert.equal(setup.data.status.spinSet, true);
    assert.equal(setup.data.status.bankingPinSet, true);

    const row = app.db.prepare("SELECT spin_hash, spin_salt, banking_hash, banking_salt FROM payment_pins WHERE user_id = ?").get(payer.id) as Json;
    assert.ok(row);
    for (const value of Object.values(row)) {
      const text = String(value);
      assert.ok(!text.includes(SPIN), "sPIN must not be stored in plaintext");
      assert.ok(!text.includes(BANKING_PIN), "banking PIN must not be stored in plaintext");
    }
    assert.match(String(row.spin_hash), /^[0-9a-f]{64}$/);
    assert.match(String(row.banking_hash), /^[0-9a-f]{64}$/);
    assert.notEqual(row.spin_hash, row.banking_hash);

    const verify = async (spin: string) =>
      request("/api/amanat/integration/spin/verify", { method: "POST", body: { phone: `+91 ${phone}`, spin } });

    const good = await verify(SPIN);
    assert.equal(good.status, 200);
    assert.equal(good.data.ok, true);
    assert.ok(good.data.verifiedAt);

    const bad = await verify("0000");
    assert.equal(bad.status, 200);
    assert.equal(bad.data.ok, false);

    // A success resets the counter; five fresh failures lock the phone.
    assert.equal((await verify(SPIN)).data.ok, true);
    for (let i = 0; i < 5; i += 1) {
      const attempt = await verify("1111");
      assert.equal(attempt.status, 200);
      assert.equal(attempt.data.ok, false);
    }
    const locked = await verify(SPIN);
    assert.equal(locked.status, 429);
    assert.match(String(locked.data.error), /sPIN attempts/);
    const failure = app.db.prepare("SELECT count, locked_until FROM payment_pin_failures WHERE phone = ?").get(phone) as Json;
    assert.equal(failure.count, 5);
    assert.ok(Number(failure.locked_until) > Date.now());

    // Re-setting the factors clears the lock without ever accepting a PIN
    // from a web or integration route.
    const reset = await request("/api/pins/setup", {
      method: "POST",
      token: payer.token,
      key: null,
      body: { spin: SPIN, bankingPin: BANKING_PIN },
    });
    assert.equal(reset.status, 200);
    assert.equal((await verify(SPIN)).data.ok, true);
    assert.equal((await request("/api/pins/setup", { method: "POST", body: { spin: "1234" }, key: null })).status, 401);
  });

  await t.test("integration intents are keyed, phone-matched and never approve payments", async () => {
    const body = {
      intentRef: "intent-bank-1",
      mode: "SNSX_BANK",
      amountPaise: 25_000,
      phone,
      payerName: "Amanat Checkout Payer",
      payerEmail: PAYER_EMAIL,
      merchantName: MERCHANT_NAME,
    };
    assert.equal((await request("/api/amanat/integration/payment-intents", { method: "POST", body, key: null })).status, 401);
    assert.equal(
      (await request("/api/amanat/integration/payment-intents", { method: "POST", body: { ...body, mode: "CASH" } })).status,
      400,
    );
    const badEmail = await request("/api/amanat/integration/payment-intents", {
      method: "POST",
      body: { ...body, intentRef: "intent-bad-email", payerEmail: "not-an-email" },
    });
    assert.equal(badEmail.status, 400);
    assert.match(String(badEmail.data.error), /email/i);

    const unknown = await request("/api/amanat/integration/payment-intents", {
      method: "POST",
      body: { intentRef: "intent-unknown", mode: "QR", amountPaise: 10_000, phone: "9999999998" },
    });
    assert.equal(unknown.status, 201);
    assert.equal(unknown.data.state, "NO_MATCH");
    assert.match(String(unknown.data.reason), /no active Nadi user/i);

    const pending = await request("/api/amanat/integration/payment-intents", { method: "POST", body });
    assert.equal(pending.status, 201);
    assert.equal(pending.data.state, "PENDING_APPROVAL");
    assert.ok(pending.data.approvalRef);
    state.approvalRef = String(pending.data.approvalRef);

    const prefixed = await request("/api/amanat/integration/payment-intents", {
      method: "POST",
      body: { intentRef: "intent-bank-2", mode: "QR", amountPaise: 12_000, phone: `+91 ${phone}` },
    });
    assert.equal(prefixed.status, 201);
    assert.equal(prefixed.data.state, "PENDING_APPROVAL");
    state.rejectRef = String(prefixed.data.approvalRef);

    const viewed = await request("/api/amanat/integration/payment-intents/intent-bank-1");
    assert.equal(viewed.status, 200);
    assert.equal(viewed.data.state, "PENDING_APPROVAL");
    assert.equal(viewed.data.payerEmail, PAYER_EMAIL);
    assert.equal(viewed.data.merchantName, MERCHANT_NAME);
    assert.ok((viewed.data.events as Json[]).some((e) => e.action === "PAYMENT_INTENT_CREATED"));
    assert.equal((await request("/api/amanat/integration/payment-intents/not-a-ref")).status, 404);

    const replay = await request("/api/amanat/integration/payment-intents", { method: "POST", body });
    assert.equal(replay.status, 201);
    assert.equal(replay.data.approvalRef, state.approvalRef);
    const conflict = await request("/api/amanat/integration/payment-intents", { method: "POST", body: { ...body, amountPaise: 26_000 } });
    assert.equal(conflict.status, 409);

    const integrationApprove = await request(`/api/amanat/integration/payment-intents/${state.approvalRef}/approve`, {
      method: "POST",
      body: { bankingPin: BANKING_PIN },
    });
    assert.equal(integrationApprove.status, 404, "integration key must never become an approval factor");
  });

  await t.test("only the matching app can approve or reject, with a single bank debit", async () => {
    const account = await request("/api/bank/accounts", {
      method: "POST",
      token: payer.token,
      key: null,
      body: { role: "customer", holderName: "Amanat Checkout Payer", openingPaise: 100_000 },
    });
    assert.equal(account.status, 200);
    const accountId = String(account.data.account.id);

    const linked = await request("/api/bank/link", {
      method: "POST",
      token: payer.token,
      key: null,
      body: { accountId, nadiUserId: payer.id },
    });
    assert.equal(linked.status, 200);

    const requests = await request("/api/payment-requests", { token: payer.token, key: null });
    assert.equal(requests.status, 200);
    assert.ok((requests.data.requests as Json[]).some((r) => r.id === state.approvalRef && r.amountPaise === 25_000));
    assert.equal((await request("/api/payment-requests", { token: outsider.token, key: null })).data.requests.length, 0);

    const crossUser = await request(`/api/payment-requests/${state.approvalRef}/approve`, {
      method: "POST",
      token: outsider.token,
      key: null,
      body: { bankingPin: BANKING_PIN },
    });
    assert.equal(crossUser.status, 403);

    const badPin = await request(`/api/payment-requests/${state.approvalRef}/approve`, {
      method: "POST",
      token: payer.token,
      key: null,
      body: { bankingPin: "0000" },
    });
    assert.equal(badPin.status, 400);
    assert.match(String(badPin.data.error), /banking PIN/i);
    assert.equal((await request(`/api/bank/accounts/${accountId}`, { token: payer.token, key: null })).data.account.balancePaise, 100_000);

    const approved = await request(`/api/payment-requests/${state.approvalRef}/approve`, {
      method: "POST",
      token: payer.token,
      key: null,
      body: { bankingPin: BANKING_PIN },
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.data.state, "PAID");
    assert.ok(approved.data.receiptRef);

    const after = await request(`/api/bank/accounts/${accountId}`, { token: payer.token, key: null });
    assert.equal(after.data.account.balancePaise, 75_000);
    const debits = app.db
      .prepare("SELECT COUNT(*) AS c, COALESCE(SUM(amount), 0) AS s FROM bank_payments WHERE intent_ref = ? AND kind = 'BANK_DEBIT'")
      .get("intent-bank-1") as Json;
    assert.equal(debits.c, 1, "one intent must produce exactly one bank debit");
    assert.equal(debits.s, 25_000);
    const txns = app.db.prepare("SELECT COUNT(*) AS c FROM bank_txns WHERE account_id = ? AND kind = 'DEBIT'").get(accountId) as Json;
    assert.equal(txns.c, 1);

    const replay = await request(`/api/payment-requests/${state.approvalRef}/approve`, {
      method: "POST",
      token: payer.token,
      key: null,
      body: { bankingPin: BANKING_PIN },
    });
    assert.equal(replay.status, 409);
    assert.equal((await request(`/api/bank/accounts/${accountId}`, { token: payer.token, key: null })).data.account.balancePaise, 75_000);

    const intent = await request("/api/amanat/integration/payment-intents/intent-bank-1");
    assert.equal(intent.data.state, "PAID");
    const actions = (intent.data.events as Json[]).map((e) => e.action);
    assert.ok(actions.includes("BANKING_PIN_VERIFIED"));
    assert.ok(actions.includes("PAYMENT_APPROVED"));
    assert.ok(actions.includes("PAYMENT_SETTLED"));

    const bankPayment = app.db
      .prepare("SELECT * FROM payments WHERE intent_ref = ?")
      .get("intent-bank-1") as Json;
    assert.ok(bankPayment);
    assert.equal(bankPayment.payer_email, PAYER_EMAIL);
    assert.equal(bankPayment.merchant_name, MERCHANT_NAME);
    assert.match(String(bankPayment.memo), /Amanat Test Merchant/);
    assert.match(String(bankPayment.memo), /0% Amanat platform fee on UPI/);
    const settledAlert = app.db
      .prepare("SELECT * FROM alerts WHERE payment_id = ? AND kind = 'AMANAT_PAYMENT'")
      .get(bankPayment.id) as Json;
    assert.ok(settledAlert);
    assert.match(String(settledAlert.body), /Amanat Test Merchant/);
    assert.ok(!String(settledAlert.body).includes(PAYER_EMAIL));

    const appTransactions = await request("/api/transactions", { token: payer.token, key: null });
    assert.equal(appTransactions.status, 200);
    const appTxn = (appTransactions.data.payments as Json[]).find((row) => row.id === bankPayment.id);
    assert.equal(appTxn?.intentRef, "intent-bank-1");
    assert.equal(appTxn?.payerEmail, PAYER_EMAIL);
    assert.equal(appTxn?.merchantName, MERCHANT_NAME);

    const rejected = await request(`/api/payment-requests/${state.rejectRef}/reject`, {
      method: "POST",
      token: payer.token,
      key: null,
      body: { reason: "Not this time" },
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.data.state, "REJECTED");
    assert.equal(
      (await request(`/api/payment-requests/${state.rejectRef}/reject`, { method: "POST", token: payer.token, key: null, body: {} })).status,
      409,
    );
  });

  await t.test("note payments demand exact change, reject double spends and are idempotent", async () => {
    const values = planDenominations(200_000, "rbi-offline");
    assert.ok(values.length >= 2 && values[0] === 50_000 && values[1] === 50_000);
    const codes = issueNoteCodes(app.db, payer.id, values);
    assert.equal(codes.length, values.length);
    const [firstCode, secondCode] = codes as [string, string];

    const payBody = {
      intentRef: "app-note-1",
      amountPaise: 30_000,
      noteIds: [firstCode],
      idempotencyKey: "note-key-1",
    };
    const paid = await request("/api/notes/pay", { method: "POST", token: payer.token, key: null, body: payBody });
    assert.equal(paid.status, 201);
    assert.equal(paid.data.state, "PAID");
    assert.equal(paid.data.paidPaise, 30_000);
    const changeCodes = paid.data.changeNoteIds as string[];
    assert.ok(changeCodes.length > 0);
    const changeRows = changeCodes.map(
      (code) => app.db.prepare("SELECT value, status FROM note_codes WHERE code = ?").get(code) as Json,
    );
    assert.equal(changeRows.reduce((sum, row) => sum + Number(row.value), 0), 20_000);
    assert.ok(changeRows.every((row) => [10_000, 20_000, 50_000].includes(Number(row.value)) && row.status === "active"));
    const changeCode = changeCodes[0]!;

    const replay = await request("/api/notes/pay", { method: "POST", token: payer.token, key: null, body: payBody });
    assert.equal(replay.status, 201);
    assert.equal(replay.data.receiptRef, paid.data.receiptRef);
    assert.deepEqual(replay.data.changeNoteIds, paid.data.changeNoteIds);
    const settled = app.db
      .prepare("SELECT COUNT(*) AS c FROM note_payments WHERE intent_ref = ? AND idempotency_key = ?")
      .get("app-note-1", "note-key-1") as Json;
    assert.equal(settled.c, 1);

    const reuse = await request("/api/notes/pay", {
      method: "POST",
      token: payer.token,
      key: null,
      body: { ...payBody, idempotencyKey: "note-key-2" },
    });
    assert.equal(reuse.status, 409);
    assert.match(String(reuse.data.error), /already settled|spent/i);

    const impossible = await request("/api/notes/pay", {
      method: "POST",
      token: payer.token,
      key: null,
      body: { intentRef: "app-note-impossible", amountPaise: 45_000, noteIds: [secondCode], idempotencyKey: "note-key-3" },
    });
    assert.equal(impossible.status, 409);
    assert.match(String(impossible.data.error), /exact change/i);
    assert.equal((app.db.prepare("SELECT status FROM note_codes WHERE code = ?").get(secondCode) as Json).status, "active");

    const exact = await request("/api/notes/pay", {
      method: "POST",
      token: payer.token,
      key: null,
      body: { intentRef: "app-note-2", amountPaise: 50_000, noteIds: [secondCode], idempotencyKey: "note-key-4" },
    });
    assert.equal(exact.status, 201);
    assert.equal(exact.data.paidPaise, 50_000);
    assert.deepEqual(exact.data.changeNoteIds, []);
    const doubleSpend = await request("/api/notes/pay", {
      method: "POST",
      token: payer.token,
      key: null,
      body: { intentRef: "app-note-3", amountPaise: 50_000, noteIds: [secondCode], idempotencyKey: "note-key-5" },
    });
    assert.equal(doubleSpend.status, 409);

    const foreignNote = await request("/api/notes/pay", {
      method: "POST",
      token: outsider.token,
      key: null,
      body: { intentRef: "outsider-note", amountPaise: 10_000, noteIds: [changeCode], idempotencyKey: "outsider-key" },
    });
    assert.equal(foreignNote.status, 403);
    assert.match(String(foreignNote.data.error), /belong/i);

    const integrationCode = issueNoteCodes(app.db, payer.id, planDenominations(10_000, "rbi-offline"))[0]!;
    assert.equal(
      (await request("/api/amanat/integration/note-payments", { method: "POST", body: { intentRef: "x", noteIds: [integrationCode], idempotencyKey: "k", amountPaise: 10_000 }, key: null })).status,
      401,
    );
    const integrationPay = await request("/api/amanat/integration/note-payments", {
      method: "POST",
      body: {
        intentRef: "int-note-1",
        amountPaise: 10_000,
        noteIds: [integrationCode],
        idempotencyKey: "int-note-key-1",
        phone: `+91${phone}`,
        mode: "QR",
        payerName: "Amanat Checkout Payer",
        payerEmail: PAYER_EMAIL,
        merchantName: MERCHANT_NAME,
      },
    });
    assert.equal(integrationPay.status, 201);
    assert.equal(integrationPay.data.state, "PAID");
    const notePayment = app.db.prepare("SELECT * FROM payments WHERE intent_ref = ?").get("int-note-1") as Json;
    assert.equal(notePayment.payer_email, PAYER_EMAIL);
    assert.equal(notePayment.merchant_name, MERCHANT_NAME);
    assert.match(String(notePayment.memo), /Amanat Test Merchant/);
    assert.ok(
      app.db.prepare("SELECT 1 FROM alerts WHERE payment_id = ? AND kind = 'AMANAT_PAYMENT'").get(notePayment.id),
    );
    const wrongPhone = await request("/api/amanat/integration/note-payments", {
      method: "POST",
      body: { intentRef: "int-note-wrong", amountPaise: 10_000, noteIds: [integrationCode], idempotencyKey: "wrong-key", phone: "9999999998" },
    });
    assert.equal(wrongPhone.status, 404);

    const immediateCode = issueNoteCodes(app.db, payer.id, planDenominations(10_000, "rbi-offline"))[0]!;
    const immediate = await request("/api/amanat/integration/payment-intents", {
      method: "POST",
      body: {
        intentRef: "intent-immediate-1", mode: "NADI_PAY", amountPaise: 10_000, phone, noteIds: [immediateCode],
        payerEmail: PAYER_EMAIL, merchantName: MERCHANT_NAME,
      },
    });
    assert.equal(immediate.status, 201);
    assert.equal(immediate.data.state, "PAID");
    const immediateView = await request("/api/amanat/integration/payment-intents/intent-immediate-1");
    assert.equal(immediateView.data.state, "PAID");
    assert.equal(immediateView.data.payerEmail, PAYER_EMAIL);
    assert.ok(immediateView.data.receiptRef);
    const immediatePayment = app.db.prepare("SELECT * FROM payments WHERE intent_ref = ?").get("intent-immediate-1") as Json;
    assert.equal(immediatePayment.payer_email, PAYER_EMAIL);
    assert.match(String(immediatePayment.memo), /Amanat Test Merchant/);

    state.spentCodes = [firstCode, secondCode, changeCode, integrationCode, immediateCode];
  });

  await t.test("typed signed note IDs resolve regardless of case", async () => {
    const code = issueNoteCodes(app.db, payer.id, planDenominations(10_000, "rbi-offline"))[0]!;
    const signedId = (app.db.prepare("SELECT note_id FROM note_codes WHERE code = ?").get(code) as Json).note_id as string;
    assert.match(signedId, /^[0-9a-f]{64}$/);
    const paid = await request("/api/notes/pay", {
      method: "POST",
      token: payer.token,
      key: null,
      body: {
        intentRef: "app-note-case-1",
        amountPaise: 10_000,
        noteIds: [signedId.toUpperCase()],
        idempotencyKey: "note-case-key-1",
      },
    });
    assert.equal(paid.status, 201);
    assert.equal(paid.data.state, "PAID");
  });

  await t.test("offline reconnect applies each event once and keeps failures for review", async () => {
    const code = issueNoteCodes(app.db, payer.id, planDenominations(10_000, "rbi-offline"))[0]!;
    const event = {
      id: "evt-offline-1",
      kind: "NOTE_PAYMENT",
      payload: { intentRef: "offline-intent-1", amountPaise: 10_000, noteIds: [code], idempotencyKey: "offline-key-1" },
      createdAt: Date.now(),
    };
    const sync = await request("/api/offline/sync", { method: "POST", token: payer.token, key: null, body: { events: [event] } });
    assert.equal(sync.status, 200);
    assert.equal(sync.data.results[0].state, "APPLIED");

    const replay = await request("/api/offline/sync", { method: "POST", token: payer.token, key: null, body: { events: [event] } });
    assert.equal(replay.data.results[0].state, "APPLIED");
    const settled = app.db.prepare("SELECT COUNT(*) AS c FROM note_payments WHERE intent_ref = ?").get("offline-intent-1") as Json;
    assert.equal(settled.c, 1, "an offline replay must not settle twice");
    const outbox = app.db.prepare("SELECT COUNT(*) AS c FROM offline_outbox WHERE event_id = ?").get("evt-offline-1") as Json;
    assert.equal(outbox.c, 1);

    const foreign = await request("/api/offline/sync", { method: "POST", token: outsider.token, key: null, body: { events: [event] } });
    assert.equal(foreign.data.results[0].state, "REJECTED");
    assert.match(String(foreign.data.results[0].error), /another account/);

    const invalid = await request("/api/offline/sync", {
      method: "POST",
      token: payer.token,
      key: null,
      body: { events: [{ id: "evt-bad-kind", kind: "BANK_APPROVAL", payload: {} }] },
    });
    assert.equal(invalid.data.results[0].state, "REJECTED");
    state.offlineCode = code;
  });

  await t.test("admin sees masked checkout records but cannot approve or read secrets", async () => {
    const admin = await request("/api/admin/login", {
      method: "POST",
      body: { username: "admin", password: "nadi-admin" },
      key: null,
    });
    assert.equal(admin.status, 200);
    const adminToken = String(admin.data.token);
    assert.equal((await request("/api/admin/payment-intents", { token: payer.token, key: null })).status, 403);

    const intents = await request("/api/admin/payment-intents", { token: adminToken, key: null });
    assert.equal(intents.status, 200);
    assert.ok(Array.isArray(intents.data.intents));
    assert.ok(Array.isArray(intents.data.audit));
    assert.ok((intents.data.intents as Json[]).some((i) => i.intentRef === "intent-bank-1" && i.state === "PAID" && i.payerEmail === PAYER_EMAIL));
    assert.ok((intents.data.intents as Json[]).some((i) => i.intentRef === "intent-immediate-1" && i.state === "PAID"));
    assert.ok((intents.data.intents as Json[]).every((i) => !String(i.payerEmail ?? "").includes("not-an-email")));
    assert.ok((intents.data.intents as Json[]).every((i) => !String(i.phoneMasked ?? "").includes(phone)));

    const payments = await request("/api/admin/note-payments", { token: adminToken, key: null });
    assert.equal(payments.status, 200);
    assert.ok((payments.data.payments as Json[]).some((p) => p.intentRef === "app-note-1" && p.state === "PAID"));
    assert.ok((payments.data.payments as Json[]).every((p) => String(p.idempotencyKeyMasked).includes("…")));

    const outbox = await request("/api/admin/offline-outbox", { token: adminToken, key: null });
    assert.equal(outbox.status, 200);
    assert.ok((outbox.data.events as Json[]).some((e) => e.eventId === "evt-offline-1" && e.state === "APPLIED"));
    assert.ok((outbox.data.events as Json[]).some((e) => e.eventId === "evt-bad-kind" && e.state === "FAILED"));

    const pins = await request("/api/admin/pin-status", { token: adminToken, key: null });
    assert.equal(pins.status, 200);
    const pin = (pins.data.pins as Json[]).find((p) => p.userId === payer.id);
    assert.ok(pin);
    assert.equal(pin!.spinSet, true);
    assert.equal(pin!.bankingPinSet, true);
    assert.ok(!String(pin!.phoneMasked).includes(phone));

    const blob = JSON.stringify({ intents: intents.data, payments: payments.data, outbox: outbox.data, pins: pins.data });
    for (const secret of [SPIN, BANKING_PIN, phone, ...(state.spentCodes as string[]), String(state.offlineCode)]) {
      assert.ok(!blob.includes(secret), `admin output leaked ${secret.slice(0, 2)}…`);
    }
    for (const field of ["spin_hash", "spin_salt", "banking_hash", "banking_salt"]) {
      assert.ok(!blob.includes(field));
    }

    const adminApprove = await request(`/api/admin/payment-intents/${state.approvalRef}/approve`, {
      method: "POST",
      token: adminToken,
      key: null,
      body: { bankingPin: BANKING_PIN },
    });
    assert.equal(adminApprove.status, 404, "admin must be view-only for payment approvals");
    const adminNoteApprove = await request("/api/admin/note-payments/app-note-1/approve", {
      method: "POST",
      token: adminToken,
      key: null,
      body: {},
    });
    assert.equal(adminNoteApprove.status, 404);
  });
});
