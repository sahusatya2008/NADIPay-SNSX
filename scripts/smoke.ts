import { generateKeyPair, signValue, verifyValue } from "../src/core/crypto.ts";
import { sha256 } from "../src/core/canonical.ts";

const B = process.env.B ?? "http://localhost:8791";

async function call(path: string, opts: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await fetch(B + path, {
    method: opts.method ?? "GET",
    headers: {
      ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path} ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

// A fresh phone exercises the real onboarding path: name -> consent -> KYC ->
// same-mobile SNSX Bank account -> admin-approved credit -> bank link -> notes.
const phone = process.env.SMOKE_PHONE ?? `98${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
const name = process.env.SMOKE_NAME ?? "Smoke Customer";

await call("/api/auth/otp", { method: "POST", body: { phone } });
let login = await call("/api/auth/verify", { method: "POST", body: { phone, code: "123456" } });
if (login.requiresName) {
  login = await call("/api/auth/verify", { method: "POST", body: { phone, code: "123456", name } });
}
const token = login.token as string;
console.log("login ok", login.user.name, login.user.phone);

const payer = generateKeyPair("payer");
await call("/api/device/register", { method: "POST", token, body: { publicKey: payer.publicKey } });

const boot = await call("/api/demo/bootstrap", { method: "POST", token, body: { publicKey: payer.publicKey } });
console.log("bootstrap", { seeded: boot.seededFloat, kyc: boot.user.kycStatus, consent: boot.user.consentVersion });

await call("/api/profile/consent", { method: "POST", token, body: { version: "nadi-offline-terms-v1.2" } });
await call("/api/profile/kyc", { method: "POST", token, body: { pan: "ABCDE1234F", aadhaar: "123456789012" } });

const admin = await call("/api/admin/login", { method: "POST", body: { username: "admin", password: "nadi-admin" } });

let wallet = await call("/api/wallet", { token });
console.log("wallet float", wallet.floatPaise, "notes", wallet.notes.length, wallet.notes.map((n: any) => n.value));

if (wallet.notes.length === 0) {
  const accounts = await call("/api/bank/accounts", { token });
  let account = accounts.accounts.find((a: any) => a.role === "customer" && a.status === "active");
  if (!account) {
    account = (await call("/api/bank/accounts", {
      method: "POST",
      token,
      body: { role: "customer", holderName: login.user.name ?? name, openingPaise: 0 },
    })).account;
  }
  console.log("bank account", account.accountNumber, "balance", account.balancePaise);

  let linkState = await call("/api/bank/link-state", { token });
  if (!linkState.linked) {
    const linkRequest = await call("/api/bank/link-request", { method: "POST", token, body: { accountId: account.id } });
    const accepted = await call(`/api/bank/link-requests/${encodeURIComponent(linkRequest.request.id)}/accept`, {
      method: "POST",
      token,
      body: { reason: "Accepted in SNSX Bank smoke test" },
    });
    console.log("bank link", accepted.link.id, accepted.link.status);
    linkState = await call("/api/bank/link-state", { token });
  }
  if (!linkState.linked) throw new Error("bank link was not activated");

  const detail = await call(`/api/bank/accounts/${encodeURIComponent(account.id)}`, { token });
  if (Number(detail.account.balancePaise) < 200_000) {
    const moneyRequest = await call("/api/bank/money-requests", {
      method: "POST",
      token,
      body: { accountId: account.id, amountPaise: 300_000, reason: "Smoke test sandbox credit" },
    });
    const approved = await call(`/api/admin/money-requests/${encodeURIComponent(moneyRequest.request.id)}/approve`, {
      method: "POST",
      token: admin.token,
      body: { note: "Approved by smoke test" },
    });
    console.log("admin credit", approved.request.status, approved.account.balancePaise);
  }

  const top = await call("/api/wallet/topup", { method: "POST", token, body: { amountPaise: 200_000, pin: "1234" } });
  wallet = top.wallet;
  console.log("topped up", wallet.floatPaise, wallet.notes.length);
}

const terminalKeys = generateKeyPair("terminal");
const term = await call("/api/merchant/terminals", {
  method: "POST",
  token,
  body: { name: "Integration Till", publicKey: terminalKeys.publicKey },
});
console.log("terminal", term);

const note = wallet.notes[0];
console.log("spending note", note.id, note.value);
const base = {
  v: 1,
  kind: "nadi-payment",
  token: note.cert,
  amount: note.value,
  payee: term.keyId,
  memo: "Integration test",
  ts: Date.now(),
  nonce: sha256(JSON.stringify({ n: Math.random() })).slice(0, 24),
};
const payment = {
  ...base,
  id: sha256(JSON.stringify(base)),
  payerSig: signValue(base, payer.privateKey),
};
const receiptBody = { v: 1, kind: "nadi-receipt", payment, acceptedAt: Date.now() };
const receipt = { ...receiptBody, payeeSig: signValue(receiptBody, terminalKeys.privateKey), hops: 0, meshConfidence: 0.9 };
console.log("payer sig verifies:", verifyValue(base, payment.payerSig, payer.publicKey));

const sync = await call("/api/sync/receipts", { method: "POST", token, body: { receipts: [receipt] } });
console.log("sync", sync);

const sync2 = await call("/api/sync/receipts", { method: "POST", token, body: { receipts: [receipt] } });
console.log("resync idempotent", sync2);

// Double spend: reuse the same note with a fresh payment id to another terminal.
const term2Keys = generateKeyPair("terminal2");
const term2 = await call("/api/merchant/terminals", { method: "POST", token, body: { name: "Second Till", publicKey: term2Keys.publicKey } });
const base2 = { ...base, payee: term2.keyId, ts: Date.now(), nonce: sha256(String(Math.random())).slice(0, 24) };
const payment2 = { ...base2, id: sha256(JSON.stringify(base2)), payerSig: signValue(base2, payer.privateKey) };
const receipt2Body = { v: 1, kind: "nadi-receipt", payment: payment2, acceptedAt: Date.now() };
const receipt2 = { ...receipt2Body, payeeSig: signValue(receipt2Body, term2Keys.privateKey), hops: 0, meshConfidence: 0.9 };
const sync3 = await call("/api/sync/receipts", { method: "POST", token, body: { receipts: [receipt2] } });
console.log("double spend", sync3);

const flags = await call("/api/admin/flags", { token: admin.token });
console.log("flags", flags.flags.slice(0, 3).map((f: any) => ({ code: f.code, detail: f.detail.slice(0, 60) })));
const overview = await call("/api/admin/overview", { token: admin.token });
console.log("overview", overview.kpis);
