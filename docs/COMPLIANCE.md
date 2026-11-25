# Legal and regulatory grounding (India)

> This document is an engineering analysis, not legal advice. Any real deployment must be authorised by RBI and reviewed by Indian counsel.

## The rule that makes this possible

RBI's **Framework for Facilitating Small Value Digital Payments in Offline Mode** (RBI/2021-22/146, 3 January 2022, updated 24 August 2023 and 4 December 2024, issued under sections 10(2) and 18 of the Payment and Settlement Systems Act, 2007) explicitly permits offline digital payments. Its requirements and Nadi's implementation:

| RBI requirement | How Nadi addresses it |
| --- | --- |
| Offline payments allowed using any channel/instrument | Signed intents over QR / BLE / text; no proprietary hardware required |
| **Face-to-face (proximity) mode only** | Intents are exchanged only via QR/BLE/audio between co-located devices; no remote payee URLs |
| No AFA required for the offline transaction | `pay()` and `acceptPayment()` never ask for a PIN |
| Explicit customer consent to enable offline | `enableOffline()` records a versioned, timestamped `ConsentRecord` in the payer's ledger |
| Upper limit ₹500/txn, ₹2,000 total per instrument (non-UPI-Lite); ₹1,000/₹5,000 for UPI Lite | `PROFILES` encodes both; `risk.ts` and `mintCertificates()` enforce them; notes never exceed the per-txn cap |
| Replenishment only online with AFA | `topUp()` refuses unless `afaOk === true`; documented as an online-only call |
| Issuer alerts as soon as details are received | Clearing queues `DEBIT`/`SETTLED` alerts per key id; `/v1/alerts/:keyId` delivers them when the device reconnects |
| Acquirer liable for technical/security issues at merchant end | Architecture assumes an RBI-authorised acquirer sponsor; merchant-side acceptance logic is auditable and ledgers are tamper-evident |
| RBI limited customer liability rules apply | Disputes and flags are recorded with timestamps and reasons; designed to feed the statutory process |
| Customer recourse to RBI Integrated Ombudsman | Dispute records carry payer id, payment id, reason and time — the evidence needed for the Ombudsman route |

## Other applicable law and standards

- **Payment and Settlement Systems Act, 2007** — only authorised PSOs/PSPs may operate a payment system. Nadi is a protocol and reference implementation; a deployment must be operated by/behind an authorised entity.
- **Prepaid Payment Instruments (PPI) Master Direction, 2021** — if the offline float is a PPI, KYC, loading limits, refunds and reporting apply. Nadi's note model maps naturally to a PPI float, but the sandbox does not implement KYC.
- **Information Technology Act, 2000** — electronic signatures and evidentiary value. Ed25519 signatures, hash-chained ledgers and stable canonical encoding are designed as admissible audit evidence, subject to counsel review.
- **Digital Personal Data Protection Act, 2023** — data minimisation by design: notes carry pseudonymous device key ids, never Aadhaar, names, phone numbers or account numbers. Data retained is payment id, token id, payee/payer key ids, amount and timestamps. A production system needs a consent manager, retention schedule, breach process and data-principal rights workflow.
- **RBI UPI Lite / UPI Lite X** — Nadi is intentionally *not* UPI or UPI Lite. It is a complementary offline layer intended to interop with regulated rails at the clearing boundary. It must not be marketed as UPI without NPCI authorisation.
- **Anti-money-laundering** — KYC, transaction monitoring, STR filing and sanctions screening are out of scope of the sandbox and mandatory in production.

## What is deliberately excluded

- No Aadhaar or biometric data is stored or transmitted.
- No card data, CVV or account numbers in the offline payload.
- No cross-border transfer, no currency conversion, no crypto-assets.
- No interest, credit or lending is created by the offline float.
- No marketing or profiling use of payment data.

## Path to legitimate deployment

1. Partner with an RBI-authorised bank/PSP as issuer and acquirer.
2. Obtain the necessary authorisation / product approval for the offline instrument and limits, including NPCI integration if UPI branding or rails are used.
3. Move issuer keys to an HSM and device keys to a secure element; implement key revocation.
4. Implement full KYC/AML, consent management, DPDP rights handling and RBI reporting.
5. Replace `mockUpiAdapter` with a certified settlement interface; reconcile daily with the sponsor bank.
6. Independent security audit and RBI sandbox/pilot before public launch.
