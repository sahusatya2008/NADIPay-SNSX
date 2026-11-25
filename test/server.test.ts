import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNadiApp } from "../src/server/index.ts";
import { generateKeyPair, signValue } from "../src/core/crypto.ts";
import { createPayment, createWallet } from "../src/wallet/wallet.ts";
import type { Certificate, Payment, Receipt } from "../src/core/types.ts";

type Json = Record<string, any>;

async function boot() {
  const dir = mkdtempSync(join(tmpdir(), "nadi-server-test-"));
  const app = createNadiApp({ dbPath: join(dir, "test.db") });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;

  async function request(
    path: string,
    options: { method?: string; body?: unknown; token?: string } = {},
  ): Promise<{ status: number; data: Json; text: string; headers: Headers }> {
    const headers: Record<string, string> = {};
    if (options.token) headers.authorization = `Bearer ${options.token}`;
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
      data = {};
    }
    return { status: res.status, data, text, headers: res.headers };
  }

  async function login(phone: string, name?: string) {
    const otp = await request("/api/auth/otp", { method: "POST", body: { phone } });
    assert.equal(otp.status, 200);
    return request("/api/auth/verify", {
      method: "POST",
      body: { phone, code: "123456", ...(name ? { name } : {}) },
    });
  }

  return { app, dir, base, request, login };
}

