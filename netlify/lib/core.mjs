// Shared helpers: storage, responses, admin sessions, customers.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getStore } from '@netlify/blobs';

/* ---------- storage ----------
   On Netlify this uses Netlify Blobs (built in, nothing to set up).
   Locally, set RKC_LOCAL_STORE to a folder and JSON files are used instead. */
function localStore(dir) {
  const file = (k) => path.join(dir, encodeURIComponent(k) + '.json');
  return {
    async get(k) { try { return JSON.parse(await fs.readFile(file(k), 'utf8')); } catch { return null; } },
    async set(k, v) { await fs.mkdir(dir, { recursive: true }); await fs.writeFile(file(k), JSON.stringify(v)); },
    async del(k) { await fs.rm(file(k), { force: true }); },
    async keys(prefix) {
      try { return (await fs.readdir(dir)).map((f) => decodeURIComponent(f.replace(/\.json$/, ''))).filter((k) => k.startsWith(prefix)); }
      catch { return []; }
    },
  };
}
// Netlify gives each request a fresh Blobs token, and a token expires. A function that stays warm
// would keep an old one ("Failed to decode token: Token expired"), so the store is opened again
// for every call: getStore only reads the current request's settings, no network.
function blobStore() {
  const s = () => getStore({ name: 'revantage', consistency: 'strong' });
  return {
    get: (k) => s().get(k, { type: 'json' }),
    set: (k, v) => s().setJSON(k, v),
    del: (k) => s().delete(k),
    async keys(prefix) { const { blobs } = await s().list({ prefix }); return blobs.map((b) => b.key); },
  };
}
let _local;
export function db() {
  if (process.env.RKC_LOCAL_STORE) return (_local ||= localStore(process.env.RKC_LOCAL_STORE));
  return blobStore();
}
// One writer at a time for something several jobs update (a customer's lead list, the lead pool).
// The second caller waits up to 6 seconds; a lock older than 20 seconds is ignored.
export async function withLock(key, fn) {
  const store = db();
  for (let i = 0; i < 12; i++) { const l = await store.get(key); if (!l || Date.now() - l.at > 20e3) break; await new Promise((r) => setTimeout(r, 500)); }
  await store.set(key, { at: Date.now() });
  try { return await fn(); } finally { await store.del(key); }
}
export async function getAll(prefix) {
  const store = db();
  const keys = await store.keys(prefix);
  const rows = await Promise.all(keys.map((k) => store.get(k)));
  return rows.filter(Boolean);
}

/* ---------- responses ---------- */
export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
export const redirect = (to) => new Response(null, { status: 303, headers: { location: to } });
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Small footer with the legal links, for pages without the full site footer.
export const LEGAL_FOOT = '<footer style="text-align:center;font-size:.85rem;color:#64748b;padding:20px 12px 28px"><a href="/" style="color:inherit">Revantage KC</a> · <a href="/privacy" style="color:inherit">Privacy Policy</a> · <a href="/terms" style="color:inherit">Terms of Service</a></footer>';
export function htmlPage(title, body, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} | Revantage KC</title><link rel="stylesheet" href="/app.css"></head><body><main id="main" class="section"><div class="mid panel">${body}</div></main>${LEGAL_FOOT}</body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}
export const id = () => Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
export const normEmail = (e) => String(e || '').trim().toLowerCase();
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254;

/* ---------- admin sessions ----------
   One password (ADMIN_PASSWORD). The cookie holds an expiry signed with
   SESSION_SECRET, so changing either value signs everyone out. */
const SESSION_HOURS = 12;
const key = () => `${process.env.SESSION_SECRET || ''}|${process.env.ADMIN_PASSWORD || ''}`;
const sign = (exp) => `${exp}.${crypto.createHmac('sha256', key()).update(String(exp)).digest('base64url')}`;
export function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function cookie(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}
export function isAdmin(req) {
  if (!process.env.ADMIN_PASSWORD) return false;
  const c = cookie(req, 'rkc_admin');
  if (!c) return false;
  const exp = Number(c.split('.')[0]);
  return exp > Date.now() && safeEqual(c, sign(exp));
}
export function sessionCookie(req) {
  const exp = Date.now() + SESSION_HOURS * 3600e3;
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `rkc_admin=${encodeURIComponent(sign(exp))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${secure}`;
}
export const clearCookie = 'rkc_admin=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0';

/* ---------- customers ----------
   One record per email address. Free searches, profiles and Stripe payments
   all update the same record. */
export const PLANS = { leads: { label: 'Leads only', every: 0 }, starter: { label: 'Starter', every: 7 }, professional: { label: 'Professional', every: 1 }, enterprise: { label: 'Enterprise', every: 1 } };
export const PROFILE_FIELDS = ['contact_name', 'business_name', 'phone', 'website', 'industry', 'size', 'services', 'city', 'state', 'service_area', 'travel_radius', 'service_states', 'nationwide', 'certifications', 'pref_min', 'pref_max', 'insurance_amount', 'bonding_capacity', 'experience', 'naics', 'notes', 'team'];

export async function upsertCustomer(email, patch) {
  email = normEmail(email);
  const store = db();
  const k = `cust:${email}`;
  const now = new Date().toISOString();
  const cur = (await store.get(k)) || { email, created: now, plan: null, status: 'lead', profile: {}, lastReportAt: null, history: [] };
  const next = { ...cur, ...patch, profile: { ...cur.profile, ...(patch.profile || {}) }, updated: now };
  if (patch.event) next.history = [...(cur.history || []), { at: now, text: patch.event }].slice(-50);
  delete next.event;
  await store.set(k, next);
  return next;
}

/* When is this customer's next report due? Starter weekly, others daily. */
export function dueInfo(c, now = Date.now()) {
  const plan = PLANS[c.plan];
  if (!plan || !plan.every || !['active', 'trialing', 'past_due'].includes(c.status)) return { due: false };
  if (!c.lastReportAt) return { due: true, reason: 'First report not sent yet' };
  const next = new Date(c.lastReportAt).getTime() + plan.every * 86400e3 - 3 * 3600e3; // 3h grace
  return next <= now ? { due: true, reason: plan.every === 1 ? 'Daily report due' : 'Weekly report due' } : { due: false, nextAt: new Date(next + 3 * 3600e3).toISOString() };
}

/* Referral code: short and stable for each customer, e.g. ?ref=3f9a1c2b */
export const refCode = (email) => crypto.createHash('sha256').update('ref|' + normEmail(email)).digest('hex').slice(0, 8);
export async function findByRef(code) {
  if (!/^[0-9a-f]{8}$/.test(code || '')) return null;
  return (await getAll('cust:')).find((c) => refCode(c.email) === code) || null;
}
