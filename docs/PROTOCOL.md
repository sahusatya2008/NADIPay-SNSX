# Nadi protocol (v1)

All objects are encoded as JSON with **stable field ordering** and signed with Ed25519 over the canonical bytes. Amounts are integer paise.

## 1. Value certificate (digital note)

Issued only online, by a regulated issuer, after consent and AFA.

```json
{
  "v": 1,
  "kind": "nadi-cert",
  "id": "sha256(issuer+issuerKeyId+payer+serial+value+issuedAt+domain)",
  "serial": 12,
  "issuer": "issuer key id (16 hex chars)",
  "payer": "payer device key id",
  "value": 20000,
  "profile": "rbi-offline",
  "issuedAt": 1730000000000,
  "expiresAt": 1730604800000,
  "sig": "base64 Ed25519 signature"
}
```

The signature covers every field **except `id` and `sig`**. Verification is offline using the issuer's public key.

## 2. Payment intent

Created offline by the payer for exactly one note.

```json
{
  "v": 1,
  "kind": "nadi-payment",
  "id": "sha256(unsigned fields + domain)",
  "token": { "...certificate..." },
  "amount": 20000,
  "payee": "merchant key id",
  "memo": "chai",
  "ts": 1730000001000,
  "nonce": "24 hex chars",
  "payerSig": "base64 Ed25519 signature"
}
```

The signature covers every field **except `id` and `payerSig`**. The whole object is encoded as:

```
NADI1.<8 hex chars of sha256(payload)>.<base64url(canonical JSON)>
```

A `nadi://pay?d=...` URI wrapper is provided for QR scanners. For IVR/audio, the string is split into 12-character chunks.

## 3. Receipt

Signed by the merchant upon acceptance. Carried by gossip.

```json
{
  "v": 1,
  "kind": "nadi-receipt",
  "payment": { "...payment..." },
  "payeeSig": "base64 Ed25519 signature",
  "acceptedAt": 1730000002000,
  "hops": 0,
  "meshConfidence": 0.76
}
```

The signature covers only `{v, kind, payment, acceptedAt}` — `hops` and `meshConfidence` are mutable routing metadata and are not trusted for authorization.

## 4. Spent-note filter (Sathi mesh)

- Bloom filter: **m = 2048 bits (256 bytes), k = 5 hashes**, double-hashed with SHA-256.
- Each accepted note id is added locally and to the filter.
- On a BLE encounter, two devices:
  1. OR their filters (only if the merged estimated cardinality stays under 300).
  2. Copy unseen receipts with `hops + 1`, dropping any with `hops >= 3`.
- The filter produces false positives but never false negatives for notes that were added. A filter hit therefore means "definitely suspicious or possibly a collision" — the merchant declines and asks for another note.

## 5. Acceptance state machine

```
verify certificate (offline) ──fail──► REJECT
verify payer signature ───────fail──► REJECT
amount <= per-txn limit ──────fail──► REJECT
outstanding <= cap ───────────fail──► REJECT
not expired / clock sane ─────fail──► REJECT/CAUTION
exact spent set ───────────────hit───► REJECT (definitive)
gossip filter ─────────────────hit───► REJECT (suspected)
no mesh peers + large note ──────────► CAUTION
otherwise ───────────────────────────► ACCEPT
```

`CAUTION` is accepted only under an explicit merchant policy flag, and is always recorded.

## 6. Clearing

1. Verify receipt signatures.
2. Verify certificate at settlement time.
3. If payment id already settled → idempotent no-op.
4. If token id already mapped to a different payment id → `DOUBLE_SPEND` flag + payer alert; first submission wins.
5. Otherwise call `SettlementAdapter.credit()` and record the settlement ref, alerts and dispute eligibility.

## 7. Key lifecycle (production)

- Issuer keys in an HSM; rotate by publishing a new key id and keeping old public keys until all notes issued under them expire.
- Device keys generated in a secure element/TEE; compromised device keys are revoked through a published revocation list (not yet implemented in the sandbox).
- Public keys are distributed through a signed directory at top-up time and cached offline.
