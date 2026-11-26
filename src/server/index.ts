import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { audit, createUser, now, openDb, seed, sessionToken, verifyPassword, type DB } from "./db.ts";
import {
  adminAlerts,
  adminAudit,
  adminConfig,
  adminDisputes,
  adminFlags,
  adminNoteDetail,
  adminNotes,
  adminOverview,
  adminSettlements,
  adminTerminals,
  adminTransactions,
  adminUserDetail,
  adminUsers,
  exportCsv,
  resolveDispute,
  resolveFlag,
  setAlertState,
  setConfig,
  setNoteStatus,
  setTerminalStatus,
} from "./admin.ts";
import {
  adminBankAccountDetail,
  adminBankAccounts,
  adminBankLinkRequests,
  adminBankLinks,
  adminMoneyRequests,
  adminUnlinkBankAccount,
  bankAccountDetail,
  bankLinkRequests,
  bankLinkState,
  bankMoneyRequests,
  bankTransactions,
  createBankAccount,
  createMoneyRequest,
  decideMoneyRequest,
  linkBankAccount,
  listBankAccounts,
  requestBankLink,
  respondBankLinkRequest,
  setBankAccountStatus,
  unlinkBankAccount,
} from "./bank.ts";
import {
  accountsForPhone,
  appLinkRequests,
  cancelLinkRequest,
  createLinkRequest,
  decideAppLinkRequest,
  integrationHealth,
  integrationKeyValid,
  listLinkRequests,
  revokeAppLink,
  revokeLink,
} from "./amanat.ts";
import {
  alertsFor,
  createDispute,
  DEMO,
  getIssuer,
  issuerRegistry,
  markAlertsRead,
  merchantSummary,
  publicUser,
  registerDevice,
  registerTerminal,
  syncReceipts,
  topUp,
  walletSummary,
} from "./service.ts";
import {
  adminNotePayments,
  adminOfflineOutbox,
  adminPaymentIntents,
  adminPinStatus,
  approvePaymentRequest,
  createPaymentIntent,
  getPaymentIntent,
  integrationNotePayment,
  listPaymentRequests,
  payWithNotes,
  PaymentError,
  pinStatus,
  rejectPaymentRequest,
  setupPins,
  syncOfflineEvents,
  verifySpinForPhone,
} from "./payments.ts";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.NADI_HOST ?? "127.0.0.1";
const DB_PATH = process.env.NADI_DB ?? "data/nadi.db";
const ROOT = process.cwd();
let publicDir = join(ROOT, "public");
let db: DB;

// Hardening applied to every response. Kept local-only; runtime secrets and
// credential hints are never advertised by the API or the admin shell.
const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

// In-memory throttle for admin sign-in failures. Resets on process restart.
const ADMIN_LOGIN_WINDOW_MS = 15 * 60_000;
const ADMIN_LOGIN_MAX_FAILURES = 10;
const adminLoginFailures = new Map<string, { count: number; resetAt: number }>();

function adminLoginKey(req: IncomingMessage): string {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0]?.trim();
  return forwarded || String(req.socket.remoteAddress ?? "unknown");
}

function adminLoginThrottled(key: string): boolean {
  const entry = adminLoginFailures.get(key);
  return !!entry && entry.resetAt > Date.now() && entry.count >= ADMIN_LOGIN_MAX_FAILURES;
}

function recordAdminLoginFailure(key: string): void {
  const t = Date.now();
  const entry = adminLoginFailures.get(key);
  if (!entry || entry.resetAt <= t) adminLoginFailures.set(key, { count: 1, resetAt: t + ADMIN_LOGIN_WINDOW_MS });
  else entry.count += 1;
}

function clearAdminLoginFailures(key: string): void {
  adminLoginFailures.delete(key);
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function json(res: ServerResponse, status: number, body: unknown) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": data.length,
    "cache-control": "no-store",
    ...SECURITY_HEADERS,
  });
  res.end(data);
}

function error(res: ServerResponse, status: number, message: string) {
  json(res, status, { error: message });
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 4_000_000) throw new Error("payload too large");
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

function bearer(req: IncomingMessage): string | null {
  const header = req.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice(7) : null;
}

function currentUser(req: IncomingMessage): Record<string, unknown> | null {
  const token = bearer(req);
  if (!token) return null;
  const session = db.prepare("SELECT * FROM sessions WHERE token = ? AND expires_at > ?").get(token, now()) as Record<string, unknown> | undefined;
  if (!session) return null;
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(session.user_id) as Record<string, unknown> | undefined;
  if (!user || user.status === "suspended") return null;
  db.prepare("UPDATE users SET last_seen = ? WHERE id = ?").run(now(), user.id);
  return user;
}

function requireUser(req: IncomingMessage, res: ServerResponse): Record<string, unknown> | null {
  const user = currentUser(req);
  if (!user) {
    error(res, 401, "authentication required");
    return null;
  }
  return user;
}

