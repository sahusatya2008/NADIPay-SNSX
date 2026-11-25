import { sha256 } from "../core/canonical.ts";
import { verifyCertificate, type IssuerRegistry } from "../core/certificate.ts";
import { verifyChain } from "../core/ledger.ts";
import type { Alert, LedgerEntry, Receipt } from "../core/types.ts";
import { verifyReceipt, type PayerResolver } from "../merchant/terminal.ts";
import type { SettlementAdapter } from "./settlement.ts";

export type ClearingRegistry = {
  issuerRegistry: IssuerRegistry;
  payerResolver: PayerResolver;
  payeeResolver: PayerResolver;
};

export type ClearingFlag = {
  paymentId: string;
  code: "INVALID_SIGNATURE" | "EXPIRED" | "DOUBLE_SPEND" | "UNKNOWN_TOKEN" | "DISPUTE";
  detail: string;
  ts: number;
};

export type ClearingReport = {
  submitted: number;
  accepted: number;
  duplicateNoops: number;
  settledCount: number;
  settledPaise: number;
  flags: ClearingFlag[];
  settlementRefs: string[];
};

export type SettledPayment = {
  paymentId: string;
  tokenId: string;
  payer: string;
  payee: string;
  amountPaise: number;
  settlementRef: string;
  settledAt: number;
};

export type ClearingEngine = {
  submitReceipts: (receipts: Receipt[], now?: number) => ClearingReport;
  verifyLedger: (entries: LedgerEntry[]) => { valid: boolean; count: number };
  raiseDispute: (paymentId: string, reason: string, raisedBy: string) => boolean;
  getAlerts: (keyId: string) => Alert[];
  settled: Map<string, SettledPayment>;
  flags: ClearingFlag[];
  disputes: Map<string, { reason: string; raisedBy: string; ts: number }>;
};

/**
 * Online clearing. Idempotent by payment id, double-spend-aware by token id,
 * and tolerant of the same receipt arriving from many phones via the mesh.
 */
export function createClearingEngine(registry: ClearingRegistry, adapter: SettlementAdapter): ClearingEngine {
  const settled = new Map<string, SettledPayment>();
  const seenTokens = new Map<string, string>(); // tokenId -> winning paymentId
  const flags: ClearingFlag[] = [];
  const disputes = new Map<string, { reason: string; raisedBy: string; ts: number }>();
  const alerts = new Map<string, Alert[]>();

  function alert(entry: Alert) {
    const list = alerts.get(entry.payer) ?? [];
    list.push(entry);
    alerts.set(entry.payer, list);
  }

  function flag(paymentId: string, code: ClearingFlag["code"], detail: string, ts: number) {
    flags.push({ paymentId, code, detail, ts });
  }

  return {
    settled,
    flags,
    disputes,

    verifyLedger(entries) {
      return { valid: verifyChain(entries), count: entries.length };
    },

    submitReceipts(receipts, now = Date.now()) {
      const report: ClearingReport = {
        submitted: receipts.length,
        accepted: 0,
        duplicateNoops: 0,
        settledCount: 0,
        settledPaise: 0,
        flags: [],
        settlementRefs: [],
      };

      for (const receipt of receipts) {
        const payment = receipt.payment;
        const id = payment.id;
        if (settled.has(id)) {
          report.duplicateNoops += 1;
          continue;
        }
        if (!verifyReceipt(receipt, registry.payerResolver, registry.payeeResolver)) {
          flag(id, "INVALID_SIGNATURE", "payer or payee signature failed verification", now);
          report.flags.push(flags.at(-1)!);
          continue;
        }
        const check = verifyCertificate(payment.token, registry.issuerRegistry, now);
        if (!check.ok) {
          flag(id, "EXPIRED", check.reason ?? "certificate check failed", now);
          report.flags.push(flags.at(-1)!);
          continue;
        }
        if (payment.amount !== payment.token.value) {
          flag(id, "INVALID_SIGNATURE", "payment amount does not match note face value", now);
          report.flags.push(flags.at(-1)!);
          continue;
        }

        const previous = seenTokens.get(payment.token.id);
        if (previous && previous !== id) {
          flag(id, "DOUBLE_SPEND", `same note already settled by payment ${previous}`, now);
          report.flags.push(flags.at(-1)!);
          alert({
            id: sha256(`${id}-double`),
            payer: payment.token.payer,
            kind: "DOUBLE_SPEND",
            message: "An offline note you spent was presented twice. The second acceptance was declined and flagged.",
            paymentId: id,
            ts: now,
            delivered: false,
          });
          continue;
        }

        const result = adapter.credit({
          ref: id,
          beneficiaryRef: payment.payee,
          amountPaise: payment.amount,
          purpose: `Nadi offline settlement ${payment.memo || ""}`.trim(),
        });

        seenTokens.set(payment.token.id, id);
        settled.set(id, {
          paymentId: id,
          tokenId: payment.token.id,
          payer: payment.token.payer,
          payee: payment.payee,
          amountPaise: payment.amount,
          settlementRef: result.ref,
          settledAt: result.ts,
        });
        report.accepted += 1;
        report.settledCount += 1;
        report.settledPaise += payment.amount;
        report.settlementRefs.push(result.ref);

        alert({
          id: sha256(`${id}-debit`),
          payer: payment.token.payer,
          kind: "DEBIT",
          message: `Offline payment of ${payment.amount} paise settled via ${result.rail}.`,
          paymentId: id,
          ts: now,
          delivered: false,
        });
        alert({
          id: sha256(`${id}-credit`),
          payer: payment.payee,
          kind: "SETTLED",
          message: `Merchant settlement ${result.ref} confirmed for ${payment.amount} paise.`,
          paymentId: id,
          ts: now,
          delivered: false,
        });
      }

      return report;
    },

    raiseDispute(paymentId, reason, raisedBy) {
      if (!settled.has(paymentId)) return false;
      disputes.set(paymentId, { reason, raisedBy, ts: Date.now() });
      const payment = settled.get(paymentId)!;
      alert({
        id: sha256(`${paymentId}-dispute`),
        payer: payment.payer,
        kind: "DISPUTE",
        message: `Dispute opened on payment ${paymentId}: ${reason}`,
        paymentId,
        ts: Date.now(),
        delivered: false,
      });
      return true;
    },

    getAlerts(keyId) {
      return alerts.get(keyId) ?? [];
    },
  };
}
