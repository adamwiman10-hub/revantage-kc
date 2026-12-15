// Outscraper "Emails & Contacts Scraper": business emails and phones from a
// company's own website domain. Paid per domain where it finds contacts.
//
// Used only:
//   - after the free methods (project records, the company website, Google) left
//     a phone or email missing, and only for a company whose website is known;
//   - when OUTSCRAPER_API_KEY is set in Netlify (never in this public repo and
//     never sent to the browser);
//   - after the owner confirmed in Admin that Outscraper's license lets us show
//     its results to paying customers (OUTSCRAPER_TERMS_OK);
//   - within the free domains each month, unless the owner also allowed paid
//     use in Admin (OUTSCRAPER_PAID_OK), and never past OUTSCRAPER_MONTHLY_LIMIT.
//
// Each domain is looked up at most once every 90 days (outscraper:{domain}), so
// the same company is never paid for twice. Usage and spending per month are in
// outscraper:usage:{YYYY-MM}.
//
// API (from Outscraper's official SDK): GET /emails-and-contacts?query=<domain>
// with header X-API-KEY. The answer is a request id; the result is read from
// GET /requests/{id} once its status is no longer "Pending".
import { db } from './core.mjs';

const env = (k) => process.env[k] || '';
const BASES = ['https://api.app.outscraper.com', 'https://api.outscraper.net'];
const DAY = 864e5;
export const KEEP_DAYS = 90;
const month = (d = new Date()) => d.toISOString().slice(0, 7);
const nowIso = () => new Date().toISOString();

export const oscKey = () => env('OUTSCRAPER_API_KEY');
export const oscTermsOk = () => /^(yes|true|on|1)$/i.test(env('OUTSCRAPER_TERMS_OK'));
export const oscPaidOk = () => /^(yes|true|on|1)$/i.test(env('OUTSCRAPER_PAID_OK'));
export const oscLimit = () => { const n = Number(env('OUTSCRAPER_MONTHLY_LIMIT')); return Number.isFinite(n) && env('OUTSCRAPER_MONTHLY_LIMIT') !== '' ? n : 20; };
export const oscFree = () => { const n = Number(env('OUTSCRAPER_FREE_DOMAINS')); return Number.isFinite(n) && env('OUTSCRAPER_FREE_DOMAINS') !== '' ? n : 500; };
export const oscCost = () => Number(env('OUTSCRAPER_COST_PER_DOMAIN')) || 0.003;