function requireAdmin(req: IncomingMessage, res: ServerResponse): Record<string, unknown> | null {
  const user = requireUser(req, res);
  if (!user) return null;
  if (user.role !== "admin") {
    error(res, 403, "admin access required");
    return null;
  }
  return user;
}

const ADMIN_ASSETS = new Set([
  "/css/admin.css",
  "/js/admin.js",
  "/js/api.js",
  "/manifest.webmanifest",
  "/assets/logo.svg",
  "/assets/logo-maskable.svg",
]);

function serveStatic(res: ServerResponse, urlPath: string): boolean {
  if (!urlPath.startsWith("/admin") && !ADMIN_ASSETS.has(urlPath)) return false;
  const hasExtension = extname(urlPath) !== "";
  let filePath = normalize(join(publicDir, urlPath));
  if (!filePath.startsWith(publicDir)) return false;
  if (!hasExtension) filePath = join(publicDir, "admin.html");
  if (!existsSync(filePath)) return false;
  const data = readFileSync(filePath);
  res.writeHead(200, {
    "content-type": MIME[extname(filePath)] ?? "application/octet-stream",
    "content-length": data.length,
    "cache-control": ADMIN_ASSETS.has(urlPath) ? "no-store" : hasExtension ? "public, max-age=3600" : "no-cache",
    ...SECURITY_HEADERS,
  });
  res.end(data);
  return true;
}

function serializeSession(db: DB, userId: string, device: string) {
  const token = sessionToken();
  db.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at, device) VALUES (?, ?, ?, ?, ?)").run(
    token,
    userId,
    now(),
    now() + 7 * 86_400_000,
    device,
  );
  return token;
}

