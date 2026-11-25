# Threat model

## The unavoidable truth

In a fully offline, face-to-face system, no device can know the global state of a note. A determined attacker with physical access to two victims can always attempt to spend the same note twice before either victim syncs. Every offline scheme — cash, EMV offline, UPI Lite, offline CBDC — lives with this. The engineering goal is to make the attempt unprofitable and detectable.

## Defences, layered

| Attack | Defence | Residual risk |
| --- | --- | --- |
| Forge a note | Ed25519 issuer signature over canonical bytes; offline verification against cached issuer key | Compromised HSM key — mitigated by rotation |
| Alter amount or payee | Signature covers amount and payee; `id` is content-derived | None without key compromise |
| Replay a payment at the same merchant | Merchant's exact spent set; no false positives | None |
| Spend same note at two merchants | Bloom filter swapped at physical encounters; online token-id uniqueness check | Merchants who never meet before the attack — bounded by note value and caps |
| Cherry-pick notes to maximize double spend | Deterministic ids, ascending-serial spending, short expiry | Dishonest wallet software can still try; ledger + alerts expose it |
| Impersonate a merchant | Payee key id in signed payment; payee signature on receipt | Requires key theft; secure element recommended |
| Flood merchants with fake filters to cause false declines | Filter capacity bound; merge only when estimated cardinality fits; refresh oldest filters | Denial-of-service research problem; trust weighting is future work |
| Tamper with local ledger | Hash chain verified at clearing | None detectable |
| Submit the same receipt many times | Idempotency by payment id | None |
| Clock manipulation | Clock-skew check → CAUTION | Small skews tolerated; bounded by note expiry |
| Device theft | Offline float cap (₹2,000 / ₹5,000), short note expiry, revocation list (production) | Up to the cap before revocation |
| Data leakage | Pseudonymous key ids only; no PII in offline payload | Network-level metadata in production needs DPDP controls |

## Why a Bloom false positive is safe

A Bloom filter may say "seen" for a note that was never spent. Nadi treats that as a **decline**, not a silent accept. The cost is a lost sale and a slightly annoyed customer who pays with a different note; the avoided cost is an unrecoverable double spend. This is the correct asymmetry for a low-value retail rail.

## Liability placement

RBI's offline framework places technical/security liability at the merchant end on the acquirer. Nadi's receipt signatures and hash-chained merchant ledgers give the acquirer auditable evidence of what the terminal accepted and when. The payer's consent record and alert log support the limited-liability and Ombudsman processes.

## Known gaps to close before production

- Secure-element key storage and remote revocation.
- Signed, dated issuer-key directory with rotation.
- Rate-limited filter exchange to resist poisoning.
- Reproducible, audited randomness for note ids.
- Formal analysis of gossip coverage for different market geometries.
- Penetration testing of the clearing service and key publication endpoint.
