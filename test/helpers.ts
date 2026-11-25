import { createClearingEngine } from "../src/clearing/engine.ts";
import { mockUpiAdapter } from "../src/clearing/settlement.ts";
import { generateKeyPair } from "../src/core/crypto.ts";
import type { Issuer } from "../src/core/certificate.ts";
import { createTerminal } from "../src/merchant/terminal.ts";
import { createWallet, enableOffline } from "../src/wallet/wallet.ts";

export function fixture(now = Date.now()) {
  const issuerKeys = generateKeyPair("issuer");
  const payerKeys = generateKeyPair("payer");
  const merchantKeys = generateKeyPair("merchant");
  const keys = new Map<string, string>();
  for (const kp of [issuerKeys, payerKeys, merchantKeys]) keys.set(kp.keyId, kp.publicKey);
  const resolve = (id: string) => keys.get(id) ?? null;
  const registry = { resolve };

  const issuer: Issuer = { name: "test issuer", keyId: issuerKeys.keyId, keyPair: issuerKeys };
  const wallet = createWallet(payerKeys, "rbi-offline");
  enableOffline(wallet, "test-v1", now);
  const merchant = createTerminal("merchant", merchantKeys, "rbi-offline", registry, resolve);
  const engine = createClearingEngine(
    { issuerRegistry: registry, payerResolver: resolve, payeeResolver: resolve },
    mockUpiAdapter(),
  );

  return { now, issuer, wallet, merchant, engine, keys, registry, resolve, payerKeys, merchantKeys, issuerKeys };
}
