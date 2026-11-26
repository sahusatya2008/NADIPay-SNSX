const TOKEN_KEY = "nadi.admin.token";

/* ══════════════════════════════════════════════════════════════
   Helpers
   ══════════════════════════════════════════════════════════════ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const inr = (paise) => {
  const sign = paise < 0 ? "−" : "";
  const abs = Math.abs(Math.round(Number(paise) || 0));
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  return `${sign}₹${rupees.toLocaleString("en-IN")}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
};
const compact = (paise) => {
  const rupees = Math.abs(Number(paise) || 0) / 100;
  if (rupees >= 10_000_000) return `₹${(rupees / 10_000_000).toFixed(2)}Cr`;
  if (rupees >= 100_000) return `₹${(rupees / 100_000).toFixed(2)}L`;
  if (rupees >= 1_000) return `₹${(rupees / 1_000).toFixed(1)}K`;
  return `₹${Math.round(rupees)}`;
};
const dt = (ts) =>
  ts
    ? new Date(Number(ts)).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "—";
const timeAgo = (ts) => {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
const initials = (name) =>
  String(name || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
const roleLabel = (r) => (r === "both" ? "Customer + Merchant" : r === "merchant" ? "Merchant" : r === "admin" ? "Administrator" : "Customer");

function toast(message, type = "info") {
  const root = $("#admin-toast");
  const el = document.createElement("div");
  el.className = `a-toast ${type}`;
  el.innerHTML = `<span style="color:${type === "success" ? "var(--success)" : type === "error" ? "var(--danger)" : "var(--teal)"}">${type === "success" ? "✓" : type === "error" ? "!" : "◈"}</span><span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity .25s";
    setTimeout(() => el.remove(), 260);
  }, 3600);
}

async function request(path, options = {}) {
  const headers = { ...(options.body ? { "content-type": "application/json" } : {}) };
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (res.status === 401 && !path.endsWith("/login")) {
    localStorage.removeItem(TOKEN_KEY);
    showLogin();
    throw new Error("Session expired — sign in again");
  }
  if (!res.ok) throw new Error(data?.error ?? `Request failed (${res.status})`);
  return data;
}
const api = {
  get: (p) => request(p),
  post: (p, body) => request(p, { method: "POST", body }),
};

/* ══════════════════════════════════════════════════════════════
   State
   ══════════════════════════════════════════════════════════════ */
const A = {
  user: null,
  meta: null,
  page: "overview",
  overview: null,
  users: { rows: [], total: 0, query: "", role: "all", offset: 0, limit: 50 },
  transactions: { rows: [], total: 0, query: "", status: "all", offline: "", channel: "all", offset: 0, limit: 50 },
  notes: { rows: [], total: 0, query: "", status: "all", offset: 0, limit: 50 },
  flags: [],
  alerts: [],
  alertsFilter: "all",
  disputes: [],
  settlements: [],
  terminals: [],
  bankAccounts: [],
  bankLinks: [],
  bankLinkRequests: [],
  moneyRequests: { rows: [], status: "pending" },
  paymentIntents: { intents: [], audit: [] },
  notePayments: { payments: [], audit: [] },
  offlineOutbox: { events: [], audit: [] },
  pinStatus: { pins: [], audit: [] },
  audit: [],
  config: [],
  loading: false,
  pendingRefresh: false,
  pendingAnnounce: false,
  lastRefresh: null,
  paymentIndex: new Map(),
};

const TITLES = {
  overview: ["Operations", "Control room"],
  users: ["Directory", "People & businesses"],
  transactions: ["Ledger", "Every payment, accounted for."],
  notes: ["Digital notes", "Issuance & full tracking history"],
  flags: ["Investigations", "Risk flags"],
  alerts: ["Notifications", "Customer & merchant alerts"],
  disputes: ["Grievances", "Disputes"],
  settlements: ["Money movement", "Settlements"],
  terminals: ["Acceptance", "Merchant terminals"],
  "bank-accounts": ["SNSX Bank", "Demo bank accounts"],
  "bank-links": ["SNSX Bank", "Nadi Pay linkages"],
  "bank-link-requests": ["SNSX Bank", "Pending link approvals"],
  "bank-requests": ["SNSX Bank", "Requested money add"],
  "payment-intents": ["Amanat checkout", "Payment intents & decisions"],
  "note-payments": ["Amanat checkout", "Note-backed settlements"],
  "offline-outbox": ["Amanat checkout", "Offline reconnect outbox"],
  "pin-status": ["Amanat checkout", "Checkout PIN status"],
  audit: ["Governance", "Audit trail"],
  config: ["Rail settings", "Configuration"],
};

/* ══════════════════════════════════════════════════════════════
   Boot / auth
   ══════════════════════════════════════════════════════════════ */
function showLogin() {
  $("#admin-login").classList.remove("hidden");
  $("#admin-shell").classList.add("hidden");
  $("#drawer-root").innerHTML = "";
}

function showShell() {
  $("#admin-login").classList.add("hidden");
  $("#admin-shell").classList.remove("hidden");
  $("#rail-name").textContent = A.user?.name ?? "Operations";
  $("#rail-avatar").textContent = initials(A.user?.name ?? "NO");
}

async function boot() {
  bindChrome();
  try {
    A.meta = await api.get("/api/meta");
  } catch {
    A.meta = null;
  }
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return showLogin();
  try {
    const { user } = await api.get("/api/me");
    if (user.role !== "admin") throw new Error("not admin");
    A.user = user;
    showShell();
    go("overview");
  } catch {
    localStorage.removeItem(TOKEN_KEY);
    showLogin();
  }
}

function bindChrome() {
  $("#login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const username = String($("#admin-user")?.value ?? "").trim();
    const password = String($("#admin-pass")?.value ?? "");
    try {
      const res = await api.post("/api/admin/login", { username, password });
      localStorage.setItem(TOKEN_KEY, res.token);
      A.user = res.user;
      showShell();
      toast("Signed in to the control room", "success");
      go("overview");
    } catch (err) {
      toast(err.message, "error");
    }
  });

  $("#rail-nav")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-page]");
    if (btn) go(btn.dataset.page);
  });

  $("#logout-btn")?.addEventListener("click", async () => {
    try {
      await api.post("/api/auth/logout", {});
    } catch {
      /* ignore */
    }
    localStorage.removeItem(TOKEN_KEY);
    A.user = null;
    showLogin();
  });

  $("#refresh-btn")?.addEventListener("click", () => refresh(true));

  $("#export-btn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    $("#export-pop")?.classList.toggle("open");
  });
  document.addEventListener("click", () => $("#export-pop")?.classList.remove("open"));
  $("#export-pop")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-export]");
    if (btn) downloadCsv(btn.dataset.export);
  });

  setInterval(() => {
    const now = new Date();
    const el = $("#clock");
    if (el) el.textContent = now.toLocaleString("en-IN", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }, 1000);
  setInterval(() => {
    if (A.page === "overview" && !document.hidden && !A.loading) loadOverview(true);
  }, 30_000);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeDrawer();
      closeDialog();
      $("#export-pop")?.classList.remove("open");
    }
  });
}

/* ══════════════════════════════════════════════════════════════
   Navigation / data loading
   ══════════════════════════════════════════════════════════════ */
function go(page) {
  A.page = page;
  $$("#rail-nav [data-page]").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
  const [eyebrow, title] = TITLES[page] ?? TITLES.overview;
  $("#page-eyebrow").textContent = eyebrow;
  $("#page-title").textContent = title;
  window.scrollTo({ top: 0, behavior: "smooth" });
  refresh();
}

async function refresh(announce = false) {
  // Navigation during an in-flight load must not be dropped: queue one final
  // refresh so the newest A.page always wins instead of leaving stale content.
  if (A.loading) {
    A.pendingRefresh = true;
    A.pendingAnnounce = A.pendingAnnounce || announce;
    return;
  }
  A.loading = true;
  setSync("busy", "syncing");
  const view = $("#admin-view");
  view.innerHTML = loadingPage();
  try {
    if (A.page === "overview") await loadOverview();
    else if (A.page === "users") await loadUsers();
    else if (A.page === "transactions") await loadTransactions();
    else if (A.page === "notes") await loadNotes();
    else if (A.page === "flags") await loadFlags();
    else if (A.page === "alerts") await loadAlerts();
    else if (A.page === "disputes") await loadDisputes();
    else if (A.page === "settlements") await loadSettlements();
    else if (A.page === "terminals") await loadTerminals();
    else if (A.page === "bank-accounts") await loadBankAccounts();
    else if (A.page === "bank-links") await loadBankLinks();
    else if (A.page === "bank-link-requests") await loadBankLinkRequests();
    else if (A.page === "bank-requests") await loadMoneyRequests();
    else if (A.page === "payment-intents") await loadPaymentIntents();
    else if (A.page === "note-payments") await loadNotePayments();
    else if (A.page === "offline-outbox") await loadOfflineOutbox();
    else if (A.page === "pin-status") await loadPinStatus();
    else if (A.page === "audit") await loadAudit();
    else if (A.page === "config") await loadConfig();
    A.lastRefresh = Date.now();
    setSync("", `live · ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`);
    if (announce) toast("Data refreshed", "success");
  } catch (err) {
    view.innerHTML = `<div class="panel"><div class="empty-state"><div class="glyph">!</div><h4>Could not load this view</h4><p>${esc(err.message)}</p></div></div>`;
    setSync("", "error");
    if (announce) toast(err.message, "error");
  } finally {
    A.loading = false;
    if (A.pendingRefresh) {
      const pendingAnnounce = A.pendingAnnounce;
      A.pendingRefresh = false;
      A.pendingAnnounce = false;
      refresh(pendingAnnounce);
    }
  }
}

function setSync(cls, text) {
  const pill = $("#sync-pill");
  if (!pill) return;
  pill.className = `sync-pill ${cls}`;
  $("#sync-label").textContent = text;
}

function loadingPage() {
  return `
    <div class="kpi-row">${Array.from({ length: 5 }).map(() => `<div class="stat"><div class="skeleton" style="height:9px;width:52%"></div><div class="skeleton" style="height:24px;width:72%;margin-top:10px"></div><div class="skeleton" style="height:8px;width:40%;margin-top:8px"></div></div>`).join("")}</div>
    <div class="dash-grid"><div class="panel"><div class="panel-head"><div class="skeleton" style="height:11px;width:140px"></div></div><div class="panel-body"><div class="skeleton" style="height:210px;width:100%"></div></div></div><div class="panel"><div class="panel-head"><div class="skeleton" style="height:11px;width:110px"></div></div><div class="panel-body">${Array.from({ length: 5 }).map(() => `<div class="skeleton" style="height:40px;margin-bottom:8px"></div>`).join("")}</div></div></div>
    <div class="panel"><div class="panel-head"><div class="skeleton" style="height:11px;width:180px"></div></div><div class="panel-body">${Array.from({ length: 6 }).map(() => `<div class="skeleton" style="height:28px;margin-bottom:6px"></div>`).join("")}</div></div>`;
}

/* ── Overview ────────────────────────────────────────────────── */
async function loadOverview(silent = false) {
  const data = await api.get("/api/admin/overview");
  A.overview = data;
  updateCounts(data.kpis);
  if (silent) return;
  renderOverview();
}

function updateCounts(kpis) {
  const set = (id, value) => {
    const el = $(id);
    if (!el) return;
    el.textContent = value;
    el.classList.toggle("zero", !value);
  };
  set("#count-users", kpis?.users ?? "");
  set("#count-notes", kpis?.activeNotes ?? "");
  set("#count-flags", kpis?.openFlags ?? "");
  set("#count-alerts", kpis?.openAlerts ?? "");
  set("#count-disputes", kpis?.openDisputes ?? "");
  set("#count-link-requests", kpis?.pendingLinkRequests ?? "");
  set("#count-money-requests", kpis?.pendingMoneyRequests ?? "");
}

