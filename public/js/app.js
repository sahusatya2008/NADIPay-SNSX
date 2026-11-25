import { api } from "./api.js";
import {
  buildBloom,
  createPayment,
  createReceipt,
  encodeIntent,
  evaluateOffline,
  formatDateTime,
  formatINR,
  generateDeviceKey,
  initials,
  keyIdFromSpki,
  readIntent,
  selectExact,
  timeAgo,
} from "./nadi-web.js";

/* ══════════════════════════════════════════════════════════════
   Tiny helpers
   ══════════════════════════════════════════════════════════════ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const h = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const store = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  },
  del(key) {
    localStorage.removeItem(key);
  },
};

const I = {
  home: `<svg viewBox="0 0 24 24" fill="none"><path d="M3 10.5 12 3l9 7.5V21H3V10.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 21v-6h6v6" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
  pay: `<svg viewBox="0 0 24 24" fill="none"><path d="M3 8h18M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M7 15h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  activity: `<svg viewBox="0 0 24 24" fill="none"><path d="M4 19V5M4 19h16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="m7 14 3.5-4 3 2.5L20 6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  profile: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8" r="3.4" stroke="currentColor" stroke-width="1.7"/><path d="M4.5 20c.9-3.6 3.8-5.4 7.5-5.4s6.6 1.8 7.5 5.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  store: `<svg viewBox="0 0 24 24" fill="none"><path d="M4 9h16l-1.2-4.2A2 2 0 0 0 16.9 3H7.1a2 2 0 0 0-1.9 1.8L4 9Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M5 9v11h14V9M9 20v-6h6v6" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
  scan: `<svg viewBox="0 0 24 24" fill="none"><path d="M4 9V6a2 2 0 0 1 2-2h3M20 9V6a2 2 0 0 0-2-2h-3M4 15v3a2 2 0 0 0 2 2h3M20 15v3a2 2 0 0 1-2 2h-3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M8 12h8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  send: `<svg viewBox="0 0 24 24" fill="none"><path d="m21 3-7 18-3.5-7.5L3 10l18-7Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M10.5 13.5 21 3" stroke="currentColor" stroke-width="1.7"/></svg>`,
  download: `<svg viewBox="0 0 24 24" fill="none"><path d="M12 3v12m0 0 4-4m-4 4-4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 19h16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  notes: `<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="6" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.7"/><path d="M7 10h4M7 14h7M17 9.5v5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  mesh: `<svg viewBox="0 0 24 24" fill="none"><circle cx="6" cy="7" r="2.4" stroke="currentColor" stroke-width="1.6"/><circle cx="18" cy="7" r="2.4" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="18" r="2.4" stroke="currentColor" stroke-width="1.6"/><path d="m8 8.5 2.5 7M16 8.5l-2.5 7M8.4 7h7.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  settle: `<svg viewBox="0 0 24 24" fill="none"><path d="M4 7h16M4 12h16M4 17h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="18" cy="17" r="3" stroke="currentColor" stroke-width="1.7"/><path d="m16.8 17 1 1 1.6-2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  shield: `<svg viewBox="0 0 24 24" fill="none"><path d="M12 3 5 6v5c0 4.6 3 8.4 7 10 4-1.6 7-5.4 7-10V6l-7-3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m9 12 2 2 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  qr: `<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="7" height="7" rx="1.2" stroke="currentColor" stroke-width="1.7"/><rect x="14" y="3" width="7" height="7" rx="1.2" stroke="currentColor" stroke-width="1.7"/><rect x="3" y="14" width="7" height="7" rx="1.2" stroke="currentColor" stroke-width="1.7"/><path d="M14 14h3v3h-3zM20 14v3M14 20h3M20 20h1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none"><path d="m5 12.5 4.5 4.5L19 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  x: `<svg viewBox="0 0 24 24" fill="none"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`,
  back: `<svg viewBox="0 0 24 24" fill="none"><path d="M15 5 8 12l7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" fill="none"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  spark: `<svg viewBox="0 0 24 24" fill="none"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  lock: `<svg viewBox="0 0 24 24" fill="none"><rect x="4" y="10" width="16" height="10" rx="2" stroke="currentColor" stroke-width="1.7"/><path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none"><path d="m7 7 10 10M17 7 7 17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
};

/* ══════════════════════════════════════════════════════════════
   State
   ══════════════════════════════════════════════════════════════ */
const S = {
  meta: null,
  user: null,
  device: null,
  notes: [],
  spentLocally: [],
  wallet: null,
  alerts: [],
  merchants: [],
  transactions: [],
  merchantSummary: null,
  role: "customer",
  screen: "home",
  online: navigator.onLine !== false,
  authStep: "phone",
  pendingPhone: "",
  pay: { step: "merchant", merchant: null, rupees: 0, notes: [], bundle: null, intent: null },
  accept: { code: "", result: null, terminalId: null, busy: false },
  terminals: [],
  activeTerminalId: null,
  lastDemo: null,
  lab: null,
  syncBusy: false,
  bootstrapped: false,
};

const firstName = () => String(S.user?.name ?? "there").split(" ")[0];
const isMerchantRole = () => S.role === "merchant";
const userKey = (suffix) => `nadi.${suffix}.${S.user?.id ?? "anon"}`;
const hasConsent = () => Boolean(S.user?.consentVersion);
const hasKyc = () => S.user?.kycStatus === "verified";
const floatPaise = () => sum(S.notes.map((n) => Number(n.value)));

/* ══════════════════════════════════════════════════════════════
   Feedback
   ══════════════════════════════════════════════════════════════ */
function toast(message, type = "info") {
  const root = $("#toast-root");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  const glyph = type === "success" ? "✓" : type === "error" ? "!" : "◈";
  el.innerHTML = `<span class="t-icon" style="color:${type === "success" ? "var(--success)" : type === "error" ? "var(--danger)" : "var(--teal)"}">${glyph}</span><span>${h(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(-8px)";
    el.style.transition = "all .25s";
    setTimeout(() => el.remove(), 260);
  }, 3800);
}

function openSheet(html) {
  $("#modal-root").innerHTML = `<div class="sheet-backdrop" data-action="backdrop"><div class="sheet" role="dialog" aria-modal="true"><div class="sheet-grip"></div>${html}</div></div>`;
}
function closeSheet() {
  $("#modal-root").innerHTML = "";
}

/* ══════════════════════════════════════════════════════════════
   Init & auth
   ══════════════════════════════════════════════════════════════ */
async function start() {
  try {
    S.meta = await api.get("/api/meta");
  } catch {
    S.meta = null;
  }
  if (!api.token()) return showAuth();
  try {
    const { user } = await api.get("/api/me");
    S.user = user;
    await enterApp();
  } catch {
    api.clearToken();
    showAuth();
  }
}

function showAuth() {
  $("#auth").classList.remove("hidden");
  $("#app").classList.add("hidden");
  setAuthStep("phone");
}

function setAuthStep(step) {
  S.authStep = step;
  for (const id of ["phone", "otp", "name"]) $(`#auth-step-${id}`).classList.toggle("hidden", id !== step);
  if (step === "otp") $("#otp-phone").textContent = `+91 ${S.pendingPhone}`;
}

async function sendOtp(phone, autoVerify = false) {
  const clean = String(phone).replace(/\D/g, "");
  if (clean.length !== 10) return toast("Enter a valid 10-digit mobile number", "error");
  try {
    const res = await api.post("/api/auth/otp", { phone: clean });
    S.pendingPhone = clean;
    setAuthStep("otp");
    toast(`Demo OTP is ${res.demoCode}`, "success");
    if (autoVerify) {
      $("#otp-input").value = res.demoCode;
      await verifyOtp();
    }
  } catch (err) {
    toast(err.message, "error");
  }
}

async function verifyOtp() {
  const code = String($("#otp-input")?.value ?? "").replace(/\D/g, "");
  if (code.length !== 6) return toast("Enter the 6-digit code", "error");
  try {
    const res = await api.post("/api/auth/verify", { phone: S.pendingPhone, code });
    if (res.requiresName) return setAuthStep("name");
    api.setToken(res.token);
    S.user = res.user;
    await enterApp();
  } catch (err) {
    toast(err.message, "error");
  }
}

async function finishSignup() {
  const name = String($("#name-input")?.value ?? "").trim();
  if (name.length < 2) return toast("Enter your name", "error");
  try {
    const res = await api.post("/api/auth/verify", { phone: S.pendingPhone, code: S.meta?.demo?.otp ?? "123456", name });
    api.setToken(res.token);
    S.user = res.user;
    await enterApp();
    setTimeout(() => openSheet(roleSheetHtml(true)), 300);
  } catch (err) {
    toast(err.message, "error");
  }
}

/* ══════════════════════════════════════════════════════════════
   Session bootstrap
   ══════════════════════════════════════════════════════════════ */