export const domainOf = (site) => {
  try { const h = new URL(/^https?:\/\//i.test(site) ? site : `https://${site}`).hostname.toLowerCase().replace(/^www\./, ''); return /\./.test(h) ? h : ''; } catch { return ''; }
};
// Free email and site-builder domains say nothing about one company.
const SHARED = /(^|\.)(gmail|yahoo|hotmail|outlook|aol|icloud|facebook|instagram|linkedin|yelp|google|godaddysites|wixsite|squarespace|weebly|houzz|angi|homeadvisor|bbb|nextdoor|thumbtack|buildzoom|mapquest|yellowpages)\.[a-z.]+$/i;

export async function oscUsage(m = month()) {
  return (await db().get(`outscraper:usage:${m}`)) || { month: m, requests: 0, domains: 0, found: 0, spent: 0, cached: 0, blocked: 0, errors: 0, lastError: '' };
}
// What one more domain would cost this month, after the free domains.
export const nextCost = (u) => (u.found >= oscFree() ? oscCost() : 0);

// Can a lookup run now? Returns { ok, why }.
export function oscGate(u) {
  if (!oscKey()) return { ok: false, why: 'OUTSCRAPER_API_KEY is not set in Netlify' };
  if (!oscTermsOk()) return { ok: false, why: 'waiting for you to confirm the Outscraper license in Admin' };
  const cost = nextCost(u);
  if (cost > 0 && !oscPaidOk()) return { ok: false, why: `the ${oscFree()} free domains this month are used; paid use is not switched on in Admin` };
  if (u.spent + cost > oscLimit()) return { ok: false, why: `the $${oscLimit()} monthly Outscraper limit is reached` };
  return { ok: true, why: '' };
}

const pickList = (o, re) => {
  const out = [];
  for (const [k, v] of Object.entries(o || {})) {
    if (!re.test(k) || v == null) continue;
    if (Array.isArray(v)) for (const x of v) out.push(typeof x === 'object' ? x : { value: x });
    else if (typeof v === 'object') out.push(v);
    else out.push({ value: v });
  }
  return out;
};
// Turns one Outscraper record into { emails:[{email, person, title, source}], phones:[{phone, source}] }.
// Field names differ between Outscraper's products, so every known shape is read.
export function parseOsc(rec, { normPhone, validBizEmail }) {
  const emails = []; const phones = [];
  const srcOf = (x) => x?.sources?.[0]?.ref || x?.source || '';
  for (const x of pickList(rec, /^emails?(_\d+)?$/i)) {
    const v = String(x.value || x.email || '').trim().toLowerCase();
    if (validBizEmail(v)) emails.push({ email: v, person: x.full_name || x.name || '', title: x.title || x.position || '', source: srcOf(x) });
  }
  for (const x of pickList(rec, /^phones?(_\d+)?$/i)) {
    const p = normPhone(String(x.value || x.phone || ''))?.pretty;
    if (p) phones.push({ phone: p, source: srcOf(x) });
  }
  for (const c of [...(rec.contacts || []), ...(rec.people || [])]) {
    const e = String(c.email || c.value || '').trim().toLowerCase();
    if (validBizEmail(e)) emails.push({ email: e, person: c.full_name || c.name || [c.first_name, c.last_name].filter(Boolean).join(' '), title: c.title || c.position || c.level || '', source: srcOf(c) });
    const p = normPhone(String(c.phone || ''))?.pretty;
    if (p) phones.push({ phone: p, source: srcOf(c) });
  }
  const seenE = new Set(); const seenP = new Set();
  return { emails: emails.filter((e) => !seenE.has(e.email) && seenE.add(e.email)), phones: phones.filter((p) => !seenP.has(p.phone) && seenP.add(p.phone)) };
}

async function call(path, fetchFn, key) {
  let last;
  for (const base of BASES) {
    try {
      const r = await fetchFn(base + path, { headers: { 'X-API-KEY': key, accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      const body = await r.json().catch(() => ({}));
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error(`Outscraper refused the key (${r.status})`), { fatal: true });
      if (r.status === 402) throw Object.assign(new Error('Outscraper says the account needs credit (402)'), { fatal: true });
      if (!r.ok) throw new Error(`Outscraper answered ${r.status}`);
      if (body.error) throw new Error(`Outscraper: ${body.errorMessage || 'error'}`);
      return body;
    } catch (e) { last = e; if (e.fatal) throw e; }
  }
  throw last || new Error('Outscraper could not be reached');
}

// Looks up one company domain. Returns { emails, phones, cached, pending, skipped, why }.
// waitMs: how long to wait for Outscraper to finish; an unfinished request is
// saved and picked up next time (no second charge).
export async function oscLookup(site, { fetchFn = fetch, waitMs = 60000, pollMs = 5000, normPhone, validBizEmail, now = Date.now() } = {}) {
  const domain = domainOf(site);
  if (!domain || SHARED.test(domain)) return { skipped: true, why: 'no company website domain' };
  const store = db();
  const cacheKey = `outscraper:${domain}`;
  const cached = await store.get(cacheKey);
  if (cached?.status === 'done' && now - new Date(cached.at).getTime() < KEEP_DAYS * DAY) {
    const u = await oscUsage(); u.cached++; await store.set(`outscraper:usage:${u.month}`, u);
    return { ...cached.result, cached: true };
  }
  const u = await oscUsage();
  let id = cached?.status === 'pending' && now - new Date(cached.at).getTime() < 2 * 3600e3 ? cached.id : '';
  if (!id) {
    const gate = oscGate(u);
    if (!gate.ok) { u.blocked++; await store.set(`outscraper:usage:${u.month}`, u); return { skipped: true, why: gate.why }; }
    try {
      const body = await call(`/emails-and-contacts?query=${encodeURIComponent(domain)}`, fetchFn, oscKey());
      u.requests++; u.domains++;
      if (Array.isArray(body.data)) return finish(body.data, domain, u, store, { normPhone, validBizEmail });
      id = body.id;
      if (!id) throw new Error('Outscraper sent no request id');
      await store.set(cacheKey, { domain, status: 'pending', id, at: nowIso() });
      await store.set(`outscraper:usage:${u.month}`, u);
    } catch (e) { u.errors++; u.lastError = String(e.message || e).slice(0, 200); await store.set(`outscraper:usage:${u.month}`, u); throw e; }
  }
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, pollMs));
    const res = await call(`/requests/${encodeURIComponent(id)}`, fetchFn, oscKey()).catch(() => null);
    if (res && res.status && res.status !== 'Pending') return finish(res.data || [], domain, await oscUsage(), store, { normPhone, validBizEmail });
  }
  return { pending: true, emails: [], phones: [] };
}

async function finish(data, domain, u, store, helpers) {
  const recs = (Array.isArray(data) ? data.flat(2) : []).filter((x) => x && typeof x === 'object');
  const result = { emails: [], phones: [] };
  for (const r of recs) { const p = parseOsc(r, helpers); result.emails.push(...p.emails); result.phones.push(...p.phones); }
  result.emails = result.emails.filter((e, i, a) => a.findIndex((x) => x.email === e.email) === i).slice(0, 10);
  result.phones = result.phones.filter((e, i, a) => a.findIndex((x) => x.phone === e.phone) === i).slice(0, 5);
  if (result.emails.length || result.phones.length) { u.spent = Math.round((u.spent + nextCost(u)) * 1000) / 1000; u.found++; }
  await store.set(`outscraper:usage:${u.month}`, u);
  await store.set(`outscraper:${domain}`, { domain, status: 'done', at: nowIso(), result });
  return result;
}