function renderOverview() {
  const d = A.overview;
  if (!d) return;
  const k = d.kpis;
  const view = $("#admin-view");
  view.innerHTML = `
    <div class="kpi-row">
      <div class="stat teal">
        <div class="label">Gross payment value</div>
        <div class="value">${compact(k.gmvPaise)}</div>
        <div class="foot">${k.gmvCount.toLocaleString("en-IN")} payments · ${compact(k.pendingPaise)} pending</div>
      </div>
      <div class="stat saffron">
        <div class="label">Offline share</div>
        <div class="value">${k.offlineShare}%</div>
        <div class="foot">${compact(k.offlinePaise)} across ${k.offlineCount.toLocaleString("en-IN")} offline payments</div>
      </div>
      <div class="stat">
        <div class="label">Active note float</div>
        <div class="value">${compact(k.floatPaise)}</div>
        <div class="foot">${k.floatNotes.toLocaleString("en-IN")} signed notes in wallets</div>
      </div>
      <div class="stat">
        <div class="label">Network</div>
        <div class="value">${k.users.toLocaleString("en-IN")}<span style="font-size:12px;color:var(--muted-2);font-weight:500"> users</span></div>
        <div class="foot">${k.merchants} merchants · ${k.terminals} active tills</div>
      </div>
      <div class="stat ${k.openFlags ? "danger" : ""}">
        <div class="label">Open risk</div>
        <div class="value">${k.openFlags}<span style="font-size:12px;color:var(--muted-2);font-weight:500"> flags</span></div>
        <div class="foot">${k.openDisputes} open dispute${k.openDisputes === 1 ? "" : "s"} · needs review</div>
      </div>
    </div>

    <div class="dash-grid">
      <div class="panel">
        <div class="panel-head">
          <div><h2>Payment volume · 14 days</h2><div class="sub">Total GMV and the offline portion, in rupees</div></div>
          <button class="panel-link" data-go="transactions">Open ledger →</button>
        </div>
        <div class="chart-legend"><span><i class="legend-dot" style="background:var(--teal)"></i>Total GMV</span><span><i class="legend-dot" style="background:var(--saffron)"></i>Offline</span></div>
        <div class="chart-wrap">${volumeChart(d.days)}</div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div><h2>Live risk feed</h2><div class="sub">Unresolved flags from the offline mesh and clearing engine</div></div>
          <button class="panel-link" data-go="flags">All flags →</button>
        </div>
        <div>
          ${
            d.recentFlags.length
              ? d.recentFlags
                  .map(
                    (f) => `
              <div class="risk-item">
                <div class="risk-glyph ${f.severity === "medium" ? "medium" : ""}">${f.code === "DOUBLE_SPEND" ? "!" : "⚑"}</div>
                <div class="risk-main"><b>${esc(f.code.replaceAll("_", " "))}</b><span>${esc(f.detail)}</span></div>
                <div class="risk-meta"><b>${f.amount != null ? inr(f.amount) : "—"}</b><span>${timeAgo(f.createdAt)}</span></div>
              </div>`,
                  )
                  .join("")
              : `<div class="empty-state"><div class="glyph">✓</div><h4>No open flags</h4><p>The mesh and clearing engine are clear.</p></div>`
          }
        </div>
      </div>
    </div>

    <div class="dash-grid equal">
      <div class="panel">
        <div class="panel-head"><div><h2>Top merchants</h2><div class="sub">By settled and accepted value</div></div></div>
        <div class="panel-body">
          ${
            d.topMerchants.length
              ? d.topMerchants
                  .map(
                    (m, i) => `
              <div class="merchant-rank">
                <span class="rank-num">${String(i + 1).padStart(2, "0")}</span>
                <div class="grow"><b>${esc(m.name)}</b><span>${esc(m.city ?? "India")} · ${m.count} payments</span></div>
                <span class="amt">${compact(m.paise)}</span>
              </div>`,
                  )
                  .join("")
              : `<div class="empty-state"><p>No merchant volume yet.</p></div>`
          }
        </div>
      </div>
      <div class="panel">
        <div class="panel-head"><div><h2>Channel mix</h2><div class="sub">How customers present payments</div></div></div>
        <div class="panel-body">
          ${channelBars(d.channels)}
          <div style="height:8px"></div>
          <div class="kv-grid">
            <div class="kv"><span>Offline accepted</span><b>${compact(k.offlinePaise)}</b></div>
            <div class="kv"><span>Awaiting sync</span><b>${compact(k.pendingPaise)}</b></div>
          </div>
        </div>
      </div>
    </div>

    <div class="panel" style="margin-top:12px">
      <div class="panel-head">
        <div><h2>Recent transactions</h2><div class="sub">Latest across the whole rail</div></div>
        <button class="panel-link" data-go="transactions">View all →</button>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Payment</th><th>Payer</th><th>Merchant</th><th class="right">Amount</th><th>Channel</th><th>Status</th><th>Risk</th><th>When</th></tr></thead>
          <tbody>
            ${d.recent.map((p) => paymentRow(p)).join("") || `<tr><td colspan="8"><div class="empty-state"><p>No payments yet.</p></div></td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel" style="margin-top:12px">
      <div class="panel-head"><div><h2>Rail integrity</h2><div class="sub">Issuer and environment facts</div></div></div>
      <div class="panel-body">
        <div class="kv-grid">
          <div class="kv"><span>Issuer</span><b>${esc(A.meta?.issuer?.name ?? "Bharat Bharosa Bank")}</b></div>
          <div class="kv"><span>Issuer key id</span><b class="mono">${esc(A.meta?.issuer?.keyId ?? "—")}</b></div>
          <div class="kv"><span>Per-transaction limit</span><b>${inr(A.meta?.limits?.perTxnPaise ?? 50000)}</b></div>
          <div class="kv"><span>Instrument cap</span><b>${inr(A.meta?.limits?.instrumentCapPaise ?? 200000)}</b></div>
          <div class="kv"><span>Environment</span><b>${esc(A.meta?.environment ?? "RBI_SANDBOX")}</b></div>
          <div class="kv"><span>Generated</span><b>${dt(d.generatedAt)}</b></div>
          <div class="kv"><span>Open alerts</span><b>${k.openAlerts ?? 0}</b></div>
          <div class="kv"><span>Bank accounts</span><b>${k.bankAccounts ?? 0} · ${compact(k.bankPaise ?? 0)} virtual</b></div>
          <div class="kv"><span>Linked Nadi IDs</span><b>${k.activeLinks ?? 0}</b></div>
        </div>
      </div>
    </div>
  `;
  bindGoLinks();
  $$("#admin-view tbody tr[data-payment]").forEach((tr) => tr.addEventListener("click", () => openPaymentDrawer(tr.dataset.payment)));
}

function volumeChart(days) {
  if (!days?.length) return `<div class="chart-empty">No volume data yet.</div>`;
  const W = 760;
  const H = 240;
  const pad = { l: 42, r: 12, t: 14, b: 24 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const max = Math.max(1, ...days.map((d) => Number(d.paise) || 0));
  const x = (i) => pad.l + (days.length === 1 ? iw / 2 : (i / (days.length - 1)) * iw);
  const y = (v) => pad.t + ih - (Number(v) / max) * ih;
  const totalPts = days.map((d, i) => [x(i), y(d.paise)]);
  const offlinePts = days.map((d, i) => [x(i), y(d.offlinePaise)]);
  const line = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = `${line(totalPts)} L${x(days.length - 1)},${pad.t + ih} L${pad.l},${pad.t + ih} Z`;
  const ticks = 4;
  const grid = Array.from({ length: ticks + 1 })
    .map((_, i) => {
      const v = (max / ticks) * i;
      const yy = y(v);
      return `<line x1="${pad.l}" y1="${yy}" x2="${W - pad.r}" y2="${yy}" stroke="rgba(255,255,255,.06)" stroke-width="1"/><text x="${pad.l - 8}" y="${yy + 3}" text-anchor="end" fill="#5e797c" font-size="9" font-family="ui-monospace,monospace">${compact(v)}</text>`;
    })
    .join("");
  const labels = days
    .map((d, i) => {
      if (i % 2 !== 0 && i !== days.length - 1) return "";
      const [, m, day] = String(d.day).split("-");
      return `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" fill="#5e797c" font-size="8.5">${day}/${m}</text>`;
    })
    .join("");
  const dots = totalPts
    .map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="${i === totalPts.length - 1 ? 3.2 : 1.6}" fill="#2ee6c5" opacity="${i === totalPts.length - 1 ? 1 : 0.55}"/>`)
    .join("");
  return `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Payment volume for the last 14 days">
      <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2ee6c5" stop-opacity=".26"/><stop offset="1" stop-color="#2ee6c5" stop-opacity="0"/></linearGradient></defs>
      ${grid}
      <path d="${area}" fill="url(#area)"/>
      <path d="${line(totalPts)}" fill="none" stroke="#2ee6c5" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <path d="${line(offlinePts)}" fill="none" stroke="#f7b955" stroke-width="1.5" stroke-dasharray="4 4" opacity=".9"/>
      ${dots}
      ${labels}
    </svg>`;
}

function channelBars(channels) {
  if (!channels?.length) return `<div class="empty-state" style="padding:20px"><p>No channel data.</p></div>`;
  const total = channels.reduce((s, c) => s + Number(c.count), 0) || 1;
  const names = { qr: "QR code", ble: "Bluetooth", nfc: "NFC tap", code: "Copy code", manual: "Manual" };
  return channels
    .slice(0, 4)
    .map(
      (c) => `
    <div class="channel-row">
      <span>${esc(names[c.channel] ?? c.channel)}</span>
      <div class="channel-track"><i style="width:${Math.max(3, Math.round((Number(c.count) / total) * 100))}%"></i></div>
      <b>${Number(c.count).toLocaleString("en-IN")}</b>
    </div>`,
    )
    .join("");
}

function paymentRow(p) {
  A.paymentIndex.set(p.id, p);
  return `
    <tr class="row-click" data-payment="${esc(p.id)}">
      <td><span class="id">${esc(p.id.slice(0, 14))}…</span></td>
      <td><span class="name">${esc(p.payerName ?? "—")}</span><div class="sub">${esc(p.payerVpa ?? "")}</div></td>
      <td><span class="name">${esc(p.merchantName ?? "—")}</span><div class="sub">${esc(p.memo || "")}</div></td>
      <td class="right amount">${inr(p.amount)}</td>
      <td><span class="pill ${p.offline ? "offline" : "online"}">${p.offline ? "offline" : esc(p.channel ?? "online")}</span></td>
      <td><span class="pill ${esc(p.status)}">${esc(p.status)}</span></td>
      <td><span class="pill ${p.riskDecision === "REJECT" ? "flagged" : p.riskDecision === "CAUTION" ? "caution" : "settled"}">${esc(p.riskDecision ?? "—")}</span></td>
      <td><span class="sub">${timeAgo(p.createdAt)}</span></td>
    </tr>`;
}

/* ── Users ───────────────────────────────────────────────────── */
async function loadUsers() {
  const u = A.users;
  const params = new URLSearchParams({ query: u.query, role: u.role, limit: String(u.limit), offset: String(u.offset) });
  const data = await api.get(`/api/admin/users?${params}`);
  u.rows = data.users;
  u.total = data.total;
  renderUsers();
}

function renderUsers() {
  const u = A.users;
  const pages = Math.max(1, Math.ceil(u.total / u.limit));
  const page = Math.floor(u.offset / u.limit) + 1;
  $("#admin-view").innerHTML = `
    <div class="page-tools">
      <div class="left">
        <div class="seg">
          ${["all", "customer", "merchant", "both"].map((r) => `<button class="${u.role === r ? "active" : ""}" data-role="${r}">${r === "all" ? "All" : r === "both" ? "Both" : r[0].toUpperCase() + r.slice(1)}</button>`).join("")}
        </div>
        <div class="filter-input" style="min-width:240px"><span>⌕</span><input id="user-search" placeholder="Name, phone, VPA or business" value="${esc(u.query)}" /></div>
      </div>
      <div class="left"><span class="result-count">${u.total.toLocaleString("en-IN")} accounts</span><button class="btn btn-ghost btn-sm" data-export-users>↓ Export users</button></div>
    </div>
    <div class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Account</th><th>Role</th><th>KYC</th><th>VPA</th><th class="right">Bank balance</th><th class="right">Trust</th><th>Status</th><th>Joined</th></tr></thead>
          <tbody>
            ${
              u.rows.length
                ? u.rows
                    .map(
                      (x) => `
              <tr class="row-click" data-user="${esc(x.id)}">
                <td><div class="user-cell"><span class="mini-avatar" style="background:linear-gradient(135deg,${esc(x.avatarColor ?? "#0f766e")},#0b1522);color:#fff">${esc(initials(x.name))}</span><div><span class="name">${esc(x.merchantBusinessName ?? x.name)}</span><div class="sub">+91 ${esc(x.phone)}${x.merchantBusinessName ? ` · ${esc(x.name)}` : ""}</div></div></div></td>
                <td><span class="pill role">${esc(roleLabel(x.role))}</span></td>
                <td><span class="pill ${x.kycStatus === "verified" ? "settled" : "pending"}">${esc(x.kycStatus)}</span></td>
                <td><span class="id">${esc(x.vpa ?? "—")}</span></td>
                <td class="right amount">${inr(x.bankBalance)}</td>
                <td class="right tabular">${x.trustScore}</td>
                <td><span class="pill ${x.status === "active" ? "active" : "suspended"}">${esc(x.status)}</span></td>
                <td><span class="sub">${dt(x.createdAt)}</span></td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="8"><div class="empty-state"><div class="glyph">◉</div><h4>No matching accounts</h4><p>Try a different search or role filter.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
      <div class="pager"><span>Page ${page} of ${pages}</span><div><button class="btn btn-ghost btn-sm" id="prev-page" ${u.offset === 0 ? "disabled" : ""}>← Prev</button><button class="btn btn-ghost btn-sm" id="next-page" ${u.offset + u.limit >= u.total ? "disabled" : ""}>Next →</button></div></div>
    </div>`;

  $$("[data-role]").forEach((b) =>
    b.addEventListener("click", () => {
      A.users.role = b.dataset.role;
      A.users.offset = 0;
      refresh();
    }),
  );
  const search = $("#user-search");
  let timer = null;
  search?.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      A.users.query = search.value.trim();
      A.users.offset = 0;
      loadUsers();
    }, 280);
  });
  $("#prev-page")?.addEventListener("click", () => {
    A.users.offset = Math.max(0, A.users.offset - A.users.limit);
    loadUsers();
  });
  $("#next-page")?.addEventListener("click", () => {
    A.users.offset += A.users.limit;
    loadUsers();
  });
  $("[data-export-users]")?.addEventListener("click", () => downloadCsv("users"));
  $$("#admin-view tr[data-user]").forEach((tr) => tr.addEventListener("click", () => openUserDrawer(tr.dataset.user)));
}