async function enterApp() {
  $("#auth").classList.add("hidden");
  $("#app").classList.remove("hidden");
  await ensureDevice();
  loadLocal();

  // Demo customer gets a one-time sandbox bootstrap: KYC, consent and a
  // Rs 2,000 mixed float. Real onboarding would take the user through KYC.
  const demoCustomer = S.user?.phone === "9876500001";
  if (S.online && demoCustomer && !S.bootstrapped) {
    const flag = store.get(`nadi.bootstrapped.${S.user.id}`, false);
    const needs = !hasConsent() || !hasKyc() || S.notes.length === 0;
    if (!flag || needs) {
      try {
        await api.post("/api/demo/bootstrap", { publicKey: S.device.publicKey });
        store.set(`nadi.bootstrapped.${S.user.id}`, true);
        const me = await api.get("/api/me");
        S.user = me.user;
      } catch {
        /* continue with normal onboarding */
      }
    }
  }

  if (S.online) await refreshAll(true);
  S.role = S.user?.role === "merchant" ? "merchant" : "customer";
  if (S.user?.role === "both") S.role = store.get(userKey("role"), "customer") === "merchant" ? "merchant" : "customer";
  await ensureTerminals();
  S.screen = isMerchantRole() ? "mhome" : "home";
  render();
}

async function ensureDevice() {
  let device = store.get(userKey("device"));
  if (!device) {
    const fresh = generateDeviceKey();
    device = { ...fresh, keyId: await keyIdFromSpki(fresh.publicKey) };
    store.set(userKey("device"), device);
  }
  S.device = device;
  if (S.online && S.user.deviceKeyId !== device.keyId) {
    try {
      await api.post("/api/device/register", { publicKey: device.publicKey });
      S.user.deviceKeyId = device.keyId;
    } catch {
      /* retry later */
    }
  }
}

function loadLocal() {
  S.notes = store.get(userKey("notes"), []);
  S.spentLocally = store.get(userKey("spent"), []);
  S.terminals = store.get(userKey("terminals"), []);
  S.lastDemo = store.get(userKey("lastDemo"), null);
  S.activeTerminalId = store.get(userKey("activeTerminal"), S.terminals[0]?.localId ?? null);
}

async function refreshAll(silent = false) {
  if (!S.online) return render();
  try {
    const [me, wallet, alerts, txns] = await Promise.all([
      api.get("/api/me"),
      api.get("/api/wallet"),
      api.get("/api/wallet/alerts"),
      api.get("/api/transactions"),
    ]);
    S.user = me.user;
    S.wallet = wallet;
    S.alerts = alerts.alerts;
    S.transactions = txns.payments;
    if (S.user.role !== "admin") {
      const dir = await api.get("/api/merchants");
      S.merchants = dir.merchants;
      store.set("nadi.dir", dir.merchants);
    }
    if (userCanMerchant()) {
      const summary = await api.get("/api/merchant/summary");
      S.merchantSummary = summary;
    }
    const spent = new Set(S.spentLocally);
    S.notes = wallet.notes.filter((n) => !spent.has(n.id));
    saveNotes();
  } catch (err) {
    if (!silent) toast(err.message, "error");
  }
  render();
}

function saveNotes() {
  store.set(userKey("notes"), S.notes);
  store.set(userKey("spent"), S.spentLocally);
}

function userCanMerchant() {
  return S.user?.role === "merchant" || S.user?.role === "both";
}

/* ══════════════════════════════════════════════════════════════
   Terminals (merchant side)
   ══════════════════════════════════════════════════════════════ */
async function ensureTerminals() {
  const merchantMode = userCanMerchant();
  const names = merchantMode
    ? ["Tea Stall · demo", "Kirana · demo", "Fruit Cart · demo"]
    : ["Nadi Demo Store · demo"];
  if (!S.terminals.length) {
    S.terminals = [];
  }
  // A pure customer still gets one demo till so the complete pay → accept →
  // settle loop can be shown on a single phone, entirely offline.
  for (let i = S.terminals.length; i < names.length; i += 1) {
    const keys = generateDeviceKey();
    S.terminals.push({
      localId: `t_${Math.random().toString(36).slice(2, 8)}`,
      name: names[i],
      publicKey: keys.publicKey,
      secretKey: keys.secretKey,
      keyId: await keyIdFromSpki(keys.publicKey),
      serverId: null,
      registered: false,
      spent: [],
      receipts: [],
      peers: 0,
      lastSync: null,
    });
  }
  if (!S.activeTerminalId) S.activeTerminalId = S.terminals[0]?.localId ?? null;
  store.set(userKey("terminals"), S.terminals);
  if (S.online) await registerTerminals();
}

async function registerTerminals() {
  let changed = false;
  for (const t of S.terminals) {
    if (t.registered) continue;
    try {
      const res = await api.post("/api/merchant/terminals", { name: t.name, publicKey: t.publicKey });
      t.serverId = res.id;
      t.keyId = res.keyId;
      t.registered = true;
      changed = true;
    } catch {
      /* retry on next online action */
    }
  }
  if (changed) store.set(userKey("terminals"), S.terminals);
}

function activeTerminal() {
  return S.terminals.find((t) => t.localId === S.activeTerminalId) ?? S.terminals[0] ?? null;
}

function saveTerminals() {
  store.set(userKey("terminals"), S.terminals);
}

function allReceipts() {
  const map = new Map();
  for (const t of S.terminals) for (const r of t.receipts) if (!map.has(r.payment.id)) map.set(r.payment.id, r);
  return [...map.values()];
}

function pendingLocalPaise() {
  return sum(allReceipts().map((r) => r.payment.amount));
}

/* ══════════════════════════════════════════════════════════════
   Customer: load notes
   ══════════════════════════════════════════════════════════════ */
function loadNotesSheet() {
  if (!S.online) return toast("Internet is needed to load bank-signed notes", "error");
  if (!hasConsent()) return toast("Accept the offline terms first", "error");
  if (!hasKyc()) return toast("Complete KYC before loading notes", "error");
  const presets = [500, 1000, 2000];
  openSheet(`
    <h3>Load offline notes</h3>
    <p class="sub">Your bank signs fixed-value notes against your account using your UPI PIN. This is the only online step.</p>
    <div class="notice">Available in your bank: <strong style="margin-left:4px">${h(formatINR(S.user.bankBalance))}</strong></div>
    <div class="quick-amounts" style="justify-content:flex-start;margin-top:16px">
      ${presets.map((p) => `<button data-action="load-preset" data-amount="${p * 100}">₹${p.toLocaleString("en-IN")}</button>`).join("")}
    </div>
    <label class="field" style="margin-top:14px"><span>Amount</span><input id="load-amount" inputmode="numeric" placeholder="e.g. 2000" value="2000" /></label>
    <label class="field"><span>UPI PIN (demo: 1234)</span><input id="load-pin" type="password" inputmode="numeric" maxlength="4" placeholder="••••" value="1234" /></label>
    <button class="btn btn-primary btn-block" data-action="confirm-load">Sign notes with bank <span class="arrow">→</span></button>
    <p class="auth-foot">RBI offline framework: ₹500 per transaction, ₹2,000 instrument cap. Replenishment is online-only with AFA.</p>
  `);
}

async function confirmLoad() {
  const rupees = Number(String($("#load-amount")?.value ?? "").replace(/\D/g, ""));
  const pin = String($("#load-pin")?.value ?? "");
  if (!rupees) return toast("Enter an amount", "error");
  if (rupees > 2000) return toast("Offline float is capped at ₹2,000 in this profile", "error");
  try {
    const res = await api.post("/api/wallet/topup", { amountPaise: rupees * 100, pin });
    S.wallet = res.wallet;
    S.user = res.wallet.user;
    const fresh = res.notes.map((cert) => ({ id: cert.id, value: cert.value, serial: cert.serial, expiresAt: cert.expiresAt, profile: cert.profile, cert }));
    const known = new Set(S.notes.map((n) => n.id));
    S.notes.push(...fresh.filter((n) => !known.has(n.id)));
    saveNotes();
    closeSheet();
    toast(`${formatINR(rupees * 100)} loaded as ${fresh.length} signed notes`, "success");
    await refreshAll(true);
    S.screen = "home";
    render();
  } catch (err) {
    toast(err.message, "error");
  }
}

/* ══════════════════════════════════════════════════════════════
   Customer: pay
   ══════════════════════════════════════════════════════════════ */
function selfMerchants() {
  return S.terminals.map((t) => ({
    id: `self_${t.localId}`,
    name: t.name,
    ownerName: S.user.name,
    vpa: S.user.vpa,
    category: "Demo terminal",
    city: S.user.merchantCity ?? "Your device",
    color: "#2ee6c5",
    trustScore: 90,
    terminalId: t.serverId,
    terminalKeyId: t.keyId,
    terminalName: t.name,
    self: true,
    localId: t.localId,
  }));
}

function allMerchants() {
  const self = selfMerchants();
  const seen = new Set(self.map((m) => m.terminalKeyId));
  return [...self, ...S.merchants.filter((m) => !seen.has(m.terminalKeyId))];
}

