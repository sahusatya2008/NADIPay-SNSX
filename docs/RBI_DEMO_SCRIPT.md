# RBI Sandbox — Demo Script (90 seconds)

This is the walkthrough used for the Reserve Bank of India sandbox demonstration of **Nadi Pay**. The customer and bank experiences are Android apps; the browser is only the admin control room.

## Pre-flight

```bash
npm install
npm test            # 30/30 expected
npm start           # admin control room at http://localhost:8787/admin
```

Install the current release APKs on the demo devices:

| Artifact | SHA-256 |
| --- | --- |
| `dist/nadi-pay-android.apk` | `ee1e511d69976dc2968671eacad0f8377a81dde0678b5113f4b030f3c50c416d` |
| `dist/snsx-bank-android.apk` | `eb671920ea9ce6ba91299524d4c9d4c4343c034b2d264d37dc3f1fa622aef544` |

Both apps use `https://payments.snsx.earth/` (or the local server URL during development). Demo OTP is `123456`, PIN is `1234`, admin is `admin` / `nadi-admin`.

> A new phone number starts fresh: no consent, no KYC, no balance and no notes. The older seeded demo numbers still work for a short walkthrough, but they are no longer auto-loaded for new users.

## The script

### Step 1 — Fresh Nadi Pay user

1. Open **Nadi Pay** and sign in with a new 10-digit mobile number.
2. Enter OTP `123456`. The app asks for a name only for new numbers; enter the holder name and verify again.
3. Complete **offline consent** and **sandbox KYC** (PAN `ABCDE1234F`, Aadhaar `123456789012`) from *Profile & KYC*.
4. Observe the home card: **SNSX Bank unlinked**, float ₹0, and **My notes** is empty.
5. Tap *Load notes* and confirm loading is blocked until a same-mobile SNSX Bank account is linked.

### Step 2 — Same-mobile SNSX Bank account and admin-approved credit

1. Open **SNSX Bank** and sign in with the **exact same mobile number** (new users also enter a name after first OTP).
2. Create a **customer** demo bank account with the same holder name.
3. Tap **Add money (admin approval)**, enter ₹1,000 and a reason, and submit.
4. Open `https://payments.snsx.earth/admin` → **Money requests**. The request is visible with holder, mobile, account, amount and reference.
5. Tap **Accept** and confirm. The virtual SNSX Bank ledger is credited once and a ledger transaction plus audit entry are recorded. Rejected requests credit nothing.
6. Refresh **SNSX Bank**; the new balance and approved request status are visible.

### Step 3 — Link request, acceptance and relink behaviour

1. In **Nadi Pay**, tap **Link SNSX Bank / send request**. The same-mobile account is listed.
2. Choose the account and tap **Send link request to SNSX Bank**.
3. In **SNSX Bank**, open **Nadi Pay link requests** and tap **Accept**. Rejecting keeps Nadi Pay unlinked.
4. Refresh **Nadi Pay**: the home card now shows **SNSX Bank linked** with bank name, account number and IFSC.
5. Point out the admin **Link requests** page: it shows both phones, the account, status and decision time. Cross-mobile links are rejected server-side.
6. Optional control check: unlink in SNSX Bank, confirm Nadi Pay blocks loading again, then relink and confirm linked state and bank-dependent actions return.

### Step 4 — Customer loads real signed notes

1. In **Nadi Pay**, tap **Load notes**, enter ₹1,000 (multiples of ₹10, ₹2,000 cap) and PIN `1234`.
2. Expected: the specifically linked SNSX Bank account is debited, the wallet float increases, and fixed-value bank-signed certificates (₹500/₹200/₹100 mix) are created.
3. Open **My notes**: every certificate belongs to this signed-in user. A fresh account has none.

### Step 5 — Customer pays a shop (offline, fully signed)

1. Tap **Pay a shop**.
2. Pick a merchant (for a single-phone demo, the self terminal appears as a merchant).
3. Enter amount `₹500` (per-transaction offline cap).
4. Tap **Review payment** → **Sign & generate code**.
5. Expected: a QR/intent containing `NADIWEB1.<checksum>.<base64url payload>`.
6. The intent payload contains: `v:1, kind:"nadi-payment", token:{bank-signed cert}, amount:50000, payee:terminalKeyId, memo, ts, nonce, payerSig`.

### Step 6 — Merchant accepts offline

1. Switch the profile to merchant/both (merchant terminals are provisioned by the backend).
2. **Accept payment** → scan or paste the payment intent → **Verify & accept offline**.
3. Expected: payment accepted with both signatures verified and spent-set checked.
4. Tap **Settle now** when the device is online.

### Step 7 — Settlement

1. Clearing engine re-verifies issuer certificate + payer signature + merchant receipt signature.
2. Note status → `spent`, payment status → `settled`, settlement ref `NADI…`, merchant bank balance credited via simulated UPI adapter.
3. Resubmit the same receipt → idempotent duplicate (no value moved twice).

### Step 8 — Double-spend defence

1. Open **Risk lab**.
2. **Replay the same note** at a second till → expected **REJECT** (suspected double spend), or via mesh.
3. Web admin console → **Risk flags** → `DOUBLE_SPEND` → resolve with note-closure instructions.

### Step 9 — Admin control room

Open `https://payments.snsx.earth/admin` (demo `admin` / `nadi-admin`). Watch: GMV, offline share, notes and tracking events, open flags, alerts, disputes, settlements, terminals, SNSX bank accounts, bank links, link requests, money requests, audit trail and CSV exports. Bank account rows open a detail drawer containing holder details, account ledger, link history, link/money requests and related audit records.

## Talking points for the RBI panel

- Fresh users start with no preloaded demo state; all notes shown are the certificates actually owned by that signed-in user.
- Same-mobile-only bank linkage is enforced server-side; Nadi Pay cannot load money while unlinked.
- Customer bank credits are admin-approved and produce a single virtual ledger credit plus an auditable transaction.
- Offline payment at ₹500 within RBI caps; instrument cap ₹2,000; note validity 7 days.
- **Two Ed25519 signatures** (bank-issued certificate + device payer signature) verified on-device; no network needed to verify.
- **Offline double-spend defence**: exact spent set (definitive) + Sathi mesh Bloom filter (~256 B, 5 hashes, ~1% FPR) (probabilistic) + online reconciliation (authoritative).
- Settlement idempotent, hash-chained ledger, alerts, disputes, audit.
- Honest limits: sandbox keys, simulated UPI, no NPCI/RBI authorisation, no real funds.

## Expected console / API outputs

```
fresh user        notes 0 · bank link inactive · topup blocked
admin money decision  APPROVED · ledger credit recorded once
bank link decision    ACCEPTED · same mobile number
loaded notes       10 signed certificates · float Rs 1,000
merchant decision    ACCEPT (confidence 0.76)
ATTACK: the same note presented at another stall
merchant decision    REJECT (confidence 0.08)
reason               note appears in nearby merchants' spent-note filter
batch uploaded by ONE device   4 receipts from 3 offline merchants
cleared              4 payments
settled value        Rs 1,000
```
