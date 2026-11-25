# NADI Pay × SNSX Bank — Offline Rail & Restricted Control Room

> **Copyright © 2026 Satya Narayan Sahu. All rights reserved.**
>
> **PRIVATE REPOSITORY — NO LICENSE GRANTED.** This Work is proprietary and restricted. No person or entity may use, copy, modify, distribute, reverse engineer or commercialise any part of it without prior express written permission from Satya Narayan Sahu. See [`RIGHTS.md`](RIGHTS.md).

---

## The one-line thesis

**Nadi Pay** turns the unanswerable offline question — *“has this note already been spent?”* — into three cheap, layered answers: an on-device exact spent set, a 256-byte proximity-gossip Bloom filter, and an authoritative online clearing pass that is idempotent by payment id and double-spend-aware by note id.

This repository contains the complete **sandbox** implementation:

- a **Node.js + SQLite** backend and API,
- a **web-only operations control room**,
- two installable **Android clients** — **Nadi Pay** (customer/merchant) and **SNSX Bank** (virtual bank ledger),
- the canonical JSON + Ed25519 protocol, risk engine, clearing engine, settlement mock, audit trail and admin governance surface.

No real money moves. No real bank, UPI, NPCI or RBI rail is contacted. Every balance is virtual and every key is sandbox-generated.

---

## 1. Surfaces

| Surface | Technology | URL / artifact | Purpose |
| --- | --- | --- | --- |
| Admin control room | Vanilla ES modules, server-rendered shell | `/admin` | The **only** web experience. Full visibility and control of users, notes, payments, flags, alerts, disputes, settlements, terminals, bank accounts, links, link requests, money requests and audit. |
| Nadi Pay | Kotlin Android app | `dist/nadi-pay-android.apk` · private Release `v1.0.0` | Customer + merchant wallet: auth, consent, KYC, same-mobile bank linking, real per-user signed notes, offline payments, acceptance, risk lab, activity. |
| SNSX Bank | Kotlin Android app | `dist/snsx-bank-android.apk` · private Release `v1.0.0` | Virtual bank: customer accounts, admin-approved credits, incoming Nadi link accept/reject, link state, ledger activity. |
| Backend API | Node.js `node:sqlite` | `/api/*` | Single source of truth shared by both apps and the admin console. |
| Landing | HTTP redirect | `/` → `/admin` | Operations-first default. |
| Web customer app | Intentionally removed | `/app` → `410 Gone` | Customers and merchants use the Android APKs only. |

### Demo credentials

| Actor | Credential |
| --- | --- |
| OTP for every phone | `123456` |
| Offline / UPI PIN | `1234` |
| Admin console | `admin` / `nadi-admin` |
| Sandbox KYC sample | PAN `ABCDE1234F`, Aadhaar `123456789012` |
| Environment | `RBI_SANDBOX` |

A brand-new phone starts **fresh**: no consent, no KYC, no balance, no notes and no bank link.

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph Online["ONLINE / CONTROL PLANE"]
    A[Admin control room<br/>/admin] --> API[Node + SQLite API]
    API --> DB[(SQLite<br/>users · notes · payments<br/>bank ledger · links · audit)]
    API --> ISS[Issuer keypair<br/>generated at boot]
    API --> CLR[Clearing engine<br/>idempotent + double-spend aware]
    CLR --> SET[Settlement adapter<br/>sandbox mock]
  end

  subgraph Phone["ANDROID CLIENTS"]
    NP[Nadi Pay] -->|signs| DEV[Device Ed25519 key]
    NP --> NOTE[Bank-signed fixed-value notes]
    NP --> INT[NADIWEB1 payment intent]
    BK[SNSX Bank] --> LEDGER[Virtual bank ledger]
    BK --> LREQ[Nadi link requests]
    BK --> MREQ[Add-money requests]
  end

  subgraph Offline["OFFLINE / FACE-TO-FACE"]
    INT --> MER[Merchant device]
    MER --> RISK[Risk engine<br/>cert + sig + caps + spent set]
    RISK --> BLOOM[256-byte Sathi filter]
    MER --> RCPT[Merchant-signed receipt]
    BLOOM -.BLE gossip.-> BLOOM
  end

  RCPT -->|when online| CLR
  LREQ --> API
  MREQ --> A
  LEDGER --> NOTE
  A --> DB