/* ── Transactions ────────────────────────────────────────────── */
async function loadTransactions() {
  const t = A.transactions;
  const params = new URLSearchParams({
    query: t.query,
    status: t.status,
    offline: t.offline,
    channel: t.channel,
    limit: String(t.limit),
    offset: String(t.offset),
  });
  const data = await api.get(`/api/admin/transactions?${params}`);
  t.rows = data.payments;
  t.total = data.total;
  renderTransactions();
}

function renderTransactions() {
  const t = A.transactions;
  const pages = Math.max(1, Math.ceil(t.total / t.limit));
  const page = Math.floor(t.offset / t.limit) + 1;
  $("#admin-view").innerHTML = `
    <div class="panel">
      <div class="filter-bar">
        <div class="filter-input"><span>⌕</span><input id="tx-search" placeholder="Payment id, payer, merchant or memo" value="${esc(t.query)}" /></div>
        <select class="filter-select" id="tx-status">
          ${["all", "settled", "pending", "flagged", "disputed"].map((s) => `<option value="${s}" ${t.status === s ? "selected" : ""}>${s === "all" ? "All statuses" : s}</option>`).join("")}
        </select>
        <select class="filter-select" id="tx-offline">
          <option value="">All rails</option>
          <option value="1" ${t.offline === "1" ? "selected" : ""}>Offline only</option>
          <option value="0" ${t.offline === "0" ? "selected" : ""}>Online only</option>
        </select>
        <select class="filter-select" id="tx-channel">
          ${["all", "qr", "ble", "nfc"].map((c) => `<option value="${c}" ${t.channel === c ? "selected" : ""}>${c === "all" ? "All channels" : c.toUpperCase()}</option>`).join("")}
        </select>
        <button class="btn btn-ghost btn-sm" data-export-tx>↓ Export</button>
        <span class="result-count">${t.total.toLocaleString("en-IN")} payments</span>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Payment</th><th>Payer</th><th>Merchant</th><th class="right">Amount</th><th>Rail</th><th>Status</th><th>Risk</th><th>Confidence</th><th>Created</th></tr></thead>
          <tbody>
            ${
              t.rows.length
                ? t.rows.map((p) => paymentRow(p)).join("")
                : `<tr><td colspan="9"><div class="empty-state"><div class="glyph">⇄</div><h4>No payments match</h4><p>Adjust the filters or clear the search.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
      <div class="pager"><span>Page ${page} of ${pages}</span><div><button class="btn btn-ghost btn-sm" id="prev-page" ${t.offset === 0 ? "disabled" : ""}>← Prev</button><button class="btn btn-ghost btn-sm" id="next-page" ${t.offset + t.limit >= t.total ? "disabled" : ""}>Next →</button></div></div>
    </div>`;

  const search = $("#tx-search");
  let timer = null;
  search?.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      A.transactions.query = search.value.trim();
      A.transactions.offset = 0;
      loadTransactions();
    }, 280);
  });
  $("#tx-status")?.addEventListener("change", (e) => {
    A.transactions.status = e.target.value;
    A.transactions.offset = 0;
    loadTransactions();
  });
  $("#tx-offline")?.addEventListener("change", (e) => {
    A.transactions.offline = e.target.value;
    A.transactions.offset = 0;
    loadTransactions();
  });
  $("#tx-channel")?.addEventListener("change", (e) => {
    A.transactions.channel = e.target.value;
    A.transactions.offset = 0;
    loadTransactions();
  });
  $("#prev-page")?.addEventListener("click", () => {
    A.transactions.offset = Math.max(0, A.transactions.offset - A.transactions.limit);
    loadTransactions();
  });
  $("#next-page")?.addEventListener("click", () => {
    A.transactions.offset += A.transactions.limit;
    loadTransactions();
  });
  $("[data-export-tx]")?.addEventListener("click", () => downloadCsv("transactions"));
  $$("#admin-view tr[data-payment]").forEach((tr) => tr.addEventListener("click", () => openPaymentDrawer(tr.dataset.payment)));
}

/* ── Notes & tracking ───────────────────────────────────────── */
const notePill = (status) => {
  const cls = status === "available" ? "active" : status === "blocked" ? "flagged" : status === "void" ? "suspended" : status === "spent" ? "offline" : "neutral";
  return `<span class="pill ${cls}">${esc(status)}</span>`;
};

async function loadNotes() {
  const n = A.notes;
  const params = new URLSearchParams({ query: n.query, status: n.status, limit: String(n.limit), offset: String(n.offset) });
  const data = await api.get(`/api/admin/notes?${params}`);
  n.rows = data.notes;
  n.total = data.total;
  renderNotes();
}

function renderNotes() {
  const n = A.notes;
  const pages = Math.max(1, Math.ceil(n.total / n.limit));
  const page = Math.floor(n.offset / n.limit) + 1;
  $("#admin-view").innerHTML = `
    <div class="page-tools">
      <div class="left">
        <div class="seg">
          ${["all", "available", "spent", "blocked", "void"].map((s) => `<button class="${n.status === s ? "active" : ""}" data-note-status="${s}">${s === "all" ? "All" : s[0].toUpperCase() + s.slice(1)}</button>`).join("")}
        </div>
        <div class="filter-input" style="min-width:240px"><span>⌕</span><input id="note-search" placeholder="Note id, serial, owner or payment" value="${esc(n.query)}" /></div>
      </div>
      <div class="left"><span class="result-count">${n.total.toLocaleString("en-IN")} notes</span><button class="btn btn-ghost btn-sm" data-export-notes>↓ Export</button></div>
    </div>
    <div class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Note</th><th class="right">Value</th><th>Owner</th><th>Profile</th><th>Status</th><th>Spent in payment</th><th>Issued</th><th>Expires</th></tr></thead>
          <tbody>
            ${
              n.rows.length
                ? n.rows
                    .map(
                      (x) => `
              <tr class="row-click" data-note="${esc(x.id)}">
                <td><span class="id">${esc(String(x.id).slice(0, 16))}…</span><div class="sub">serial #${esc(x.serial)}</div></td>
                <td class="right amount">${inr(x.value)}</td>
                <td><span class="name">${esc(x.ownerName ?? "—")}</span><div class="sub">${esc(x.ownerPhone ? `+91 ${x.ownerPhone}` : "")}</div></td>
                <td><span class="id">${esc(x.profile ?? "—")}</span></td>
                <td>${notePill(x.status)}</td>
                <td><span class="id">${x.spentPaymentId ? esc(String(x.spentPaymentId).slice(0, 14)) + "…" : "—"}</span><div class="sub">${x.paymentAmount != null ? inr(x.paymentAmount) : ""}</div></td>
                <td><span class="sub">${dt(x.issuedAt)}</span></td>
                <td><span class="sub">${dt(x.expiresAt)}</span></td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="8"><div class="empty-state"><div class="glyph">▤</div><h4>No notes match</h4><p>Notes issued by the Android apps appear here with their full tracking history.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
      <div class="pager"><span>Page ${page} of ${pages}</span><div><button class="btn btn-ghost btn-sm" id="prev-page" ${n.offset === 0 ? "disabled" : ""}>← Prev</button><button class="btn btn-ghost btn-sm" id="next-page" ${n.offset + n.limit >= n.total ? "disabled" : ""}>Next →</button></div></div>
    </div>`;

  $$("[data-note-status]").forEach((b) =>
    b.addEventListener("click", () => {
      A.notes.status = b.dataset.noteStatus;
      A.notes.offset = 0;
      loadNotes();
    }),
  );
  const search = $("#note-search");
  let timer = null;
  search?.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      A.notes.query = search.value.trim();
      A.notes.offset = 0;
      loadNotes();
    }, 280);
  });
  $("#prev-page")?.addEventListener("click", () => {
    A.notes.offset = Math.max(0, A.notes.offset - A.notes.limit);
    loadNotes();
  });
  $("#next-page")?.addEventListener("click", () => {
    A.notes.offset += A.notes.limit;
    loadNotes();
  });
  $("[data-export-notes]")?.addEventListener("click", () => downloadCsv("notes"));
  $$("#admin-view tr[data-note]").forEach((tr) => tr.addEventListener("click", () => openNoteDrawer(tr.dataset.note)));
}

async function openNoteDrawer(noteId) {
  openDrawer(`<div class="drawer-head"><h2>Digital note</h2><button class="drawer-close" data-close-drawer>×</button></div><div class="drawer-body"><div class="skeleton" style="height:60px"></div><div class="skeleton" style="height:140px;margin-top:14px"></div></div>`);
  try {
    const d = await api.get(`/api/admin/notes/${encodeURIComponent(noteId)}`);
    const x = d.note;
    openDrawer(`
      <div class="drawer-head"><h2>Digital note</h2><button class="drawer-close" data-close-drawer>×</button></div>
      <div class="drawer-body">
        <div class="drawer-profile"><div class="drawer-avatar" style="background:linear-gradient(135deg,#f7b955,#0b1522);color:#1a1204">▤</div><div><b>${inr(x.value)} · serial #${esc(x.serial)}</b><span>${esc(x.ownerName ?? "—")} · ${esc(x.ownerPhone ? `+91 ${x.ownerPhone}` : "")}</span><span style="color:var(--teal)">${esc(x.status)} · ${esc(x.profile ?? "—")}</span></div></div>
        <div class="kv-grid">
          <div class="kv" style="grid-column:1/-1"><span>Note id</span><b class="mono" style="font-size:9.5px;word-break:break-all">${esc(x.id)}</b></div>
          <div class="kv"><span>Status</span><b>${esc(x.status)}</b></div>
          <div class="kv"><span>Payer key id</span><b class="mono" style="font-size:9.5px">${esc(x.payerKeyId ?? "—")}</b></div>
          <div class="kv"><span>Issued</span><b>${dt(x.issuedAt)}</b></div>
          <div class="kv"><span>Expires</span><b>${dt(x.expiresAt)}</b></div>
          <div class="kv" style="grid-column:1/-1"><span>Spent in payment</span><b class="mono" style="font-size:9.5px;word-break:break-all">${esc(x.spentPaymentId ?? "—")}</b></div>
        </div>
        <div class="drawer-actions">
          <button class="btn btn-sm btn-secondary" data-note-action="blocked">Block note</button>
          <button class="btn btn-sm btn-primary" data-note-action="released">Release note</button>
          <button class="btn btn-sm btn-danger" data-note-action="void">Void note</button>
        </div>
        <div class="drawer-section" style="margin-top:22px"><h3>Tracking history · ${d.events.length}</h3>
          <div class="mini-list">${d.events.length ? d.events.map((e) => `<div class="mini-row"><div><b>${esc(e.event.replaceAll("_", " "))}</b><span style="display:block">${esc(e.actorName ?? e.actorId ?? "system")}${e.paymentId ? ` · ${esc(String(e.paymentId).slice(0, 14))}` : ""} · ${esc(JSON.stringify(e.meta))}</span></div><span>${dt(e.createdAt)}</span></div>`).join("") : `<div class="mini-row"><span>No events recorded</span></div>`}</div>
        </div>
        <div class="drawer-section"><h3>Signed certificate</h3><pre class="mono" style="white-space:pre-wrap;font-size:9.5px;color:var(--muted);background:rgba(0,0,0,.25);border:1px solid var(--line);border-radius:9px;padding:12px;margin:0;max-height:260px;overflow:auto">${esc(JSON.stringify(x.cert, null, 2))}</pre></div>
      </div>`);

    $$("[data-note-action]").forEach((b) =>
      b.addEventListener("click", () => {
        const status = b.dataset.noteAction;
        const label = status === "released" ? "Release note" : status === "void" ? "Void note" : "Block note";
        openDialog({
          title: `${label} · ${inr(x.value)}`,
          body: `<p>This change updates note tracking and is written to the audit trail.</p><label class="field"><span>Reason</span><textarea id="note-reason" rows="3" placeholder="Reason for operations record">Manual review by control room</textarea></label>`,
          confirmLabel: label,
          onConfirm: async () => {
            const reason = String($("#note-reason")?.value ?? "").trim();
            await api.post(`/api/admin/notes/${encodeURIComponent(x.id)}/status`, { status, reason });
            toast(`Note ${status === "released" ? "released" : status === "void" ? "voided" : "blocked"}`, "success");
            closeDialog();
            closeDrawer();
            loadNotes();
            loadOverview(true);
          },
        });
      }),
    );
  } catch (err) {
    toast(err.message, "error");
    closeDrawer();
  }
}

