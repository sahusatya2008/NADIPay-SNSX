import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNadiApp } from "../src/server/index.ts";

type Json = Record<string, any>;

const KEY = "nadi-amanat-test-key-0123456789abcdef";

async function boot() {
  const dir = mkdtempSync(join(tmpdir(), "nadi-amanat-test-"));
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

  async function login(phone: string, name?: string) {
    const otp = await request("/api/auth/otp", { method: "POST", body: { phone }, key: null });
    assert.equal(otp.status, 200);
    const verified = await request("/api/auth/verify", {
      method: "POST",
      body: { phone, code: "123456", ...(name ? { name } : {}) },
      key: null,
    });
    assert.equal(verified.status, 200);
    assert.ok(verified.data.token);
    return { token: String(verified.data.token), user: verified.data.user as Json };
  }

  return { app, dir, base, request, login };
}

test("Amanat integration: real accounts, app-only decisions and phone matching", async (t) => {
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
  const accountOwner = await login(phone, "Amanat Linked User");
  const account = await request("/api/bank/accounts", {
    method: "POST",
    token: accountOwner.token,
    body: { holderName: "Amanat Linked User", openingPaise: 250_000 },
  });
  assert.equal(account.status, 200);
  const bankAccount = account.data.account as Json;
  assert.ok(bankAccount.id);
  assert.ok(bankAccount.accountNumber);

  await t.test("integration API requires the server-to-server key", async () => {
    const noKey = await request(`/api/amanat/integration/accounts?phone=${phone}`, { key: null });
    assert.equal(noKey.status, 401);
    const wrong = await request(`/api/amanat/integration/accounts?phone=${phone}`, { key: "wrong-key-0123456789abcdef" });
    assert.equal(wrong.status, 401);
  });

  await t.test("only active registry accounts on the same final ten digits are returned", async () => {
    const listed = await request(`/api/amanat/integration/accounts?phone=%2B91${phone}`);
    assert.equal(listed.status, 200);
    const accounts = listed.data.accounts as Json[];
    const bank = accounts.find((row) => row.provider === "SNSX_BANK");
    const nadi = accounts.find((row) => row.provider === "NADI_PAY");
    assert.ok(bank);
    assert.ok(nadi);
    assert.equal(bank!.remoteAccountId, bankAccount.id);
    assert.equal(bank!.remoteUserId, accountOwner.user.id);
    assert.equal(bank!.accountRef, bankAccount.accountNumber);
    assert.equal(bank!.phone, phone);
    assert.equal(nadi!.phone, phone);
    assert.equal(bank!.status, "ACTIVE");
    assert.equal(bank!.metadata.kycStatus, "pending");
    assert.equal(nadi!.remoteUserId, accountOwner.user.id);

    const stranger = await request(`/api/amanat/integration/accounts?phone=9999999998`);
    assert.equal(stranger.status, 200);
    assert.deepEqual(stranger.data.accounts, []);
  });

  let requestId = "";
  await t.test("a request is created for the SNSX Bank app and is idempotent", async () => {
    const created = await request("/api/amanat/integration/link-requests", {
      method: "POST",
      body: {
        amanatUserId: "usr_amanat_test_1",
        amanatName: "Amanat Merchant",
        amanatPhone: `+91${phone}`,
        provider: "SNSX_BANK",
        remoteUserId: accountOwner.user.id,
        remoteAccountId: bankAccount.id,
        requestRef: "amanat-request-ref-1",
        note: "Use this account for Amanat payouts",
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.request.status, "pending");
    assert.equal(created.data.request.provider, "SNSX_BANK");
    requestId = String(created.data.request.id);

    const replay = await request("/api/amanat/integration/link-requests", {
      method: "POST",
      body: {
        amanatUserId: "usr_amanat_test_1",
        amanatName: "Amanat Merchant",
        amanatPhone: `+91${phone}`,
        provider: "SNSX_BANK",
        remoteUserId: accountOwner.user.id,
        remoteAccountId: bankAccount.id,
        requestRef: "amanat-request-ref-1",
      },
    });
    assert.equal(replay.status, 201);
    assert.equal(replay.data.request.id, requestId);

    const wrongPhone = await request("/api/amanat/integration/link-requests", {
      method: "POST",
      body: {
        amanatUserId: "usr_amanat_test_2",
        amanatName: "Other Amanat User",
        amanatPhone: "+919999999998",
        provider: "SNSX_BANK",
        remoteUserId: accountOwner.user.id,
        remoteAccountId: bankAccount.id,
      },
    });
    assert.equal(wrongPhone.status, 400);
    assert.match(String(wrongPhone.data.error), /mobile number/);
  });

  await t.test("the request is visible only to the owning Android app", async () => {
    const bankView = await request("/api/amanat/requests?provider=SNSX_BANK", { token: accountOwner.token, key: null });
    assert.equal(bankView.status, 200);
    assert.equal(bankView.data.requests.length, 1);
    assert.equal(bankView.data.requests[0].id, requestId);
    assert.equal(bankView.data.requests[0].status, "pending");

    const nadiView = await request("/api/amanat/requests?provider=NADI_PAY", { token: accountOwner.token, key: null });
    assert.equal(nadiView.status, 200);
    assert.equal(nadiView.data.requests.length, 0);

    const crossApp = await request(`/api/amanat/requests/${requestId}/decide`, {
      method: "POST",
      token: accountOwner.token,
      key: null,
      body: { accept: true, provider: "NADI_PAY" },
    });
    assert.equal(crossApp.status, 400);
    assert.match(String(crossApp.data.error), /different app/);
  });

  await t.test("acceptance creates the active link and is visible to Amanat", async () => {
    const accepted = await request(`/api/amanat/requests/${requestId}/decide`, {
      method: "POST",
      token: accountOwner.token,
      key: null,
      body: { accept: true, provider: "SNSX_BANK" },
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.status, "accepted");
    assert.ok(accepted.data.linkId);
    assert.equal(accepted.data.request.status, "accepted");
    assert.equal(accepted.data.request.link.status, "active");

    const synced = await request("/api/amanat/integration/link-requests?amanatUserId=usr_amanat_test_1");
    assert.equal(synced.status, 200);
    assert.equal(synced.data.requests[0].status, "accepted");
    assert.equal(synced.data.requests[0].link.status, "active");
  });

  await t.test("revoking in the app is reflected in Amanat sync", async () => {
    const revoked = await request(`/api/amanat/requests/${requestId}/revoke`, {
      method: "POST",
      token: accountOwner.token,
      key: null,
      body: { provider: "SNSX_BANK" },
    });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.data.revoked, true);
    assert.equal(revoked.data.request.status, "revoked");
    assert.equal(revoked.data.request.link.status, "revoked");
  });

  await t.test("Nadi Pay wallet requests go to the Nadi app", async () => {
    const created = await request("/api/amanat/integration/link-requests", {
      method: "POST",
      body: {
        amanatUserId: "usr_amanat_test_1",
        amanatName: "Amanat Merchant",
        amanatPhone: phone,
        provider: "NADI_PAY",
        remoteUserId: accountOwner.user.id,
        note: "Nadi wallet link",
      },
    });
    assert.equal(created.status, 201);
    const id = String(created.data.request.id);
    assert.equal(created.data.request.provider, "NADI_PAY");

    const nadiView = await request("/api/amanat/requests?provider=NADI_PAY", { token: accountOwner.token, key: null });
    assert.equal(nadiView.status, 200);
    assert.equal(nadiView.data.requests[0].id, id);

    const accepted = await request(`/api/amanat/requests/${id}/decide`, {
      method: "POST",
      token: accountOwner.token,
      key: null,
      body: { accept: true, provider: "NADI_PAY" },
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.status, "accepted");
    assert.equal(accepted.data.request.provider, "NADI_PAY");
  });

  await t.test("a pending request can be cancelled by Amanat", async () => {
    const created = await request("/api/amanat/integration/link-requests", {
      method: "POST",
      body: {
        amanatUserId: "usr_amanat_test_3",
        amanatName: "Third Amanat User",
        amanatPhone: phone,
        provider: "SNSX_BANK",
        remoteUserId: accountOwner.user.id,
        remoteAccountId: bankAccount.id,
      },
    });
    const id = String(created.data.request.id);
    const cancelled = await request(`/api/amanat/integration/link-requests/${id}/cancel`, { method: "POST" });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.cancelled, true);
    assert.equal(cancelled.data.request.status, "cancelled");
    const view = await request("/api/amanat/requests?provider=SNSX_BANK", { token: accountOwner.token, key: null });
    const row = (view.data.requests as Json[]).find((item) => item.id === id);
    assert.equal(row?.status, "cancelled");
  });
});