function pickMerchant(merchantId) {
  const merchant = allMerchants().find((m) => m.id === merchantId);
  if (!merchant) return;
  S.pay = { step: "amount", merchant, rupees: 0, notes: [], bundle: null, intent: null };
  render();
}

function payKey(key) {
  if (S.pay.step !== "amount") return;
  if (key === "back") S.pay.rupees = Math.floor(S.pay.rupees / 10);
  else if (key === "00") S.pay.rupees = Math.min(2000, S.pay.rupees * 100);
  else S.pay.rupees = Math.min(2000, S.pay.rupees * 10 + Number(key));
  render();
}

function payReview() {
  const amount = S.pay.rupees * 100;
  if (amount <= 0) return toast("Enter an amount", "error");
  if (amount > 50_000) return toast("Offline limit is ₹500 per transaction", "error");
  if (amount > floatPaise()) return toast("Not enough offline float. Load notes first.", "error");
  const values = selectExact(amount, S.notes.map((n) => n.value));
  if (!values) return toast("You don't have the right note mix for exact change. Load more notes.", "error");
  const used = [];
  const pool = [...S.notes].sort((a, b) => a.serial - b.serial);
  for (const v of values) {
    const idx = pool.findIndex((n) => n.value === v && !used.includes(n));
    if (idx >= 0) used.push(pool[idx]);
  }
  if (sum(used.map((n) => n.value)) !== amount) return toast("Could not assemble exact change", "error");
  S.pay.notes = used;
  S.pay.step = "review";
  render();
}

async function confirmPay() {
  if (!S.pay.merchant || !S.pay.notes.length) return;
  const merchant = S.pay.merchant;
  const payments = [];
  for (const note of S.pay.notes) {
    payments.push(
      await createPayment({
        note,
        payeeKeyId: merchant.terminalKeyId,
        payerSecretKey: S.device.secretKey,
        memo: merchant.name,
        nowMs: Date.now(),
      }),
    );
  }
  const intent = await encodeIntent(payments, S.device.publicKey);
  const spentIds = payments.map((p) => p.token.id);
  S.notes = S.notes.filter((n) => !spentIds.includes(n.id));
  S.spentLocally.push(...spentIds);
  saveNotes();
  S.pay.bundle = payments;
  S.pay.intent = intent;
  S.pay.step = "code";
  const last = {
    payment: payments[0],
    payments,
    payerPublicKey: S.device.publicKey,
    merchantName: merchant.name,
    terminalKeyId: merchant.terminalKeyId,
    total: sum(payments.map((p) => p.amount)),
    at: Date.now(),
  };
  store.set("nadi.lastIntent", { intent, ...last });
  store.set(userKey("lastDemo"), last);
  S.lastDemo = last;
  render();
}

function openMerchantScanner() {
  const last = store.get("nadi.lastIntent");
  if (!last) return toast("No payment code yet", "error");
  S.accept.code = last.intent;
  S.accept.result = null;
  const match = S.terminals.find((t) => t.keyId === last.terminalKeyId);
  if (match) S.activeTerminalId = match.localId;
  if (!userCanMerchant()) {
    toast("Enable merchant mode to accept on this device", "error");
    return openSheet(merchantUpgradeSheetHtml());
  }
  S.role = "merchant";
  store.set(userKey("role"), "merchant");
  S.screen = "accept";
  render();
}

/* ══════════════════════════════════════════════════════════════
   Merchant: offline acceptance
   ══════════════════════════════════════════════════════════════ */
async function verifyIntent() {
  const code = String($("#intent-input")?.value ?? S.accept.code ?? "").trim();
  if (!code) return toast("Paste a Nadi payment code first", "error");
  const terminal = activeTerminal();
  if (!terminal) return toast("No terminal configured", "error");
  S.accept.busy = true;
  render();
  try {
    const { payments, payerPublicKey } = await readIntent(code);
    const results = [];
    const bloom = await buildBloom(terminal.spent);
    const daily = sum(terminal.receipts.map((r) => r.payment.amount));
    for (const payment of payments) {
      if (terminal.receipts.some((r) => r.payment.id === payment.id)) {
        results.push({ payment, risk: { decision: "REJECT", reasons: ["This exact payment was already accepted by this terminal"], confidence: 0 } });
        continue;
      }
      const risk = await evaluateOffline({
        payment,
        payerPublicKey,
        issuerPublicKey: S.meta.issuer.publicKey,
        spentIds: terminal.spent,
        bloom,
        meshPeers: terminal.peers,
        perTxnPaise: S.meta.limits.perTxnPaise,
        instrumentCapPaise: S.meta.limits.instrumentCapPaise,
        outstandingPaise: 0,
        merchantDailyPaise: daily,
        merchantDailyCapPaise: S.meta.limits.instrumentCapPaise * 4,
        nowMs: Date.now(),
      });
      results.push({ payment, risk });
    }
    const accepted = results.every((r) => r.risk.decision === "ACCEPT");
    let receipts = [];
    if (accepted) {
      receipts = results.map((r) => createReceipt(terminal, r.payment, Date.now(), r.risk.confidence));
      terminal.receipts.push(...receipts);
      terminal.spent.push(...results.map((r) => r.payment.token.id));
      saveTerminals();
      store.set(userKey("lastDemo"), {
        payment: payments[0],
        payments,
        payerPublicKey,
        terminalKeyId: terminal.keyId,
        merchantName: terminal.name,
        total: sum(payments.map((p) => p.amount)),
        at: Date.now(),
      });
      S.lastDemo = store.get(userKey("lastDemo"));
    }
    S.accept.result = {
      accepted,
      results,
      total: sum(payments.map((p) => p.amount)),
      payerPublicKey,
      receipts,
      at: Date.now(),
    };
  } catch (err) {
    S.accept.result = { error: err.message };
  } finally {
    S.accept.busy = false;
    render();
  }
}

/* ══════════════════════════════════════════════════════════════
   Mesh sync + settlement
   ══════════════════════════════════════════════════════════════ */
function meshSync() {
  const before = new Set(S.terminals.flatMap((t) => t.spent));
  const receiptCount = new Set(allReceipts().map((r) => r.payment.id)).size;
  for (const t of S.terminals) {
    t.spent = [...new Set([...t.spent, ...before])];
    t.peers = Math.max(t.peers, S.terminals.length - 1);
    t.lastSync = Date.now();
  }
  saveTerminals();
  toast(`Sathi mesh: ${S.terminals.length} terminals exchanged filters · ${before.size} spent notes · ${receiptCount} receipts`, "success");
  render();
  if (document.querySelector(".sheet")) openLab();
}

async function settleNow() {
  if (!S.online) return toast("Go online to settle", "error");
  const receipts = allReceipts();
  if (!receipts.length) return toast("No receipts waiting to settle", "info");
  S.syncBusy = true;
  render();
  try {
    await registerTerminals();
    const res = await api.post("/api/sync/receipts", { receipts });
    const done = new Set([...(res.acceptedIds ?? []), ...(res.duplicateIds ?? []), ...(res.flaggedIds ?? [])]);
    for (const t of S.terminals) t.receipts = t.receipts.filter((r) => !done.has(r.payment.id));
    saveTerminals();
    await refreshAll(true);
    openSheet(`
      <h3>Settlement complete</h3>
      <p class="sub">The clearing engine verified every signature and note id before moving money.</p>
      <div class="kpi-grid">
        <div class="kpi teal"><div class="kpi-label">Settled</div><div class="kpi-value">${h(formatINR(res.settledPaise))}</div><div class="kpi-foot">${res.accepted} payments</div></div>
        <div class="kpi ${res.flagged ? "saffron" : ""}"><div class="kpi-label">Flagged</div><div class="kpi-value">${res.flagged}</div><div class="kpi-foot">double-spend attempts</div></div>
      </div>
      ${res.duplicates ? `<div class="notice" style="margin-top:12px">${res.duplicates} receipt${res.duplicates > 1 ? "s" : ""} had already been cleared — no value was moved twice.</div>` : ""}
      ${res.errors.length ? `<div class="notice danger" style="margin-top:14px">${res.errors.map((e) => h(e)).join("<br>")}</div>` : ""}
      <button class="btn btn-secondary btn-block" style="margin-top:16px" data-action="close-sheet">Done</button>
    `);
  } catch (err) {
    toast(err.message, "error");
  } finally {
    S.syncBusy = false;
    render();
  }
}

/* ══════════════════════════════════════════════════════════════
   Double-spend risk lab
   ══════════════════════════════════════════════════════════════ */