/* ── Flags ───────────────────────────────────────────────────── */
async function loadFlags() {
  const filter = A.flagsFilter ?? "0";
  const data = await api.get(`/api/admin/flags?resolved=${filter}`);
  A.flags = data.flags;
  renderFlags();
}

function renderFlags() {
  const filter = A.flagsFilter ?? "0";
  $("#admin-view").innerHTML = `
    <div class="page-tools">
      <div class="seg">
        ${[
          ["0", "Open"],
          ["1", "Resolved"],
          ["all", "All"],
        ]
          .map(([v, l]) => `<button class="${filter === v ? "active" : ""}" data-flag-filter="${v}">${l}</button>`)
          .join("")}
      </div>
      <div class="left"><span class="result-count">${A.flags.length} flags</span><button class="btn btn-ghost btn-sm" data-export-flags>↓ Export flags</button></div>
    </div>
    <div class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Severity</th><th>Code</th><th>Detail</th><th>Payment</th><th class="right">Amount</th><th>Parties</th><th>Opened</th><th></th></tr></thead>
          <tbody>
            ${
              A.flags.length
                ? A.flags
                    .map(
                      (f) => `
              <tr>
                <td><span class="pill ${esc(f.severity)}">${esc(f.severity)}</span></td>
                <td><span class="name">${esc(f.code.replaceAll("_", " "))}</span></td>
                <td style="max-width:300px"><span class="sub" style="font-size:10.5px;color:var(--muted)">${esc(f.detail)}</span></td>
                <td><span class="id">${esc(String(f.paymentId ?? "—").slice(0, 14))}</span></td>
                <td class="right amount">${f.amount != null ? inr(f.amount) : "—"}</td>
                <td><span class="sub">${esc(f.payerName ?? "—")} → ${esc(f.merchantName ?? "—")}</span></td>
                <td><span class="sub">${dt(f.createdAt)}</span></td>
                <td class="right">${f.resolved ? `<span class="pill resolved">resolved</span>` : `<button class="btn btn-sm btn-secondary" data-resolve-flag="${esc(f.id)}">Resolve</button>`}</td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="8"><div class="empty-state"><div class="glyph">✓</div><h4>No flags in this view</h4><p>The rail is clear.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;

  $$("[data-flag-filter]").forEach((b) =>
    b.addEventListener("click", () => {
      A.flagsFilter = b.dataset.flagFilter;
      loadFlags();
    }),
  );
  $("[data-export-flags]")?.addEventListener("click", () => downloadCsv("flags"));
  $$("[data-resolve-flag]").forEach((b) =>
    b.addEventListener("click", () => {
      const flag = A.flags.find((f) => f.id === b.dataset.resolveFlag);
      openDialog({
        title: "Resolve risk flag",
        body: `<p>${esc(flag?.detail ?? "Record the outcome for this investigation.")}</p><label class="field"><span>Resolution note</span><textarea id="resolve-note" rows="3" placeholder="What did operations verify?">Reviewed evidence, no customer loss. Note remains blocked.</textarea></label>`,
        confirmLabel: "Mark resolved",
        onConfirm: async () => {
          const resolution = String($("#resolve-note")?.value ?? "").trim();
          if (resolution.length < 4) return toast("Add a short resolution note", "error");
          await api.post(`/api/admin/flags/${b.dataset.resolveFlag}/resolve`, { resolution });
          toast("Flag resolved and written to the audit trail", "success");
          closeDialog();
          loadFlags();
          loadOverview(true);
        },
      });
    }),
  );
}

/* ── Alerts ──────────────────────────────────────────────────── */
async function loadAlerts() {
  const params = new URLSearchParams();
  if (A.alertsFilter === "unread") params.set("unread", "1");
  const data = await api.get(`/api/admin/alerts?${params}`);
  A.alerts = data.alerts;
  const open = A.alerts.filter((a) => !a.read && !a.dismissed).length;
  const count = $("#count-alerts");
  if (count) {
    count.textContent = open;
    count.classList.toggle("zero", !open);
  }
  renderAlerts();
}

const alertPill = (a) => {
  if (a.dismissed) return `<span class="pill neutral">dismissed</span>`;
  if (!a.read) return `<span class="pill open">unread</span>`;
  return `<span class="pill settled">read</span>`;
};

function renderAlerts() {
  const filter = A.alertsFilter;
  const unread = A.alerts.filter((a) => !a.read && !a.dismissed).length;
  $("#admin-view").innerHTML = `
    <div class="page-tools">
      <div class="seg">
        ${[["all", "All"], ["unread", "Unread"]].map(([v, l]) => `<button class="${filter === v ? "active" : ""}" data-alert-filter="${v}">${l}</button>`).join("")}
      </div>
      <div class="left"><span class="result-count">${A.alerts.length} alerts · ${unread} unread</span><button class="btn btn-ghost btn-sm" data-export-alerts>↓ Export</button></div>
    </div>
    <div class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Severity</th><th>Title</th><th>User</th><th>Detail</th><th>Payment</th><th>State</th><th>Created</th><th>Actions</th></tr></thead>
          <tbody>
            ${
              A.alerts.length
                ? A.alerts
                    .map(
                      (a) => `
              <tr>
                <td><span class="pill ${esc(a.severity)}">${esc(a.severity)}</span></td>
                <td><span class="name">${esc(a.title)}</span></td>
                <td><span class="sub">${esc(a.userName ?? "—")}<div class="sub mono" style="font-size:9px">${esc(String(a.userId ?? "").slice(0, 12))}</div></span></td>
                <td style="max-width:320px"><span class="sub" style="font-size:10.5px;color:var(--muted)">${esc(a.body)}</span></td>
                <td><span class="id">${a.paymentId ? esc(String(a.paymentId).slice(0, 14)) + "…" : "—"}</span></td>
                <td>${alertPill(a)}</td>
                <td><span class="sub">${dt(a.createdAt)}</span></td>
                <td class="right">
                  ${a.read ? `<button class="btn btn-sm btn-ghost" data-alert-state="unread" data-alert-id="${esc(a.id)}">Mark unread</button>` : `<button class="btn btn-sm btn-secondary" data-alert-state="read" data-alert-id="${esc(a.id)}">Mark read</button>`}
                  ${a.dismissed ? "" : `<button class="btn btn-sm btn-ghost" data-alert-state="dismissed" data-alert-id="${esc(a.id)}">Dismiss</button>`}
                </td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="8"><div class="empty-state"><div class="glyph">◔</div><h4>No alerts here</h4><p>Alerts raised by the Android apps appear here.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;

  $$("[data-alert-filter]").forEach((b) =>
    b.addEventListener("click", () => {
      A.alertsFilter = b.dataset.alertFilter;
      loadAlerts();
    }),
  );
  $("[data-export-alerts]")?.addEventListener("click", () => downloadCsv("alerts"));
  $$("[data-alert-state]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await api.post(`/api/admin/alerts/${encodeURIComponent(b.dataset.alertId)}`, { state: b.dataset.alertState });
        toast("Alert updated", "success");
        loadAlerts();
        loadOverview(true);
      } catch (err) {
        toast(err.message, "error");
      }
    }),
  );
}

/* ── Disputes ────────────────────────────────────────────────── */
async function loadDisputes() {
  const data = await api.get("/api/admin/disputes");
  A.disputes = data.disputes;
  renderDisputes();
}

function renderDisputes() {
  const open = A.disputes.filter((d) => d.status === "open").length;
  $("#admin-view").innerHTML = `
    <div class="page-tools"><div class="left"><span class="result-count">${A.disputes.length} disputes · ${open} open</span></div></div>
    <div class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Status</th><th>Reason</th><th>Payment</th><th class="right">Amount</th><th>Parties</th><th>Raised</th><th>Resolution</th><th></th></tr></thead>
          <tbody>
            ${
              A.disputes.length
                ? A.disputes
                    .map(
                      (d) => `
              <tr>
                <td><span class="pill ${esc(d.status)}">${esc(d.status)}</span></td>
                <td style="max-width:280px"><span class="sub" style="font-size:10.5px;color:var(--muted)">${esc(d.reason)}</span></td>
                <td><span class="id">${esc(String(d.paymentId).slice(0, 14))}</span></td>
                <td class="right amount">${d.amount != null ? inr(d.amount) : "—"}</td>
                <td><span class="sub">${esc(d.payerName ?? "—")} → ${esc(d.merchantName ?? "—")}</span></td>
                <td><span class="sub">${dt(d.createdAt)}</span></td>
                <td><span class="sub">${esc(d.resolution ?? "—")}</span></td>
                <td class="right">${d.status === "open" ? `<button class="btn btn-sm btn-secondary" data-resolve-dispute="${esc(d.id)}">Resolve</button>` : `<span class="pill resolved">closed</span>`}</td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="8"><div class="empty-state"><div class="glyph">◈</div><h4>No disputes</h4><p>No customer has raised a grievance.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;

  $$("[data-resolve-dispute]").forEach((b) =>
    b.addEventListener("click", () => {
      const d = A.disputes.find((x) => x.id === b.dataset.resolveDispute);
      openDialog({
        title: "Resolve dispute",
        body: `<p>${esc(d?.reason ?? "")}</p><label class="field"><span>Resolution</span><textarea id="dispute-note" rows="3">Merchant credited / customer refunded after evidence review.</textarea></label>`,
        confirmLabel: "Resolve dispute",
        onConfirm: async () => {
          const resolution = String($("#dispute-note")?.value ?? "").trim();
          if (resolution.length < 4) return toast("Add a resolution", "error");
          await api.post(`/api/admin/disputes/${b.dataset.resolveDispute}/resolve`, { resolution });
          toast("Dispute resolved", "success");
          closeDialog();
          loadDisputes();
          loadOverview(true);
        },
      });
    }),
  );
}

/* ── Settlements ─────────────────────────────────────────────── */
async function loadSettlements() {
  const data = await api.get("/api/admin/settlements");
  A.settlements = data.settlements;
  renderSettlements();
}

function renderSettlements() {
  const total = A.settlements.reduce((s, x) => s + Number(x.amount), 0);
  $("#admin-view").innerHTML = `
    <div class="kpi-row" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat teal"><div class="label">Settled volume</div><div class="value">${compact(total)}</div><div class="foot">${A.settlements.length} settlement records</div></div>
      <div class="stat"><div class="label">Rail</div><div class="value" style="font-size:19px">UPI · simulated</div><div class="foot">adapter boundary, not live NPCI</div></div>
      <div class="stat saffron"><div class="label">Model</div><div class="value" style="font-size:19px">Receipt-batched</div><div class="foot">idempotent clearing per note</div></div>
    </div>
    <div class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Reference</th><th>Merchant</th><th class="right">Amount</th><th class="right">Payments</th><th>Rail</th><th>Status</th><th>Settled at</th></tr></thead>
          <tbody>
            ${
              A.settlements.length
                ? A.settlements
                    .map(
                      (s) => `
              <tr>
                <td><span class="id">${esc(s.ref)}</span></td>
                <td><span class="name">${esc(s.merchantName ?? s.merchantId)}</span></td>
                <td class="right amount">${inr(s.amount)}</td>
                <td class="right tabular">${s.paymentCount}</td>
                <td><span class="pill neutral">${esc(s.rail)}</span></td>
                <td><span class="pill ${esc(s.status)}">${esc(s.status)}</span></td>
                <td><span class="sub">${dt(s.createdAt)}</span></td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="7"><div class="empty-state"><div class="glyph">◎</div><h4>No settlements yet</h4><p>Accept an offline payment and submit its receipt.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;
}

/* ── Merchant terminals ──────────────────────────────────────── */
const recordPill = (status) => {
  const cls = ["active", "settled", "resolved"].includes(status) ? "active" : ["pending", "open"].includes(status) ? "pending" : ["suspended", "frozen", "closed", "revoked", "replaced", "void"].includes(status) ? "suspended" : "neutral";
  return `<span class="pill ${cls}">${esc(status)}</span>`;
};

async function loadTerminals() {
  const data = await api.get("/api/admin/terminals");
  A.terminals = data.terminals;
  renderTerminals();
}

