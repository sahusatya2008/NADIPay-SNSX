import { createClearingEngine } from "../clearing/engine.ts";
import { mockUpiAdapter } from "../clearing/settlement.ts";
import { formatINR } from "../core/money.ts";
import { generateKeyPair } from "../core/crypto.ts";
import { encodeIntent, audioChunks, nadiUri } from "../core/intent.ts";
import type { KeyPairB64 } from "../core/types.ts";
import { collectReceipts, encounter, marketSync } from "../merchant/mesh.ts";
import { acceptPayment, createTerminal } from "../merchant/terminal.ts";
import { createPayment, createWallet, enableOffline, markSettled, pay, topUp, walletFloat, walletOutstanding } from "../wallet/wallet.ts";

const line = "═".repeat(74);
const section = (title: string) => console.log(`\n${line}\n  ${title}\n${line}`);
const info = (label: string, value: unknown) => console.log(`  ${label.padEnd(34)} ${value}`);

section("NADI — an offline payment rail for Bharat");
console.log("  Payments that flow even when the network doesn't.\n");
console.log("  This is a sandbox simulation. No real money, bank or UPI rail is used.");

// ── 1. Identities ───────────────────────────────────────────────────────────
section("1  Identities and regulated issuer");

const issuerKeys = generateKeyPair("issuer");
const payerKeys = generateKeyPair("payer");
const teaKeys = generateKeyPair("tea-stall");
const kiranaKeys = generateKeyPair("kirana");
const fruitKeys = generateKeyPair("fruit-vendor");

const keys = new Map<string, string>();
for (const kp of [issuerKeys, payerKeys, teaKeys, kiranaKeys, fruitKeys] as KeyPairB64[]) {
  keys.set(kp.keyId, kp.publicKey);
}
const issuer = { name: "Bharat Bharosa Bank (sandbox)", keyId: issuerKeys.keyId, keyPair: issuerKeys };
const resolver = (id: string) => keys.get(id) ?? null;
const registry = { resolve: resolver };

info("issuer", `${issuer.name} [${issuer.keyId}]`);
info("payer device", payerKeys.keyId);
info("merchant devices", `${teaKeys.keyId}, ${kiranaKeys.keyId}, ${fruitKeys.keyId}`);

// ── 2. Online enrolment ─────────────────────────────────────────────────────
section("2  ONLINE: consent + AFA + top-up of the offline float");

const engine = createClearingEngine(
  { issuerRegistry: registry, payerResolver: resolver, payeeResolver: resolver },
  mockUpiAdapter(),
);
const wallet = createWallet(payerKeys, "rbi-offline");
const consent = enableOffline(wallet, "nadi-offline-terms-v1");
info("explicit consent recorded", `${consent.version} at ${new Date(consent.acceptedAt).toISOString()}`);

const now = Date.now();
const notes = topUp(wallet, issuer, 200_000, now, true);
info("AFA verified", "yes (UPI PIN / biometric)");
info("notes minted", `${notes.length} fixed-value certificates`);
info("float", formatINR(walletFloat(wallet)));
info("note mix", notes.map((n) => formatINR(n.value)).join(" + "));
info("per txn / instrument cap", `${formatINR(50_000)} / ${formatINR(200_000)}`);

// ── 3. Offline market ───────────────────────────────────────────────────────
section("3  NETWORK LOST — village market, no internet or telecom");

const tea = createTerminal("tea-stall", teaKeys, "rbi-offline", registry, resolver);
const kirana = createTerminal("kirana", kiranaKeys, "rbi-offline", registry, resolver);
const fruit = createTerminal("fruit-vendor", fruitKeys, "rbi-offline", registry, resolver);
const terminals = [tea, kirana, fruit];

marketSync(terminals);
info("Sathi mesh at market open", `${terminals.length} merchants exchanged 256-byte spent-note filters`);

// ── 4. First offline payment ────────────────────────────────────────────────
section("4  OFFLINE: Rs 200 at the tea stall");

const teaPayments = pay(wallet, teaKeys.keyId, 20_000, "chai + biscuits", now + 1_000);
const teaResult = acceptPayment(tea, teaPayments[0]!, { now: now + 1_000 });
info("merchant decision", `${teaResult.risk.decision} (confidence ${teaResult.risk.confidence})`);
info("reason", teaResult.risk.reasons[0]);
info("QR intent length", `${encodeIntent(teaPayments[0]!).length} chars`);
info("audio chunks for IVR", audioChunks(encodeIntent(teaPayments[0]!), 12).length);
console.log(`  ${nadiUri(teaPayments[0]!).slice(0, 96)}...`);

