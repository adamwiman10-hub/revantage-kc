// Browser stand-in for netlify/lib/core.mjs, used only by the clickable demo.
// Data lives in localStorage (or memory if the browser blocks it).
const mem = new Map();
const ls = (() => { try { const k = '__t'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return localStorage; } catch { return null; } })();
const raw = {
  get: (k) => (ls ? ls.getItem(k) : mem.get(k) ?? null),
  set: (k, v) => (ls ? ls.setItem(k, v) : mem.set(k, v)),
  del: (k) => (ls ? ls.removeItem(k) : mem.delete(k)),
  keys: () => (ls ? Object.keys(ls) : [...mem.keys()]),
};
const P = 'rkc-demo:';
export function db() {
  return {
    async get(k) { const v = raw.get(P + k); return v ? JSON.parse(v) : null; },
    async set(k, v) { raw.set(P + k, JSON.stringify(v)); },
    async del(k) { raw.del(P + k); },
    async keys(prefix) { return raw.keys().filter((k) => k.startsWith(P + prefix)).map((k) => k.slice(P.length)); },
  };
}
export const resetDemo = () => { for (const k of raw.keys()) if (k.startsWith(P)) raw.del(k); };
export async function getAll(prefix) { const s = db(); return (await Promise.all((await s.keys(prefix)).map((k) => s.get(k)))).filter(Boolean); }
export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });
export const redirect = (to) => new Response(null, { status: 200, headers: { 'x-redirect': to } });
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function htmlPage(title, body, status = 200) { return new Response(body, { status, headers: { 'content-type': 'text/html', 'x-page': '1' } }); }
export const id = () => Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 10);
export const normEmail = (e) => String(e || '').trim().toLowerCase();
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254;
export const safeEqual = (a, b) => String(a) === String(b);
const ss = (() => { try { sessionStorage.setItem('__t', '1'); return sessionStorage; } catch { return null; } })();
let signedIn = false;
export const isAdmin = () => (ss ? ss.getItem('rkc-demo-admin') === '1' : signedIn);
export const sessionCookie = () => { signedIn = true; ss?.setItem('rkc-demo-admin', '1'); return 'demo'; };
export const clearCookie = 'demo-clear';
export const signOut = () => { signedIn = false; ss?.removeItem('rkc-demo-admin'); };
export const PLANS = { starter: { label: 'Starter', every: 7 }, professional: { label: 'Professional', every: 1 }, enterprise: { label: 'Enterprise', every: 1 } };
export const PROFILE_FIELDS = ['contact_name', 'business_name', 'phone', 'website', 'industry', 'size', 'services', 'city', 'state', 'travel_radius', 'service_states', 'nationwide', 'certifications', 'pref_min', 'pref_max', 'insurance_amount', 'bonding_capacity', 'experience', 'naics', 'notes', 'team'];
export async function upsertCustomer(email, patch) {
  email = normEmail(email);
  const store = db(); const k = `cust:${email}`; const now = new Date().toISOString();
  const cur = (await store.get(k)) || { email, created: now, plan: null, status: 'lead', profile: {}, lastReportAt: null, history: [] };
  const next = { ...cur, ...patch, profile: { ...cur.profile, ...(patch.profile || {}) }, updated: now };
  if (patch.event) next.history = [...(cur.history || []), { at: now, text: patch.event }].slice(-50);
  delete next.event;
  await store.set(k, next); return next;
}
export function dueInfo(c, now = Date.now()) {
  const plan = PLANS[c.plan];
  if (!plan || !['active', 'trialing', 'past_due'].includes(c.status)) return { due: false };
  if (!c.lastReportAt) return { due: true, reason: 'First report not sent yet' };
  const next = new Date(c.lastReportAt).getTime() + plan.every * 86400e3 - 3 * 3600e3;
  return next <= now ? { due: true, reason: plan.every === 1 ? 'Daily report due' : 'Weekly report due' } : { due: false, nextAt: new Date(next + 3 * 3600e3).toISOString() };
}
