// Leads go straight into each paying customer's /portal "Your leads" list,
// with no manual step:
//   - Right after checkout (the Stripe webhook, or their first dashboard visit
//     if that comes first): a first batch that fits their trade and city, or
//     the best Kansas City area leads if we don't know their trade yet.
//     Homeowner quote requests from the last 7 days that went to fewer than 3
//     contractors are added too (the homeowner agreed to up to 3).
//   - Each time the daily public-records pull finds new leads: the ones that
//     fit each paying customer. Each customer remembers which pull they are up
//     to (poolAt), so if a run is cut short the next run, or simply opening the
//     dashboard, catches them up.
//   - If they fill in or change their trade or city later: another first batch.
// Every plan gets them. A monthly cap per plan can be set in Admin > Settings
// (0 = no cap). Homeowner quote requests are never counted or held back.
//
// Saved per customer per month (assigned:{email}:{YYYY-MM}) with an index of
// what they already have (assignidx:{email}). Status and amount are kept in
// leadstate:{email}:{lead id}, shared with "Who to call".
import crypto from 'node:crypto';
import { db, getAll, normEmail, withLock, PLANS } from './core.mjs';
import { leadsFor, tradesFor } from './emails.mjs';
import { rankLeads, inMetro, leadCity, areaCities } from './match.mjs';
import { attachContacts, loadContacts, leadPublishable } from './enrich.mjs';
import { contactRank } from './reach.mjs';
import { applySettings } from './settings.mjs';
import { byLikelyWin } from './leadorder.mjs';

export const MIN_SCORE = 55; // the same bar as the lead alert emails
export const PER_RUN = 20; // most new leads added to one customer by one daily pull
const BACKFILL_DAYS = 7;
const BACKFILL_MAX = 3;
const PLAN_ORDER = { enterprise: 0, professional: 1, starter: 2, leads: 3 }; // Enterprise gets first pick