async function labReplay() {
  const last = S.lastDemo;
  if (!last) return toast("Accept a payment first", "error");
  if (!S.device?.secretKey) return toast("Device key unavailable", "error");
  const note = last.payment.token;
  const target = S.terminals.find((t) => t.keyId !== last.terminalKeyId);
  if (!target) {
    closeSheet();
    return toast("Enable merchant mode to create a second till for the drill", "info");
  }
  const payment = await createPayment({
    note: { id: note.id, value: note.value, cert: note },
    payeeKeyId: target.keyId,
    payerSecretKey: S.device.secretKey,
    memo: "Risk lab replay",
    nowMs: Date.now(),
  });
  const bloom = await buildBloom(target.spent);
  const risk = await evaluateOffline({
    payment,
    payerPublicKey: last.payerPublicKey,
    issuerPublicKey: S.meta.issuer.publicKey,
    spentIds: target.spent,
    bloom,
    meshPeers: target.peers,
    perTxnPaise: S.meta.limits.perTxnPaise,
    instrumentCapPaise: S.meta.limits.instrumentCapPaise,
    merchantDailyPaise: 0,
    merchantDailyCapPaise: S.meta.limits.instrumentCapPaise * 4,
    nowMs: Date.now(),
  });
  if (risk.decision === "ACCEPT") {
    const receipt = createReceipt(target, payment, Date.now(), risk.confidence);
    target.receipts.push(receipt);
    target.spent.push(note.id);
    saveTerminals();
  }
  S.lab = {
    ...(S.lab ?? {}),
    targetId: target.localId,
    targetName: target.name,
    lastRisk: risk,
    lastDecision: risk.decision,
    replayedAt: Date.now(),
    payment,
  };
  render();
  openLab();
}

function openLab() {
  const terminal = activeTerminal();
  const risk = S.lab?.lastRisk;
  const peers = S.terminals.length - 1;
  openSheet(`
    <h3>Double-spend risk lab</h3>
    <p class="sub">Replay the exact note you just spent at a different till and watch the offline defence decide in real time.</p>
    <div class="kpi-grid">
      <div class="kpi teal"><div class="kpi-label">Nearby tills</div><div class="kpi-value">${peers}</div><div class="kpi-foot">Sathi mesh peers</div></div>
      <div class="kpi saffron"><div class="kpi-label">Spent filter</div><div class="kpi-value">${terminal?.spent.length ?? 0}</div><div class="kpi-foot">note ids on this till</div></div>
    </div>
    ${
      S.lastDemo
        ? `<div class="notice" style="margin-top:14px">Last accepted note <span class="mono">${h(String(S.lastDemo.payment.token.id).slice(0, 16))}…</span> for <strong>${h(formatINR(S.lastDemo.total))}</strong> at ${h(S.lastDemo.merchantName ?? "a till")}.</div>`
        : `<div class="notice warn" style="margin-top:14px">No payment accepted yet. Take a payment first, then run the replay.</div>`
    }
    ${
      risk
        ? `<div class="verify-card ${risk.decision === "REJECT" ? "reject" : "caution"}" style="margin-top:14px">
            <div class="verify-icon">${risk.decision === "REJECT" ? "!" : "◈"}</div>
            <div class="verify-title">${risk.decision === "REJECT" ? "Replay rejected offline" : "Replay accepted — mesh not yet synced"}</div>
            <div class="row-sub">${h(S.lab?.targetName ?? "second till")} · ${Math.round(risk.confidence * 100)}% confidence</div>
            <ul class="reason-list">${[...new Set(risk.reasons)].map((r) => `<li>${h(r)}</li>`).join("")}</ul>
          </div>`
        : ""
    }
    <button class="btn btn-primary btn-block" style="margin-top:16px" data-action="lab-replay">${I.spark} Replay the same note</button>
    <button class="btn btn-secondary btn-block" style="margin-top:8px" data-action="mesh-sync">${I.mesh} Exchange mesh filters</button>
    <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="settle-now">${I.settle} Submit receipts &amp; settle</button>
    <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="close-sheet">Close</button>
  `);
}

/* ══════════════════════════════════════════════════════════════
   Role + profile actions
   ══════════════════════════════════════════════════════════════ */
async function setRole(role, switchToMerchant = false) {
  try {
    const res = await api.post("/api/profile/role", { role });
    S.user = res.user;
    S.role = role === "merchant" || (role === "both" && switchToMerchant) ? "merchant" : "customer";
    store.set(userKey("role"), S.role);
    if (role === "merchant" || role === "both") {
      await ensureTerminals();
    }
    S.screen = isMerchantRole() ? "mhome" : "home";
    closeSheet();
    await refreshAll(true);
    render();
  } catch (err) {
    toast(err.message, "error");
  }
}

function roleSheetHtml(isNew = false) {
  return `
    <h3>${isNew ? "How will you use Nadi?" : "Choose a profile"}</h3>
    <p class="sub">One app, two modes. You can switch whenever you like.</p>
    <div class="stack">
      <button class="merchant-card" data-action="choose-role" data-role="customer" style="padding:18px">
        <div class="merchant-logo" style="background:linear-gradient(135deg,#2ee6c5,#7ef0d0)">${I.pay}</div>
        <div class="grow"><div class="row-title">I'm here to pay</div><div class="row-sub">Load digital notes and pay shops offline</div></div>
      </button>
      <button class="merchant-card" data-action="choose-role" data-role="merchant" style="padding:18px">
        <div class="merchant-logo" style="background:linear-gradient(135deg,#f7b955,#e79a2e)">${I.store}</div>
        <div class="grow"><div class="row-title">I run a business</div><div class="row-sub">Accept offline notes and settle to your bank</div></div>
      </button>
      <button class="merchant-card" data-action="choose-role" data-role="both" style="padding:18px">
        <div class="merchant-logo" style="background:linear-gradient(135deg,#a78bfa,#60a5fa)">${I.mesh}</div>
        <div class="grow"><div class="row-title">Both</div><div class="row-sub">Pay and accept — best for the live demo</div></div>
      </button>
    </div>
  `;
}

function merchantUpgradeSheetHtml() {
  return `
    <h3>Enable merchant mode</h3>
    <p class="sub">This creates three demo terminals on this device so you can accept a payment and run the mesh double-spend drill.</p>
    <div class="notice warn">Sandbox only. In production, terminals are provisioned with attested keys and registered to an RBI-authorised acquirer.</div>
    <button class="btn btn-primary btn-block" style="margin-top:16px" data-action="enable-merchant">Enable merchant mode</button>
    <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="close-sheet">Not now</button>
  `;
}

function kycSheet() {
  openSheet(`
    <h3>Complete KYC</h3>
    <p class="sub">Sandbox verification. No Aadhaar number is stored — only a masked reference.</p>
    <label class="field"><span>PAN (10 characters)</span><input id="kyc-pan" maxlength="10" placeholder="ABCDE1234F" value="ABCDE1234F" /></label>
    <label class="field"><span>Aadhaar (12 digits, demo)</span><input id="kyc-aadhaar" inputmode="numeric" maxlength="12" placeholder="1234 5678 9012" value="123456789012" /></label>
    <button class="btn btn-primary btn-block" data-action="submit-kyc">Verify with sandbox OTP <span class="arrow">→</span></button>
    <p class="auth-foot">DPDP-aligned: the full Aadhaar value never leaves this form in a production build.</p>
  `);
}

async function submitKyc() {
  try {
    const pan = String($("#kyc-pan")?.value ?? "").toUpperCase();
    const aadhaar = String($("#kyc-aadhaar")?.value ?? "");
    const res = await api.post("/api/profile/kyc", { pan, aadhaar });
    S.user = res.user;
    closeSheet();
    toast("KYC verified", "success");
    await refreshAll(true);
    render();
  } catch (err) {
    toast(err.message, "error");
  }
}

async function acceptConsent() {
  try {
    const res = await api.post("/api/profile/consent", { version: S.meta?.termsVersion ?? "nadi-offline-terms-v1.2" });
    S.user = res.user;
    toast("Offline terms accepted and recorded in your ledger", "success");
    await refreshAll(true);
  } catch (err) {
    toast(err.message, "error");
  }
}

function alertsSheet() {
  openSheet(`
    <h3>Alerts</h3>
    <p class="sub">Queued locally while offline, delivered the moment the device reconnects.</p>
    <div class="list">
      ${
        S.alerts.length
          ? S.alerts
              .map(
                (a) => `<div class="list-row"><div class="avatar-chip" style="color:${a.severity === "critical" ? "var(--danger)" : a.kind === "TOPUP" ? "var(--saffron)" : "var(--teal)"}">${a.kind === "DOUBLE_SPEND" ? "!" : a.kind === "TOPUP" ? "+" : "✓"}</div><div class="grow"><div class="row-title">${h(a.title)}</div><div class="row-sub">${h(a.body)}</div></div><div class="row-sub" style="white-space:nowrap">${timeAgo(a.createdAt)}</div></div>`,
              )
              .join("")
          : `<div class="empty"><div class="glyph">◈</div><h4>No alerts yet</h4><p>Payments and settlements will appear here.</p></div>`
      }
    </div>
    <button class="btn btn-secondary btn-block" style="margin-top:14px" data-action="close-sheet">Close</button>
  `);
  if (S.online) api.post("/api/wallet/alerts/read", {}).then(() => { S.alerts = S.alerts.map((a) => ({ ...a, read: true })); render(); }).catch(() => {});
}

