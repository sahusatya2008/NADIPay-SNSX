import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createClearingEngine } from "./engine.ts";
import { mockUpiAdapter } from "./settlement.ts";
import type { Receipt } from "../core/types.ts";

export type NadiServer = {
  listen: (port: number) => Promise<string>;
  close: () => Promise<void>;
  engine: ReturnType<typeof createClearingEngine>;
  publishKey: (keyId: string, publicKey: string) => void;
};

export function createNadiServer(): NadiServer {
  const keys = new Map<string, string>();
  const engine = createClearingEngine(
    {
      issuerRegistry: { resolve: (id) => keys.get(id) ?? null },
      payerResolver: (id) => keys.get(id) ?? null,
      payeeResolver: (id) => keys.get(id) ?? null,
    },
    mockUpiAdapter(),
  );

  function json(res: ServerResponse, status: number, body: unknown) {
    const data = Buffer.from(JSON.stringify(body, null, 2));
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": data.length });
    res.end(data);
  }

  async function readJson(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > 2_000_000) throw new Error("body too large");
      chunks.push(chunk as Buffer);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }

  const httpServer = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") {
        return json(res, 200, { ok: true, service: "nadi-clearing", version: "0.1.0" });
      }

      if (req.method === "POST" && url.pathname === "/v1/registry/publish") {
        const body = (await readJson(req)) as { keyId?: string; publicKey?: string };
        if (!body.keyId || !body.publicKey) return json(res, 400, { error: "keyId and publicKey required" });
        keys.set(body.keyId, body.publicKey);
        return json(res, 200, { published: body.keyId });
      }

      if (req.method === "POST" && url.pathname === "/v1/clearing/submit") {
        const body = (await readJson(req)) as { receipts?: Receipt[] };
        if (!Array.isArray(body.receipts)) return json(res, 400, { error: "receipts array required" });
        return json(res, 200, engine.submitReceipts(body.receipts));
      }

      if (req.method === "GET" && url.pathname === "/v1/clearing/report") {
        return json(res, 200, {
          settledCount: engine.settled.size,
          flags: engine.flags,
          disputes: [...engine.disputes.entries()].map(([paymentId, value]) => ({ paymentId, ...value })),
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/disputes") {
        const body = (await readJson(req)) as { paymentId?: string; reason?: string; raisedBy?: string };
        if (!body.paymentId || !body.reason || !body.raisedBy) return json(res, 400, { error: "paymentId, reason, raisedBy required" });
        const ok = engine.raiseDispute(body.paymentId, body.reason, body.raisedBy);
        return json(res, ok ? 200 : 404, { accepted: ok });
      }

      const alertMatch = url.pathname.match(/^\/v1\/alerts\/(.+)$/);
      if (req.method === "GET" && alertMatch) {
        return json(res, 200, { alerts: engine.getAlerts(decodeURIComponent(alertMatch[1]!)) });
      }

      return json(res, 404, { error: "not found" });
    } catch (err) {
      return json(res, 400, { error: err instanceof Error ? err.message : "bad request" });
    }
  });

  return {
    engine,
    publishKey: (keyId, publicKey) => keys.set(keyId, publicKey),
    listen(port) {
      return new Promise((resolve) => httpServer.listen(port, () => resolve(`http://localhost:${port}`)));
    },
    close() {
      return new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

if (process.argv[1]?.endsWith("server.ts")) {
  const port = Number(process.env.PORT ?? 8787);
  const server = createNadiServer();
  await server.listen(port);
  console.log(`Nadi clearing service listening on http://localhost:${port}`);
}