test("Nadi Pay server: auth, wallet, settlement, double-spend and admin console", async (t) => {
  const { app, dir, request, login } = await boot();
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const customerPhone = `98${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
  const merchantPhone = `97${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
  const outsiderPhone = `96${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
  const payerKeys = generateKeyPair("browser-device");
  const payerWallet = createWallet(payerKeys, "rbi-offline");
  const terminalKeys = generateKeyPair("terminal-one");
  const terminalTwoKeys = generateKeyPair("terminal-two");
  const rotatedKeys = generateKeyPair("rotated-device");

  const state: Json = {};

  const paymentFor = (note: Json, payeeKeyId: string, memo: string, ts = Date.now()): Payment =>
    createPayment(payerWallet, note.cert as Certificate, payeeKeyId, memo, ts);

  const receiptFor = (payment: Payment, terminalSecretKey: string, acceptedAt = Date.now()): Receipt => {
    const body = { v: 1 as const, kind: "nadi-receipt" as const, payment, acceptedAt };
    return { ...body, payeeSig: signValue(body, terminalSecretKey), hops: 0, meshConfidence: 0.95 };
  };

  await t.test("health, metadata and static surfaces are live", async () => {
    const health = await request("/health");
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.service, "nadi-pay");

    const meta = await request("/api/meta");
    assert.equal(meta.status, 200);
    assert.equal(meta.data.environment, "RBI_SANDBOX");
    assert.equal(meta.data.limits.perTxnPaise, 50_000);
    assert.match(meta.data.issuer.publicKey, /^[A-Za-z0-9+/=]+$/);

    for (const [path, marker] of [
      ["/", "/js/admin.js"],
      ["/admin", "/js/admin.js"],
      ["/css/admin.css", "--teal"],
      ["/js/admin.js", "nadi.admin.token"],
      ["/manifest.webmanifest", "Nadi"],
      ["/assets/logo.svg", "<svg"],
    ] as const) {
      const res = await request(path);
      assert.equal(res.status, 200, path);
      assert.match(res.text, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), path);
    }

    assert.equal((await request("/app")).status, 410);
    assert.equal((await request("/js/app.js")).status, 404);
    assert.equal((await request("/css/app.css")).status, 404);
    assert.equal((await request("/js/nadi-web.js")).status, 404);

    const traversal = await request("/../package.json");
    assert.equal(traversal.status, 404);
  });

  await t.test("OTP auth rejects bad input and creates a named account", async () => {
    assert.equal((await request("/api/auth/otp", { method: "POST", body: { phone: "123" } })).status, 400);
    assert.equal((await request("/api/auth/verify", { method: "POST", body: { phone: customerPhone, code: "000000" } })).status, 400);

    const newUser = await login(customerPhone);
    assert.equal(newUser.status, 200);
    assert.equal(newUser.data.newUser, true);
    assert.equal(newUser.data.requiresName, true);

    const created = await login(customerPhone, "Test Customer");
    assert.equal(created.status, 200);
    assert.ok(created.data.token);
    assert.equal(created.data.user.name, "Test Customer");
    state.customerToken = created.data.token;
    state.customerId = created.data.user.id;

    assert.equal((await request("/api/me")).status, 401);
    const me = await request("/api/me", { token: state.customerToken });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.id, state.customerId);

    const forbidden = await request("/api/admin/overview", { token: state.customerToken });
    assert.equal(forbidden.status, 403);
  });

  await t.test("new users start fresh; top-up requires a same-phone bank link", async () => {
    const device = await request("/api/device/register", {
      method: "POST",
      token: state.customerToken,
      body: { publicKey: payerKeys.publicKey },
    });
    assert.equal(device.status, 200);
    assert.equal(device.data.keyId, payerKeys.keyId);

    const bootRes = await request("/api/demo/bootstrap", {
      method: "POST",
      token: state.customerToken,
      body: { publicKey: payerKeys.publicKey },
    });
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.data.seededFloat, 0);
    assert.equal(bootRes.data.user.kycStatus, "pending");
    assert.equal(bootRes.data.user.consentVersion, null);

    const freshWallet = await request("/api/wallet", { token: state.customerToken });
    assert.equal(freshWallet.status, 200);
    assert.equal(freshWallet.data.floatPaise, 0);
    assert.equal(freshWallet.data.notes.length, 0);

    await request("/api/profile/consent", {
      method: "POST",
      token: state.customerToken,
      body: { version: "nadi-offline-terms-v1.2" },
    });
    await request("/api/profile/kyc", {
      method: "POST",
      token: state.customerToken,
      body: { pan: "ABCDE1234F", aadhaar: "123456789012" },
    });

    const unlinked = await request("/api/wallet/topup", {
      method: "POST",
      token: state.customerToken,
      body: { amountPaise: 200_000, pin: "1234" },
    });
    assert.equal(unlinked.status, 400);
    assert.match(unlinked.data.error, /link/i);

    const account = await request("/api/bank/accounts", {
      method: "POST",
      token: state.customerToken,
      body: { role: "customer", holderName: "Test Customer", openingPaise: 300_000 },
    });
    assert.equal(account.status, 200);
    state.customerBankAccountId = account.data.account.id;
    assert.equal(
      (await request("/api/me", { token: state.customerToken })).data.user.bankAccount,
      account.data.account.accountNumber,
      "the user profile must reflect the exact account number stored in the bank ledger",
    );

    const linkStateBefore = await request("/api/bank/link-state", { token: state.customerToken });
    assert.equal(linkStateBefore.data.linked, false);
    assert.equal(linkStateBefore.data.canRequest, true);

    const linked = await request("/api/bank/link", {
      method: "POST",
      token: state.customerToken,
      body: { accountId: state.customerBankAccountId, nadiUserId: state.customerId },
    });
    assert.equal(linked.status, 200);
    state.bankLinkId = linked.data.link.id;

    const loaded = await request("/api/wallet/topup", {
      method: "POST",
      token: state.customerToken,
      body: { amountPaise: 200_000, pin: "1234" },
    });
    assert.equal(loaded.status, 200);

    const wallet = await request("/api/wallet", { token: state.customerToken });
    assert.equal(wallet.status, 200);
    assert.equal(wallet.data.floatPaise, 200_000);
    assert.equal(wallet.data.notes.length, 10);
    assert.equal(wallet.data.limits.perTxnPaise, 50_000);
    state.notes = wallet.data.notes;
    state.initialFloat = wallet.data.floatPaise;
    state.initialBankBalance = wallet.data.bankBalancePaise;

    const overCap = await request("/api/wallet/topup", {
      method: "POST",
      token: state.customerToken,
      body: { amountPaise: 10_000, pin: "1234" },
    });
    assert.equal(overCap.status, 400);
    assert.match(overCap.data.error, /exceed/i);

    const badPin = await request("/api/wallet/topup", {
      method: "POST",
      token: state.customerToken,
      body: { amountPaise: 10_000, pin: "9999" },
    });
    assert.equal(badPin.status, 400);
    assert.match(badPin.data.error, /PIN/i);

    const badStep = await request("/api/wallet/topup", {
      method: "POST",
      token: state.customerToken,
      body: { amountPaise: 15_000, pin: "1234" },
    });
    assert.equal(badStep.status, 400);
    assert.match(badStep.data.error, /multiples/i);
  });

  await t.test("a merchant can register a till and receive a settled offline receipt", async () => {
    const created = await login(merchantPhone, "Test Merchant");
    assert.equal(created.status, 200);
    state.merchantToken = created.data.token;
    state.merchantId = created.data.user.id;

    const role = await request("/api/profile/role", {
      method: "POST",
      token: state.merchantToken,
      body: { role: "merchant", businessName: "Test Kirana", category: "Grocery", city: "Jaipur" },
    });
    assert.equal(role.status, 200);
    assert.equal(role.data.user.role, "merchant");

    const terminal = await request("/api/merchant/terminals", {
      method: "POST",
      token: state.merchantToken,
      body: { name: "Test Till", publicKey: terminalKeys.publicKey },
    });
    assert.equal(terminal.status, 200);
    assert.equal(terminal.data.keyId, terminalKeys.keyId);
    state.terminalId = terminal.data.id;
    state.terminalKeyId = terminal.data.keyId;

    const before = await request("/api/me", { token: state.merchantToken });
    state.merchantBankBefore = before.data.user.bankBalance;

    const note = state.notes.find((n: Json) => n.value === 50_000);
    assert.ok(note, "expected a Rs 500 note");
    state.spentNote = note;
    const payment = paymentFor(note, state.terminalKeyId, "Integration chai");
    state.firstPayment = payment;
    const receipt = receiptFor(payment, terminalKeys.privateKey);
    state.firstReceipt = receipt;

    const sync = await request("/api/sync/receipts", {
      method: "POST",
      token: state.customerToken,
      body: { receipts: [receipt] },
    });
    assert.equal(sync.status, 200);
    assert.equal(sync.data.submitted, 1);
    assert.equal(sync.data.accepted, 1);
    assert.equal(sync.data.duplicates, 0);
    assert.equal(sync.data.flagged, 0);
    assert.equal(sync.data.settledPaise, 50_000);
    assert.equal(sync.data.acceptedIds[0], payment.id);
    assert.equal(sync.data.refs.length, 1);
    state.settlementRef = sync.data.refs[0];

    const again = await request("/api/sync/receipts", {
      method: "POST",
      token: state.customerToken,
      body: { receipts: [receipt] },
    });
    assert.equal(again.data.accepted, 0);
    assert.equal(again.data.duplicates, 1);
    assert.equal(again.data.settledPaise, 0);
    assert.equal(again.data.duplicateIds[0], payment.id);

    const after = await request("/api/me", { token: state.merchantToken });
    assert.equal(after.data.user.bankBalance, state.merchantBankBefore + 50_000);

    const summary = await request("/api/merchant/summary", { token: state.merchantToken });
    assert.equal(summary.status, 200);
    assert.equal(summary.data.settled.paise, 50_000);
    assert.equal(summary.data.settled.count, 1);
    assert.ok(summary.data.recent.some((p: Json) => p.id === payment.id && p.status === "settled"));

    const transactions = await request("/api/transactions", { token: state.customerToken });
    assert.ok(transactions.data.payments.some((p: Json) => p.id === payment.id && p.offline === true));
  });

  await t.test("a receipt cannot be submitted by an unrelated account", async () => {
    const outsider = await login(outsiderPhone, "Outsider");
    assert.equal(outsider.status, 200);
    state.outsiderToken = outsider.data.token;
    state.outsiderId = outsider.data.user.id;

    const note = state.notes.find((n: Json) => n.value === 20_000 && n.id !== state.spentNote.id);
    assert.ok(note);
    state.unauthorizedNote = note;
    const payment = paymentFor(note, state.terminalKeyId, "Not yours");
    const receipt = receiptFor(payment, terminalKeys.privateKey);
    state.unauthorizedPayment = payment;
    state.unauthorizedReceipt = receipt;

    const blocked = await request("/api/sync/receipts", {
      method: "POST",
      token: state.outsiderToken,
      body: { receipts: [receipt] },
    });
    assert.equal(blocked.status, 200);
    assert.equal(blocked.data.accepted, 0);
    assert.equal(blocked.data.flagged, 0);
    assert.match(blocked.data.errors.join(" "), /does not belong/i);

    // The legitimate payer can still submit the same receipt afterwards.
    const accepted = await request("/api/sync/receipts", {
      method: "POST",
      token: state.customerToken,
      body: { receipts: [receipt] },
    });
    assert.equal(accepted.data.accepted, 1);
    assert.equal(accepted.data.settledPaise, 20_000);
  });

  await t.test("a replayed note is flagged as a double spend", async () => {
    const terminalTwo = await request("/api/merchant/terminals", {
      method: "POST",
      token: state.merchantToken,
      body: { name: "Second Till", publicKey: terminalTwoKeys.publicKey },
    });
    assert.equal(terminalTwo.status, 200);
    state.terminalTwoKeyId = terminalTwo.data.keyId;

    const duplicate = paymentFor(state.spentNote, state.terminalTwoKeyId, "Replay attempt", Date.now() + 1_000);
    const receipt = receiptFor(duplicate, terminalTwoKeys.privateKey);
    state.duplicatePayment = duplicate;

    const replay = await request("/api/sync/receipts", {
      method: "POST",
      token: state.customerToken,
      body: { receipts: [receipt] },
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.accepted, 0);
    assert.equal(replay.data.flagged, 1);
    assert.equal(replay.data.flaggedIds[0], duplicate.id);
    assert.match(replay.data.errors.join(" "), /double spend/i);

    const stillOne = await request("/api/merchant/summary", { token: state.merchantToken });
    assert.equal(stillOne.data.settled.paise, 70_000);
  });

  await t.test("tampered and malformed receipts are rejected and recorded", async () => {
    const note = state.notes.find((n: Json) => n.value === 20_000 && n.id !== state.spentNote.id && n.id !== state.unauthorizedNote.id);
    assert.ok(note);
    const payment = paymentFor(note, state.terminalKeyId, "Tampered signature");
    payment.payerSig = "AAAA";
    const receipt = receiptFor(payment, terminalKeys.privateKey);

    const tampered = await request("/api/sync/receipts", {
      method: "POST",
      token: state.customerToken,
      body: { receipts: [receipt] },
    });
    assert.equal(tampered.data.accepted, 0);
    assert.match(tampered.data.errors.join(" "), /payer signature invalid/i);

    const malformed = await request("/api/sync/receipts", {
      method: "POST",
      token: state.customerToken,
      body: { receipts: [{ kind: "nadi-receipt" }] },
    });
    assert.equal(malformed.data.accepted, 0);
    assert.match(malformed.data.errors.join(" "), /no payment/i);

    const missing = await request("/api/sync/receipts", {
      method: "POST",
      token: state.customerToken,
      body: {},
    });
    assert.equal(missing.status, 400);
  });

  await t.test("device rotation orphans old notes and refunds the customer", async () => {
    const before = await request("/api/wallet", { token: state.customerToken });
    const remaining = before.data.floatPaise;
    assert.ok(remaining > 0);

    const rotated = await request("/api/device/register", {
      method: "POST",
      token: state.customerToken,
      body: { publicKey: rotatedKeys.publicKey },
    });
    assert.equal(rotated.status, 200);
    assert.equal(rotated.data.keyId, rotatedKeys.keyId);

    const after = await request("/api/wallet", { token: state.customerToken });
    assert.equal(after.data.notes.length, 0);
    assert.equal(after.data.floatPaise, 0);
    assert.equal(after.data.bankBalancePaise, before.data.bankBalancePaise + remaining);

    const loaded = await request("/api/wallet/topup", {
      method: "POST",
      token: state.customerToken,
      body: { amountPaise: 100_000, pin: "1234" },
    });
    assert.equal(loaded.status, 200);
    assert.equal(loaded.data.wallet.floatPaise, 100_000);
    assert.ok(loaded.data.wallet.notes.every((n: Json) => n.cert.payer === rotatedKeys.keyId));
  });

  await t.test("admin console exposes users, payments, flags, disputes, settlements, audit and CSV", async () => {
    const admin = await request("/api/admin/login", {
      method: "POST",
      body: { username: "admin", password: "nadi-admin" },
    });
    assert.equal(admin.status, 200);
    state.adminToken = admin.data.token;

    const badLogin = await request("/api/admin/login", {
      method: "POST",
      body: { username: "admin", password: "wrong" },
    });
    assert.equal(badLogin.status, 401);

    const overview = await request("/api/admin/overview", { token: state.adminToken });
    assert.equal(overview.status, 200);
    assert.ok(overview.data.kpis.users >= 10);
    assert.ok(overview.data.kpis.gmvCount > 0);
    assert.ok(overview.data.days.length === 14);
    assert.ok(overview.data.recent.length > 0);
    assert.ok(overview.data.recentFlags.some((f: Json) => f.code === "DOUBLE_SPEND" || f.code === "INVALID_SIGNATURE"));

    const users = await request(`/api/admin/users?query=${encodeURIComponent(customerPhone)}`, { token: state.adminToken });
    assert.equal(users.status, 200);
    assert.equal(users.data.total, 1);
    assert.equal(users.data.users[0].id, state.customerId);

    const detail = await request(`/api/admin/users/${state.customerId}`, { token: state.adminToken });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.user.id, state.customerId);
    assert.ok(Array.isArray(detail.data.notes));
    assert.ok(detail.data.paymentsAsPayer.some((p: Json) => p.id === state.firstPayment.id));

    const tx = await request("/api/admin/transactions?status=settled&offline=1&limit=20", { token: state.adminToken });
    assert.equal(tx.status, 200);
    assert.ok(tx.data.payments.length > 0);
    assert.ok(tx.data.payments.every((p: Json) => p.status === "settled" && p.offline === true));

    const flaggedTx = await request("/api/admin/transactions?status=flagged&limit=20", { token: state.adminToken });
    assert.ok(flaggedTx.data.payments.some((p: Json) => p.id === state.duplicatePayment.id));

    const openFlags = await request("/api/admin/flags?resolved=0", { token: state.adminToken });
    assert.equal(openFlags.status, 200);
    const doubleFlag = openFlags.data.flags.find((f: Json) => f.code === "DOUBLE_SPEND" && f.paymentId === state.duplicatePayment.id);
    assert.ok(doubleFlag);
    assert.equal(doubleFlag.paymentStatus, "flagged");

    const resolved = await request(`/api/admin/flags/${doubleFlag.id}/resolve`, {
      method: "POST",
      token: state.adminToken,
      body: { resolution: "Confirmed replay; note remains blocked." },
    });
    assert.equal(resolved.status, 200);

    const resolvedFlags = await request("/api/admin/flags?resolved=1", { token: state.adminToken });
    assert.ok(resolvedFlags.data.flags.some((f: Json) => f.id === doubleFlag.id && f.resolved === true));

    const dispute = await request("/api/wallet/disputes", {
      method: "POST",
      token: state.customerToken,
      body: { paymentId: state.firstPayment.id, reason: "Test dispute for the operations console" },
    });
    assert.equal(dispute.status, 200);
    state.disputeId = dispute.data.disputeId;

    const disputes = await request("/api/admin/disputes", { token: state.adminToken });
    assert.ok(disputes.data.disputes.some((d: Json) => d.id === state.disputeId && d.status === "open"));

    const disputeResolved = await request(`/api/admin/disputes/${state.disputeId}/resolve`, {
      method: "POST",
      token: state.adminToken,
      body: { resolution: "Reviewed and closed in test." },
    });
    assert.equal(disputeResolved.status, 200);

    const disputesAfter = await request("/api/admin/disputes", { token: state.adminToken });
    assert.ok(disputesAfter.data.disputes.some((d: Json) => d.id === state.disputeId && d.status === "resolved"));

    const settlements = await request("/api/admin/settlements", { token: state.adminToken });
    assert.ok(settlements.data.settlements.some((s: Json) => s.ref === state.settlementRef && s.amount === 50_000));

    const audit = await request("/api/admin/audit", { token: state.adminToken });
    assert.ok(audit.data.audit.some((a: Json) => a.action === "FLAG_RESOLVED"));
    assert.ok(audit.data.audit.some((a: Json) => a.action === "DISPUTE_RESOLVED"));
    assert.ok(audit.data.audit.some((a: Json) => a.action === "RECEIPT_SETTLED"));

    const config = await request("/api/admin/config", { token: state.adminToken });
    assert.ok(config.data.config.some((c: Json) => c.key === "terms_version"));

    const setConfig = await request("/api/admin/config", {
      method: "POST",
      token: state.adminToken,
      body: { key: "launch_mode", value: "RBI_SANDBOX_TEST" },
    });
    assert.equal(setConfig.status, 200);
    const configAfter = await request("/api/admin/config", { token: state.adminToken });
    assert.ok(configAfter.data.config.some((c: Json) => c.key === "launch_mode" && c.value === "RBI_SANDBOX_TEST"));

    const protectedConfig = await request("/api/admin/config", {
      method: "POST",
      token: state.adminToken,
      body: { key: "issuer_keys", value: "{}" },
    });
    assert.equal(protectedConfig.status, 400);

    const csv = await request("/api/admin/export/transactions", { token: state.adminToken });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
    assert.match(csv.text.split("\n")[0]!, /payment_id,payer,merchant,amount_paise/);
    assert.ok(csv.text.includes(state.firstPayment.id));

    const usersCsv = await request("/api/admin/export/users", { token: state.adminToken });
    assert.equal(usersCsv.status, 200);
    assert.match(usersCsv.text.split("\n")[0]!, /user_id,name,phone,role/);

    const flagsCsv = await request("/api/admin/export/flags", { token: state.adminToken });
    assert.equal(flagsCsv.status, 200);
    assert.match(flagsCsv.text.split("\n")[0]!, /flag_id,payment_id,code/);

    const badExport = await request("/api/admin/export/nope", { token: state.adminToken });
    assert.equal(badExport.status, 400);
  });

  await t.test("SNSX bank links, approvals and admin-managed virtual credits", async () => {
    assert.equal((await request("/api/bank/accounts")).status, 401);

    // Reuse the customer's original linked account and add a second one; creating
    // an account must not silently steal the linked bank details in Nadi Pay.
    const secondAccount = await request("/api/bank/accounts", {
      method: "POST",
      token: state.customerToken,
      body: { role: "customer", holderName: "Test Customer", openingPaise: 50_000 },
    });
    assert.equal(secondAccount.status, 200);
    assert.equal(secondAccount.data.account.balancePaise, 50_000);
    assert.match(secondAccount.data.account.upiId, /@snsx$/);
    state.secondCustomerAccountId = secondAccount.data.account.id;

    const merchantAccount = await request("/api/bank/accounts", {
      method: "POST",
      token: state.merchantToken,
      body: { role: "merchant", holderName: "Test Kirana", openingPaise: 10_000 },
    });
    assert.equal(merchantAccount.status, 200);
    state.merchantBankAccountId = merchantAccount.data.account.id;

    const listed = await request("/api/bank/accounts", { token: state.customerToken });
    assert.equal(listed.status, 200);
    assert.equal(listed.data.accounts.length, 2);

    const detail = await request(`/api/bank/accounts/${state.customerBankAccountId}`, { token: state.customerToken });
    assert.equal(detail.status, 200);
    assert.ok(detail.data.transactions.some((x: Json) => x.kind === "OPENING" && x.amountPaise === 300_000));

    const linkedState = await request("/api/bank/link-state", { token: state.customerToken });
    assert.equal(linkedState.status, 200);
    assert.equal(linkedState.data.linked, true);
    assert.equal(linkedState.data.bank.accountNumber, detail.data.account.accountNumber);
    assert.equal(linkedState.data.samePhoneAccounts.length, 2);

    const crossPhone = await request("/api/bank/link", {
      method: "POST",
      token: state.customerToken,
      body: { accountId: state.customerBankAccountId, nadiUserId: state.outsiderId },
    });
    assert.equal(crossPhone.status, 400);
    assert.match(crossPhone.data.error, /same mobile/i);

    // Unlinking clears the Nadi Pay bank details and blocks new offline float.
    const unlinked = await request("/api/bank/unlink", {
      method: "POST",
      token: state.customerToken,
      body: { accountId: state.customerBankAccountId },
    });
    assert.equal(unlinked.status, 200);
    assert.equal(unlinked.data.linkState.linked, false);
    const afterUnlink = await request(`/api/bank/accounts/${state.customerBankAccountId}`, { token: state.customerToken });
    assert.equal(afterUnlink.data.link, null);
    const clearedUser = await request("/api/me", { token: state.customerToken });
    assert.equal(clearedUser.data.user.bankName, null);
    assert.equal(clearedUser.data.user.bankBalance, 0);
    const blockedTopup = await request("/api/wallet/topup", {
      method: "POST",
      token: state.customerToken,
      body: { amountPaise: 10_000, pin: "1234" },
    });
    assert.equal(blockedTopup.status, 400);
    assert.match(blockedTopup.data.error, /link/i);

    // A Nadi Pay request must be approved inside SNSX Bank; rejecting keeps the
    // apps unlinked, while accepting restores all bank-dependent behaviour.
    const firstRequest = await request("/api/bank/link-request", {
      method: "POST",
      token: state.customerToken,
      body: { accountId: state.customerBankAccountId },
    });
    assert.equal(firstRequest.status, 200);
    assert.equal(firstRequest.data.created, true);
    const pendingState = await request("/api/bank/link-state", { token: state.customerToken });
    assert.equal(pendingState.data.linked, false);
    assert.equal(pendingState.data.pendingRequest.id, firstRequest.data.request.id);
    assert.equal(pendingState.data.canRequest, false);
    const pendingQueue = await request("/api/bank/link-requests", { token: state.customerToken });
    assert.ok(pendingQueue.data.requests.some((r: Json) => r.id === firstRequest.data.request.id && r.status === "pending"));

    const rejected = await request(`/api/bank/link-requests/${firstRequest.data.request.id}/reject`, {
      method: "POST",
      token: state.customerToken,
      body: { reason: "Declined in test" },
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.data.status, "rejected");
    assert.equal((await request("/api/bank/link-state", { token: state.customerToken })).data.linked, false);

    const secondRequest = await request("/api/bank/link-request", {
      method: "POST",
      token: state.customerToken,
      body: { accountId: state.customerBankAccountId },
    });
    assert.equal(secondRequest.status, 200);
    assert.equal(secondRequest.data.created, true);
    const accepted = await request(`/api/bank/link-requests/${secondRequest.data.request.id}/accept`, {
      method: "POST",
      token: state.customerToken,
      body: {},
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.status, "accepted");
    assert.equal(accepted.data.link.status, "active");
    state.bankLinkId = accepted.data.link.id;

    const restored = await request("/api/bank/link-state", { token: state.customerToken });
    assert.equal(restored.data.linked, true);
    assert.equal(restored.data.bank.accountNumber, detail.data.account.accountNumber);
    const restoredUser = await request("/api/me", { token: state.customerToken });
    assert.equal(restoredUser.data.user.bankAccount, detail.data.account.accountNumber);

    // Device rotation returns float to the user ledger, not the linked bank
    // account, so an approved sandbox credit funds the linked account again.
    const initialCredit = await request("/api/bank/money-requests", {
      method: "POST",
      token: state.customerToken,
      body: { accountId: state.customerBankAccountId, amountPaise: 100_000, reason: "Restore linked sandbox balance" },
    });
    assert.equal(initialCredit.status, 200);
    const initialApproval = await request(`/api/admin/money-requests/${initialCredit.data.request.id}/approve`, {
      method: "POST",
      token: state.adminToken,
      body: { note: "Funded for relink test" },
    });
    assert.equal(initialApproval.status, 200);
    assert.equal(initialApproval.data.account.balancePaise, 100_000);

    // Top-up debits the specifically linked SNSX virtual ledger account.
    const topup = await request("/api/wallet/topup", {
      method: "POST",
      token: state.customerToken,
      body: { amountPaise: 10_000, pin: "1234" },
    });
    assert.equal(topup.status, 200, topup.data.error);
    const wallet = await request("/api/wallet", { token: state.customerToken });
    const note = wallet.data.notes.find(
      (n: Json) => n.value === 10_000 && n.cert.payer === rotatedKeys.keyId && n.id !== state.spentNote.id && n.id !== state.unauthorizedNote.id,
    );
    assert.ok(note, "expected a fresh Rs 100 note after relinking");

    const rotatedWallet = createWallet(rotatedKeys, "rbi-offline");
    const payment = createPayment(rotatedWallet, note.cert as Certificate, state.terminalKeyId, "Bank ledger settlement", Date.now() + 2_000);
    const receipt = receiptFor(payment, terminalKeys.privateKey);
    const settled = await request("/api/sync/receipts", {
      method: "POST",
      token: state.customerToken,
      body: { receipts: [receipt] },
    });
    assert.equal(settled.data.accepted, 1);
    assert.equal(settled.data.settledPaise, 10_000);

    const customerLedger = await request(`/api/bank/transactions?accountId=${state.customerBankAccountId}`, { token: state.customerToken });
    assert.ok(customerLedger.data.transactions.some((x: Json) => x.kind === "DEBIT" && x.amountPaise === 10_000));

    const merchantDetail = await request(`/api/bank/accounts/${state.merchantBankAccountId}`, { token: state.merchantToken });
    assert.equal(merchantDetail.data.account.balancePaise, 20_000);
    assert.ok(merchantDetail.data.transactions.some((x: Json) => x.kind === "CREDIT" && x.amountPaise === 10_000));

    // Customer add-money requests never move value until an admin approves them.
    const balanceBefore = (await request(`/api/bank/accounts/${state.customerBankAccountId}`, { token: state.customerToken })).data.account.balancePaise;
    const moneyRequest = await request("/api/bank/money-requests", {
      method: "POST",
      token: state.customerToken,
      body: { accountId: state.customerBankAccountId, amountPaise: 100_000, reason: "Sandbox credit request" },
    });
    assert.equal(moneyRequest.status, 200);
    assert.equal(moneyRequest.data.request.status, "pending");
    const adminPending = await request("/api/admin/money-requests", { token: state.adminToken });
    assert.ok(adminPending.data.requests.some((r: Json) => r.id === moneyRequest.data.request.id && r.amountPaise === 100_000));

    const moneyRejected = await request(`/api/admin/money-requests/${moneyRequest.data.request.id}/reject`, {
      method: "POST",
      token: state.adminToken,
      body: { note: "Insufficient sandbox evidence" },
    });
    assert.equal(moneyRejected.status, 200);
    assert.equal(moneyRejected.data.request.status, "rejected");
    assert.equal((await request(`/api/bank/accounts/${state.customerBankAccountId}`, { token: state.customerToken })).data.account.balancePaise, balanceBefore);

    const approvedRequest = await request("/api/bank/money-requests", {
      method: "POST",
      token: state.customerToken,
      body: { accountId: state.customerBankAccountId, amountPaise: 100_000, reason: "Approved sandbox credit" },
    });
    assert.equal(approvedRequest.status, 200);
    const moneyApproved = await request(`/api/admin/money-requests/${approvedRequest.data.request.id}/approve`, {
      method: "POST",
      token: state.adminToken,
      body: { note: "Reviewed in test" },
    });
    assert.equal(moneyApproved.status, 200);
    assert.equal(moneyApproved.data.request.status, "approved");
    assert.equal(moneyApproved.data.account.balancePaise, balanceBefore + 100_000);
    const creditedLedger = await request(`/api/bank/transactions?accountId=${state.customerBankAccountId}`, { token: state.customerToken });
    assert.ok(
      creditedLedger.data.transactions.some(
        (x: Json) => x.kind === "CREDIT" && x.amountPaise === 100_000 && x.reference === approvedRequest.data.request.reference,
      ),
    );

    const customerRequests = await request("/api/bank/money-requests", { token: state.customerToken });
    assert.ok(customerRequests.data.requests.some((r: Json) => r.id === moneyRequest.data.request.id && r.status === "rejected"));
    assert.ok(customerRequests.data.requests.some((r: Json) => r.id === approvedRequest.data.request.id && r.status === "approved"));

    const adminDetail = await request(`/api/admin/bank-accounts/${state.customerBankAccountId}`, { token: state.adminToken });
    assert.equal(adminDetail.status, 200);
    assert.equal(adminDetail.data.holder.phone, customerPhone);
    assert.ok(adminDetail.data.moneyRequests.length >= 3);
    assert.ok(adminDetail.data.links.some((l: Json) => l.id === state.bankLinkId && l.status === "active"));
    assert.ok(adminDetail.data.audit.some((a: Json) => a.action === "BANK_MONEY_REQUEST_APPROVED"));

    const adminLinkRequests = await request("/api/admin/bank-link-requests", { token: state.adminToken });
    assert.ok(adminLinkRequests.data.requests.length >= 2);
    assert.ok(adminLinkRequests.data.requests.some((r: Json) => r.id === secondRequest.data.request.id && r.status === "accepted"));
  });

  await t.test("admin console controls notes, alerts, terminals and SNSX bank records", async () => {
    const overview = await request("/api/admin/overview", { token: state.adminToken });
    assert.ok(Number.isFinite(overview.data.kpis.activeNotes));
    assert.ok(Number.isFinite(overview.data.kpis.openAlerts));
    assert.ok(overview.data.kpis.bankAccounts >= 3);
    assert.ok(overview.data.kpis.activeLinks >= 1);
    assert.ok(Number.isFinite(overview.data.kpis.pendingMoneyRequests));
    assert.ok(Number.isFinite(overview.data.kpis.pendingLinkRequests));

    const notes = await request(`/api/admin/notes?query=${encodeURIComponent(state.spentNote.id)}`, { token: state.adminToken });
    assert.equal(notes.status, 200);
    assert.equal(notes.data.total, 1);
    assert.equal(notes.data.notes[0].status, "spent");

    const noteDetail = await request(`/api/admin/notes/${state.spentNote.id}`, { token: state.adminToken });
    assert.equal(noteDetail.status, 200);
    assert.ok(noteDetail.data.note.cert);
    assert.ok(noteDetail.data.events.some((e: Json) => e.event === "SPENT"));
    assert.ok(noteDetail.data.events.some((e: Json) => e.event === "SETTLED"));

    const blocked = await request(`/api/admin/notes/${state.spentNote.id}/status`, {
      method: "POST",
      token: state.adminToken,
      body: { status: "blocked", reason: "Operations review" },
    });
    assert.equal(blocked.data.status, "blocked");
    const released = await request(`/api/admin/notes/${state.spentNote.id}/status`, {
      method: "POST",
      token: state.adminToken,
      body: { status: "released", reason: "Review complete" },
    });
    assert.equal(released.data.status, "available");

    const freshDispute = await request("/api/wallet/disputes", {
      method: "POST",
      token: state.customerToken,
      body: { paymentId: state.firstPayment.id, reason: "Operations console alert check" },
    });
    assert.equal(freshDispute.status, 200);

    const alerts = await request("/api/admin/alerts", { token: state.adminToken });
    assert.equal(alerts.status, 200);
    assert.ok(alerts.data.alerts.length > 0);
    const alert = alerts.data.alerts.find((a: Json) => a.paymentId === state.firstPayment.id) ?? alerts.data.alerts[0];
    const alertState = await request(`/api/admin/alerts/${alert.id}`, {
      method: "POST",
      token: state.adminToken,
      body: { state: "dismissed" },
    });
    assert.equal(alertState.status, 200);
    const alertsAfter = await request("/api/admin/alerts", { token: state.adminToken });
    assert.ok(alertsAfter.data.alerts.some((a: Json) => a.id === alert.id && a.dismissed === true));

    const terminals = await request("/api/admin/terminals", { token: state.adminToken });
    assert.ok(terminals.data.terminals.some((t: Json) => t.id === state.terminalId));
    const suspended = await request(`/api/admin/terminals/${state.terminalId}/status`, {
      method: "POST",
      token: state.adminToken,
      body: { status: "suspended" },
    });
    assert.equal(suspended.status, 200);
    await request(`/api/admin/terminals/${state.terminalId}/status`, {
      method: "POST",
      token: state.adminToken,
      body: { status: "active" },
    });

    const bankAccounts = await request("/api/admin/bank-accounts", { token: state.adminToken });
    assert.ok(bankAccounts.data.accounts.some((a: Json) => a.id === state.customerBankAccountId && a.linkedNadiUserId === state.customerId));
    const frozen = await request(`/api/admin/bank-accounts/${state.customerBankAccountId}/status`, {
      method: "POST",
      token: state.adminToken,
      body: { status: "frozen" },
    });
    assert.equal(frozen.status, 200);
    await request(`/api/admin/bank-accounts/${state.customerBankAccountId}/status`, {
      method: "POST",
      token: state.adminToken,
      body: { status: "active" },
    });

    const bankLinks = await request("/api/admin/bank-links", { token: state.adminToken });
    const activeLink = bankLinks.data.links.find((l: Json) => l.id === state.bankLinkId && l.status === "active");
    assert.ok(activeLink);
    const revoked = await request(`/api/admin/bank-links/${state.bankLinkId}/revoke`, {
      method: "POST",
      token: state.adminToken,
      body: {},
    });
    assert.equal(revoked.status, 200);
    const linksAfter = await request("/api/admin/bank-links", { token: state.adminToken });
    assert.ok(linksAfter.data.links.some((l: Json) => l.id === state.bankLinkId && l.status === "revoked"));

    for (const [type, header] of [
      ["notes", /note_id,serial/],
      ["alerts", /alert_id,user/],
      ["disputes", /dispute_id,payment_id/],
      ["settlements", /settlement_id,merchant_id/],
      ["audit", /audit_id,actor/],
      ["bankaccounts", /account_id,user_id/],
      ["banklinks", /link_id,account_id/],
      ["moneyrequests", /request_id,account_number/],
      ["banklinkrequests", /request_id,account_id/],
    ] as const) {
      const csv = await request(`/api/admin/export/${type}`, { token: state.adminToken });
      assert.equal(csv.status, 200, type);
      assert.match(csv.text.split("\n")[0]!, header, type);
    }

    const audit = await request("/api/admin/audit", { token: state.adminToken });
    assert.ok(audit.data.audit.some((a: Json) => a.action === "NOTE_STATUS_CHANGED"));
    assert.ok(audit.data.audit.some((a: Json) => a.action === "BANK_ACCOUNT_CREATED"));
    assert.ok(audit.data.audit.some((a: Json) => a.action === "BANK_LINK_REVOKED"));
  });

  await t.test("logout invalidates the session", async () => {
    const out = await request("/api/auth/logout", { method: "POST", token: state.outsiderToken });
    assert.equal(out.status, 200);
    assert.equal((await request("/api/me", { token: state.outsiderToken })).status, 401);
  });
});