/* ══════════════════════════════════════════════════════════════
   Rendering
   ══════════════════════════════════════════════════════════════ */
function render() {
  if (!S.user) return showAuth();
  $("#auth").classList.add("hidden");
  $("#app").classList.remove("hidden");
  renderTopbar();
  renderNav();
  const view = $("#view");
  let html = "";
  if (S.role === "merchant") {
    if (S.screen === "accept") html = screenAccept();
    else if (S.screen === "settle") html = screenSettle();
    else if (S.screen === "profile") html = screenProfile();
    else html = screenMerchantHome();
  } else {
    if (S.screen === "pay") html = screenPay();
    else if (S.screen === "activity") html = screenActivity();
    else if (S.screen === "profile") html = screenProfile();
    else html = screenCustomerHome();
  }
  view.innerHTML = html;
  view.style.animation = "none";
  void view.offsetHeight;
  view.style.animation = "";
  if (S.screen === "accept" && S.accept.code) {
    const ta = $("#intent-input");
    if (ta) ta.value = S.accept.code;
  }
}

function renderTopbar() {
  const net = $("#net-toggle");
  net.className = `net-pill ${S.online ? "online" : "offline"}`;
  net.innerHTML = `<span class="dot"></span><span class="net-label">${S.online ? "Online" : "Offline"}</span>`;
  $("#alerts-dot").classList.toggle("hidden", !S.alerts.some((a) => !a.read));
  const av = $("#avatar-btn");
  av.textContent = initials(S.user?.name);
  av.style.background = `linear-gradient(135deg, ${S.user?.avatarColor ?? "#0f766e"}, #0b1522)`;
}

function navButton(screen, icon, label, current) {
  return `<button class="nav-item ${current === screen ? "active" : ""}" data-action="go" data-screen="${screen}">${icon}<span>${label}</span></button>`;
}

function renderNav() {
  const nav = $("#bottom-nav");
  if (S.role === "merchant") {
    nav.innerHTML =
      navButton("mhome", I.store, "Console", S.screen) +
      navButton("accept", I.scan, "Accept", S.screen) +
      navButton("settle", I.settle, "Settle", S.screen) +
      navButton("profile", I.profile, "Profile", S.screen);
  } else {
    nav.innerHTML =
      navButton("home", I.home, "Home", S.screen) +
      navButton("pay", I.pay, "Pay", S.screen) +
      navButton("activity", I.activity, "Activity", S.screen) +
      navButton("profile", I.profile, "Profile", S.screen);
  }
}

/* ── Customer home ─────────────────────────────────────────── */
function screenCustomerHome() {
  const onboarding = !hasKyc() || !hasConsent() || S.notes.length === 0;
  const recent = S.transactions.slice(0, 4);
  const nearby = allMerchants().slice(0, 4);
  return `
    <div class="row" style="align-items:flex-start">
      <div>
        <p class="eyebrow">${greeting()}, ${h(firstName())}</p>
        <h1 class="page-title" style="margin-top:6px">Your money,<br/>off the grid.</h1>
      </div>
      <button class="icon-btn" data-action="open-lab" title="Risk lab">${I.spark}</button>
    </div>
    ${!S.online ? `<div class="notice warn" style="margin:14px 0">You're offline. You can still pay — notes are verified on this device. Settlement resumes when you're back online.</div>` : ""}

    <div class="balance-card">
      <div class="balance-top">
        <div>
          <p class="balance-label">Offline float</p>
          <div class="balance-amount"><span class="cur">₹</span>${h((floatPaise() / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 }))}</div>
          <div class="balance-sub"><span class="pill-live"><span class="dot"></span>${S.notes.length} signed notes</span><span>Bank ${h(formatINR(S.user.bankBalance))}</span></div>
        </div>
        <div style="text-align:right">
          <div class="pill-live" style="background:rgba(247,185,85,.1);border-color:rgba(247,185,85,.25);color:#fbd38d"><span class="dot" style="background:var(--saffron);box-shadow:0 0 8px var(--saffron)"></span>${S.online ? "Bank rail live" : "Air-gapped"}</div>
          <div class="row-sub" style="margin-top:8px">limit ₹2,000</div>
        </div>
      </div>
      <div class="balance-actions">
        <button class="btn btn-primary" data-action="open-load">${I.download} Load notes</button>
        <button class="btn btn-secondary" data-action="go" data-screen="pay">${I.send} Pay a shop</button>
      </div>
    </div>

    <div class="quick-grid">
      <button class="quick-action" data-action="go" data-screen="pay">${I.qr}<span>Scan &amp; pay</span></button>
      <button class="quick-action" data-action="open-load">${I.download}<span>Top up</span></button>
      <button class="quick-action" data-action="go" data-screen="activity">${I.activity}<span>History</span></button>
      <button class="quick-action accent" data-action="open-lab">${I.spark}<span>Risk lab</span></button>
    </div>

    ${onboarding ? onboardingCard() : ""}

    <div class="section-head"><h2>Your notes</h2><span class="row-sub">${S.notes.length} available</span></div>
    ${S.notes.length ? `<div class="notes-strip">${S.notes.slice(0, 8).map(noteChip).join("")}${S.notes.length > 8 ? `<div class="note-chip" style="display:grid;place-items:center;min-width:80px"><span class="row-sub">+${S.notes.length - 8} more</span></div>` : ""}</div>` : `<div class="card card-pad"><div class="empty" style="padding:18px"><div class="glyph">◈</div><h4>No offline notes yet</h4><p>Load once while online, then spend anywhere.</p></div></div>`}

    <div class="section-head"><h2>Pay nearby</h2><button class="link" data-action="go" data-screen="pay">See all</button></div>
    <div class="stack" style="gap:8px">
      ${nearby.map(merchantCard).join("") || `<div class="empty"><p>No merchants yet.</p></div>`}
    </div>

    <div class="section-head"><h2>Recent activity</h2><button class="link" data-action="go" data-screen="activity">All</button></div>
    <div class="list">${recent.length ? recent.map(txRow).join("") : `<div class="empty" style="padding:18px"><p>Nothing yet — your first offline payment will appear here.</p></div>`}</div>
    <div style="height:8px"></div>
  `;
}

function greeting() {
  const hr = new Date().getHours();
  return hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
}

function onboardingCard() {
  return `
    <div class="card card-pad" style="margin-top:16px">
      <div class="row" style="margin-bottom:12px"><div><div class="row-title">Get demo-ready</div><div class="row-sub">Three steps before your first offline payment</div></div><span class="badge">Setup</span></div>
      <div class="stack" style="gap:8px">
        <div class="check-card ${hasKyc() ? "done" : ""}"><div class="check-ring">✓</div><div class="grow"><div class="row-title">KYC verification</div><div class="row-sub">${hasKyc() ? "Verified (sandbox)" : "Required before loading notes"}</div></div>${hasKyc() ? "" : `<button class="btn btn-sm btn-secondary" data-action="open-kyc">Verify</button>`}</div>
        <div class="check-card ${hasConsent() ? "done" : ""}"><div class="check-ring">✓</div><div class="grow"><div class="row-title">Offline consent</div><div class="row-sub">${hasConsent() ? "Recorded with version and timestamp" : "Enable offline spending explicitly"}</div></div>${hasConsent() ? "" : `<button class="btn btn-sm btn-secondary" data-action="accept-consent">Accept</button>`}</div>
        <div class="check-card ${S.notes.length ? "done" : ""}"><div class="check-ring">✓</div><div class="grow"><div class="row-title">Load your first float</div><div class="row-sub">${S.notes.length ? `${S.notes.length} notes ready` : "₹2,000 mixed notes, one online step"}</div></div>${S.notes.length ? "" : `<button class="btn btn-sm btn-secondary" data-action="open-load">Load</button>`}</div>
      </div>
    </div>
  `;
}

function noteChip(n) {
  return `<div class="note-chip"><div class="denom">₹${(n.value / 100).toLocaleString("en-IN")}</div><div class="serial">#${String(n.serial).padStart(5, "0")} · ${h(n.id.slice(0, 6))}</div><div class="expiry">expires ${new Date(n.expiresAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</div></div>`;
}

function merchantCard(m) {
  return `
    <button class="merchant-card" data-action="pick-merchant" data-id="${h(m.id)}">
      <div class="merchant-logo" style="background:linear-gradient(135deg,${h(m.color ?? "#0f766e")},#0b1522)">${h(initials(m.name))}</div>
      <div class="grow"><div class="row-title">${h(m.name)}</div><div class="merchant-meta row-sub">${h(m.category ?? "Merchant")} · ${h(m.city ?? "India")} ${m.self ? "· demo terminal" : ""}</div></div>
      <span class="trust-pill">${m.trustScore ?? 80}</span>
    </button>`;
}

