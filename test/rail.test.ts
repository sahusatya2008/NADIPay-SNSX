import assert from "node:assert/strict";
import test from "node:test";
import { createClearingEngine } from "../src/clearing/engine.ts";
import { mockUpiAdapter } from "../src/clearing/settlement.ts";
import { generateKeyPair, signValue } from "../src/core/crypto.ts";
import { sha256, stableStringify } from "../src/core/canonical.ts";
import { createWallet, createPayment, enableOffline, pay, topUp, walletOutstanding } from "../src/wallet/wallet.ts";
import { collectReceipts, encounter, marketSync } from "../src/merchant/mesh.ts";
import { acceptPayment, createTerminal } from "../src/merchant/terminal.ts";
import { fixture } from "./helpers.ts";

test("wallet refuses top-up without consent or AFA", () => {
  const { issuer, issuerKeys, now } = fixture();
  const keys = generateKeyPair("payer");
  const wallet = createWallet(keys, "rbi-offline");
  assert.throws(() => topUp(wallet, issuer, 20_000, now, true), /consent/);
  enableOffline(wallet, "v1", now);
  assert.throws(() => topUp(wallet, issuer, 20_000, now, false), /AFA/);
  assert.equal(topUp(wallet, issuer, 20_000, now, true).length > 0, true);
  void issuerKeys;
});

test("an offline payment is accepted and settles exactly once", () => {
  const { issuer, wallet, merchant, engine, now, payerKeys } = fixture();
  topUp(wallet, issuer, 200_000, now, true);
  const payments = pay(wallet, merchant.keyId, 30_000, "kirana", now + 100);
  assert.equal(payments.length, 2);

  for (const payment of payments) {
    const result = acceptPayment(merchant, payment, { now: now + 100 });
    assert.equal(result.accepted, true);
    assert.equal(result.risk.decision, "ACCEPT");
  }
  const batch = collectReceipts([merchant]);
  const first = engine.submitReceipts(batch, now + 200);
  const second = engine.submitReceipts(batch, now + 200);
  assert.equal(first.settledPaise, 30_000);
  assert.equal(second.duplicateNoops, 2);
  assert.equal(second.settledCount, 0);
  assert.equal(walletOutstanding(wallet), 30_000);
  assert.equal(engine.getAlerts(payerKeys.keyId).length, 2);
});

test("the Sathi mesh rejects a double spend offline", () => {
  const { issuer, wallet, engine, now, resolve, registry } = fixture();
  const merchantBKeys = generateKeyPair("merchant-b");
  const extraKeys = new Map<string, string>();
  extraKeys.set(merchantBKeys.keyId, merchantBKeys.publicKey);
  const bResolver = (id: string) => resolve(id) ?? extraKeys.get(id) ?? null;
  const merchantB = createTerminal("merchant-b", merchantBKeys, "rbi-offline", { resolve: registry.resolve }, bResolver);

  topUp(wallet, issuer, 200_000, now, true);
  const a = createTerminal("merchant-a", generateKeyPair("a"), "rbi-offline", { resolve: registry.resolve }, resolve);
  const first = pay(wallet, a.keyId, 20_000, "chai", now + 100)[0]!;
  assert.equal(acceptPayment(a, first, { now: now + 100 }).accepted, true);

  // The two shopkeepers meet before the attacker reaches merchant B.
  encounter(a, merchantB);
  const forged = createPayment(wallet, first.token, merchantB.keyId, "duplicate chai", now + 200);
  const result = acceptPayment(merchantB, forged, { now: now + 200 });
  assert.equal(result.accepted, false);
  assert.equal(result.risk.decision, "REJECT");
  assert.match(result.risk.reasons.join(" "), /double spend/i);
  assert.equal(engine.settled.size, 0);
});