function renderTerminals() {
  $("#admin-view").innerHTML = `
    <div class="page-tools"><div class="left"><span class="result-count">${A.terminals.length} registered terminals</span></div></div>
    <div class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Terminal</th><th>Owner</th><th>Key id</th><th>Status</th><th>Last seen</th><th>Created</th><th></th></tr></thead>
          <tbody>
            ${
              A.terminals.length
                ? A.terminals
                    .map(
                      (t) => `
              <tr>
                <td><span class="name">${esc(t.name)}</span><div class="sub mono" style="font-size:9px">${esc(t.id)}</div></td>
                <td><span class="sub">${esc(t.ownerName ?? "—")}<div class="mono" style="font-size:9px">${esc(String(t.userId ?? "").slice(0, 12))}</div></span></td>
                <td><span class="id mono" style="font-size:9.5px">${esc(t.keyId)}</span></td>
                <td>${recordPill(t.status)}</td>
                <td><span class="sub">${timeAgo(t.lastSeen)}</span></td>
                <td><span class="sub">${dt(t.createdAt)}</span></td>
                <td class="right">${t.status === "active" ? `<button class="btn btn-sm btn-secondary" data-terminal-suspend="${esc(t.id)}">Suspend</button>` : `<button class="btn btn-sm btn-primary" data-terminal-activate="${esc(t.id)}">Activate</button>`}</td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="7"><div class="empty-state"><div class="glyph">▣</div><h4>No terminals registered</h4><p>Merchant terminals registered by the Android app appear here.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;

  const setState = async (id, status) => {
    try {
      await api.post(`/api/admin/terminals/${encodeURIComponent(id)}/status`, { status });
      toast(`Terminal ${status === "active" ? "activated" : "suspended"}`, "success");
      loadTerminals();
      loadOverview(true);
    } catch (err) {
      toast(err.message, "error");
    }
  };
  $$("[data-terminal-suspend]").forEach((b) => b.addEventListener("click", () => setState(b.dataset.terminalSuspend, "suspended")));
  $$("[data-terminal-activate]").forEach((b) => b.addEventListener("click", () => setState(b.dataset.terminalActivate, "active")));
}

/* ── SNSX bank accounts ──────────────────────────────────────── */
async function loadBankAccounts() {
  const data = await api.get("/api/admin/bank-accounts");
  A.bankAccounts = data.accounts;
  renderBankAccounts();
}

function renderBankAccounts() {
  const total = A.bankAccounts.reduce((s, a) => s + Number(a.balancePaise || 0), 0);
  $("#admin-view").innerHTML = `
    <div class="kpi-row" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat teal"><div class="label">Virtual bank balance</div><div class="value">${compact(total)}</div><div class="foot">demo ledger · no real money</div></div>
      <div class="stat"><div class="label">Accounts</div><div class="value">${A.bankAccounts.length}</div><div class="foot">customer &amp; merchant accounts</div></div>
      <div class="stat saffron"><div class="label">Linked Nadi IDs</div><div class="value">${A.bankAccounts.filter((a) => a.linkedNadiUserId).length}</div><div class="foot">active demo linkages</div></div>
    </div>
    <div class="page-tools">
      <div class="left"><span class="result-count">Click an account for its complete holder record and ledger</span></div>
      <div class="left"><button class="btn btn-secondary btn-sm" data-go="bank-requests">⊕ Requested money add</button><button class="btn btn-ghost btn-sm" data-export-bankaccounts>↓ Export</button></div>
    </div>
    <div class="panel">
      <div class="filter-bar"><div class="filter-input"><span>⌕</span><input id="bank-search" placeholder="Holder, account number or UPI ID" /></div><span class="result-count">${A.bankAccounts.length} accounts</span></div>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Account</th><th>Holder / owner</th><th>Role</th><th>UPI ID</th><th class="right">Balance</th><th>Status</th><th>Nadi link</th><th>Created</th><th>Actions</th></tr></thead>
          <tbody data-bank-rows></tbody>
        </table>
      </div>
    </div>`;

  const tbody = $("[data-bank-rows]");
  const drawRows = (query = "") => {
    const q = query.toLowerCase();
    const rows = A.bankAccounts.filter((a) => [a.holderName, a.userName, a.accountNumber, a.upiId].some((v) => String(v ?? "").toLowerCase().includes(q)));
    tbody.innerHTML =
      rows
        .map(
          (a) => `
      <tr class="row-click" data-bank-account="${esc(a.id)}">
        <td><span class="id">${esc(a.accountNumber)}</span><div class="sub mono" style="font-size:9px">${esc(a.ifsc)} · ${esc(a.id)}</div></td>
        <td><span class="name">${esc(a.holderName ?? a.userName ?? "—")}</span><div class="sub">${esc(a.userName ?? "—")} · ${esc(a.userPhone ? `+91 ${a.userPhone}` : "")}</div></td>
        <td><span class="pill role">${esc(roleLabel(a.role))}</span></td>
        <td><span class="id">${esc(a.upiId)}</span></td>
        <td class="right amount">${inr(a.balancePaise)}</td>
        <td>${recordPill(a.status)}</td>
        <td><span class="sub">${a.linkedNadiUserId ? esc(a.linkedNadiName ?? a.linkedNadiUserId) : "—"}<div class="mono" style="font-size:9px">${a.linkedNadiUserId ? esc(a.linkedNadiUserId) : "not linked"}</div></span></td>
        <td><span class="sub">${dt(a.createdAt)}</span></td>
        <td class="right">
          ${a.status === "active" ? `<button class="btn btn-sm btn-secondary" data-bank-status="frozen" data-bank-id="${esc(a.id)}">Freeze</button>` : `<button class="btn btn-sm btn-primary" data-bank-status="active" data-bank-id="${esc(a.id)}">Activate</button>`}
          ${a.status !== "closed" ? `<button class="btn btn-sm btn-ghost" data-bank-status="closed" data-bank-id="${esc(a.id)}">Close</button>` : ""}
        </td>
      </tr>`,
        )
        .join("") || `<tr><td colspan="9"><div class="empty-state"><div class="glyph">▥</div><h4>No bank accounts</h4><p>Demo accounts created by the SNSX Bank Android app appear here.</p></div></td></tr>`;
    bindBankStatus();
    $$("tr[data-bank-account]", tbody).forEach((tr) =>
      tr.addEventListener("click", () => openBankAccountDrawer(tr.dataset.bankAccount)),
    );
  };

  const bindBankStatus = () => {
    $$("[data-bank-status]").forEach((b) =>
      b.addEventListener("click", (event) => {
        event.stopPropagation();
        const status = b.dataset.bankStatus;
        const apply = async () => {
          await api.post(`/api/admin/bank-accounts/${encodeURIComponent(b.dataset.bankId)}/status`, { status });
          toast(`Bank account ${status}`, "success");
          closeDialog();
          loadBankAccounts();
          loadOverview(true);
        };
        if (status === "closed" || status === "frozen") {
          openDialog({
            title: `${status === "closed" ? "Close" : "Freeze"} demo account`,
            body: `<p>This suspends its active Nadi linkage. The virtual ledger is retained for audit.</p>`,
            confirmLabel: status === "closed" ? "Close account" : "Freeze account",
            onConfirm: apply,
          });
        } else {
          apply().catch((err) => toast(err.message, "error"));
        }
      }),
    );
  };

  const search = $("#bank-search");
  let timer = null;
  search?.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => drawRows(search.value.trim()), 200);
  });
  $("[data-export-bankaccounts]")?.addEventListener("click", () => downloadCsv("bankaccounts"));
  $("[data-go='bank-requests']")?.addEventListener("click", () => go("bank-requests"));
  drawRows();
}

/* ── SNSX bank links ─────────────────────────────────────────── */
async function loadBankLinks() {
  const data = await api.get("/api/admin/bank-links");
  A.bankLinks = data.links;
  renderBankLinks();
}

function renderBankLinks() {
  const active = A.bankLinks.filter((l) => l.status === "active").length;
  $("#admin-view").innerHTML = `
    <div class="page-tools"><div class="left"><span class="result-count">${A.bankLinks.length} links · ${active} active</span><button class="btn btn-ghost btn-sm" data-export-banklinks>↓ Export</button></div></div>
    <div class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Link id</th><th>Demo account</th><th>Holder / owner</th><th>Nadi Pay user</th><th>Status</th><th>Created</th><th></th></tr></thead>
          <tbody>
            ${
              A.bankLinks.length
                ? A.bankLinks
                    .map(
                      (l) => `
              <tr>
                <td><span class="id mono" style="font-size:9px">${esc(l.id)}</span></td>
                <td><span class="id">${esc(l.accountNumber)}</span><div class="sub mono" style="font-size:9px">${esc(l.accountId)}</div></td>
                <td><span class="name">${esc(l.holderName ?? l.ownerName ?? "—")}</span><div class="sub">${esc(l.ownerName ?? "")}</div></td>
                <td><span class="name">${esc(l.nadiName ?? "—")}</span><div class="sub">${esc(l.nadiPhone ? `+91 ${l.nadiPhone}` : "")} · <span class="mono" style="font-size:9px">${esc(l.nadiUserId)}</span></div></td>
                <td>${recordPill(l.status)}</td>
                <td><span class="sub">${dt(l.createdAt)}</span></td>
                <td class="right">${l.status === "active" ? `<button class="btn btn-sm btn-secondary" data-revoke-link="${esc(l.id)}">Revoke</button>` : `<span class="pill neutral">${esc(l.status)}</span>`}</td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="7"><div class="empty-state"><div class="glyph">⤳</div><h4>No bank links</h4><p>Links created by the SNSX Bank Android app appear here.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;

  $("[data-export-banklinks]")?.addEventListener("click", () => downloadCsv("banklinks"));
  $$("[data-revoke-link]").forEach((b) =>
    b.addEventListener("click", () =>
      openDialog({
        title: "Revoke bank link",
        body: `<p>The demo bank account will be detached from this Nadi Pay user. Past ledger entries remain in the audit trail.</p>`,
        confirmLabel: "Revoke link",
        onConfirm: async () => {
          await api.post(`/api/admin/bank-links/${encodeURIComponent(b.dataset.revokeLink)}/revoke`, {});
          toast("Bank link revoked", "success");
          closeDialog();
          loadBankLinks();
          loadOverview(true);
        },
      }),
    ),
  );
}

/* ── SNSX bank account detail + approval queues ─────────────── */
async function openBankAccountDrawer(accountId) {
  openDrawer(`<div class="drawer-head"><h2>Bank account record</h2><button class="drawer-close" data-close-drawer>×</button></div><div class="drawer-body"><div class="skeleton" style="height:80px"></div><div class="skeleton" style="height:220px;margin-top:14px"></div></div>`);
  try {
    const d = await api.get(`/api/admin/bank-accounts/${encodeURIComponent(accountId)}`);
    const a = d.account;
    const h = d.holder;
    const kv = (label, value) => `<div class="kv"><span>${label}</span><b>${value}</b></div>`;
    const rows = (title, items, render) => `<div class="drawer-section"><h3>${title} · ${items.length}</h3><div class="mini-list">${items.length ? items.map(render).join("") : `<div class="mini-row"><span>None recorded</span></div>`}</div></div>`;
    openDrawer(`
      <div class="drawer-head"><h2>Bank account record</h2><button class="drawer-close" data-close-drawer>×</button></div>
      <div class="drawer-body">
        <div class="drawer-profile"><div class="drawer-avatar" style="background:linear-gradient(135deg,#22d3ee,#0b1522);color:#04121a">▥</div><div><b>${esc(a.accountNumber)} · ${inr(a.balancePaise)}</b><span>${esc(a.holderName)} · ${esc(a.ifsc)}</span><span style="color:var(--teal)">${esc(a.status)} · ${esc(a.role)}</span></div></div>
        <div class="drawer-section"><h3>Account holder</h3><div class="kv-grid">
          ${kv("Name", esc(h.name ?? "—"))}
          ${kv("Mobile", h.phone ? `+91 ${esc(h.phone)}` : "—")}
          ${kv("Email", esc(h.email ?? "—"))}
          ${kv("Role", esc(h.role ?? "—"))}
          ${kv("Account status", esc(h.status ?? "—"))}
          ${kv("KYC", esc(h.kycStatus ?? "—"))}
          ${kv("Trust score", esc(h.trustScore ?? "—"))}
          ${kv("Nadi VPA", esc(h.vpa ?? "—"))}
          ${kv("Device key", esc(h.deviceKeyId ?? "—"))}
          ${kv("Consent", esc(h.consentVersion ?? "—"))}
          ${kv("Created", dt(h.createdAt))}
          ${kv("Last seen", dt(h.lastSeen))}
        </div></div>
        <div class="drawer-section"><h3>Account details</h3><div class="kv-grid">
          ${kv("Account id", `<span class="mono" style="font-size:9px">${esc(a.id)}</span>`)}
          ${kv("UPI ID", esc(a.upiId))}
          ${kv("Bank", esc(a.bankName))}
          ${kv("IFSC", esc(a.ifsc))}
          ${kv("Opened", dt(a.createdAt))}
          ${kv("Updated", dt(a.updatedAt))}
          ${kv("Linked Nadi user", esc(a.linkedNadiUserId ?? "—"))}
          ${kv("Link status", esc(a.linkStatus ?? "not linked"))}
        </div></div>
        ${rows("Ledger", d.transactions, (t) => `<div class="mini-row"><div><b>${esc(t.kind)} · ${inr(t.amountPaise)}</b><span>${esc(t.counterparty ?? "—")} · ${esc(t.reference ?? "—")}</span></div><span>${dt(t.createdAt)}</span></div>`)}
        ${rows("Nadi links", d.links, (l) => `<div class="mini-row"><div><b>${esc(l.status)} · ${esc(l.nadiName ?? l.nadiUserId)}</b><span>${esc(l.nadiPhone ? `+91 ${l.nadiPhone}` : "")} · ${esc(l.linkedByName ?? "system")} · ${esc(l.linkedPhone ?? "")}</span></div><span>${dt(l.createdAt)}</span></div>`)}
        ${rows("Money add requests", d.moneyRequests, (r) => `<div class="mini-row"><div><b>${esc(r.status)} · ${inr(r.amountPaise)}</b><span>${esc(r.reason ?? "—")} · ${esc(r.reference ?? "—")}${r.adminNote ? ` · ${esc(r.adminNote)}` : ""}</span></div><span>${dt(r.createdAt)}</span></div>`)}
        ${rows("Link requests", d.linkRequests, (r) => `<div class="mini-row"><div><b>${esc(r.status)}</b><span>${esc(r.reason ?? "—")} · ${esc(r.nadiUserId)}</span></div><span>${dt(r.createdAt)}</span></div>`)}
        ${rows("Audit", d.audit, (r) => `<div class="mini-row"><div><b>${esc(r.action)}</b><span>${esc(r.actorId ?? "system")} · ${esc(JSON.stringify(r.meta))}</span></div><span>${dt(r.createdAt)}</span></div>`)}
      </div>`);
  } catch (err) {
    toast(err.message, "error");
    closeDrawer();
  }
}