function txRow(t) {
  const isPayer = t.payerId === S.user.id;
  const amount = Number(t.amount);
  return `
    <div class="list-row">
      <div class="avatar-chip" style="color:${t.offline ? "var(--saffron)" : "var(--teal)"}">${t.offline ? "⌁" : "↑"}</div>
      <div class="grow">
        <div class="row-title">${h(isPayer ? t.merchantName ?? "Merchant" : t.payerName ?? "Customer")}</div>
        <div class="row-sub">${h(t.memo || "Payment")} · ${timeAgo(t.createdAt)}</div>
        <span class="status ${h(t.status)}">${h(t.status)}</span>${t.offline ? ` <span class="status offline">offline</span>` : ""}
      </div>
      <div class="row-amount ${isPayer ? "negative" : "positive"}">${isPayer ? "−" : "+"}${h(formatINR(amount))}</div>
    </div>`;
}

/* ── Pay flow ──────────────────────────────────────────────── */
function screenPay() {
  if (S.pay.step === "code") return payCodeScreen();
  const head = `
    <div class="row" style="margin-bottom:4px">
      <button class="icon-btn" data-action="${S.pay.step === "amount" ? "pay-back" : "go"}" data-screen="home">${I.back}</button>
      <div style="text-align:right"><span class="badge">${S.online ? "Online" : "Offline"}</span></div>
    </div>`;
  if (S.pay.step === "merchant" || !S.pay.merchant) {
    const merchants = allMerchants();
    return `${head}
      <h1 class="page-title">Who are you<br/>paying?</h1>
      <p class="page-sub">Pick a shop. The payment itself needs no network.</p>
      <div class="stack" style="gap:8px">${merchants.map(merchantCard).join("") || `<div class="empty"><p>No merchants available.</p></div>`}</div>`;
  }
  if (S.pay.step === "amount") {
    const amount = S.pay.rupees * 100;
    const possible = amount > 0 ? Boolean(selectExact(amount, S.notes.map((n) => n.value))) : true;
    return `${head}
      <div class="card card-pad" style="margin-top:10px">
        <div class="row"><div class="merchant-logo" style="background:linear-gradient(135deg,${h(S.pay.merchant.color ?? "#0f766e")},#0b1522)">${h(initials(S.pay.merchant.name))}</div><div class="grow"><div class="row-title">${h(S.pay.merchant.name)}</div><div class="row-sub">${h(S.pay.merchant.category ?? "Merchant")}</div></div><button class="link-btn" data-action="pay-back">Change</button></div>
        <div class="amount-display"><div class="amt"><span class="cur">₹</span>${S.pay.rupees.toLocaleString("en-IN")}</div><div class="hint">${amount ? (possible ? `exact change available · ${h(formatINR(floatPaise()))} float` : "no exact note mix — load more notes") : "enter the amount"}</div></div>
        <div class="quick-amounts">${[50, 100, 200, 500].map((a) => `<button data-action="quick-amount" data-amount="${a}">₹${a}</button>`).join("")}</div>
        <div class="keypad">
          ${["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "back"].map((k) => `<button class="key ${k === "back" ? "fn" : ""}" data-action="key" data-key="${k}">${k === "back" ? "⌫" : k}</button>`).join("")}
        </div>
        <div class="pay-cta"><button class="btn btn-primary btn-block" data-action="pay-review" ${amount ? "" : "disabled"}>Review payment <span class="arrow">→</span></button></div>
      </div>`;
  }
  return payReviewScreen(head);
}

function payReviewScreen(head) {
  const total = sum(S.pay.notes.map((n) => n.value));
  return `${head}
    <h1 class="page-title">Review &amp; sign</h1>
    <p class="page-sub">This creates a cryptographic payment on your device. No server contact.</p>
    <div class="card card-pad">
      <div class="row"><span class="row-sub">Paying</span><strong>${h(S.pay.merchant.name)}</strong></div>
      <div class="divider"></div>
      <div class="row"><span class="row-sub">Amount</span><strong class="tabular">${h(formatINR(total))}</strong></div>
      <div class="row" style="margin-top:10px"><span class="row-sub">Notes used</span><span>${S.pay.notes.map((n) => `₹${n.value / 100}`).join(" + ")}</span></div>
      <div class="row" style="margin-top:10px"><span class="row-sub">Settlement</span><span class="status pending">when merchant syncs</span></div>
      <div class="row" style="margin-top:10px"><span class="row-sub">Network required</span><span class="status settled">none</span></div>
      <div class="divider"></div>
      <div class="notice">Signing with device key <span class="mono" style="margin-left:4px">${h(S.device.keyId)}</span>. The merchant verifies it offline against the bank's public key.</div>
      <button class="btn btn-primary btn-block" style="margin-top:16px" data-action="pay-confirm">${I.lock} Sign &amp; generate code</button>
      <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="pay-back">Back</button>
    </div>`;
}

function payCodeScreen() {
  const total = sum(S.pay.bundle.map((p) => p.amount));
  return `
    <div class="row" style="margin-bottom:4px"><button class="icon-btn" data-action="pay-reset">${I.close}</button><span class="badge">Signed offline</span></div>
    <div style="text-align:center;padding:8px 0 4px">
      <div style="width:56px;height:56px;border-radius:50%;background:rgba(46,230,197,.12);border:1px solid rgba(46,230,197,.4);display:grid;place-items:center;margin:0 auto 12px;color:var(--teal)">${I.check}</div>
      <h1 class="page-title" style="margin:0">Ready to pay</h1>
      <p class="page-sub">Show this code to ${h(S.pay.merchant.name)}. Both phones can be completely offline.</p>
    </div>
    <div class="card card-pad code-panel">
      <div class="qr-wrap">${qrSvg(S.pay.intent)}</div>
      <div class="code-string" id="code-string">${h(S.pay.intent)}</div>
      <div class="row" style="width:100%"><span class="row-sub">${S.pay.bundle.length} note${S.pay.bundle.length > 1 ? "s" : ""} · ${h(formatINR(total))}</span><button class="link" data-action="copy-code">Copy code</button></div>
    </div>
    <button class="btn btn-primary btn-block" style="margin-top:14px" data-action="open-scanner">${I.scan} Open merchant scanner</button>
    <button class="btn btn-secondary btn-block" style="margin-top:8px" data-action="pay-reset">Back to home</button>
    <div class="notice" style="margin-top:14px">The merchant's device verifies two signatures and its local spent-note registry. Nothing is sent to a server.</div>
  `;
}

function qrSvg(text) {
  try {
    const qr = window.qrcode(0, "L");
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  } catch {
    return `<div class="notice danger">This code is too large for a QR image. Copy the code instead.</div>`;
  }
}

/* ── Merchant home ─────────────────────────────────────────── */
function screenMerchantHome() {
  const pending = pendingLocalPaise();
  const receipts = allReceipts();
  const today = S.merchantSummary?.today?.paise ?? 0;
  const settled = S.merchantSummary?.settled?.paise ?? 0;
  const terminal = activeTerminal();
  return `
    <div class="row" style="align-items:flex-start">
      <div>
        <p class="eyebrow">Merchant console</p>
        <h1 class="page-title" style="margin-top:6px">${h(S.user.merchantBusinessName ?? S.user.name)}</h1>
        <p class="page-sub" style="margin-bottom:0">${h(S.user.merchantCategory ?? "Business")} · ${h(S.user.merchantCity ?? "India")}</p>
      </div>
      <button class="icon-btn" data-action="open-role-sheet">${I.profile}</button>
    </div>

    <div class="card card-pad" style="margin-top:16px;background:linear-gradient(160deg,rgba(247,185,85,.09),rgba(255,255,255,.02));border-color:rgba(247,185,85,.2)">
      <div class="row">
        <div><div class="kpi-label" style="color:#d9b87a">Pending offline receipts</div><div class="kpi-value" style="font-size:30px;margin-top:8px">${h(formatINR(pending))}</div><div class="kpi-foot">${receipts.length} receipts · settle when online</div></div>
        <div class="avatar-chip" style="width:48px;height:48px;color:var(--saffron);background:rgba(247,185,85,.1)">${I.settle}</div>
      </div>
      <div class="balance-actions">
        <button class="btn btn-primary" data-action="go" data-screen="accept">${I.scan} Accept payment</button>
        <button class="btn btn-secondary" data-action="settle-now" ${pending && S.online ? "" : "disabled"}>${I.settle} Settle now</button>
      </div>
    </div>

    <div class="kpi-grid" style="margin-top:12px">
      <div class="kpi"><div class="kpi-label">Today</div><div class="kpi-value">${h(formatINR(today, { compact: true }))}</div><div class="kpi-foot">${S.merchantSummary?.today?.count ?? 0} payments</div></div>
      <div class="kpi teal"><div class="kpi-label">Settled to bank</div><div class="kpi-value">${h(formatINR(settled, { compact: true }))}</div><div class="kpi-foot">${S.merchantSummary?.settled?.count ?? 0} payments</div></div>
      <div class="kpi"><div class="kpi-label">Offline accepted</div><div class="kpi-value">${S.merchantSummary?.offlineCount ?? 0}</div><div class="kpi-foot">verified on device</div></div>
      <div class="kpi saffron"><div class="kpi-label">Trust mesh</div><div class="kpi-value">${S.terminals.length - 1}</div><div class="kpi-foot">nearby terminals</div></div>
    </div>

    <div class="section-head"><h2>Sathi mesh</h2><button class="link" data-action="open-lab">Risk lab</button></div>
    <div class="card card-pad">
      <div class="row"><div><div class="row-title">${h(terminal?.name ?? "No terminal")}</div><div class="row-sub">${terminal?.peers ? `${terminal.peers} nearby terminal${terminal.peers > 1 ? "s" : ""} in range` : "No peers met yet"}</div></div><button class="btn btn-sm btn-secondary" data-action="mesh-sync">${I.mesh} Sync mesh</button></div>
      <div class="divider"></div>
      <div class="row"><span class="row-sub">Spent-note filter</span><span class="mono row-sub">${terminal ? `${terminal.spent.length} ids · 256 bytes` : "—"}</span></div>
      <div class="row" style="margin-top:8px"><span class="row-sub">Receipts in mesh</span><span class="row-sub">${allReceipts().length}</span></div>
      ${S.lab?.lastRisk ? `<div class="notice ${S.lab.lastDecision === "REJECT" ? "danger" : "warn"}" style="margin-top:12px">Last replay: <strong>${h(S.lab.lastDecision)}</strong> · ${h(S.lab.lastRisk.reasons[0])}</div>` : ""}
    </div>

    <div class="section-head"><h2>Recent payments</h2><button class="link" data-action="go" data-screen="settle">All</button></div>
    <div class="list">
      ${(S.merchantSummary?.recent ?? []).slice(0, 5).map(txRow).join("") || `<div class="empty" style="padding:18px"><p>No payments yet. Accept one with the scanner.</p></div>`}
    </div>
    <div style="height:8px"></div>
  `;
}