```

### Three planes

1. **Online, rare.** Issuance, KYC, consent, bank credits, bank linking, clearing and governance.
2. **Offline, common.** Note selection, two-signature verification, limit checks, exact spent set, Bloom filter and receipt creation.
3. **Mesh, opportunistic.** Merchants swap a bounded spent-note filter and forward unseen receipts up to three hops, so one online device can settle a whole market's receipts.

### Core modules

| Path | Responsibility |
| --- | --- |
| `src/core/canonical.ts` | Stable, order-independent JSON serialization. Every signature is over canonical bytes. |
| `src/core/crypto.ts` | Ed25519 sign/verify, SPKI base64 keys, `keyId = sha256(publicKeyB64)[0..16]`. |
| `src/core/certificate.ts` | Mint and verify fixed-value issuer certificates offline. |
| `src/core/bloom.ts` | 2048-bit / 5-hash spent-note filter; OR-merge bounded to ~300 entries. |
| `src/core/ledger.ts` | Append-only device hash chain; any historical mutation breaks verification. |
| `src/core/risk.ts` | `ACCEPT` / `CAUTION` / `REJECT` policy engine with confidence score. |
| `src/core/intent.ts` | Checksummed, base64url canonical JSON intents for QR / BLE / text. |
| `src/wallet/wallet.ts` | Payer: consent gate, AFA gate, deterministic ascending-serial note selection. |
| `src/merchant/terminal.ts` | Offline acceptance and bounded receipt gossip. |
| `src/clearing/engine.ts` | Signature re-verification, idempotency, note-id uniqueness, flags and alerts. |
| `src/server/*` | HTTP routes, auth sessions, admin serializers, SNSX bank ledger and same-phone link enforcement. |
| `public/js/admin.js` | The complete web control room; versioned with `?v=20261125e` and served `no-store`. |
| `android/nadi/`, `android/bank/` | The two Kotlin clients. |

---

## 3. Repository map

```text
.
├── src/
│   ├── core/        canonical JSON, Ed25519, certificates, Bloom, ledger, risk, intents
│   ├── wallet/      payer wallet and note lifecycle
│   ├── merchant/    terminal acceptance and gossip
│   ├── clearing/    settlement, idempotency, alerts, disputes
│   ├── server/      HTTP API, sessions, admin, SNSX bank, SQLite
│   └── demo/        deterministic scenario generator
├── public/
│   ├── admin.html / css / js   web-only control room
│   ├── app.html / js           legacy web shell (not served; /app is 410)
│   └── vendor/                 vendored crypto/QR helpers
├── android/
│   ├── nadi/        Nadi Pay Kotlin client
│   └── bank/        SNSX Bank Kotlin client
├── test/            30-test Node integration suite
├── scripts/         smoke.ts fresh-user E2E, parity.ts browser-crypto parity
├── docs/            ARCHITECTURE · PROTOCOL · THREAT_MODEL · COMPLIANCE · DEPLOYMENT · RBI_DEMO_SCRIPT
├── dist/            installable APK artifacts
├── Dockerfile / docker-compose.yml
└── RIGHTS.md        binding restricted-rights notice
```

---

## 4. Run locally

Requires Node **23+** (Docker image uses `node:26-alpine`).

```bash
npm install
npm start
# Admin:  http://localhost:8787/admin
# Health: http://localhost:8787/health
# Meta:   http://localhost:8787/api/meta
```

Or with Docker:

```bash
docker compose up -d --build
curl http://127.0.0.1:8000/health
```

### Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8787` | HTTP listen port. |
| `NADI_HOST` | `0.0.0.0` | Bind address; set `127.0.0.1` behind a local proxy. |
| `NADI_DB` | `data/nadi.db` | SQLite path. Runtime databases are **never committed**. |

The schema is additive and forward-compatible (`CREATE TABLE IF NOT EXISTS`). The live database, tunnel credentials, production keys and device keystores are deliberately excluded from this repository.

---

## 5. The fresh-user flow

This is the real onboarding path exercised by the automated smoke test:

1. **Nadi Pay sign-in** with a new 10-digit mobile → OTP `123456` → server returns `requiresName` → user enters name → verify again.
2. **Consent + sandbox KYC** from *Profile & KYC*. Wallet remains empty and SNSX Bank shows **unlinked**.
3. **Add money is blocked** until a same-mobile SNSX Bank link exists. The server compares `users.phone` for both accounts; cross-mobile links are rejected.
4. **SNSX Bank sign-in with the exact same mobile** → create a **customer** account → **Add money (admin approval)** → request appears in `/admin → Money requests`.
5. **Admin approves** once. The virtual ledger is credited exactly once, with a ledger transaction and audit record. Rejection credits nothing.
6. **Nadi Pay sends a link request** for that same-mobile account → **SNSX Bank accepts/rejects**. Admin also sees every link request and decision.
7. **Nadi Pay loads notes** with PIN `1234`. The specifically linked SNSX account is debited and bank-signed ₹500/₹200/₹100 certificates are minted.
8. **Pay offline** → `NADIWEB1.<checksum>.<base64url>` intent → merchant verifies offline → receipt gossip → online settlement.

Reload, relink and unlink flows preserve this invariant: **no active same-phone bank link, no note loading.**

---

## 6. Admin control room

`admin` / `nadi-admin` unlocks a single operational surface with:

- live KPIs: GMV, offline share, float, users, merchants, tills, open risk, alerts and disputes;
- every user profile, device key id, trust score, KYC, consent and bank identity;
- every payment with payer, payee, amount, channel, risk decision and settlement reference;
- every note and its full tracking history: owner, status, spent-in, issuance and expiry;
- risk flags, alerts, disputes, settlements and merchant terminals;
- SNSX bank accounts with a **detail drawer** containing holder details, ledger, link history, link requests, money requests and related audit;
- bank links, pending link requests and same-mobile verification;
- money-add requests with approve/reject and exactly-once crediting;
- full audit trail and CSV exports for bank accounts, links, link requests, money requests and notes.

The UI is deliberately hardened against stale cache: admin assets are served with `cache-control: no-store`, the HTML references `?v=20261125e`, and navigation during an in-flight load is queued so the newest page always wins.

---

## 7. Protocol internals

All signed objects use **stable canonical JSON**. Amounts are integer paise.

### Value certificate

```json
{
  "v": 1,
  "kind": "nadi-cert",
  "id": "sha256(issuer + issuerKeyId + payer + serial + value + issuedAt + domain)",
  "serial": 12,
  "issuer": "16-hex issuer key id",
  "payer": "payer device key id",
  "value": 20000,
  "profile": "rbi-offline",
  "issuedAt": 1730000000000,
  "expiresAt": 1730604800000,
  "sig": "base64 Ed25519 signature"
}
```

The signature covers every field except `id` and `sig`. Verification is fully offline against the cached issuer public key.

### Payment intent

```json
{
  "v": 1,
  "kind": "nadi-payment",
  "token": { "...certificate..." },
  "amount": 20000,
  "payee": "merchant key id",
  "memo": "chai",
  "ts": 1730000001000,
  "nonce": "24-hex nonce",
  "payerSig": "base64 Ed25519 signature"
}
```

Wire encoding:

```text
NADIWEB1.<8 hex checksum of canonical payload>.<base64url(canonical JSON)>
```

The checksum is a transport guard, not a security control. The payer signature covers the immutable payment fields; the merchant receipt signature covers `{v, kind, payment, acceptedAt}` only, leaving `hops` and `meshConfidence` as untrusted routing metadata.

### Acceptance state machine

```text
issuer cert fails              → REJECT
payer signature fails          → REJECT
amount > per-transaction cap   → REJECT
instrument cap exceeded        → REJECT
expired / clock skew           → REJECT or CAUTION
exact spent set hit            → REJECT (definitive double spend)
Bloom filter hit               → REJECT (suspected double spend)
no mesh peers + large note     → CAUTION
otherwise                      → ACCEPT
```

A Bloom false positive causes a declined sale, never a silent accept. That asymmetry is intentional: a lost sale is recoverable, an accepted double spend is not.

### Clearing

1. Re-verify receipt and payer signatures.
2. Re-verify the certificate at settlement time.
3. Payment id already accepted → idempotent duplicate, no value moved twice.
4. Note id already mapped to a different payment id → `DOUBLE_SPEND` flag + payer alert; first submission wins.
5. Otherwise call the sandbox settlement adapter, record reference, alerts and dispute eligibility.

---

## 8. Data model highlights

| Table / family | Stores |
| --- | --- |
| `users`, `sessions`, `otp_codes` | Identity, roles, phone, consent, KYC, trust, device key id, sessions. |
| `notes`, `note_events` | Fixed-value certificates, owner, status, spent-in payment, full lifecycle events. |
| `payments`, `settlements`, `flags`, `alerts`, `disputes` | Payment ledger, clearing references, risk decisions, notices and grievance records. |
| `bank_accounts`, `bank_txns` | Virtual SNSX ledger with hash-chained-style transaction history. |
| `bank_links`, `bank_link_requests` | Same-mobile Nadi ↔ SNSX linkages and accept/reject workflow. |
| `bank_money_requests` | Customer add-money requests and admin decisions. |
| `merchant_terminals`, `config`, `audit_log` | Acceptance devices, issuer key config and tamper-evident audit. |

---

## 9. Android release artifacts

Both modules pass lint and assemble in a single Gradle invocation. The compiled binaries are attached to the **private GitHub Release `v1.0.0`** in this repository; local copies remain in `dist/` for installation. Large binaries are intentionally kept out of the Git tree so clones stay fast. See [`dist/README.md`](dist/README.md).

```bash
export JAVA_HOME=/path/to/jdk-17
export GRADLE=/path/to/gradle-8.11.1/bin/gradle

$GRADLE -p android \
  :nadi:lintDebug :nadi:assembleDebug :bank:lintDebug :bank:assembleDebug --no-daemon

cp android/nadi/build/outputs/apk/debug/nadi-debug.apk dist/nadi-pay-android.apk
cp android/bank/build/outputs/apk/debug/bank-debug.apk dist/snsx-bank-android.apk
shasum -a 256 dist/nadi-pay-android.apk dist/snsx-bank-android.apk
```

| Artifact | SHA-256 |
| --- | --- |
| `dist/nadi-pay-android.apk` | `0bb00d760c5a4e3ceb3529392c110916993d85e67f55a73dbb7fa6818931b05c` |
| `dist/snsx-bank-android.apk` | `6e074bfabb2208afc7981d374e846a9a95ca8d19c5986dd2c1f85d63a9205779` |

Both apps point at the configured backend base URL. Override it at build time in the Retrofit/OkHttp configuration when testing locally.

---

## 10. Verification

```bash
npm test      # 30 tests, 0 failures
npm run smoke # fresh user → consent → KYC → bank credit → link → notes → pay → settle → flag
npm run parity # browser crypto vs server verification → PARITY OK
```

The smoke flow uses a throwaway database and proves the complete fresh-user path, including admin approval, same-mobile linking, signed-note loading, idempotent resync and double-spend detection.

The parity flow runs the exact `public/js/nadi-web.js` module in Node with vendored TweetNaCl, then has the server verify those signatures, receipts and offline risk decisions.

Live surface checks:

```bash
curl -fsS <base-url>/health
curl -fsS <base-url>/api/meta
curl -s -o /dev/null -w '%{http_code}\n' <base-url>/admin   # 200
curl -s -o /dev/null -w '%{http_code}\n' <base-url>/app     # 410
curl -sI <base-url>/admin | grep -i cache-control           # no-store
```

A controlled headless-browser scenario was also run against the deployed admin console: sign-in, then click through **Bank accounts**, **Bank links**, **Link requests**, **Money requests**, **Notes & tracking** and **Overview**. All steps completed, all admin API responses were `200`, and there were no console or page errors.

---

## 11. API surface

```text
Auth/profile
/api/auth/otp · /api/auth/verify · /api/me · /api/auth/logout
/api/device/register · /api/demo/bootstrap
/api/profile/role · /api/profile/consent · /api/profile/kyc

Nadi Pay
/api/meta · /api/wallet · /api/wallet/topup · /api/wallet/alerts
/api/wallet/disputes · /api/merchants · /api/merchant/terminals
/api/merchant/summary · /api/sync/receipts · /api/transactions

SNSX Bank
/api/bank/accounts · /api/bank/accounts/:id · /api/bank/transactions
/api/bank/link-state · /api/bank/link-request
/api/bank/link-requests · /api/bank/link-requests/:id/accept
/api/bank/link-requests/:id/reject · /api/bank/link · /api/bank/unlink
/api/bank/money-requests

Admin
/api/admin/login · /api/admin/overview · /api/admin/users
/api/admin/transactions · /api/admin/notes · /api/admin/flags
/api/admin/alerts · /api/admin/disputes · /api/admin/settlements
/api/admin/terminals · /api/admin/bank-accounts · /api/admin/bank-accounts/:id
/api/admin/bank-accounts/:id/status · /api/admin/bank-links
/api/admin/bank-links/:id/revoke · /api/admin/bank-link-requests
/api/admin/money-requests · /api/admin/money-requests/:id/approve
/api/admin/money-requests/:id/reject · /api/admin/audit · /api/admin/config
/api/admin/export/:type
```

---

## 12. Deployment notes

- The backend listens on plain HTTP; terminate TLS at your proxy or tunnel.
- Keep all tunnel tokens, account identifiers, launch-agent definitions and production keys outside this repository.
- Use a dedicated hostname and ingress for this service. Do not repoint unrelated DNS or tunnels.
- Mount a persistent volume for `NADI_DB`. Do not commit the runtime database.
- The admin console is the only public web surface; `/app` intentionally returns `410`.
- Admin static assets are `no-store` and cache-busted so a stale console cannot survive a redeploy.

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for the full operational runbook and [`docs/RBI_DEMO_SCRIPT.md`](docs/RBI_DEMO_SCRIPT.md) for the 90-second walkthrough.

---

## 13. Security posture and honest limits

### Runtime and admin surface

- Admin sign-in is throttled (10 failures / 15 minutes per source IP) and every failure is written to the audit trail.
- No credential hints are returned by `/api/meta` or rendered in the admin login shell.
- All responses send `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and a restrictive `Permissions-Policy`.
- Admin assets are `no-store`; navigation refreshes are queued so a stale console cannot overwrite a newer one.
- The live deployment uses its own strong admin password. The credential in this README is the **source/demo seed value only** and is intentionally left as-is in the repository.

### Android clients

- Both APKs are built with **R8 minification and resource shrinking enabled** in the distributed (non-debuggable) variant. Debugger attachment is disabled at the manifest level.
- OkHttp **certificate pinning** pins the service chain by SPKI SHA-256. Multiple pins (leaf, issuing CA, root) allow certificate rotation while rejecting an unrelated CA or TLS-intercepting proxy.
- A runtime integrity gate checks the APK's signing-certificate digest and common root/test-build markers. A repackaged or rooted install shows a blocking notice instead of the app.
- Wire models are exempted from name obfuscation so Gson/Retrofit keep working; UI and protocol internals are renamed.

### Protocol and honesty

- Ed25519 signatures over canonical bytes; no signature covers mutable gossip metadata.
- Issuer keys are generated into the runtime database in this sandbox; a real deployment must use an HSM with rotation and revocation.
- Device keys are app-generated; a real deployment must use a secure element/TEE.
- Notes carry pseudonymous key ids, never Aadhaar, card data, CVV or account numbers.
- Accepted note ids are capped, short-lived and bounded by ₹500 per transaction / ₹2,000 per instrument in the `rbi-offline` profile.
- The settlement adapter is a mock. There is **no** UPI/NPCI/RBI authorisation, no real funds and no regulatory approval.
- **No system is uncopyable or unhackable.** Obfuscation, pinning and root checks raise the cost of tampering but cannot stop an attacker who controls the device. Distribution control (private repo, private Release, no licence, rights notice) and independent review remain essential.
- Known production gaps: remote key revocation, signed issuer-key directory, rate-limited filter exchange, formal gossip-coverage analysis and independent penetration testing.

See [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) and [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md).

---

## 14. Legal and rights

**Copyright © 2026 Satya Narayan Sahu. All rights reserved.**

This is a **private, restricted, unlicensed** repository. No licence is granted to anyone. Without prior express written permission from Satya Narayan Sahu, no person or entity may use, copy, clone, fork, publish, modify, distribute, reverse engineer, commercialise or create derivative works from any part of this Work.

Third-party dependencies retain their own licences; those licences do not grant any rights over the original Work.

**Full notice: [`RIGHTS.md`](RIGHTS.md). No permission is granted by default. Use is strictly restricted.**