async function loadBankLinkRequests() {
  const data = await api.get("/api/admin/bank-link-requests");
  A.bankLinkRequests = data.requests;
  renderBankLinkRequests();
}

function renderBankLinkRequests() {
  $("#admin-view").innerHTML = `
    <div class="page-tools"><div class="left"><span class="result-count">${A.bankLinkRequests.length} link requests · same mobile number only</span><button class="btn btn-ghost btn-sm" data-export-banklinkrequests>↓ Export</button></div></div>
    <div class="panel"><div class="table-scroll"><table class="data-table">
      <thead><tr><th>Request</th><th>Account</th><th>Nadi Pay user</th><th>Mobile check</th><th>Status</th><th>Requested</th><th>Decided</th></tr></thead>
      <tbody>${A.bankLinkRequests.length ? A.bankLinkRequests.map((r) => `
        <tr><td><span class="id">${esc(r.id)}</span><div class="sub">${esc(r.reason ?? "—")}</div></td>
        <td><span class="id">${esc(r.accountNumber)}</span><div class="sub">${esc(r.holderName ?? "—")}</div></td>
        <td><span class="name">${esc(r.nadiName ?? r.nadiUserId ?? "—")}</span><div class="sub">${esc(r.nadiPhone ? `+91 ${r.nadiPhone}` : "")}</div></td>
        <td>${esc(r.ownerPhone ?? "") === esc(r.nadiPhone ?? "") ? `<span class="pill active">same number</span>` : `<span class="pill flagged">mismatch</span>`}</td>
        <td>${recordPill(r.status)}</td><td><span class="sub">${dt(r.createdAt)}</span></td><td><span class="sub">${dt(r.decidedAt)}</span></td></tr>`).join("") : `<tr><td colspan="7"><div class="empty-state"><div class="glyph">⇄</div><h4>No link requests</h4><p>Requests raised from Nadi Pay appear here for oversight.</p></div></td></tr>`}</tbody>
    </table></div></div>`;
  $("[data-export-banklinkrequests]")?.addEventListener("click", () => downloadCsv("banklinkrequests"));
}

async function loadMoneyRequests() {
  const data = await api.get(`/api/admin/money-requests?status=${encodeURIComponent(A.moneyRequests.status)}`);
  A.moneyRequests.rows = data.requests;
  renderMoneyRequests();
}

function renderMoneyRequests() {
  const r = A.moneyRequests;
  const pending = r.rows.filter((x) => x.status === "pending").length;
  $("#admin-view").innerHTML = `
    <div class="kpi-row" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat saffron"><div class="label">Pending credits</div><div class="value">${pending}</div><div class="foot">awaiting admin decision</div></div>
      <div class="stat teal"><div class="label">Shown requests</div><div class="value">${r.rows.length}</div><div class="foot">virtual ledger only</div></div>
      <div class="stat"><div class="label">Requested value</div><div class="value">${compact(r.rows.reduce((s, x) => s + Number(x.amountPaise || 0), 0))}</div><div class="foot">no real money moves</div></div>
    </div>
    <div class="page-tools">
      <div class="seg">${[["pending", "Pending"], ["approved", "Approved"], ["rejected", "Rejected"], ["all", "All"]].map(([v, l]) => `<button class="${r.status === v ? "active" : ""}" data-money-status="${v}">${l}</button>`).join("")}</div>
      <div class="left"><button class="btn btn-ghost btn-sm" data-export-moneyrequests>↓ Export</button></div>
    </div>
    <div class="panel"><div class="table-scroll"><table class="data-table">
      <thead><tr><th>Request</th><th>Account</th><th>Holder</th><th class="right">Amount</th><th>Reason</th><th>Status</th><th>Requested</th><th>Action</th></tr></thead>
      <tbody>${r.rows.length ? r.rows.map((x) => `
        <tr><td><span class="id">${esc(x.id)}</span><div class="sub mono" style="font-size:9px">${esc(x.reference ?? "")}</div></td>
        <td><span class="id">${esc(x.accountNumber)}</span><div class="sub">${esc(x.ifsc)}</div></td>
        <td><span class="name">${esc(x.holderName ?? x.userName ?? "—")}</span><div class="sub">${esc(x.userPhone ? `+91 ${x.userPhone}` : "")} · ${esc(x.userId ?? "")}</div></td>
        <td class="right amount">${inr(x.amountPaise)}</td>
        <td><span class="sub">${esc(x.reason ?? "—")}${x.adminNote ? ` · ${esc(x.adminNote)}` : ""}</span></td>
        <td>${recordPill(x.status)}</td><td><span class="sub">${dt(x.createdAt)}</span></td>
        <td class="right">${x.status === "pending" ? `<button class="btn btn-sm btn-primary" data-money-decision="approve" data-money-id="${esc(x.id)}">Accept</button> <button class="btn btn-sm btn-danger" data-money-decision="reject" data-money-id="${esc(x.id)}">Reject</button>` : `<span class="sub">${dt(x.decidedAt)} · ${esc(x.decidedByName ?? "admin")}</span>`}</td></tr>`).join("") : `<tr><td colspan="8"><div class="empty-state"><div class="glyph">⊕</div><h4>No requests in this view</h4><p>Customer add-money requests from SNSX Bank appear here.</p></div></td></tr>`}</tbody>
    </table></div></div>`;
  $$("[data-money-status]").forEach((b) => b.addEventListener("click", () => { r.status = b.dataset.moneyStatus; loadMoneyRequests(); }));
  $("[data-export-moneyrequests]")?.addEventListener("click", () => downloadCsv("moneyrequests"));
  $$("[data-money-decision]").forEach((b) => b.addEventListener("click", () => {
    const approve = b.dataset.moneyDecision === "approve";
    const request = r.rows.find((x) => x.id === b.dataset.moneyId);
    openDialog({
      title: `${approve ? "Approve" : "Reject"} ${inr(request?.amountPaise ?? 0)}`,
      body: `<p>${approve ? "The virtual SNSX Bank account will be credited and a ledger transaction will be recorded." : "No money will be credited. The customer will be notified."}</p><label class="field"><span>Admin note</span><textarea id="money-note" rows="3" placeholder="Optional operations note"></textarea></label>`,
      confirmLabel: approve ? "Approve credit" : "Reject request",
      onConfirm: async () => {
        const note = String($("#money-note")?.value ?? "").trim();
        await api.post(`/api/admin/money-requests/${encodeURIComponent(b.dataset.moneyId)}/${approve ? "approve" : "reject"}`, { note });
        toast(approve ? "Credit approved and recorded" : "Request rejected", "success");
        closeDialog();
        loadMoneyRequests();
        loadOverview(true);
      },
    });
  }));
}

/* ── Amanat checkout · read-only oversight ──────────────────── */
const checkoutPill = (state) => {
  const key = String(state ?? "").toUpperCase();
  const cls = ["PAID", "APPROVED", "SETTLED", "APPLIED", "ACCEPTED"].includes(key)
    ? "active"
    : ["PENDING_APPROVAL", "PROCESSING", "PENDING"].includes(key)
      ? "pending"
      : ["REJECTED", "FAILED", "EXPIRED", "NO_MATCH", "DECLINED"].includes(key)
        ? "suspended"
        : "neutral";
  return `<span class="pill ${cls}">${esc(key.replaceAll("_", " "))}</span>`;
};

const checkoutAudit = (rows, title) => `
  <div class="drawer-section" style="margin-top:18px"><h3>${esc(title)} · ${rows.length}</h3>
    <div class="mini-list">${rows.length ? rows.map((a) => `
      <div class="mini-row"><div><b>${esc(String(a.action).replaceAll("_", " "))}</b><span>${esc(a.actor ?? a.source ?? "system")} · ${esc(JSON.stringify(a.detail ?? {}))}</span></div><span>${dt(a.createdAt)}</span></div>`).join("") : `<div class="mini-row"><span>No events recorded</span></div>`}</div>
  </div>`;

const READ_ONLY_NOTICE = (text) => `<div class="notice" style="margin-bottom:12px;font-size:10.5px;color:var(--muted);line-height:1.55">Read-only · ${esc(text)} Decisions and PINs stay in the authenticated Android apps. This is RBI sandbox data, not real money.</div>`;

async function loadPaymentIntents() {
  const data = await api.get("/api/admin/payment-intents");
  A.paymentIntents = data;
  renderPaymentIntents();
}

function renderPaymentIntents() {
  const d = A.paymentIntents;
  const paid = d.intents.filter((i) => i.state === "PAID").length;
  const pending = d.intents.filter((i) => i.state === "PENDING_APPROVAL").length;
  $("#admin-view").innerHTML = `
    ${READ_ONLY_NOTICE("Amanat can request a payment; only the matching app can approve it.")}
    <div class="kpi-row" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat"><div class="label">Intents tracked</div><div class="value">${d.intents.length}</div><div class="foot">last 300 checkout requests</div></div>
      <div class="stat teal"><div class="label">Paid</div><div class="value">${paid}</div><div class="foot">bank or note settlement</div></div>
      <div class="stat saffron"><div class="label">Awaiting app</div><div class="value">${pending}</div><div class="foot">no web approval path exists</div></div>
    </div>
    <div class="panel"><div class="table-scroll"><table class="data-table">
      <thead><tr><th>Intent</th><th>Payer</th><th>Mode</th><th class="right">Amount</th><th>State</th><th>Approval / receipt</th><th>Source</th><th>Created</th><th>Paid / expires</th></tr></thead>
      <tbody>${d.intents.length ? d.intents.map((i) => `
        <tr>
          <td><span class="id">${esc(i.intentRef)}</span><div class="sub">${esc(i.holderName ?? i.payerName ?? "—")}</div></td>
          <td><span class="sub">${esc(i.phoneMasked ?? "—")}<div class="mono" style="font-size:9px">${esc(i.nadiUserId ?? "unmatched")}</div></span></td>
          <td><span class="pill neutral">${esc(i.mode)}</span></td>
          <td class="right amount">${inr(i.amountPaise)}</td>
          <td>${checkoutPill(i.state)}</td>
          <td><span class="id">${esc(i.approvalRef ?? i.receiptRef ?? "—")}</span>${i.reason ? `<div class="sub">${esc(i.reason)}</div>` : ""}</td>
          <td><span class="pill neutral">${esc(i.source)}</span></td>
          <td><span class="sub">${dt(i.createdAt)}</span></td>
          <td><span class="sub">${dt(i.paidAt ?? i.expiresAt)}</span></td>
        </tr>`).join("") : `<tr><td colspan="9"><div class="empty-state"><div class="glyph">⇥</div><h4>No checkout intents yet</h4><p>Requests raised by Amanat appear here as soon as they are created.</p></div></td></tr>`}</tbody>
    </table></div></div>
    <div class="panel" style="margin-top:12px"><div class="panel-head"><div><h2>Decision trail</h2><div class="sub">Append-only checkout events</div></div></div><div class="panel-body">${checkoutAudit(d.audit, "Events")}</div></div>`;
}

async function loadNotePayments() {
  const data = await api.get("/api/admin/note-payments");
  A.notePayments = data;
  renderNotePayments();
}

