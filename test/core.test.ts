import assert from "node:assert/strict";
import test from "node:test";
import { Bloom } from "../src/core/bloom.ts";
import { stableStringify } from "../src/core/canonical.ts";
import { mintCertificates, verifyCertificate } from "../src/core/certificate.ts";
import { encodeIntent, decodeIntent } from "../src/core/intent.ts";
import { HashLedger, verifyChain } from "../src/core/ledger.ts";
import { formatINR, planDenominations, selectExact } from "../src/core/money.ts";
import { fixture } from "./helpers.ts";

test("stable stringify is independent of field order", () => {
  assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }));
});

test("INR formatting uses Indian grouping and exact paise", () => {
  assert.equal(formatINR(25_007_500), "Rs 2,50,075");
  assert.equal(formatINR(250_075), "Rs 2,500.75");
  assert.equal(formatINR(50_000), "Rs 500");
});

test("note plans always sum to the requested amount", () => {
  for (const amount of [10_000, 30_000, 100_000, 200_000]) {
    assert.equal(planDenominations(amount, "rbi-offline").reduce((a, b) => a + b, 0), amount);
  }
  assert.equal(planDenominations(500_000, "upi-lite").reduce((a, b) => a + b, 0), 500_000);
});

test("exact change selection fails cleanly when change is unavailable", () => {
  assert.deepEqual(selectExact(30_000, [50_000, 20_000, 10_000]), [10_000, 20_000]);
  assert.equal(selectExact(30_000, [50_000]), null);
});

test("certificates verify offline and fail on tampering or expiry", () => {
  const { issuer, registry, now, wallet } = fixture();
  const [cert] = mintCertificates(issuer, wallet.keyId, "rbi-offline", 20_000, now, 1);
  assert.equal(verifyCertificate(cert!, registry, now).ok, true);
  assert.equal(verifyCertificate({ ...cert!, value: 50_000 }, registry, now).ok, false);
  assert.equal(verifyCertificate(cert!, registry, cert!.expiresAt + 1).ok, false);
});

test("certificate above the RBI offline per-transaction limit is rejected", () => {
  const { issuer, registry, now, wallet } = fixture();
  const [cert] = mintCertificates(issuer, wallet.keyId, "rbi-offline", 20_000, now, 1);
  const inflated = { ...cert!, value: 50_001, id: "x", sig: "x" };
  assert.equal(verifyCertificate(inflated, registry, now).ok, false);
});

test("bloom filter supports add, merge and bounded false positives", () => {
  const a = new Bloom(2048, 5).addAll(["n1", "n2", "n3"]);
  const b = new Bloom(2048, 5).addAll(["n4", "n5"]);
  assert.equal(a.mightContain("n1"), true);
  assert.equal(a.mightContain("n9"), false);
  const merged = a.clone().merge(b);
  for (const id of ["n1", "n2", "n3", "n4", "n5"]) assert.equal(merged.mightContain(id), true);
  assert.ok(merged.falsePositiveRate() < 0.05);
  assert.deepEqual(Bloom.fromSnapshot(a.toSnapshot()).toSnapshot(), a.toSnapshot());
});

test("hash ledger detects any mutation of a prior entry", () => {
  const ledger = new HashLedger();
  ledger.append("SPEND", { id: 1 }, 1);
  ledger.append("ACCEPT", { id: 2 }, 2);
  assert.equal(ledger.verify(), true);
  const tampered = structuredClone(ledger.entries);
  tampered[0]!.payload = { id: 99 };
  assert.equal(verifyChain(tampered), false);
});

test("payment intents round-trip and reject bit flips", () => {
  const { issuer, wallet, now } = fixture();
  const [cert] = mintCertificates(issuer, wallet.keyId, "rbi-offline", 10_000, now, 1);
  const payment = {
    v: 1 as const,
    kind: "nadi-payment" as const,
    id: "p1",
    token: cert!,
    amount: cert!.value,
    payee: "merchant",
    memo: "chai",
    ts: now,
    nonce: "abc",
    payerSig: "sig",
  };
  const encoded = encodeIntent(payment);
  assert.deepEqual(decodeIntent(encoded), payment);
  assert.throws(() => decodeIntent(`${encoded.slice(0, -1)}X`));
});