/* ── Merchant accept ───────────────────────────────────────── */
function screenAccept() {
  const terminal = activeTerminal();
  const r = S.accept.result;
  return `
    <div class="row" style="margin-bottom:4px"><div><p class="eyebrow">Merchant</p><h1 class="page-title" style="margin:4px 0 0">Accept a payment</h1></div><span class="badge">${S.online ? "Online" : "Air-gapped"}</span></div>
    <p class="page-sub">Scan the customer's Nadi code. Verification happens on this device.</p>
    <div class="segmented" style="margin-bottom:14px">
      ${S.terminals.map((t) => `<button class="${t.localId === S.activeTerminalId ? "active" : ""}" data-action="select-terminal" data-id="${t.localId}">${h(t.name.replace(" · demo", ""))}</button>`).join("")}
    </div>
    <div class="card card-pad">
      <label class="field"><span>Payment code</span><textarea id="intent-input" rows="3" placeholder="NADIWEB1.…">${h(S.accept.code)}</textarea></label>
      <div class="row" style="margin-top:-6px">
        <button class="link-btn" data-action="paste-demo">Use last generated code</button>
        <span class="row-sub">${terminal ? `${terminal.spent.length} spent · ${terminal.receipts.length} receipts` : ""}</span>
      </div>
      <button class="btn btn-primary btn-block" style="margin-top:14px" data-action="verify-intent" ${S.accept.busy ? "disabled" : ""}>${S.accept.busy ? `<span class="spinner"></span> Verifying` : `${I.shield} Verify &amp; accept offline`}</button>
    </div>

    ${r ? (r.error ? `<div class="verify-card reject" style="margin-top:14px"><div class="verify-icon">!</div><div class="verify-title">Could not read code</div><p class="row-sub">${h(r.error)}</p></div>` : acceptResultCard(r)) : ""}
  `;
}

function acceptResultCard(r) {
  const decision = r.accepted ? "ACCEPT" : r.results.find((x) => x.risk.decision !== "ACCEPT")?.risk.decision ?? "REJECT";
  const cls = decision === "ACCEPT" ? "accept" : decision === "CAUTION" ? "caution" : "reject";
  const reasons = r.results.flatMap((x) => x.risk.reasons);
  const confidence = r.results[0]?.risk.confidence ?? 0;
  return `
    <div class="verify-card ${cls}" style="margin-top:14px">
      <div class="verify-icon">${decision === "ACCEPT" ? I.check : "!"}</div>
      <div class="row"><div><div class="verify-title">${decision === "ACCEPT" ? "Payment accepted" : "Payment rejected"}</div><div class="row-sub">${r.results.length} note${r.results.length > 1 ? "s" : ""} verified offline</div></div><div style="text-align:right"><div class="verify-amount">${h(formatINR(r.total))}</div><div class="row-sub">${Math.round(confidence * 100)}% confidence</div></div></div>
      <div class="confidence-bar"><span style="width:${Math.round(confidence * 100)}%"></span></div>
      <ul class="reason-list">${[...new Set(reasons)].map((x) => `<li>${h(x)}</li>`).join("")}</ul>
      ${r.accepted ? `<div class="notice" style="margin-top:12px">${I.lock} Receipt signed and stored offline. ${S.online ? "You can settle now." : "Settlement is queued until you're back online."}</div><button class="btn btn-primary btn-block" style="margin-top:12px" data-action="settle-now" ${S.online ? "" : "disabled"}>${I.settle} Settle this receipt</button>` : `<div class="notice danger" style="margin-top:12px">Nothing was accepted. No value changed hands.</div>`}
      <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="open-lab">Run a double-spend drill</button>
    </div>`;
}

