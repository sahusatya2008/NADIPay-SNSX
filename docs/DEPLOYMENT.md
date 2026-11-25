# Deployment Guide — `payments.snsx.earth`

`payments.snsx.earth` serves **only the web admin control room** and its JSON API. Customer and merchant experiences are native Android apps (`Nadi Pay` and `SNSX Bank`); there is no web customer app.

```
https://payments.snsx.earth/admin    → web admin control room
https://payments.snsx.earth/api/*    → backend API used by both Android apps
https://payments.snsx.earth/app      → 410 Gone (Android-only)
```

The user's existing apex domain `snsx.earth` is left completely untouched.

## What the server needs

| Item | Value |
| --- | --- |
| Runtime | Node.js 23+ (Node 26 tested) |
| Start command | `node src/server/index.ts` |
| Port | `8787` (override with `PORT`) |
| Database | `NADI_DB` env, default `data/nadi.db` (SQLite, auto-seeded) |
| Static root | `public/` (served by the Node server itself) |
| Health check | `GET /health` → `{ok:true, service:"nadi-pay"}` |

No external database, no Redis, no queue, no third-party key management service is required for the sandbox build.

## Hosting options

### Option A — any Node 23+ host (Railway / Fly.io / Render / DigitalOcean App Platform / AWS Lightsail…)

1. Create a new service/repository pointing at this codebase.
2. Build/start command: `node src/server/index.ts`.
3. Environment variables: `PORT` (assign or `8787`), `NODE_VERSION=22`+` (or `>=23`), optionally `NADI_DB=/data/nadi.db` (persistent volume) .
4. Deploy. The server seeds its SQLite DB on boot and listens on the assigned port.

### Option B — Docker (used for `payments.snsx.earth`)

The production Docker setup lives in this repo (`Dockerfile`, `docker-compose.yml`, `.dockerignore`):

```dockerfile
FROM node:26-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY public ./public
RUN mkdir -p /data
ENV PORT=8787
ENV NADI_HOST=0.0.0.0
ENV NADI_DB=/data/nadi.db
EXPOSE 8787
CMD ["node", "src/server/index.ts"]
```

```yaml
# docker-compose.yml (service nadi-pay)
services:
  nadi-pay:
    build: .
    container_name: nadi-pay
    ports:
      - "127.0.0.1:8000:8787"   # host:container
    environment:
      NODE_ENV: production
      PORT: 8787
      NADI_HOST: 0.0.0.0
      NADI_DB: /data/nadi.db
    volumes:
      - ./data:/data
    restart: unless-stopped
```

```bash
docker compose up -d --build     # builds image, starts nadi-pay, healthcheck on /health
docker compose logs -f nadi-pay   # follow logs
docker compose ps                 # status: Up (healthy), ports 127.0.0.1:8000->8787
```

The container seeds SQLite at `/data/nadi.db` and serves the admin control room (`/admin`), redirects `/` to `/admin`, and returns `410 Gone` for the retired web app (`/app`).

### Behind a reverse proxy

```
https://payments.snsx.earth  →  http://127.0.0.1:<assigned-port>/
```

Set `X-Forwarded-For`/`X-Forwarded-Proto` aware proxy headers if your host terminates TLS; the sandbox does not depend on proxy headers for correctness (signatures are on-device), but logs and audit use the peer address.

## DNS / domain — serving a public hostname

Do **not** touch unrelated DNS records or tunnels in the hosting account. Only the dedicated `payments` subdomain for this service should point at this deployment.

A sane public topology is:

```
https://payments.<your-domain>  →  TLS terminator / tunnel  →  http://127.0.0.1:8000  →  container:8787
```

- Keep the public hostname, tunnel token, account identifiers and launch-agent definitions **outside** this repository.
- Store tunnel credentials in a root-only environment file that is never committed.
- The origin only needs to publish `127.0.0.1:8000`; the proxy terminates TLS and forwards to it.
- Use a dedicated tunnel/ingress for this service. Do not repoint or restart an unrelated tunnel.

Verify with:

```bash
dig +short payments.<your-domain>
curl -i https://payments.<your-domain>/health
```

If the public URL returns a gateway 404, confirm that the hostname matches the tunnel ingress and that the origin is healthy before changing DNS.

## TLS

Enable TLS on the subdomain (most hosts provide automatic Let's Encrypt certs for custom domains; otherwise bring your own cert and terminate TLS at the proxy). The app itself speaks plain HTTP on 8787.

## Post-deploy verification

Before deploying, verify the source on a throwaway database:

```bash
npm test    # 30/30 expected