// ── 5. Double-spend attempt ─────────────────────────────────────────────────
section("5  ATTACK: the same note presented at another stall");

encounter(tea, fruit);
info("gossip encounter", "tea stall passed its spent-note filter to the fruit vendor");
const stolenNote = teaPayments[0]!.token;
const forged = createPayment(wallet, stolenNote, fruitKeys.keyId, "another chai", now + 2_000);
const attack = acceptPayment(fruit, forged, { now: now + 2_000 });
info("merchant decision", `${attack.risk.decision} (confidence ${attack.risk.confidence})`);
info("reason", attack.risk.reasons.join("; "));
info("merchant loss", attack.accepted ? "Rs 200" : "zero — declined offline before settlement");

// ── 6. Honest payments ──────────────────────────────────────────────────────
section("6  OFFLINE: honest payments at kirana and fruit stall");

const kiranaPayments = pay(wallet, kiranaKeys.keyId, 30_000, "atta + dal", now + 3_000);
const k1 = acceptPayment(kirana, kiranaPayments[0]!, { now: now + 3_000 });
const k2 = acceptPayment(kirana, kiranaPayments[1]!, { now: now + 3_000 });
info("kirana Rs 300", `${k1.risk.decision} / ${k2.risk.decision} (two notes, exact change)`);

const fruitPayments = pay(wallet, fruitKeys.keyId, 50_000, "mangoes", now + 4_000);
const f1 = acceptPayment(fruit, fruitPayments[0]!, { now: now + 4_000 });
info("fruit Rs 500", `${f1.risk.decision} (confidence ${f1.risk.confidence})`);
info("remaining float", formatINR(walletFloat(wallet)));
info("unsettled liability", formatINR(walletOutstanding(wallet)));

// ── 7. Gossip settlement ────────────────────────────────────────────────────
section("7  Settlement gossip: one phone goes online, everyone is paid");

info("receipts before gossip", `tea=${tea.receipts.size} kirana=${kirana.receipts.size} fruit=${fruit.receipts.size}`);
encounter(tea, kirana);
encounter(kirana, fruit);
info("receipts after gossip", `tea=${tea.receipts.size} kirana=${kirana.receipts.size} fruit=${fruit.receipts.size}`);
info("hop distance of tea receipt at kirana", `${kirana.receipts.get(teaPayments[0]!.id)?.hops} hops`);

const batch = collectReceipts([tea, kirana, fruit]);
info("batch uploaded by ONE device", `${batch.length} receipts from 3 offline merchants`);
const report = engine.submitReceipts(batch, now + 5_000);
info("cleared", `${report.accepted} payments`);
info("settled value", formatINR(report.settledPaise));
info("duplicate no-ops", report.duplicateNoops);
info("double-spend flags", report.flags.filter((f) => f.code === "DOUBLE_SPEND").length);
info("settlement refs", report.settlementRefs.join(", "));

// ── 8. Integrity and recourse ───────────────────────────────────────────────
section("8  Ledger integrity, alerts and grievance redressal");

for (const t of terminals) {
  const check = engine.verifyLedger(t.ledger.entries);
  info(`${t.id} local ledger`, `${check.count} entries, chain ${check.valid ? "valid" : "BROKEN"}`);
}
markSettled(wallet, report.settlementRefs.length ? [...engine.settled.keys()] : []);
info("payer alerts queued", engine.getAlerts(payerKeys.keyId).length);
info("outstanding after settlement", formatINR(walletOutstanding(wallet)));
const disputed = engine.raiseDispute(kiranaPayments[0]!.id, "goods not delivered", payerKeys.keyId);
info("dispute raised (Ombudsman-ready)", disputed ? "yes" : "no");

section("Done — all of the above happened with zero connectivity at payment time");
console.log("  Legal basis: RBI/2021-22/146 offline framework, RBI/2023-24/57, RBI 04-Dec-2024 update.");
console.log("  Sandbox only. A production deployment needs RBI authorisation, a PSP/bank partner,");
console.log("  KYC/AML, real AFA, reconciliation with NPCI, and DPDP-compliant data handling.\n");