const handler = async (req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const path = url.pathname;

  try {
    if (path === "/health") return json(res, 200, { ok: true, service: "nadi-pay", version: "1.0.0", timestamp: now() });

    /* ---------------- Amanat Pay Gateway integration ---------------- */
    // Server-to-server API. Only Nadi Admin owns these records; Amanat never
    // writes an account or an acceptance.
    if (path.startsWith("/api/amanat/integration/")) {
      const headerKey = req.headers["x-amanat-key"];
      const suppliedKey = Array.isArray(headerKey) ? headerKey[0] : headerKey ?? bearer(req);
      if (!integrationKeyValid(suppliedKey)) {
        return json(res, 401, { error: "valid Amanat integration key required" });
      }
      if (req.method === "GET" && path === "/api/amanat/integration/health") {
        return json(res, 200, integrationHealth(db));
      }
      if (req.method === "GET" && path === "/api/amanat/integration/accounts") {
        return json(res, 200, accountsForPhone(db, url.searchParams.get("phone")));
      }
      if (req.method === "GET" && path === "/api/amanat/integration/link-requests") {
        const amanatUserId = url.searchParams.get("amanatUserId");
        if (!amanatUserId) return error(res, 400, "amanatUserId is required");
        return json(res, 200, listLinkRequests(db, amanatUserId));
      }
      if (req.method === "POST" && path === "/api/amanat/integration/link-requests") {
        return json(res, 201, createLinkRequest(db, await readJson(req)));
      }
      if (req.method === "POST" && path === "/api/amanat/integration/payment-intents") {
        return json(res, 201, createPaymentIntent(db, await readJson(req)));
      }
      const integrationIntent = path.match(/^\/api\/amanat\/integration\/payment-intents\/([^/]+)$/);
      if (req.method === "GET" && integrationIntent) {
        const intent = getPaymentIntent(db, integrationIntent[1]!);
        return intent ? json(res, 200, intent) : error(res, 404, "payment intent not found");
      }
      if (req.method === "POST" && path === "/api/amanat/integration/spin/verify") {
        return json(res, 200, verifySpinForPhone(db, await readJson(req)));
      }
      if (req.method === "POST" && path === "/api/amanat/integration/note-payments") {
        return json(res, 201, integrationNotePayment(db, await readJson(req)));
      }
      const cancelIntegration = path.match(/^\/api\/amanat\/integration\/link-requests\/([^/]+)\/cancel$/);
      if (req.method === "POST" && cancelIntegration) {
        return json(res, 200, cancelLinkRequest(db, cancelIntegration[1]!));
      }
      const revokeIntegration = path.match(/^\/api\/amanat\/integration\/link-requests\/([^/]+)\/revoke$/);
      if (req.method === "POST" && revokeIntegration) {
        return json(res, 200, revokeLink(db, revokeIntegration[1]!));
      }
      return error(res, 404, "integration route not found");
    }

    // Android-app surface. The authenticated SNSX Bank / Nadi user is the only
    // party allowed to accept or reject these requests.
    if (req.method === "GET" && path === "/api/amanat/requests") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, appLinkRequests(db, String(user.id), url.searchParams.get("provider")));
    }
    const appDecision = path.match(/^\/api\/amanat\/requests\/([^/]+)\/decide$/);
    if (req.method === "POST" && appDecision) {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      if (typeof body.accept !== "boolean") return error(res, 400, "accept must be true or false");
      return json(
        res,
        200,
        decideAppLinkRequest(
          db,
          String(user.id),
          appDecision[1]!,
          body.accept,
          body.reason ? String(body.reason) : undefined,
          body.provider,
        ),
      );
    }
    const appRevoke = path.match(/^\/api\/amanat\/requests\/([^/]+)\/revoke$/);
    if (req.method === "POST" && appRevoke) {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      return json(res, 200, revokeAppLink(db, String(user.id), appRevoke[1]!, body.provider));
    }

    // Amanat checkout lives in the authenticated Android app only. No web or
    // integration route below can record an approval or a bank debit.
    if (req.method === "GET" && path === "/api/pins/status") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, pinStatus(db, String(user.id)));
    }
    if (req.method === "POST" && path === "/api/pins/setup") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, setupPins(db, String(user.id), await readJson(req)));
    }
    if (req.method === "GET" && path === "/api/payment-requests") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, listPaymentRequests(db, String(user.id)));
    }
    const paymentApprove = path.match(/^\/api\/payment-requests\/([^/]+)\/approve$/);
    if (req.method === "POST" && paymentApprove) {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, approvePaymentRequest(db, String(user.id), paymentApprove[1]!, await readJson(req)));
    }
    const paymentReject = path.match(/^\/api\/payment-requests\/([^/]+)\/reject$/);
    if (req.method === "POST" && paymentReject) {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, rejectPaymentRequest(db, String(user.id), paymentReject[1]!, await readJson(req)));
    }
    if (req.method === "POST" && path === "/api/notes/pay") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 201, payWithNotes(db, String(user.id), await readJson(req)));
    }
    if (req.method === "POST" && path === "/api/offline/sync") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, syncOfflineEvents(db, String(user.id), await readJson(req)));
    }

    if (path.startsWith("/api/meta") && req.method === "GET") {
      const issuer = getIssuer(db);
      const cfg = db.prepare("SELECT value FROM config WHERE key = 'terms_version'").get() as { value: string } | undefined;
      return json(res, 200, {
        name: "Nadi Pay",
        tagline: "Payments that flow even when the network doesn't.",
        environment: "RBI_SANDBOX",
        demo: { otp: DEMO.otp, pin: DEMO.pin },
        issuer: { name: issuer.name, keyId: issuer.keyId, publicKey: issuer.keyPair.publicKey },
        limits: { perTxnPaise: 50_000, instrumentCapPaise: 200_000, upiLitePerTxnPaise: 100_000, upiLiteCapPaise: 500_000 },
        termsVersion: cfg?.value ?? "nadi-offline-terms-v1.2",
      });
    }

    // ── Auth ────────────────────────────────────────────────────────────────
    if (path === "/api/auth/otp" && req.method === "POST") {
      const body = await readJson(req);
      const phone = String(body.phone ?? "").replace(/\D/g, "");
      if (phone.length !== 10) return error(res, 400, "enter a valid 10-digit mobile number");
      db.prepare("DELETE FROM otp_codes WHERE phone = ?").run(phone);
      db.prepare("INSERT INTO otp_codes (phone, code, purpose, expires_at, created_at) VALUES (?, ?, 'login', ?, ?)").run(
        phone,
        DEMO.otp,
        now() + 600_000,
        now(),
      );
      const existing = db.prepare("SELECT id FROM users WHERE phone = ?").get(phone);
      return json(res, 200, { sent: true, existing: Boolean(existing), demoCode: DEMO.otp, expiresInSeconds: 600 });
    }

    if (path === "/api/auth/verify" && req.method === "POST") {
      const body = await readJson(req);
      const phone = String(body.phone ?? "").replace(/\D/g, "");
      const code = String(body.code ?? "");
      const otp = db.prepare("SELECT * FROM otp_codes WHERE phone = ? ORDER BY created_at DESC LIMIT 1").get(phone) as Record<string, unknown> | undefined;
      if (!otp || String(otp.code) !== code || Number(otp.expires_at) < now()) return error(res, 400, "invalid or expired OTP");
      let user = db.prepare("SELECT * FROM users WHERE phone = ?").get(phone) as Record<string, unknown> | undefined;
      if (!user) {
        if (user === undefined && body.name) {
          const userId = createUser(db, {
            phone,
            name: String(body.name),
            role: "customer",
            kyc: "pending",
            bankBalance: 0,
          });
          user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown>;
        } else {
          return json(res, 200, { newUser: true, requiresName: true });
        }
      }
      db.prepare("DELETE FROM otp_codes WHERE phone = ?").run(phone);
      const token = serializeSession(db, String(user.id), String(req.headers["user-agent"] ?? "web"));
      audit(db, String(user.id), "LOGIN", String(user.id), { phone });
      return json(res, 200, { token, user: publicUser(db, String(user.id)) });
    }

    if (path === "/api/admin/login" && req.method === "POST") {
      const ip = adminLoginKey(req);
      if (adminLoginThrottled(ip)) return error(res, 429, "too many failed attempts; try again later");
      const body = await readJson(req);
      const username = String(body.username ?? "");
      const password = String(body.password ?? "");
      const admin = db.prepare("SELECT * FROM users WHERE username = ? AND role = 'admin'").get(username) as Record<string, unknown> | undefined;
      if (!admin || !admin.password_hash || !admin.password_salt || !verifyPassword(password, String(admin.password_hash), String(admin.password_salt))) {
        recordAdminLoginFailure(ip);
        audit(db, null, "ADMIN_LOGIN_FAILED", username || null, { ip }, ip);
        return error(res, 401, "invalid admin credentials");
      }
      clearAdminLoginFailures(ip);
      const token = serializeSession(db, String(admin.id), "admin-console");
      audit(db, String(admin.id), "ADMIN_LOGIN", String(admin.id), { username, ip }, ip);
      return json(res, 200, { token, user: publicUser(db, String(admin.id)) });
    }

    if (path === "/api/me" && req.method === "GET") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, { user: publicUser(db, String(user.id)) });
    }

    if (path === "/api/auth/logout" && req.method === "POST") {
      const token = bearer(req);
      if (token) db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
      return json(res, 200, { ok: true });
    }

    // ── Profile ─────────────────────────────────────────────────────────────
    if (path === "/api/profile/role" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      const role = String(body.role ?? "");
      if (!["customer", "merchant", "both"].includes(role)) return error(res, 400, "invalid role");
      const business = body.businessName ? String(body.businessName) : null;
      const category = body.category ? String(body.category) : null;
      const city = body.city ? String(body.city) : null;
      db.prepare("UPDATE users SET role = ?, merchant_business_name = COALESCE(?, merchant_business_name), merchant_category = COALESCE(?, merchant_category), merchant_city = COALESCE(?, merchant_city) WHERE id = ?").run(
        role,
        business,
        category,
        city,
        user.id,
      );
      if (!user.upi_vpa) {
        const handle = String(user.name).toLowerCase().split(" ")[0]!.replace(/[^a-z0-9]/g, "");
        db.prepare("UPDATE users SET upi_vpa = ? WHERE id = ?").run(`${handle || "user"}@nadi`, user.id);
      }
      audit(db, String(user.id), "ROLE_UPDATED", String(user.id), { role });
      return json(res, 200, { user: publicUser(db, String(user.id)) });
    }

    if (path === "/api/profile/consent" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      const version = String(body.version ?? "nadi-offline-terms-v1.2");
      db.prepare("UPDATE users SET consent_version = ?, consent_at = ? WHERE id = ?").run(version, now(), user.id);
      audit(db, String(user.id), "OFFLINE_CONSENT", String(user.id), { version });
      return json(res, 200, { user: publicUser(db, String(user.id)) });
    }

    if (path === "/api/profile/kyc" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      const pan = String(body.pan ?? "");
      const aadhaar = String(body.aadhaar ?? "");
      if (pan.length !== 10 || aadhaar.replace(/\D/g, "").length !== 12) return error(res, 400, "invalid PAN or Aadhaar format");
      db.prepare("UPDATE users SET kyc_status = 'verified', trust_score = MIN(100, trust_score + 6) WHERE id = ?").run(user.id);
      audit(db, String(user.id), "KYC_VERIFIED", String(user.id), { method: "sandbox-otp", panLast4: pan.slice(-4) });
      return json(res, 200, { user: publicUser(db, String(user.id)) });
    }

    if (path === "/api/profile" && req.method === "PATCH") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      db.prepare("UPDATE users SET name = COALESCE(?, name), email = COALESCE(?, email), language = COALESCE(?, language) WHERE id = ?").run(
        body.name ? String(body.name) : null,
        body.email ? String(body.email) : null,
        body.language ? String(body.language) : null,
        user.id,
      );
      return json(res, 200, { user: publicUser(db, String(user.id)) });
    }

    // ── Device + demo bootstrap ─────────────────────────────────────────────
    if (path === "/api/device/register" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      if (!body.publicKey) return error(res, 400, "publicKey required");
      const result = registerDevice(db, String(user.id), String(body.publicKey));
      return json(res, 200, result);
    }

    if (path === "/api/demo/bootstrap" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      if (!body.publicKey) return error(res, 400, "publicKey required");
      const result = registerDevice(db, String(user.id), String(body.publicKey));
      // New users always start fresh. Seeding is opt-in for explicit sandbox demos
      // and still requires an active same-mobile SNSX Bank link via topUp().
      if (body.demo === true) {
        const terms = db.prepare("SELECT value FROM config WHERE key = 'terms_version'").get() as { value: string } | undefined;
        db.prepare("UPDATE users SET consent_version = COALESCE(consent_version, ?), consent_at = COALESCE(consent_at, ?), kyc_status = 'verified' WHERE id = ?").run(
          terms?.value ?? "nadi-offline-terms-v1.2",
          now(),
          user.id,
        );
        const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id) as Record<string, unknown>;
        const existing = db
          .prepare("SELECT COALESCE(SUM(value),0) AS s FROM notes WHERE user_id = ? AND payer_key_id = ? AND status = 'available' AND expires_at > ?")
          .get(user.id, String(fresh.device_key_id ?? ""), now()) as { s: number };
        let loaded = null;
        if (existing.s === 0 && fresh.device_key_id) {
          loaded = topUp(db, String(user.id), 200_000, DEMO.pin);
        }
        return json(res, 200, { ...result, seededFloat: loaded ? 200_000 : 0, user: publicUser(db, String(user.id)) });
      }
      return json(res, 200, { ...result, seededFloat: 0, user: publicUser(db, String(user.id)) });
    }

    // ── Wallet ──────────────────────────────────────────────────────────────
    if (path === "/api/wallet" && req.method === "GET") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, walletSummary(db, String(user.id)));
    }

    if (path === "/api/wallet/topup" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      const amount = Number(body.amountPaise ?? 0);
      const pin = String(body.pin ?? "");
      const result = topUp(db, String(user.id), amount, pin);
      return json(res, 200, { ...result, wallet: walletSummary(db, String(user.id)) });
    }

    if (path === "/api/wallet/alerts" && req.method === "GET") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, { alerts: alertsFor(db, String(user.id)) });
    }

    if (path === "/api/wallet/alerts/read" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      markAlertsRead(db, String(user.id));
      return json(res, 200, { ok: true });
    }

    if (path === "/api/wallet/disputes" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      const paymentId = String(body.paymentId ?? "");
      const reason = String(body.reason ?? "");
      if (!paymentId || reason.length < 5) return error(res, 400, "paymentId and a clear reason are required");
      const disputeId = createDispute(db, paymentId, String(user.id), reason);
      return json(res, 200, { disputeId });
    }

    // ── Merchants + receipts ────────────────────────────────────────────────
    if (path === "/api/merchants" && req.method === "GET") {
      const user = requireUser(req, res);
      if (!user) return;
      const rows = db
        .prepare(
          `SELECT u.id, u.name, u.upi_vpa, u.merchant_business_name, u.merchant_category, u.merchant_city, u.avatar_color, u.trust_score,
                  t.id AS terminal_id, t.key_id AS terminal_key_id, t.name AS terminal_name
           FROM users u JOIN terminals t ON t.user_id = u.id
           WHERE u.role IN ('merchant','both') AND u.status = 'active' AND t.status = 'active'
           ORDER BY u.merchant_business_name`,
        )
        .all() as Record<string, unknown>[];
      return json(res, 200, {
        merchants: rows.map((r) => ({
          id: r.id,
          name: r.merchant_business_name ?? r.name,
          ownerName: r.name,
          vpa: r.upi_vpa,
          category: r.merchant_category,
          city: r.merchant_city,
          color: r.avatar_color,
          trustScore: r.trust_score,
          terminalId: r.terminal_id,
          terminalKeyId: r.terminal_key_id,
          terminalName: r.terminal_name,
        })),
      });
    }

    if (path === "/api/merchant/summary" && req.method === "GET") {
      const user = requireUser(req, res);
      if (!user) return;
      return json(res, 200, merchantSummary(db, String(user.id)));
    }

    if (path === "/api/merchant/terminals" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      if (!body.publicKey || !body.name) return error(res, 400, "name and publicKey required");
      const result = registerTerminal(db, String(user.id), String(body.name), String(body.publicKey));
      return json(res, 200, result);
    }

    if (path === "/api/sync/receipts" && req.method === "POST") {
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      if (!Array.isArray(body.receipts)) return error(res, 400, "receipts array required");
      const result = syncReceipts(db, body.receipts as never[], String(user.id));
      return json(res, 200, result);
    }

    if (path === "/api/transactions" && req.method === "GET") {
      const user = requireUser(req, res);
      if (!user) return;
      const rows = db
        .prepare(
          `SELECT p.*, pu.name AS registered_payer_name, mu.name AS registered_merchant_name
           FROM payments p LEFT JOIN users pu ON pu.id = p.payer_id LEFT JOIN users mu ON mu.id = p.merchant_id
           WHERE p.payer_id = ? OR p.merchant_id = ? ORDER BY p.created_at DESC LIMIT 100`,
        )
        .all(user.id, user.id) as Record<string, unknown>[];
      return json(res, 200, {
        payments: rows.map((r) => ({
          id: r.id,
          amount: r.amount,
          memo: r.memo,
          channel: r.channel,
          offline: Boolean(r.offline),
          status: r.status,
          createdAt: r.created_at,
          settledAt: r.settled_at,
          settlementRef: r.settlement_ref,
          intentRef: r.intent_ref ? String(r.intent_ref) : null,
          payerId: r.payer_id,
          payerName: r.payer_name ?? r.registered_payer_name,
          payerEmail: r.payer_email ?? null,
          merchantId: r.merchant_id,
          merchantName: r.merchant_name ?? r.registered_merchant_name,
        })),
      });
    }

    // ── SNSX Bank (demo ledger) ────────────────────────────────────────────
    if (path.startsWith("/api/bank/")) {
      const user = requireUser(req, res);
      if (!user) return;
      const userId = String(user.id);

      if (path === "/api/bank/accounts" && req.method === "POST") {
        const body = await readJson(req);
        return json(res, 200, createBankAccount(db, userId, {
          role: body.role ? String(body.role) : undefined,
          holderName: body.holderName ? String(body.holderName) : undefined,
          openingPaise: body.openingPaise === undefined ? undefined : Number(body.openingPaise),
        }));
      }
      if (path === "/api/bank/accounts" && req.method === "GET") return json(res, 200, listBankAccounts(db, userId));
      const accountMatch = path.match(/^\/api\/bank\/accounts\/([^/]+)$/);
      if (accountMatch && req.method === "GET") {
        const detail = bankAccountDetail(db, userId, accountMatch[1]!);
        return detail ? json(res, 200, detail) : error(res, 404, "bank account not found");
      }
      if (path === "/api/bank/transactions" && req.method === "GET") {
        return json(res, 200, bankTransactions(db, userId, url.searchParams.get("accountId") ?? undefined));
      }
      if (path === "/api/bank/link-state" && req.method === "GET") {
        return json(res, 200, bankLinkState(db, userId));
      }
      if (path === "/api/bank/link-request" && req.method === "POST") {
        const body = await readJson(req);
        return json(res, 200, requestBankLink(db, userId, body.accountId ? String(body.accountId) : undefined));
      }
      if (path === "/api/bank/link-requests" && req.method === "GET") {
        return json(res, 200, bankLinkRequests(db, userId));
      }
      const linkRequestMatch = path.match(/^\/api\/bank\/link-requests\/([^/]+)\/(accept|reject)$/);
      if (linkRequestMatch && req.method === "POST") {
        const body = await readJson(req);
        return json(res, 200, respondBankLinkRequest(db, userId, linkRequestMatch[1]!, linkRequestMatch[2] === "accept", body.reason ? String(body.reason) : undefined));
      }
      if (path === "/api/bank/link" && req.method === "POST") {
        const body = await readJson(req);
        if (!body.accountId) return error(res, 400, "accountId required");
        return json(res, 200, linkBankAccount(db, userId, String(body.accountId), body.nadiUserId ? String(body.nadiUserId) : undefined));
      }
      if (path === "/api/bank/unlink" && req.method === "POST") {
        const body = await readJson(req);
        if (!body.accountId) return error(res, 400, "accountId required");
        return json(res, 200, unlinkBankAccount(db, userId, String(body.accountId)));
      }
      if (path === "/api/bank/money-requests" && req.method === "GET") {
        return json(res, 200, bankMoneyRequests(db, userId));
      }
      if (path === "/api/bank/money-requests" && req.method === "POST") {
        const body = await readJson(req);
        return json(res, 200, createMoneyRequest(db, userId, {
          accountId: body.accountId ? String(body.accountId) : undefined,
          amountPaise: body.amountPaise === undefined ? undefined : Number(body.amountPaise),
          reason: body.reason ? String(body.reason) : undefined,
        }));
      }
      return error(res, 404, "bank route not found");
    }

    // ── Admin ───────────────────────────────────────────────────────────────
    if (path.startsWith("/api/admin/")) {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const adminId = String(admin.id);

      if (path === "/api/admin/overview" && req.method === "GET") return json(res, 200, adminOverview(db));
      if (path === "/api/admin/users" && req.method === "GET") {
        return json(res, 200, adminUsers(db, url.searchParams.get("query") ?? "", url.searchParams.get("role") ?? "all", Number(url.searchParams.get("limit") ?? 50), Number(url.searchParams.get("offset") ?? 0)));
      }
      const userMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
      if (userMatch && req.method === "GET") {
        const detail = adminUserDetail(db, userMatch[1]!);
        return detail ? json(res, 200, detail) : error(res, 404, "user not found");
      }
      const statusMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/status$/);
      if (statusMatch && req.method === "POST") {
        const body = await readJson(req);
        const status = String(body.status ?? "");
        if (!["active", "suspended"].includes(status)) return error(res, 400, "invalid status");
        db.prepare("UPDATE users SET status = ? WHERE id = ?").run(status, statusMatch[1]);
        audit(db, adminId, "USER_STATUS_CHANGED", statusMatch[1]!, { status });
        return json(res, 200, { ok: true });
      }
      if (path === "/api/admin/transactions" && req.method === "GET") {
        return json(
          res,
          200,
          adminTransactions(db, {
            query: url.searchParams.get("query") ?? undefined,
            status: url.searchParams.get("status") ?? undefined,
            offline: url.searchParams.get("offline") ?? undefined,
            channel: url.searchParams.get("channel") ?? undefined,
            limit: Number(url.searchParams.get("limit") ?? 50),
            offset: Number(url.searchParams.get("offset") ?? 0),
          }),
        );
      }
      if (path === "/api/admin/flags" && req.method === "GET") return json(res, 200, { flags: adminFlags(db, url.searchParams.get("resolved") ?? "0") });
      const flagMatch = path.match(/^\/api\/admin\/flags\/([^/]+)\/resolve$/);
      if (flagMatch && req.method === "POST") {
        const body = await readJson(req);
        resolveFlag(db, flagMatch[1]!, adminId, String(body.resolution ?? "Reviewed and closed"));
        return json(res, 200, { ok: true });
      }
      if (path === "/api/admin/disputes" && req.method === "GET") return json(res, 200, { disputes: adminDisputes(db) });
      const disputeMatch = path.match(/^\/api\/admin\/disputes\/([^/]+)\/resolve$/);
      if (disputeMatch && req.method === "POST") {
        const body = await readJson(req);
        resolveDispute(db, disputeMatch[1]!, adminId, String(body.resolution ?? "Resolved"));
        return json(res, 200, { ok: true });
      }
      if (path === "/api/admin/settlements" && req.method === "GET") return json(res, 200, { settlements: adminSettlements(db) });
      if (path === "/api/admin/notes" && req.method === "GET") {
        return json(res, 200, adminNotes(db, {
          query: url.searchParams.get("query") ?? undefined,
          status: url.searchParams.get("status") ?? undefined,
          limit: Number(url.searchParams.get("limit") ?? 50),
          offset: Number(url.searchParams.get("offset") ?? 0),
        }));
      }
      const noteMatch = path.match(/^\/api\/admin\/notes\/([^/]+)$/);
      if (noteMatch && req.method === "GET") {
        const detail = adminNoteDetail(db, noteMatch[1]!);
        return detail ? json(res, 200, detail) : error(res, 404, "note not found");
      }
      const noteStatusMatch = path.match(/^\/api\/admin\/notes\/([^/]+)\/status$/);
      if (noteStatusMatch && req.method === "POST") {
        const body = await readJson(req);
        return json(res, 200, setNoteStatus(db, noteStatusMatch[1]!, String(body.status ?? ""), adminId, String(body.reason ?? "")));
      }
      if (path === "/api/admin/alerts" && req.method === "GET") {
        return json(res, 200, { alerts: adminAlerts(db, {
          query: url.searchParams.get("query") ?? undefined,
          unread: url.searchParams.get("unread") ?? undefined,
        }) });
      }
      const alertMatch = path.match(/^\/api\/admin\/alerts\/([^/]+)$/);
      if (alertMatch && req.method === "POST") {
        const body = await readJson(req);
        return json(res, 200, setAlertState(db, alertMatch[1]!, String(body.state ?? ""), adminId));
      }
      if (path === "/api/admin/terminals" && req.method === "GET") return json(res, 200, { terminals: adminTerminals(db) });
      const terminalMatch = path.match(/^\/api\/admin\/terminals\/([^/]+)\/status$/);
      if (terminalMatch && req.method === "POST") {
        const body = await readJson(req);
        return json(res, 200, setTerminalStatus(db, terminalMatch[1]!, String(body.status ?? ""), adminId));
      }
      if (path === "/api/admin/bank-accounts" && req.method === "GET") return json(res, 200, { accounts: adminBankAccounts(db) });
      const bankAccountMatch = path.match(/^\/api\/admin\/bank-accounts\/([^/]+)$/);
      if (bankAccountMatch && req.method === "GET") {
        const detail = adminBankAccountDetail(db, bankAccountMatch[1]!);
        return detail ? json(res, 200, detail) : error(res, 404, "bank account not found");
      }
      const bankStatusMatch = path.match(/^\/api\/admin\/bank-accounts\/([^/]+)\/status$/);
      if (bankStatusMatch && req.method === "POST") {
        const body = await readJson(req);
        return json(res, 200, setBankAccountStatus(db, bankStatusMatch[1]!, String(body.status ?? ""), adminId));
      }
      if (path === "/api/admin/bank-links" && req.method === "GET") return json(res, 200, { links: adminBankLinks(db) });
      if (path === "/api/admin/bank-link-requests" && req.method === "GET") return json(res, 200, { requests: adminBankLinkRequests(db) });
      const bankLinkMatch = path.match(/^\/api\/admin\/bank-links\/([^/]+)\/revoke$/);
      if (bankLinkMatch && req.method === "POST") return json(res, 200, adminUnlinkBankAccount(db, bankLinkMatch[1]!, adminId));
      if (path === "/api/admin/money-requests" && req.method === "GET") {
        return json(res, 200, { requests: adminMoneyRequests(db, url.searchParams.get("status") ?? "pending") });
      }
      const moneyDecisionMatch = path.match(/^\/api\/admin\/money-requests\/([^/]+)\/(approve|reject)$/);
      if (moneyDecisionMatch && req.method === "POST") {
        const body = await readJson(req);
        return json(res, 200, decideMoneyRequest(db, moneyDecisionMatch[1]!, adminId, moneyDecisionMatch[2] === "approve", body.note ? String(body.note) : undefined));
      }

      // Amanat checkout oversight is strictly read-only: decisions and PINs
      // stay in the authenticated Android app.
      if (path === "/api/admin/payment-intents" && req.method === "GET") return json(res, 200, adminPaymentIntents(db));
      if (path === "/api/admin/note-payments" && req.method === "GET") return json(res, 200, adminNotePayments(db));
      if (path === "/api/admin/offline-outbox" && req.method === "GET") return json(res, 200, adminOfflineOutbox(db));
      if (path === "/api/admin/pin-status" && req.method === "GET") return json(res, 200, adminPinStatus(db));

      if (path === "/api/admin/audit" && req.method === "GET") return json(res, 200, { audit: adminAudit(db) });
      if (path === "/api/admin/config" && req.method === "GET") return json(res, 200, { config: adminConfig(db) });
      if (path === "/api/admin/config" && req.method === "POST") {
        const body = await readJson(req);
        setConfig(db, String(body.key ?? ""), String(body.value ?? ""), adminId);
        return json(res, 200, { ok: true });
      }
      const exportMatch = path.match(/^\/api\/admin\/export\/([a-z]+)$/);
      if (exportMatch && req.method === "GET") {
        const csv = exportCsv(db, exportMatch[1]!);
        const data = Buffer.from(csv);
        res.writeHead(200, {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="nadi-${exportMatch[1]}-${new Date().toISOString().slice(0, 10)}.csv"`,
          "content-length": data.length,
        });
        res.end(data);
        return;
      }
      return error(res, 404, "admin route not found");
    }

    if (path.startsWith("/api/")) return error(res, 404, "endpoint not found");

    if (req.method === "GET" && path === "/") {
      res.writeHead(302, { location: "/admin", "cache-control": "no-store" });
      res.end();
      return;
    }
    if (req.method === "GET" && path === "/app") return error(res, 410, "Nadi Pay customer and merchant apps are Android-only; this host serves the admin control room.");
    if (req.method === "GET" && serveStatic(res, path)) return;
    return error(res, 404, "not found");
  } catch (err) {
    const status = err instanceof PaymentError ? err.status : 400;
    return error(res, status, err instanceof Error ? err.message : "request failed");
  }
};

export type NadiApp = {
  server: Server;
  db: DB;
  listen: (port?: number) => Promise<number>;
  close: () => Promise<void>;
};

/**
 * Create a fully wired Nadi Pay HTTP server. Used by both the CLI entrypoint
 * and the integration test suite, so tests exercise exactly the shipped router.
 */
export function createNadiApp(options: { dbPath?: string; publicDir?: string } = {}): NadiApp {
  db = openDb(options.dbPath ?? DB_PATH);
  seed(db);
  publicDir = join(options.publicDir ?? join(ROOT, "public"));
  const server = createServer(handler);

  return {
    server,
    db,
    listen(port = PORT) {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, HOST, () => {
          server.removeListener("error", reject);
          const address = server.address();
          resolve(typeof address === "object" && address ? address.port : port);
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        const finish = () => {
          try {
            db.close();
          } catch {
            /* already closed */
          }
          resolve();
        };
        if (!server.listening) return finish();
        server.close(() => finish());
      });
    },
  };
}

const isMain = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (isMain) {
  const app = createNadiApp();
  app.listen(PORT).then((port) => {
    console.log(`\n  Nadi Pay is running`);
    console.log(`  App        → http://localhost:${port}/app`);
    console.log(`  Admin      → http://localhost:${port}/admin`);
    console.log(`  Demo OTP   → ${DEMO.otp}   Demo PIN → ${DEMO.pin}`);
    console.log(`  Admin      → admin / nadi-admin\n`);
  });
}