# Full API smoke against a throwaway DB and port
NADI_DB=/tmp/nadi-verify.db PORT=8791 node src/server/index.ts &
B=http://127.0.0.1:8791 npm run smoke
kill %1
```

`npm run smoke` now exercises the full fresh-user path: name → consent → KYC → same-mobile SNSX Bank account → link request acceptance → admin-approved credit → signed-note load → payment → settlement → double-spend flag.

Live checks:

```bash
curl https://payments.snsx.earth/health
curl https://payments.snsx.earth/api/meta
curl -s -o /dev/null -w '%{http_code}\n' https://payments.snsx.earth/admin   # 200
curl -s -o /dev/null -w '%{http_code}\n' https://payments.snsx.earth/app     # 410
curl -sI https://payments.snsx.earth/js/admin.js | grep -i 'cache-control'   # no-store
curl -s https://payments.snsx.earth/admin | grep -F 'v=20261125e'             # cache-busted assets
curl -s https://payments.snsx.earth/js/admin.js | grep -F 'bank-link-requests' # admin pages present
```

Admin console: `https://payments.snsx.earth/admin` (demo `admin` / `nadi-admin`). The **Bank accounts**, **Bank links**, **Link requests** and **Money requests** pages must all render without a stuck spinner; bank account rows open a detail drawer with holder, ledger, link, request and audit records. Admin assets are served with `no-store` and the HTML references `?v=20261125e` so stale Cloudflare/browser cache cannot freeze the old UI.

Android apps: `dist/nadi-pay-android.apk` and `dist/snsx-bank-android.apk`.
Landing: `/` redirects to the admin console.

New accounts are fresh by default. The seeded demo phones still exist for a quick walkthrough, but a new phone starts with no consent, KYC, balance or notes. The complete flow is: same-mobile SNSX Bank customer account → customer “Add money” request → admin approval → Nadi Pay link request → SNSX Bank accept → Nadi Pay signed-note load.

## Production hardening checklist (for the real build, not the sandbox)

- [ ] Sponsor bank + NPCI membership + RBI authorisation (prerequisite, not code).
- [ ] HSM-backed issuer key custody, dual-controlled signing, key rotation orphan/refund policy.
- [ ] Secure element / TPM-backed device key storage (browser: WebAuthn / FIDO; mobile: keystore-backed).
- [ ] Real AFA (biometric/transaction auth) instead of demo PIN.
- [ ] Real UPI/IMPS PSP connection behind `SettlementAdapter`.
- [ ] DPDP consent records with purpose limitation, data minimisation, retention.
- [ ] Rate limits, alerting, anomaly rules, RBI Ombudsman escalation workflow.
- [ ] Pen-test + code audit before any live deployment.

## Rollback

Set the previous release; the SQLite schema is forward-compatible (`CREATE TABLE IF NOT EXISTS`, additive columns via `ALTER`-free design in v1).

---

## Android apps deployment

The real Android clients (`Nadi Pay` and `SNSX Bank`) are built from [`android/`](../android/) and both point at `https://payments.snsx.earth/`.

```bash
# Use any JDK 17 installation and the Gradle distribution declared by the project.
export JAVA_HOME=/path/to/jdk-17
export GRADLE=/path/to/gradle-8.11.1/bin/gradle

$GRADLE -p android \
  :nadi:lintDebug :nadi:assembleDebug :bank:lintDebug :bank:assembleDebug --no-daemon
cp android/nadi/build/outputs/apk/debug/nadi-debug.apk dist/nadi-pay-android.apk
cp android/bank/build/outputs/apk/debug/bank-debug.apk dist/snsx-bank-android.apk
shasum -a 256 dist/nadi-pay-android.apk dist/snsx-bank-android.apk
```

Expected release hashes:

| Artifact | SHA-256 |
| --- | --- |
| `dist/nadi-pay-android.apk` | `ee1e511d69976dc2968671eacad0f8377a81dde0678b5113f4b030f3c50c416d` |
| `dist/snsx-bank-android.apk` | `eb671920ea9ce6ba91299524d4c9d4c4343c034b2d264d37dc3f1fa622aef544` |

Demo credentials in both apps: OTP `123456`, UPI PIN `1234`. New users must enter a name after first OTP. All balances are virtual; no real UPI/RBI/NPCI/PSP money movement occurs.

### API surface used by the apps

- Auth/profile: `/api/auth/otp`, `/api/auth/verify`, `/api/me`, `/api/demo/bootstrap`, `/api/device/register`, `/api/profile/role`, `/api/profile/consent`, `/api/profile/kyc`.
- Nadi Pay: `/api/meta`, `/api/wallet`, `/api/wallet/topup`, `/api/wallet/alerts`, `/api/wallet/disputes`, `/api/merchants`, `/api/merchant/terminals`, `/api/merchant/summary`, `/api/sync/receipts`, `/api/transactions`.
- SNSX Bank: `/api/bank/accounts`, `/api/bank/accounts/:id`, `/api/bank/transactions`, `/api/bank/link-state`, `/api/bank/link-request`, `/api/bank/link-requests`, `/api/bank/link-requests/:id/(accept|reject)`, `/api/bank/link`, `/api/bank/unlink`, `/api/bank/money-requests`.
- Admin control: `/api/admin/overview|users|transactions|notes|flags|alerts|disputes|settlements|terminals|bank-accounts|bank-accounts/:id|bank-links|bank-link-requests|money-requests|audit|config|export/:type`, plus `/api/admin/money-requests/:id/(approve|reject)` and `/api/admin/bank-links/:id/revoke`.

### Runtime topology

```
Smartphone (Nadi Pay / SNSX Bank) ──HTTPS──▶  Nadi backend (Node) ──▶  Web admin (only web surface)
                                                                     │
                                                                     └─ SQLite: users, notes, note_events, payments, bank_accounts, bank_links, bank_link_requests, bank_money_requests, bank_txns, alerts, flags, disputes, settlements, audit_log
```