export const paying = (c) => !!PLANS[c?.plan] && ['active', 'trialing', 'past_due'].includes(c?.status);
export const ym = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }).slice(0, 7);
export const tradeKnown = (p = {}) => !!p.industry && p.industry !== 'other' && tradesFor(p).size > 0;
const num = (v) => (v === undefined || v === null || String(v).trim() === '' ? NaN : Number(v));
export const firstBatch = () => { const n = num(process.env.AUTO_FIRST_BATCH); return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 100) : 15; };
export const capFor = (plan) => { const n = num(process.env[`AUTO_LEADS_CAP_${String(plan || '').toUpperCase()}`]); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
// "p" + month + hash: tells the status route which month's list it is in.
export const assignedId = (leadId, t = Date.now()) => `p${ym(t).replace('-', '')}${crypto.createHash('sha1').update(String(leadId)).digest('hex').slice(0, 16)}`;
export const ASSIGNED_ID = /^p(\d{4})(\d{2})[0-9a-f]{16}$/;
const seedKey = (p = {}) => `${tradeKnown(p) ? p.industry : 'general'}|${String(p.city || '').trim().toLowerCase()}`;

/* The best leads for one customer that they don't have yet. */
export function pickLeads(profile = {}, items = [], have = new Set(), n = 15, now = Date.now()) {
  if (n <= 0) return [];
  const fresh = items.filter((l) => l?.id && !have.has(l.id) && leadPublishable(l));
  if (tradeKnown(profile)) {
    // Fits their trade (and city, see scoreLead); leads with someone to call first.
    return rankLeads(profile, leadsFor(profile, fresh), now).filter((r) => r.score >= MIN_SCORE)
      .sort((a, b) => (contactRank(b.lead) > 0) - (contactRank(a.lead) > 0) || byLikelyWin(a, b))
      .slice(0, n).map((r) => r.lead);
  }
  // No trade yet: Kansas City area leads that are easiest to act on, their cities first, newest first.
  const home = String(profile.city || '').trim().toLowerCase();
  const areas = areaCities(profile);
  return fresh.filter((l) => { const c = leadCity(l.address); return !c || inMetro(c); })
    .map((l) => { const c = leadCity(l.address).toLowerCase(); return { l, here: c && (c === home || areas.has(c)) ? 1 : 0 }; })
    .sort((a, b) => contactRank(b.l) - contactRank(a.l) || b.here - a.here || String(b.l.date || '').localeCompare(String(a.l.date || '')))
    .slice(0, n).map((x) => x.l);
}

// What we keep of a lead, so it stays in their list after it leaves the public pool (21 days).
const snap = (l) => ({
  title: String(l.title || '').slice(0, 200), type: l.type || '', address: l.address || '', date: l.date || '', source: l.source || '',
  url: l.url || '', trades: (l.trades || []).slice(0, 4),
  contact: l.contact ? { name: l.contact.name || '', company: l.contact.company || '', phone: l.contact.phone || '', email: l.contact.email || '' } : null,
});

// When the pool last changed: the daily pull, or an uploaded list (ingest.mjs).
export const poolStamp = (p) => (p ? [p.fetchedAt || '', p.changedAt || ''].sort().pop() : '');
export async function poolLeads() {
  const p = (await db().get('leads:public')) || {};
  return { items: attachContacts(p.items || [], await loadContacts()), fetchedAt: poolStamp(p) };
}
const getIdx = async (email) => (await db().get(`assignidx:${email}`)) || { ids: [], months: {} };

// Two things can assign at once (the webhook and the first dashboard visit): the second waits.
const lockFor = (email, fn) => withLock(`assignlock:${email}`, fn);

/* Adds leads to one customer's list (inside the lock). Skips ones they have; stops at their plan's cap. */
async function addLeads(c, leads, { why = 'new', ignoreCap = false, now = Date.now() } = {}) {
  const store = db();
  const idx = await getIdx(c.email);
  const have = new Set(idx.ids);
  const m = ym(now);
  const cap = ignoreCap ? 0 : capFor(c.plan);
  const room = cap ? Math.max(0, cap - (idx.months[m] || 0)) : Infinity;
  const seen = new Set();
  const add = leads.filter((l) => l?.id && !have.has(l.id) && !seen.has(l.id) && seen.add(l.id)).slice(0, room);
  if (!add.length) return { added: 0, capped: !!cap && room === 0, idx };
  const at = new Date(now).toISOString();
  const bk = `assigned:${c.email}:${m}`;
  const bucket = (await store.get(bk)) || { month: m, items: [] };
  bucket.items.push(...add.map((l) => ({ id: assignedId(l.id, now), leadId: l.id, at, why, lead: snap(l) })));
  await store.set(bk, bucket);
  idx.ids = [...idx.ids, ...add.map((l) => l.id)].slice(-5000);
  idx.months = { ...idx.months, [m]: (idx.months[m] || 0) + add.length };
  idx.updated = at;
  await store.set(`assignidx:${c.email}`, idx);
  return { added: add.length, capped: !!cap && add.length === room, idx };
}

/* Admin picked these leads by hand: add them too (no cap). */
export async function assignByHand(c, leads) {
  return lockFor(c.email, () => addLeads(c, leads, { why: 'admin', ignoreCap: true }));
}

/* Keeps one paying customer's list up to date. Safe to call on every dashboard load:
   - first time (or their trade or city changed): a first batch from the whole pool
   - after that: leads that came into the pool since they were last brought up to date
   pool = { items (contacts attached), fetchedAt }; loaded here if not given. */
export async function syncCustomer(email, { pool, now = Date.now(), fetchFn, perRun = PER_RUN } = {}) {
  await applySettings();
  const store = db();
  const c = await store.get(`cust:${normEmail(email)}`);
  if (!paying(c)) return { skipped: 'not paying', added: 0 };
  const key = seedKey(c.profile);
  const at = pool?.fetchedAt ?? poolStamp(await store.get('leads:public'));
  const quick = await getIdx(c.email);
  if (quick.seed?.key === key && (quick.poolAt || '') >= at) return { skipped: 'up to date', added: 0 };
  return lockFor(c.email, async () => {
    const before = await getIdx(c.email);
    const p = pool || await poolLeads();
    const first = before.seed?.key !== key;
    if (!first && (before.poolAt || '') >= p.fetchedAt) return { skipped: 'up to date', added: 0 };
    const have = new Set(before.ids);
    const r = first
      ? await addLeads(c, pickLeads(c.profile, p.items, have, firstBatch(), now), { why: 'first', now })
      : await addLeads(c, pickLeads(c.profile, p.items.filter((l) => (l.seen || '') > (before.poolAt || '')), have, perRun, now), { why: 'new', now });
    // Homeowner requests only with the very first batch.
    const quotes = first && !before.seed ? await backfillQuotes(c, { now, fetchFn }).catch(() => []) : [];
    const idx = await getIdx(c.email);
    if (first) idx.seed = { key, at: new Date(now).toISOString(), added: r.added, quotes: quotes.length };
    idx.poolAt = p.fetchedAt || idx.poolAt || '';
    await store.set(`assignidx:${c.email}`, idx);
    return { added: r.added, quotes: quotes.length, capped: r.capped, first };
  });
}
export const seedCustomer = syncCustomer;

/* Recent homeowner requests that still have room (sent to fewer than 3) and fit this customer. */
async function backfillQuotes(c, { now = Date.now(), fetchFn } = {}) {
  const { pickCustomers, deliverQuote, markSent, MAX_SEND } = await import('./quotes.mjs');
  const { TRADES } = await import('../functions/submit.mjs');
  const since = now - BACKFILL_DAYS * 864e5;
  const subs = (await getAll('sub:'))
    .filter((s) => s.kind === 'quote-request' && s.status !== 'unverified' && s.consent && new Date(s.created).getTime() >= since
      && (s.sentTo || []).length < MAX_SEND && !(s.sentTo || []).some((x) => x.email === c.email))
    .sort((a, b) => String(b.created).localeCompare(String(a.created)));
  const out = [];
  for (const s of subs) {
    if (out.length >= BACKFILL_MAX) break;
    if (!pickCustomers([c], s).length || await db().get(`quotelead:${c.email}:${s.id}`)) continue;
    const r = await deliverQuote(c, s, { tradeLabel: TRADES[s.fields?.trade] || '', fetchFn });
    await db().set(`sub:${s.id}`, { ...s, sentTo: [...(s.sentTo || []), r] });
    await markSent(s.id, [r], 'Sent automatically to a new customer');
    out.push(r);
  }
  return out;
}

/* After the daily public-records pull: every paying customer is brought up to date
   (new leads that fit them; a first batch for anyone who never had one). */
export async function assignNewLeads({ items = [], fetchedAt = '' } = {}, { now = Date.now(), perRun } = {}) {
  await applySettings();
  const custs = (await getAll('cust:')).filter(paying).sort((a, b) => (PLAN_ORDER[a.plan] ?? 9) - (PLAN_ORDER[b.plan] ?? 9));
  if (!custs.length) return { customers: 0, added: 0, rows: [] };
  const pool = { items: attachContacts(items, await loadContacts()), fetchedAt };
  const rows = [];
  for (let i = 0; i < custs.length; i += 4) { // a few at a time, Enterprise first
    rows.push(...await Promise.all(custs.slice(i, i + 4).map(async (c) => {
      try { const r = await syncCustomer(c.email, { pool, now, perRun }); return { email: c.email, added: r.added || 0, quotes: r.quotes || 0, first: !!r.first, capped: !!r.capped }; }
      catch (e) { return { email: c.email, added: 0, error: String(e.message || e).slice(0, 200) }; }
    })));
  }
  return { customers: rows.filter((r) => r.added).length, added: rows.reduce((n, r) => n + r.added, 0), rows: rows.filter((r) => r.added || r.quotes || r.error) };
}

/* Their assigned leads, newest month first (up to 12 months). */
export async function assignedFor(email) {
  const idx = await getIdx(email);
  const months = Object.keys(idx.months || {}).sort().reverse().slice(0, 12);
  const buckets = await Promise.all(months.map((m) => db().get(`assigned:${email}:${m}`)));
  return { idx, items: buckets.filter(Boolean).flatMap((b) => b.items || []) };
}