function renderNotePayments() {
  const d = A.notePayments;
  const paidPaise = d.payments.reduce((s, p) => s + Number(p.paidPaise || 0), 0);
  $("#admin-view").innerHTML = `
    ${READ_ONLY_NOTICE("Note codes are masked; exact change is minted as fresh signed notes.")}
    <div class="kpi-row" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat teal"><div class="label">Settled value</div><div class="value">${compact(paidPaise)}</div><div class="foot">0% Amanat platform fee on UPI</div></div>
      <div class="stat"><div class="label">Note payments</div><div class="value">${d.payments.length}</div><div class="foot">all amounts in integer paise</div></div>
      <div class="stat saffron"><div class="label">Change returned</div><div class="value">${compact(d.payments.reduce((s, p) => s + Number(p.changePaise || 0), 0))}</div><div class="foot">Rs 100 / 200 / 500 notes only</div></div>
    </div>
    <div class="panel"><div class="table-scroll"><table class="data-table">
      <thead><tr><th>Payment</th><th>Intent</th><th>Payer</th><th class="right">Amount</th><th class="right">Change</th><th>Note codes</th><th>Receipt</th><th>State</th><th>Source</th><th>Settled</th></tr></thead>
      <tbody>${d.payments.length ? d.payments.map((p) => `
        <tr>
          <td><span class="id">${esc(p.id)}</span></td>
          <td><span class="id">${esc(p.intentRef)}</span><div class="sub">${esc(p.idempotencyKeyMasked ?? "")}</div></td>
          <td><span class="name">${esc(p.userName ?? "—")}</span><div class="sub">${esc(p.phoneMasked ?? "—")}</div></td>
          <td class="right amount">${inr(p.paidPaise)}</td>
          <td class="right amount">${inr(p.changePaise)}</td>
          <td><span class="sub mono" style="font-size:9px">${esc((p.noteCodesMasked ?? []).join(", ") || "—")}${p.changeNoteIdsMasked?.length ? ` → ${esc(p.changeNoteIdsMasked.join(", "))}` : ""}</span></td>
          <td><span class="id">${esc(p.receiptRef)}</span></td>
          <td>${checkoutPill(p.state)}</td>
          <td><span class="pill neutral">${esc(p.source)}</span></td>
          <td><span class="sub">${dt(p.settledAt)}</span></td>
        </tr>`).join("") : `<tr><td colspan="10"><div class="empty-state"><div class="glyph">⌁</div><h4>No note payments yet</h4><p>Settlements from the app, integration and offline sync appear here.</p></div></td></tr>`}</tbody>
    </table></div></div>
    <div class="panel" style="margin-top:12px"><div class="panel-head"><div><h2>Settlement trail</h2><div class="sub">Append-only note payment events</div></div></div><div class="panel-body">${checkoutAudit(d.audit, "Events")}</div></div>`;
}

async function loadOfflineOutbox() {
  const data = await api.get("/api/admin/offline-outbox");
  A.offlineOutbox = data;
  renderOfflineOutbox();
}

function renderOfflineOutbox() {
  const d = A.offlineOutbox;
  const failed = d.events.filter((e) => e.state === "FAILED").length;
  $("#admin-view").innerHTML = `
    ${READ_ONLY_NOTICE("Offline events are applied once; replays are recorded without settling again.")}
    <div class="kpi-row" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat"><div class="label">Events tracked</div><div class="value">${d.events.length}</div><div class="foot">last 300 reconnect events</div></div>
      <div class="stat teal"><div class="label">Applied</div><div class="value">${d.events.filter((e) => e.state === "APPLIED").length}</div><div class="foot">idempotent replay safe</div></div>
      <div class="stat ${failed ? "danger" : ""}"><div class="label">Failed</div><div class="value">${failed}</div><div class="foot">retained for investigation</div></div>
    </div>
    <div class="panel"><div class="table-scroll"><table class="data-table">
      <thead><tr><th>Event id</th><th>Kind</th><th>State</th><th>Intent</th><th>User</th><th>Payload keys</th><th>Error</th><th>Created</th><th>Applied</th></tr></thead>
      <tbody>${d.events.length ? d.events.map((e) => `
        <tr>
          <td><span class="id">${esc(e.eventId)}</span><div class="sub mono" style="font-size:9px">${esc(e.id)}</div></td>
          <td><span class="pill neutral">${esc(e.kind)}</span></td>
          <td>${checkoutPill(e.state)}</td>
          <td><span class="id">${esc(e.intentRef ?? "—")}</span></td>
          <td><span class="sub mono" style="font-size:9px">${esc(e.userId ?? "—")}</span></td>
          <td><span class="sub mono" style="font-size:9px">${esc((e.payloadKeys ?? []).join(", ") || "—")}</span></td>
          <td><span class="sub">${esc(e.error ?? "—")}</span></td>
          <td><span class="sub">${dt(e.createdAt)}</span></td>
          <td><span class="sub">${dt(e.appliedAt)}</span></td>
        </tr>`).join("") : `<tr><td colspan="9"><div class="empty-state"><div class="glyph">⇅</div><h4>Outbox is clear</h4><p>Reconnect events from the Android app appear here.</p></div></td></tr>`}</tbody>
    </table></div></div>
    <div class="panel" style="margin-top:12px"><div class="panel-head"><div><h2>Sync trail</h2><div class="sub">Append-only offline events</div></div></div><div class="panel-body">${checkoutAudit(d.audit, "Events")}</div></div>`;
}

async function loadPinStatus() {
  const data = await api.get("/api/admin/pin-status");
  A.pinStatus = data;
  renderPinStatus();
}

function renderPinStatus() {
  const d = A.pinStatus;
  $("#admin-view").innerHTML = `
    ${READ_ONLY_NOTICE("Only setup state and lock windows are shown. Raw PINs, hashes and salts are never exposed.")}
    <div class="kpi-row" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat"><div class="label">PIN records</div><div class="value">${d.pins.length}</div><div class="foot">checkout factors only</div></div>
      <div class="stat teal"><div class="label">sPIN set</div><div class="value">${d.pins.filter((p) => p.spinSet).length}</div><div class="foot">starts the Amanat flow</div></div>
      <div class="stat saffron"><div class="label">Banking PIN set</div><div class="value">${d.pins.filter((p) => p.bankingPinSet).length}</div><div class="foot">verified in the app before debit</div></div>
    </div>
    <div class="panel"><div class="table-scroll"><table class="data-table">
      <thead><tr><th>Account</th><th>Mobile</th><th>sPIN</th><th>Banking PIN</th><th class="right">sPIN failures</th><th class="right">Banking failures</th><th>Locked until</th><th>Updated</th></tr></thead>
      <tbody>${d.pins.length ? d.pins.map((p) => `
        <tr>
          <td><span class="name">${esc(p.userName ?? "—")}</span><div class="sub mono" style="font-size:9px">${esc(p.userId)}</div></td>
          <td><span class="sub">${esc(p.phoneMasked ?? "—")}</span></td>
          <td>${p.spinSet ? `<span class="pill active">set</span>` : `<span class="pill neutral">not set</span>`}</td>
          <td>${p.bankingPinSet ? `<span class="pill active">set</span>` : `<span class="pill neutral">not set</span>`}</td>
          <td class="right tabular">${p.spinFailureCount ?? 0}</td>
          <td class="right tabular">${p.bankingFailureCount ?? 0}</td>
          <td><span class="sub">${dt(p.lockedUntil)}</span></td>
          <td><span class="sub">${dt(p.updatedAt)}</span></td>
        </tr>`).join("") : `<tr><td colspan="8"><div class="empty-state"><div class="glyph">⚿</div><h4>No checkout PINs set</h4><p>Setup events from the Android app appear here.</p></div></td></tr>`}</tbody>
    </table></div></div>
    <div class="panel" style="margin-top:12px"><div class="panel-head"><div><h2>PIN trail</h2><div class="sub">Five failures lock a factor for 15 minutes</div></div></div><div class="panel-body">${checkoutAudit(d.audit, "Events")}</div></div>`;
}

/* ── Audit ───────────────────────────────────────────────────── */
async function loadAudit() {
  const data = await api.get("/api/admin/audit");
  A.audit = data.audit;
  renderAudit();
}

function renderAudit() {
  $("#admin-view").innerHTML = `
    <div class="page-tools"><div class="left"><span class="result-count">${A.audit.length} most recent events · append-only</span></div></div>
    <div class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>When</th><th>Action</th><th>Actor</th><th>Target</th><th>Metadata</th><th>Source</th></tr></thead>
          <tbody>
            ${
              A.audit.length
                ? A.audit
                    .map(
                      (a) => `
              <tr class="row-click" data-audit="${esc(a.id)}">
                <td><span class="sub">${dt(a.createdAt)}</span></td>
                <td><span class="name">${esc(a.action.replaceAll("_", " "))}</span></td>
                <td><span class="id">${esc(String(a.actorId ?? "system").slice(0, 16))}</span></td>
                <td><span class="id">${esc(String(a.target ?? "—").slice(0, 18))}</span></td>
                <td style="max-width:360px"><span class="sub mono" style="font-size:9.5px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(JSON.stringify(a.meta))}</span></td>
                <td><span class="pill neutral">${esc(a.ip)}</span></td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="6"><div class="empty-state"><p>No audit events.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;
  $$("#admin-view tr[data-audit]").forEach((tr) =>
    tr.addEventListener("click", () => {
      const a = A.audit.find((x) => x.id === tr.dataset.audit);
      if (!a) return;
      openDrawer(
        `<div class="drawer-head"><h2>Audit event</h2><button class="drawer-close" data-close-drawer>×</button></div>
         <div class="drawer-body">
           <div class="kv-grid">
             <div class="kv"><span>Action</span><b>${esc(a.action)}</b></div>
             <div class="kv"><span>When</span><b>${dt(a.createdAt)}</b></div>
             <div class="kv"><span>Actor</span><b class="mono">${esc(a.actorId ?? "system")}</b></div>
             <div class="kv"><span>Target</span><b class="mono">${esc(a.target ?? "—")}</b></div>
             <div class="kv"><span>Source</span><b>${esc(a.ip)}</b></div>
             <div class="kv"><span>Event id</span><b class="mono">${esc(a.id)}</b></div>
           </div>
           <div class="drawer-section" style="margin-top:18px"><h3>Metadata</h3><pre class="mono" style="white-space:pre-wrap;font-size:10.5px;color:var(--muted);background:rgba(0,0,0,.25);border:1px solid var(--line);border-radius:9px;padding:12px;margin:0">${esc(JSON.stringify(a.meta, null, 2))}</pre></div>
         </div>`,
      );
    }),
  );
}

/* ── Config ──────────────────────────────────────────────────── */
async function loadConfig() {
  const data = await api.get("/api/admin/config");
  A.config = data.config;
  renderConfig();
}

function renderConfig() {
  $("#admin-view").innerHTML = `
    <div class="dash-grid equal">
      <div class="panel">
        <div class="panel-head"><div><h2>Issuer boundary</h2><div class="sub">The bank key that signs every offline note</div></div><span class="pill settled">HSM-mapped</span></div>
        <div class="panel-body">
          <div class="kv-grid">
            <div class="kv"><span>Issuer</span><b>${esc(A.meta?.issuer?.name ?? "—")}</b></div>
            <div class="kv"><span>Key id</span><b class="mono">${esc(A.meta?.issuer?.keyId ?? "—")}</b></div>
            <div class="kv" style="grid-column:1/-1"><span>Public key (SPKI base64)</span><b class="mono" style="font-size:9.5px;word-break:break-all">${esc(A.meta?.issuer?.publicKey ?? "—")}</b></div>
            <div class="kv"><span>Per-transaction limit</span><b>${inr(A.meta?.limits?.perTxnPaise ?? 50000)}</b></div>
            <div class="kv"><span>Instrument cap</span><b>${inr(A.meta?.limits?.instrumentCapPaise ?? 200000)}</b></div>
          </div>
          <div class="notice" style="margin-top:14px;font-size:10.5px;color:var(--muted);line-height:1.5">Issuer private keys never enter this console. In production they live in an HSM and every signing operation is dual-controlled and logged.</div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-head"><div><h2>Rail parameters</h2><div class="sub">Editable in the sandbox · audited on write</div></div></div>
        <div class="panel-body">
          ${A.config
            .map(
              (c) => `
            <div class="mini-row" style="margin-bottom:8px">
              <div style="flex:1;min-width:0"><b class="mono" style="font-size:10.5px">${esc(c.key)}</b><span style="display:block">${esc(c.value)}</span></div>
              <button class="btn btn-sm btn-ghost" data-edit-config="${esc(c.key)}">Edit</button>
            </div>`,
            )
            .join("") || `<div class="empty-state"><p>No editable configuration.</p></div>`}
        </div>
      </div>
    </div>
    <div class="panel" style="margin-top:12px">
      <div class="panel-head"><div><h2>Showcase notes</h2><div class="sub">What an evaluator should know before using this console</div></div></div>
      <div class="panel-body" style="display:grid;gap:10px">
        <div class="mini-row"><div><b>Environment</b><span>${esc(A.meta?.environment ?? "RBI_SANDBOX")} · all balances and identities are simulated</span></div><span class="pill neutral">sandbox</span></div>
        <div class="mini-row"><div><b>Demo OTP &amp; PIN</b><span>OTP 123456 · UPI PIN 1234 · shown on the login screen by design</span></div><span class="pill caution">demo</span></div>
        <div class="mini-row"><div><b>Terms version</b><span>${esc(A.meta?.termsVersion ?? "nadi-offline-terms-v1.2")}</span></div><span class="pill neutral">consent</span></div>
        <div class="mini-row"><div><b>Production path</b><span>Sponsor bank, NPCI membership, RBI authorisation, HSM key custody, certified terminals and a live grievance officer</span></div><span class="pill pending">next</span></div>
      </div>
    </div>`;

  $$("[data-edit-config]").forEach((b) =>
    b.addEventListener("click", () => {
      const row = A.config.find((c) => c.key === b.dataset.editConfig);
      openDialog({
        title: `Edit ${row?.key ?? "value"}`,
        body: `<p>This change is written to the audit trail with your admin id.</p><label class="field"><span>Value</span><input id="config-value" value="${esc(row?.value ?? "")}" /></label>`,
        confirmLabel: "Save value",
        onConfirm: async () => {
          const value = String($("#config-value")?.value ?? "").trim();
          if (!value) return toast("Value cannot be empty", "error");
          await api.post("/api/admin/config", { key: row.key, value });
          toast("Configuration updated", "success");
          closeDialog();
          loadConfig();
        },
      });
    }),
  );
}

