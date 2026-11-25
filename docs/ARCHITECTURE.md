# Nadi architecture

## The problem in one sentence

A payment system must answer "has this money already been spent?" — and offline, no one can answer that authoritatively. Nadi does not pretend to solve that with magic; it makes the question cheap to ask locally, bounds the damage when the answer is wrong, and settles authoritatively later.

## Three planes

```
        ONLINE (rare)                      OFFLINE (the common case)
 ┌────────────────────────┐         ┌────────────────────────────────────┐
 │ Regulated issuer/bank  │         │  Payer phone        Merchant device │
 │  • KYC + consent       │  mint   │  ┌────────┐          ┌───────────┐  │
 │  • AFA at top-up  ─────┼────────►│  │ notes  │  QR/BLE  │ ledger    │  │
 │  • HSM signing keys    │         │  │ ledger │─────────►│ spent set │  │
 └───────────┬────────────┘         │  └────────┘  intent  │ bloom     │  │
             │                      │       │             │ receipts  │  │
             ▼                      │       └── hash-chain└─────┬─────┘  │
 ┌────────────────────────┐         │                            │        │
 │ Clearing service       │◄────────┼──── receipts (gossip) ─────┘        │
 │  • idempotent submit   │  online │                                     │
 │  • double-spend flags  │         │  merchant ◄──BLE──► merchant         │
 │  • settlement adapter  │         │  (256-byte spent-note filter swap)  │
 │  • alerts + disputes   │         └────────────────────────────────────┘
 └────────────────────────┘
```

## Components

### Core (`src/core`)

- **`crypto.ts` / `canonical.ts`** — Ed25519 signatures over *stable-serialized* JSON. Every signed object is canonical, so a phone in Hindi and a server in English compute the same bytes. Signatures are the root of offline verification.
- **`certificate.ts`** — the issuer mints fixed-value notes. Note ids are deterministic from `(issuer, payer, serial)`, and verification is entirely offline using the issuer's public key.
- **`money.ts`** — all amounts are integer paise. Top-ups are decomposed into a deliberate mix of ₹100/₹200/₹500 notes so exact change is almost always possible without a merchant minting value.
- **`bloom.ts`** — fixed 2048-bit / 5-hash set of spent note ids. About 256 bytes, ~1% false positive rate at ~250 entries. Merged with bitwise OR.
- **`ledger.ts`** — append-only hash chain per device. Any mutation of history breaks the chain, which the clearing service verifies on upload.
- **`risk.ts`** — on-device policy engine. Enforces certificate validity, payer signature, RBI per-transaction and instrument caps, expiry, exact spent set, mesh evidence and clock sanity. Returns `ACCEPT`, `CAUTION` or `REJECT` with a confidence score.
- **`intent.ts`** — payment payload as a checksummed, base64url, canonical-JSON string. QR, BLE, SMS or audio-chunk friendly.

### Wallet (`src/wallet`)

The payer device. It cannot spend until explicit consent is recorded; it cannot replenish without an AFA flag. `pay()` selects notes in ascending serial order to make exact change — this removes the payer's ability to cherry-pick which certificate to reuse, which is what makes deterministic double-spend attacks harder.

### Merchant (`src/merchant`)

`acceptPayment()` is entirely offline. It verifies two signatures, the issuer certificate, all applicable limits, the merchant's own exact spent set, and the gossip filter. `encounter()` models a BLE contact: the two devices OR their filters and copy unseen receipts forward with an incremented hop count (capped at 3).

The crucial design choice: a **Bloom hit is a REJECT, not a silent accept**. False positives are possible (~1%), so a legitimate customer may occasionally be asked for a different note. That is a deliberate trade — a shopkeeper's lost sale is recoverable, an accepted double spend is not.

### Clearing (`src/clearing`)

Idempotent by payment id, double-spend-aware by token id. The same receipt may arrive from five different phones; only the first settles. A second payment against the same note is flagged and generates a payer alert. `SettlementAdapter` is the seam to a real regulated rail; the bundled adapter is a sandbox mock.

## Design decisions worth calling out

**Why notes instead of a divisible balance?** A balance requires the offline device to know "how much is left", which is exactly the fact a disconnected device cannot verify. Fixed-value bearer notes turn an unbounded trust problem into many small bounded ones.

**Why proximity-only?** RBI's offline framework requires it, and it is also the security model: a double-spend attacker has to physically move between victims, and physical movement is what the gossip mesh exploits.

**Why gossip receipts as well as gossip spent-sets?** The spent-set filter prevents fraud. The receipt forwarding solves a different problem: settlement shouldn't wait for each individual merchant to find internet. A single online device can submit everything the market has seen.

**Why sign only immutable receipt fields?** `hops` changes every time a receipt is forwarded. If it were inside the signed payload, gossip would invalidate signatures. The payee signs `{payment, acceptedAt}`; `hops` and `meshConfidence` are unverified routing metadata.

## Scale notes

- A 256-byte filter is small enough for BLE advertisement follow-ups and QR payloads.
- Filter capacity is bounded; once full, merchants stop merging new peers' filters rather than let false positives explode. Exact local spent sets never expire within a note's validity window.
- Receipt gossip is capped at 3 hops and deduplicated by payment id, so storage and bandwidth stay bounded.
- Clearing is idempotent, so replaying the whole mesh is harmless.
