/**
 * Browser-parity check: run the exact `public/js/nadi-web.js` module in Node,
 * sign with vendored tweetnacl, and have the server verify those signatures.
 */
globalThis.self = globalThis;
await import("../public/vendor/nacl-fast.min.js");
const web = await import("../public/js/nadi-web.js");

const B = process.env.B ?? "http://localhost:8791";

async function call(path: string, opts: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await fetch(B + path, {
    method: opts.method ?? "GET",
    headers: {
      ...(opts.body ? { "content-type": "application/json" } : {}),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path} ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

const phone = `98${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
await call("/api/auth/otp", { method: "POST", body: { phone } });
const signup = await call("/api/auth/verify", { method: "POST", body: { phone, code: "123456", name: "Parity Tester" } });
const token = signup.token as string;

const device = web.generateDeviceKey();
console.log("device keyId", await web.keyIdFromSpki(device.publicKey));
await call("/api/device/register", { method: "POST", token, body: { publicKey: device.publicKey } });

const boot = await call("/api/demo/bootstrap", { method: "POST", token, body: { publicKey: device.publicKey } });
console.log("bootstrap float", boot.seededFloat);

await call("/api/profile/consent", { method: "POST", token, body: { version: "nadi-offline-terms-v1.2" } });
await call("/api/profile/kyc", { method: "POST", token, body: { pan: "ABCDE1234F", aadhaar: "123456789012" } });

const admin = await call("/api/admin/login", { method: "POST", body: { username: "admin", password: "nadi-admin" } });
const account = (await call("/api/bank/accounts", {
  method: "POST",
  token,
  body: { role: "customer", holderName: "Parity Tester", openingPaise: 0 },
})).account;
const linkRequest = await call("/api/bank/link-request", { method: "POST", token, body: { accountId: account.id } });
await call(`/api/bank/link-requests/${encodeURIComponent(linkRequest.request.id)}/accept`, {
  method: "POST",
  token,
  body: { reason: "Accepted in parity test" },
});
const credit = await call("/api/bank/money-requests", {
  method: "POST",
  token,
  body: { accountId: account.id, amountPaise: 100_000, reason: "Parity test sandbox credit" },
});
await call(`/api/admin/money-requests/${encodeURIComponent(credit.request.id)}/approve`, {
  method: "POST",
  token: admin.token,
  body: { note: "Approved by parity test" },
});
await call("/api/wallet/topup", { method: "POST", token, body: { amountPaise: 100_000, pin: "1234" } });

const wallet = await call("/api/wallet", { token });
console.log("notes", wallet.notes.length, "float", wallet.floatPaise);

const terminal = web.generateDeviceKey();
const term = await call("/api/merchant/terminals", { method: "POST", token, body: { name: "Parity Till", publicKey: terminal.publicKey } });
console.log("terminal", term.keyId);

const note = wallet.notes[0];
const payment = await web.createPayment({ note, payeeKeyId: term.keyId, payerSecretKey: device.secretKey, memo: "Parity", nowMs: Date.now() });
console.log("payment id", payment.id);
console.log("self-verify payment", await web.verifyPaymentSignature(payment, device.publicKey));
console.log("self-verify cert", await web.verifyCertificate(note.cert, boot.user ? (await call("/api/meta")).issuer.publicKey : ""));

const receipt = web.createReceipt(terminal, payment, Date.now(), 0.93);
const intent = await web.encodeIntent([payment], device.publicKey);
const decoded = await web.readIntent(intent);
console.log("intent round-trip", decoded.payments.length, decoded.payerPublicKey === device.publicKey);

const sync = await call("/api/sync/receipts", { method: "POST", token, body: { receipts: [receipt] } });
console.log("sync", sync);
if (sync.accepted !== 1) throw new Error("server rejected browser-signed receipt");

// Browser-side risk engine should accept a fresh note and reject a duplicate.
const meta = await call("/api/meta");
const fresh = wallet.notes[1];
const freshPayment = await web.createPayment({ note: fresh, payeeKeyId: term.keyId, payerSecretKey: device.secretKey, memo: "Risk", nowMs: Date.now() });
const accept = await web.evaluateOffline({
  payment: freshPayment,
  payerPublicKey: device.publicKey,
  issuerPublicKey: meta.issuer.publicKey,
  spentIds: [],
  bloom: await web.buildBloom([]),
  meshPeers: 3,
  perTxnPaise: meta.limits.perTxnPaise,
  instrumentCapPaise: meta.limits.instrumentCapPaise,
  merchantDailyPaise: 0,
  merchantDailyCapPaise: meta.limits.instrumentCapPaise * 4,
  nowMs: Date.now(),
});
console.log("offline risk fresh", accept.decision, accept.reasons[0]);

const replay = await web.evaluateOffline({
  payment: freshPayment,
  payerPublicKey: device.publicKey,
  issuerPublicKey: meta.issuer.publicKey,
  spentIds: [fresh.id],
  bloom: await web.buildBloom([fresh.id]),
  meshPeers: 3,
  perTxnPaise: meta.limits.perTxnPaise,
  instrumentCapPaise: meta.limits.instrumentCapPaise,
  merchantDailyPaise: 0,
  merchantDailyCapPaise: meta.limits.instrumentCapPaise * 4,
  nowMs: Date.now(),
});
console.log("offline risk replay", replay.decision, replay.reasons[0]);
if (replay.decision !== "REJECT") throw new Error("browser risk engine failed to reject replay");

console.log("PARITY OK");