/* ══════════════════════════════════════════════════════════════
   Drawers
   ══════════════════════════════════════════════════════════════ */
function openDrawer(html) {
  $("#drawer-root").innerHTML = `<div class="drawer-backdrop" data-drawer-backdrop><div class="drawer" role="dialog" aria-modal="true">${html}</div></div>`;
  $("[data-drawer-backdrop]")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeDrawer();
  });
  $$("[data-close-drawer]").forEach((b) => b.addEventListener("click", closeDrawer));
}
function closeDrawer() {
  $("#drawer-root").innerHTML = "";
}

async function openUserDrawer(userId) {
  openDrawer(`<div class="drawer-head"><h2>Account</h2><button class="drawer-close" data-close-drawer>×</button></div><div class="drawer-body"><div class="skeleton" style="height:56px"></div><div class="skeleton" style="height:120px;margin-top:14px"></div></div>`);
  try {
    const d = await api.get(`/api/admin/users/${encodeURIComponent(userId)}`);
    const u = d.user;
    openDrawer(`
      <div class="drawer-head"><h2>Account detail</h2><button class="drawer-close" data-close-drawer>×</button></div>
      <div class="drawer-body">
        <div class="drawer-profile">
          <div class="drawer-avatar" style="background:linear-gradient(135deg,${esc(u.avatarColor ?? "#0f766e")},#0b1522);color:#fff">${esc(initials(u.merchantBusinessName ?? u.name))}</div>
          <div><b>${esc(u.merchantBusinessName ?? u.name)}</b><span>${esc(u.merchantBusinessName ? u.name + " · " : "")}+91 ${esc(u.phone)} · ${esc(roleLabel(u.role))}</span><span style="color:var(--teal)">${esc(u.vpa ?? "no VPA")} · trust ${u.trustScore}</span></div>
        </div>

        <div class="kv-grid">
          <div class="kv"><span>Status</span><b>${esc(u.status)}</b></div>
          <div class="kv"><span>KYC</span><b>${esc(u.kycStatus)}</b></div>
          <div class="kv"><span>Bank</span><b>${esc(u.bankName ?? "—")}</b></div>
          <div class="kv"><span>Account</span><b>${esc(u.bankAccount ?? "—")}</b></div>
          <div class="kv"><span>Bank balance</span><b>${inr(u.bankBalance)}</b></div>
          <div class="kv"><span>Consent</span><b style="font-size:9.5px">${esc(u.consentVersion ?? "not given")}</b></div>
          <div class="kv"><span>Device key</span><b class="mono" style="font-size:9.5px">${esc(u.deviceKeyId ?? "—")}</b></div>
          <div class="kv"><span>Joined</span><b>${dt(u.createdAt)}</b></div>
          <div class="kv"><span>Last seen</span><b>${timeAgo(u.lastSeen)}</b></div>
          <div class="kv"><span>Business</span><b>${esc([u.merchantCategory, u.merchantCity].filter(Boolean).join(" · ") || "—")}</b></div>
        </div>

        <div class="drawer-actions">
          <button class="btn ${u.status === "active" ? "btn-danger" : "btn-primary"} btn-sm" data-toggle-status="${u.status === "active" ? "suspended" : "active"}">${u.status === "active" ? "Suspend account" : "Reactivate account"}</button>
          <button class="btn btn-ghost btn-sm" data-filter-user="${esc(u.name)}">View transactions</button>
          <button class="btn btn-ghost btn-sm" data-filter-user-notes="${esc(u.name)}">View notes</button>
        </div>

        <div class="drawer-section" style="margin-top:22px"><h3>Terminals · ${d.terminals.length}</h3>
          <div class="mini-list">${d.terminals.map((t) => `<div class="mini-row"><div><b>${esc(t.name)}</b><span style="display:block" class="mono">${esc(t.keyId)}</span></div><span class="pill ${t.status === "active" ? "active" : "neutral"}">${esc(t.status)}</span></div>`).join("") || `<div class="mini-row"><span>No registered tills</span></div>`}</div>
        </div>

        <div class="drawer-section"><h3>Offline notes · ${d.notes.length}</h3>
          <div class="mini-list">${d.notes.slice(0, 8).map((n) => `<div class="mini-row"><div><b>${inr(n.value)}</b><span style="display:block">serial #${n.serial} · ${esc(n.status)}</span></div><span>${dt(n.issuedAt)}</span></div>`).join("") || `<div class="mini-row"><span>No notes issued</span></div>`}</div>
        </div>

        <div class="drawer-section"><h3>Payments as payer · ${d.paymentsAsPayer.length}</h3>
          <div class="mini-list">${d.paymentsAsPayer.slice(0, 6).map((p) => `<div class="mini-row"><div><b>${inr(p.amount)} → ${esc(p.merchantName ?? "merchant")}</b><span style="display:block">${esc(p.status)} · ${dt(p.createdAt)}</span></div><span class="pill ${esc(p.status)}">${esc(p.status)}</span></div>`).join("") || `<div class="mini-row"><span>No outgoing payments</span></div>`}</div>
        </div>

        <div class="drawer-section"><h3>Payments as merchant · ${d.paymentsAsMerchant.length}</h3>
          <div class="mini-list">${d.paymentsAsMerchant.slice(0, 6).map((p) => `<div class="mini-row"><div><b>${inr(p.amount)} ← ${esc(p.payerName ?? "customer")}</b><span style="display:block">${esc(p.status)} · ${dt(p.createdAt)}</span></div><span class="pill ${esc(p.status)}">${esc(p.status)}</span></div>`).join("") || `<div class="mini-row"><span>No incoming payments</span></div>`}</div>
        </div>

        <div class="drawer-section"><h3>Recent alerts</h3>
          <div class="mini-list">${d.alerts.slice(0, 6).map((a) => `<div class="mini-row"><div><b>${esc(a.title)}</b><span style="display:block">${esc(a.body)}</span></div><span class="pill ${esc(a.severity)}">${esc(a.severity)}</span></div>`).join("") || `<div class="mini-row"><span>No alerts</span></div>`}</div>
        </div>
      </div>`);

    $("[data-toggle-status]")?.addEventListener("click", async (e) => {
      const status = e.target.closest("[data-toggle-status]").dataset.toggleStatus;
      try {
        await api.post(`/api/admin/users/${encodeURIComponent(u.id)}/status`, { status });
        toast(`Account ${status === "suspended" ? "suspended" : "reactivated"}`, "success");
        closeDrawer();
        if (A.page === "users") loadUsers();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    $("[data-filter-user]")?.addEventListener("click", () => {
      closeDrawer();
      A.transactions = { ...A.transactions, query: u.name, offset: 0 };
      go("transactions");
    });
    $("[data-filter-user-notes]")?.addEventListener("click", () => {
      closeDrawer();
      A.notes = { ...A.notes, query: u.name, status: "all", offset: 0 };
      go("notes");
    });
  } catch (err) {
    toast(err.message, "error");
    closeDrawer();
  }
}

function openPaymentDrawer(paymentId) {
  const p = A.paymentIndex.get(paymentId);
  if (!p) return;
  openDrawer(`
    <div class="drawer-head"><h2>Payment detail</h2><button class="drawer-close" data-close-drawer>×</button></div>
    <div class="drawer-body">
      <div class="drawer-profile"><div class="drawer-avatar" style="background:linear-gradient(135deg,#2ee6c5,#0b1522);color:#03231d">${p.offline ? "⌁" : "↑"}</div><div><b>${inr(p.amount)}</b><span>${esc(p.memo || "Payment")} · ${esc(p.status)}</span><span style="color:var(--teal)">${p.offline ? "Offline acceptance" : "Online rail"}</span></div></div>
      <div class="kv-grid">
        <div class="kv" style="grid-column:1/-1"><span>Payment id</span><b class="mono" style="font-size:9.5px;word-break:break-all">${esc(p.id)}</b></div>
        <div class="kv"><span>Payer</span><b>${esc(p.payerName ?? p.payerId)}</b></div>
        <div class="kv"><span>Merchant</span><b>${esc(p.merchantName ?? p.merchantId)}</b></div>
        <div class="kv"><span>Channel</span><b>${esc(p.channel)}${p.offline ? " · offline" : ""}</b></div>
        <div class="kv"><span>Status</span><b>${esc(p.status)}</b></div>
        <div class="kv"><span>Risk decision</span><b>${esc(p.riskDecision ?? "—")}</b></div>
        <div class="kv"><span>Confidence</span><b>${p.riskConfidence != null ? `${Math.round(Number(p.riskConfidence) * 100)}%` : "—"}</b></div>
        <div class="kv"><span>Created</span><b>${dt(p.createdAt)}</b></div>
        <div class="kv"><span>Settled</span><b>${dt(p.settledAt)}</b></div>
        <div class="kv" style="grid-column:1/-1"><span>Settlement reference</span><b class="mono">${esc(p.settlementRef ?? "—")}</b></div>
      </div>
      <div class="drawer-section" style="margin-top:20px"><h3>Signature model</h3>
        <div class="mini-list">
          <div class="mini-row"><span>Issuer certificate</span><span class="pill settled">Ed25519</span></div>
          <div class="mini-row"><span>Payer device signature</span><span class="pill settled">Ed25519</span></div>
          <div class="mini-row"><span>Merchant receipt</span><span class="pill settled">Ed25519</span></div>
          <div class="mini-row"><span>Clearing re-verification</span><span class="pill settled">passed</span></div>
        </div>
      </div>
      <div class="notice" style="margin-top:16px;font-size:10.5px;color:var(--muted);line-height:1.55">Raw certificates and signatures are retained in the server ledger for the sandbox. In production they sit behind access controls with retention limits under DPDP.</div>
    </div>`);
}

/* ── Dialogs ─────────────────────────────────────────────────── */
function openDialog({ title, body, confirmLabel, onConfirm }) {
  $("#drawer-root").insertAdjacentHTML(
    "beforeend",
    `<div class="dialog-backdrop" data-dialog-backdrop><div class="dialog" role="dialog" aria-modal="true"><h3>${esc(title)}</h3>${body}<div class="dialog-actions"><button class="btn btn-ghost btn-sm" data-dialog-cancel>Cancel</button><button class="btn btn-primary btn-sm" data-dialog-confirm>${esc(confirmLabel)}</button></div></div></div>`,
  );
  const back = $("[data-dialog-backdrop]");
  back?.addEventListener("click", (e) => {
    if (e.target === back) closeDialog();
  });
  $("[data-dialog-cancel]")?.addEventListener("click", closeDialog);
  $("[data-dialog-confirm]")?.addEventListener("click", async () => {
    try {
      await onConfirm();
    } catch (err) {
      toast(err.message, "error");
    }
  });
}
function closeDialog() {
  $("[data-dialog-backdrop]")?.remove();
}

/* ── CSV ─────────────────────────────────────────────────────── */
async function downloadCsv(type) {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const res = await fetch(`/api/admin/export/${type}`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error("Export failed");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nadi-${type}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`${type[0].toUpperCase() + type.slice(1)} export downloaded`, "success");
  } catch (err) {
    toast(err.message, "error");
  }
}

function bindGoLinks() {
  $$("#admin-view [data-go]").forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.go === "transactions") A.transactions.offset = 0;
      go(b.dataset.go);
    }),
  );
}

boot();
