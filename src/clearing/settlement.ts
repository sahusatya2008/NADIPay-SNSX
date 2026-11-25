export type CreditInstruction = {
  ref: string;
  beneficiaryRef: string;
  amountPaise: number;
  purpose: string;
};

export type SettlementResult = {
  ref: string;
  rail: string;
  status: "SETTLED";
  ts: number;
};

/**
 * Plug-in boundary to a real regulated rail. A production deployment implements
 * this against an RBI-authorised PSP / NPCI UPI or IMPS interface; the token
 * never becomes money until this adapter confirms settlement.
 */
export type SettlementAdapter = {
  name: string;
  credit: (instruction: CreditInstruction) => SettlementResult;
};

export function mockUpiAdapter(): SettlementAdapter {
  let counter = 0;
  return {
    name: "mock-UPI (sandbox only — not a real money rail)",
    credit(instruction) {
      counter += 1;
      return {
        ref: `MOCKUPI${String(counter).padStart(8, "0")}`,
        rail: "UPI",
        status: "SETTLED",
        ts: Date.now(),
      };
    },
  };
}