/* ── Settlement screen ─────────────────────────────────────── */
function screenSettle() {
  const receipts = allReceipts();
  return `
    <p class="eyebrow">Settlement</p>
    <h1 class="page-title">Turn receipts<br/>into money.</h1>
    <p class="page-sub">One online device can submit every receipt the mesh is carrying.</p>
    <div class="card card-pad">
      <div class="row"><div><div class="kpi-label">Waiting</div><div class="kpi-value">${h(formatINR(pendingLocalPaise()))}</div><div class="kpi-foot">${receipts.length} signed receipts</div></div><span class="status ${S.online ? "settled" : "pending"}">${S.online ? "ready" : "offline"}</span></div>
      <div class="divider"></div>
      <div class="stack" style="gap:9px">
        ${S.terminals.map((t) => `<div class="row"><span class="row-sub">${h(t.name)}</span><span class="row-sub">${t.receipts.length} receipts · ${h(formatINR(sum(t.receipts.map((r) => r.payment.amount))))}</span></div>`).join("")}
      </div>
      <button class="btn btn-primary btn-block" style="margin-top:16px" data-action="settle-now" ${receipts.length && S.online && !S.syncBusy ? "" : "disabled"}>${S.syncBusy ? `<span class="spinner"></span> Settling` : `${I.settle} Submit all receipts`}</button>
      ${!S.online ? `<div class="notice warn" style="margin-top:12px">You're offline. Receipts stay safely on device until connectivity returns.</div>` : ""}
    </div>
    <div class="section-head"><h2>Settled history</h2></div>
    <div class="list">${(S.merchantSummary?.recent ?? []).filter((p) => p.status === "settled").slice(0, 10).map(txRow).join("") || `<div class="empty" style="padding:18px"><p>No settlements yet.</p></div>`}</div>
  `;
}

/* ── Activity ──────────────────────────────────────────────── */
function screenActivity() {
  return `
    <p class="eyebrow">Activity</p>
    <h1 class="page-title">Every movement,<br/>signed.</h1>
    <p class="page-sub">Offline payments show when they were signed and when they settled.</p>
    <div class="segmented" style="margin-bottom:14px"><button class="active">All</button><button>Offline</button><button>Settled</button></div>
    <div class="list">${S.transactions.length ? S.transactions.map(txRow).join("") : `<div class="empty"><div class="glyph">◈</div><h4>No transactions yet</h4><p>Your activity will be recorded here with a tamper-evident receipt.</p></div>`}</div>
  `;
}

/* ── Profile ───────────────────────────────────────────────── */
function screenProfile() {
  const roleLabel = S.user.role === "both" ? "Customer + Merchant" : S.user.role === "merchant" ? "Merchant" : "Customer";
  return `
    <p class="eyebrow">Profile</p>
    <div class="row" style="margin-top:10px">
      <div class="row" style="gap:14px">
        <div class="avatar-chip" style="width:56px;height:56px;font-size:18px;background:linear-gradient(135deg,${h(S.user.avatarColor)},#0b1522)">${h(initials(S.user.name))}</div>
        <div><div style="font-size:18px;font-weight:650;letter-spacing:-.02em">${h(S.user.name)}</div><div class="row-sub">${h(S.user.vpa ?? "no VPA")} · +91 ${h(S.user.phone)}</div><div class="row-sub" style="color:var(--teal)">${roleLabel} · trust ${S.user.trustScore}</div></div>
      </div>
    </div>

    <div class="kpi-grid" style="margin-top:20px">
      <div class="kpi teal"><div class="kpi-label">KYC</div><div class="kpi-value" style="font-size:17px">${hasKyc() ? "Verified" : "Pending"}</div><div class="kpi-foot">${hasKyc() ? "sandbox OTP" : "required to load"}</div></div>
      <div class="kpi"><div class="kpi-label">Consent</div><div class="kpi-value" style="font-size:17px">${hasConsent() ? "Recorded" : "Not given"}</div><div class="kpi-foot">${hasConsent() ? h(S.user.consentVersion) : "offline disabled"}</div></div>
      <div class="kpi"><div class="kpi-label">Bank</div><div class="kpi-value" style="font-size:17px">${h(formatINR(S.user.bankBalance, { compact: true }))}</div><div class="kpi-foot">${h(S.user.bankName ?? "Linked account")}</div></div>
      <div class="kpi saffron"><div class="kpi-label">Device key</div><div class="kpi-value mono" style="font-size:13px;margin-top:9px">${h(S.device?.keyId ?? "—")}</div><div class="kpi-foot">Ed25519 · on device</div></div>
    </div>

    <div class="section-head"><h2>Mode</h2></div>
    <div class="card card-pad">
      <div class="row"><div><div class="row-title">${roleLabel}</div><div class="row-sub">Switch between paying and accepting</div></div><button class="btn btn-sm btn-secondary" data-action="open-role-sheet">Switch</button></div>
      ${S.user.role === "customer" ? `<button class="btn btn-ghost btn-block" style="margin-top:12px" data-action="open-merchant-upgrade">Enable merchant mode</button>` : ""}
    </div>

    <div class="section-head"><h2>Trust &amp; limits</h2></div>
    <div class="card card-pad stack" style="gap:12px">
      <div class="row"><span class="row-sub">Per transaction</span><strong>₹500</strong></div>
      <div class="row"><span class="row-sub">Offline instrument cap</span><strong>₹2,000</strong></div>
      <div class="row"><span class="row-sub">Note expiry</span><strong>7 days</strong></div>
      <div class="row"><span class="row-sub">Double-spend visibility</span><strong>${S.terminals.length ? `${S.terminals.length - 1} mesh peers` : "local only"}</strong></div>
      <div class="row"><span class="row-sub">Grievance</span><strong>RBI Ombudsman ready</strong></div>
    </div>

    <div class="section-head"><h2>Security</h2></div>
    <div class="card card-pad stack" style="gap:10px">
      <div class="row"><span class="row-sub">Device public key</span><span class="mono row-sub" style="max-width:150px;overflow:hidden;text-overflow:ellipsis">${h(S.device?.publicKey?.slice(0, 24) ?? "—")}…</span></div>
      <div class="row"><span class="row-sub">Notes on device</span><strong>${S.notes.length}</strong></div>
      <div class="row"><span class="row-sub">Locally spent</span><strong>${S.spentLocally.length}</strong></div>
      <button class="btn btn-ghost btn-block" data-action="open-admin">Open admin console</button>
      <button class="btn btn-danger btn-block" data-action="reset-demo">Reset demo data on this device</button>
      <button class="btn btn-ghost btn-block" data-action="logout">Sign out</button>
    </div>
    <p class="auth-foot" style="text-align:center;margin-top:18px">Nadi Pay · sandbox build 1.0 · no real money moves<br/>Made for the RBI sandbox showcase</p>
    <div style="height:8px"></div>
  `;
}

/* ══════════════════════════════════════════════════════════════
   Action handling
   ══════════════════════════════════════════════════════════════ */
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;

  switch (action) {
    case "backdrop":
      if (e.target === el) closeSheet();
      return;
    case "close-sheet":
      closeSheet();
      return;

    // auth
    case "demo-login": {
      const role = el.dataset.role;
      const phone = role === "merchant" ? "9876600100" : "9876500001";
      $("#phone-input").value = phone;
      await sendOtp(phone, true);
      return;
    }
    case "send-otp":
      return sendOtp($("#phone-input")?.value);
    case "verify-otp":
      return verifyOtp();
    case "back-phone":
      return setAuthStep("phone");
    case "finish-signup":
      return finishSignup();

    // nav
    case "go": {
      const screen = el.dataset.screen;
      S.screen = screen;
      if (screen === "accept") {
        S.accept.code = store.get("nadi.lastIntent")?.intent ?? S.accept.code;
        S.accept.result = null;
      }
      if (screen === "settle" && S.online) refreshAll(true);
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    // network
    case "toggle-net":
      S.online = !S.online;
      if (S.online) {
        toast("Back online — syncing", "success");
        await refreshAll(true);
      } else {
        toast("Offline mode. Payments still work.", "info");
      }
      render();
      return;

    // sheets
    case "open-load":
      return loadNotesSheet();
    case "open-kyc":
      return kycSheet();
    case "open-alerts":
      return alertsSheet();
    case "open-role-sheet":
      return openSheet(roleSheetHtml());
    case "open-merchant-upgrade":
      return openSheet(merchantUpgradeSheetHtml());
    case "open-lab":
      S.screen = isMerchantRole() ? "mhome" : "home";
      render();
      return openLab();
    case "open-admin":
      window.open("/admin", "_blank", "noopener");
      return;

    // profile actions
    case "choose-role":
      return setRole(el.dataset.role);
    case "enable-merchant": {
      closeSheet();
      await setRole("both", true);
      const last = store.get("nadi.lastIntent");
      if (last) {
        S.accept.code = last.intent;
        S.accept.result = null;
        const match = S.terminals.find((t) => t.keyId === last.terminalKeyId);
        if (match) S.activeTerminalId = match.localId;
        S.screen = "accept";
        render();
      }
      toast("Merchant mode enabled · demo tills created", "success");
      return;
    }
    case "accept-consent":
      return acceptConsent();
    case "submit-kyc":
      return submitKyc();
    case "logout":
      api.clearToken();
      location.reload();
      return;
    case "reset-demo": {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith("nadi."));
      for (const k of keys) localStorage.removeItem(k);
      api.clearToken();
      location.reload();
      return;
    }

    // load
    case "load-preset": {
      const input = $("#load-amount");
      if (input) input.value = String(Number(el.dataset.amount) / 100);
      return;
    }
    case "confirm-load":
      return confirmLoad();

    // pay
    case "pick-merchant":
      return pickMerchant(el.dataset.id);
    case "key":
      if (S.pay.step === "amount") payKey(el.dataset.key);
      else {
        S.pay.rupees = Math.min(2000, S.pay.rupees * 10 + Number(el.dataset.key));
        render();
      }
      return;
    case "quick-amount":
      S.pay.rupees = Number(el.dataset.amount);
      render();
      return;
    case "pay-review":
      return payReview();
    case "pay-back":
      if (S.pay.step === "review") S.pay.step = "amount";
      else if (S.pay.step === "amount") S.pay.step = "merchant";
      render();
      return;
    case "pay-confirm":
      return confirmPay();
    case "pay-reset":
      S.pay = { step: "merchant", merchant: null, rupees: 0, notes: [], bundle: null, intent: null };
      S.screen = "home";
      render();
      return;
    case "copy-code":
      try {
        await navigator.clipboard.writeText(S.pay.intent ?? "");
        toast("Payment code copied", "success");
      } catch {
        toast("Select the code and copy manually", "info");
      }
      return;
    case "open-scanner":
      return openMerchantScanner();

    // merchant
    case "select-terminal":
      S.activeTerminalId = el.dataset.id;
      store.set(userKey("activeTerminal"), S.activeTerminalId);
      S.accept.result = null;
      render();
      return;
    case "paste-demo": {
      const last = store.get("nadi.lastIntent");
      if (last) {
        S.accept.code = last.intent;
        render();
      } else toast("No recent code — create a payment first", "info");
      return;
    }
    case "verify-intent":
      return verifyIntent();
    case "mesh-sync":
      return meshSync();
    case "settle-now":
      return settleNow();

    // lab
    case "lab-replay":
      return labReplay();
    case "lab-submit":
      return settleNow();
    default:
      return;
  }
});

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  // network toggle, alerts, avatar are outside the view delegation above.
});

// Header buttons
$("#net-toggle")?.addEventListener("click", () => {
  const mapped = { action: "toggle-net" };
  void mapped;
  S.online = !S.online;
  if (S.online) {
    toast("Back online — syncing", "success");
    refreshAll(true);
  } else {
    toast("Offline mode. Payments still work.", "info");
  }
  render();
});
$("#alerts-btn")?.addEventListener("click", () => alertsSheet());
$("#avatar-btn")?.addEventListener("click", () => {
  S.screen = "profile";
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
});

// Escape closes sheets
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeSheet();
});

start();