test("clearing flags a double spend that the mesh did not catch in time", () => {
  const { issuer, wallet, merchant, registry, resolve, keys, now, engine } = fixture();
  const otherKeys = generateKeyPair("other-merchant");
  keys.set(otherKeys.keyId, otherKeys.publicKey);
  const other = createTerminal("other", otherKeys, "rbi-offline", registry, resolve);

  topUp(wallet, issuer, 200_000, now, true);
  const first = pay(wallet, merchant.keyId, 20_000, "first", now + 100)[0]!;
  const second = pay(wallet, other.keyId, 20_000, "second", now + 200);
  // Craft a second payment that reuses the first note (dishonest device).
  const forged = createPayment(wallet, first.token, other.keyId, "double", now + 200);
  void second;

  const r1 = acceptPayment(merchant, first, { now: now + 100 });
  const r2 = acceptPayment(other, forged, { now: now + 200 });
  assert.equal(r1.accepted, true);
  assert.equal(r2.accepted, true); // no gossip: merchant cannot know yet

  const report = engine.submitReceipts([...collectReceipts([merchant]), ...collectReceipts([other])], now + 300);
  assert.equal(report.settledCount, 1);
  assert.equal(report.flags.filter((f) => f.code === "DOUBLE_SPEND").length, 1);
});

test("gossip lets one online device settle another merchant's payment", () => {
  const { issuer, wallet, merchant, engine, registry, resolve, keys, now } = fixture();
  const remoteKeys = generateKeyPair("remote-merchant");
  keys.set(remoteKeys.keyId, remoteKeys.publicKey);
  const remote = createTerminal("remote", remoteKeys, "rbi-offline", registry, resolve);

  topUp(wallet, issuer, 100_000, now, true);
  const payment = pay(wallet, remote.keyId, 20_000, "sales", now + 100)[0]!;
  assert.equal(acceptPayment(remote, payment, { now: now + 100 }).accepted, true);
  assert.equal(merchant.receipts.size, 0);

  encounter(remote, merchant);
  assert.equal(merchant.receipts.size, 1);
  assert.equal(merchant.receipts.get(payment.id)?.hops, 1);
  const report = engine.submitReceipts(collectReceipts([merchant]), now + 200);
  assert.equal(report.settledCount, 1);
});

test("a dishonest wallet cannot inflate a note's face value", () => {
  const { issuer, wallet, merchant, now, payerKeys } = fixture();
  topUp(wallet, issuer, 100_000, now, true);
  const genuine = pay(wallet, merchant.keyId, 10_000, "chai", now + 100)[0]!;
  const { id: _id, payerSig: _sig, ...rest } = genuine;
  void _id;
  void _sig;
  const base = { ...rest, amount: 50_000 };
  const id = sha256(stableStringify({ ...base, domain: "nadi-payment-id-v1" }));
  const inflated = { ...base, id, payerSig: signValue(base, payerKeys.privateKey) };
  const result = acceptPayment(merchant, inflated, { now: now + 100 });
  assert.equal(result.accepted, false);
  assert.match(result.risk.reasons.join(" "), /face value/i);
});

test("market sync spreads spent-note knowledge across a whole market", () => {
  const aKeys = generateKeyPair("a");
  const bKeys = generateKeyPair("b");
  const cKeys = generateKeyPair("c");
  const a = createTerminal("a", aKeys, "rbi-offline", { resolve: () => null }, () => null);
  const b = createTerminal("b", bKeys, "rbi-offline", { resolve: () => null }, () => null);
  const c = createTerminal("c", cKeys, "rbi-offline", { resolve: () => null }, () => null);
  a.exactSpent.add("note-1");
  a.spentBloom.add("note-1");
  marketSync([a, b, c]);
  assert.equal(b.spentBloom.mightContain("note-1"), true);
  assert.equal(c.spentBloom.mightContain("note-1"), true);
});

test("disputes are recorded and alerts are delivered through the clearing service", () => {
  const { issuer, wallet, merchant, engine, now, payerKeys } = fixture();
  topUp(wallet, issuer, 100_000, now, true);
  const payment = pay(wallet, merchant.keyId, 20_000, "goods", now + 100)[0]!;
  acceptPayment(merchant, payment, { now: now + 100 });
  engine.submitReceipts(collectReceipts([merchant]), now + 200);
  assert.equal(engine.raiseDispute(payment.id, "not delivered", payerKeys.keyId), true);
  assert.equal(engine.disputes.get(payment.id)?.reason, "not delivered");
  assert.ok(engine.getAlerts(payerKeys.keyId).some((a) => a.kind === "DISPUTE"));
  assert.equal(engine.raiseDispute("unknown", "x", payerKeys.keyId), false);
});
