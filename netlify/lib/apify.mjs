// Any-search import of Kansas City businesses with Apify's Google Maps Scraper
// (actor compass/crawler-google-places), using APIFY_API_TOKEN from Netlify.
//
// A run takes a minute or more, longer than a web request may wait, so:
//   startRun()  starts the actor and saves apify:run:{id}
//   checkRun()  asks Apify how it is going; once it has finished, imports the
//               businesses (open, in the KC metro, with a phone, not already in the
//               database) as Local Prospect leads through bulkpull.addBusinesses.
// Admin polls checkRun while the page is open. Runs nobody waited for are
// imported the next time Admin opens the page, or by the morning job.
//
// Spending: Apify charges per place found. Every run carries maxTotalChargeUsd, so
// Apify itself stops charging at what is left of APIFY_MONTHLY_LIMIT (default $5,
// Apify's free monthly credit). Spend is tracked in apify:usage:{month}.
import { db, getAll } from './core.mjs';
import { normPhone, month } from './enrich.mjs';
import { addBusinesses, areaFor, inMetro, LEAD_TYPES } from './bulkpull.mjs';

const env = (k) => process.env[k] || '';
const API = 'https://api.apify.com/v2';
export const ACTOR = 'compass~crawler-google-places';
export const apifyKey = () => env('APIFY_API_TOKEN');
export const apifyLimit = () => { const v = env('APIFY_MONTHLY_LIMIT'); return v === '' ? 5 : Math.max(0, Number(v) || 0); };
export const apifyPer1000 = () => Number(env('APIFY_COST_PER_1000')) || 4;
export const MAX_PER_RUN = 500;
export const estimate = (n) => Math.round(((n / 1000) * apifyPer1000() + 0.01) * 100) / 100; // places plus the run start
const DONE = new Set(['SUCCEEDED', 'FAILED', 'TIMED-OUT', 'ABORTED']);

const auth = () => ({ authorization: `Bearer ${apifyKey()}` });
async function call(path, { method = 'GET', body, fetchFn = fetch } = {}) {
  const r = await fetchFn(`${API}${path}`, { method, signal: AbortSignal.timeout(15000),
    headers: { ...auth(), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const b = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`Apify ${r.status}${r.status === 401 ? ' (the APIFY_API_TOKEN is not right)' : ''}: ${b?.error?.message || 'no message'}`);
  return b;
}

/* ---------- spending ---------- */
const usageKey = (m = month()) => `apify:usage:${m}`;
export async function apifyUsage(m = month()) {
  const u = (await db().get(usageKey(m))) || {};
  const pending = (await getAll('apify:run:')).filter((r) => !r.imported && (r.month || m) === m).reduce((n, r) => n + (r.cap || 0), 0);
  const limit = apifyLimit(); const spent = Math.round((u.spent || 0) * 100) / 100;
  return { month: m, runs: u.runs || 0, places: u.places || 0, added: u.added || 0, spent, pending: Math.round(pending * 100) / 100,
    limit, left: Math.max(0, Math.round((limit - spent - pending) * 100) / 100), per1000: apifyPer1000() };
}
async function addUsage(m, { runs = 0, places = 0, added = 0, spent = 0 }) {
  const store = db(); const u = (await store.get(usageKey(m))) || {};
  Object.assign(u, { runs: (u.runs || 0) + runs, places: (u.places || 0) + places, added: (u.added || 0) + added, spent: (u.spent || 0) + spent });
  await store.set(usageKey(m), u);
}

/* ---------- start a run ----------
   query: what to search for ("roofing supply", "property management"). area: an AREAS id or zip-NNNNN.
   max: most places (20-500). cat: lead type for customers (a LEAD_TYPES key). */
export async function startRun({ query, area, max = 100, cat = 'other', fetchFn = fetch, now = Date.now() } = {}) {
  if (!apifyKey()) throw new Error('Add APIFY_API_TOKEN in Netlify first (Site configuration, Environment variables), then deploy.');
  const q = String(query || '').replace(/\s+/g, ' ').trim();
  if (q.length < 2 || q.length > 80) throw new Error('Type what to search for, like "property management" or "auto body shop".');
  const a = areaFor(area);
  if (!a) throw new Error('Pick a Kansas City metro city, or type a KC metro ZIP code.');
  if (!LEAD_TYPES[cat]) throw new Error('Pick a lead type.');
  const n = Math.max(20, Math.min(MAX_PER_RUN, Math.round(Number(max) || 100)));
  const u = await apifyUsage();
  const est = estimate(n);
  if (u.left <= 0) throw new Error(`This month's Apify limit of $${u.limit.toFixed(2)} is used up. Raise APIFY_MONTHLY_LIMIT in Settings, or wait for next month.`);
  // Apify stops charging at the cap, so a run can never spend more than what is left this month.
  const cap = Math.min(u.left, Math.max(est, 0.05));
  const input = { searchStringsArray: [q], locationQuery: `${a.zip ? a.zip : a.q}, USA`, maxCrawledPlacesPerSearch: n, language: 'en', skipClosedPlaces: true };
  const res = await call(`/acts/${ACTOR}/runs?maxItems=${n}&maxTotalChargeUsd=${cap.toFixed(2)}&timeout=900`, { method: 'POST', body: input, fetchFn });
  const run = res?.data || {};
  if (!run.id) throw new Error('Apify did not start the run. Try again in a minute.');
  const m = month();
  const rec = { id: run.id, datasetId: run.defaultDatasetId || '', status: run.status || 'READY', query: q, area: a.id, areaLabel: a.label,
    max: n, cat, cap, estimate: est, month: m, startedAt: new Date(now).toISOString(), imported: false };
  await db().set(`apify:run:${run.id}`, rec);
  await addUsage(m, { runs: 1 });
  return rec;
}

/* ---------- turn one Apify place into a business row ---------- */
export function rowOf(it) {
  if (!it || it.permanentlyClosed || it.temporarilyClosed) return { skip: 'closed' };
  // The listed address ("123 Main St, Lee's Summit, MO 64063"), or one built from its parts.
  let addr = String(it.address || '').replace(/,\s*(USA|United States)$/, '').trim();
  if (!/\b(MO|KS)\s+\d{5}\b/.test(addr)) {
    const st = /^missouri$/i.test(it.state || '') ? 'MO' : /^kansas$/i.test(it.state || '') ? 'KS' : String(it.state || '').toUpperCase();
    addr = [it.street, it.city, [st, it.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ') || addr;
  }
  if (!inMetro(addr)) return { skip: 'outside' };
  const phone = normPhone(it.phone)?.pretty || normPhone(it.phoneUnformatted)?.pretty || '';
  const name = String(it.title || it.name || '').trim();
  if (!phone || !name) return { skip: 'noPhone' };
  const placeId = String(it.placeId || (it.cid ? `cid:${it.cid}` : ''));
  if (!placeId) return { skip: 'noPhone' };
  return { row: { placeId, name, phone, address: addr, website: it.website || '', types: it.categories || (it.categoryName ? [it.categoryName] : []), typeName: it.categoryName || '' } };
}

/* ---------- check a run, and import it once it has finished ---------- */
export async function checkRun(id, { fetchFn = fetch, now = Date.now(), known = null } = {}) {
  const store = db();
  const rec = await store.get(`apify:run:${String(id || '').slice(0, 60)}`);
  if (!rec) throw new Error('That Apify run was not found.');
  if (rec.imported) return rec;
  const run = (await call(`/actor-runs/${encodeURIComponent(rec.id)}`, { fetchFn }))?.data || {};
  rec.status = run.status || rec.status; rec.datasetId ||= run.defaultDatasetId || '';
  rec.checkedAt = new Date(now).toISOString();
  if (!DONE.has(rec.status)) { await store.set(`apify:run:${rec.id}`, rec); return rec; }
  // Finished (or stopped): import whatever it found. A failed run can still have places in its dataset.
  const items = rec.datasetId ? await call(`/datasets/${encodeURIComponent(rec.datasetId)}/items?clean=true&format=json&limit=${rec.max}`, { fetchFn }) : [];
  const res = { found: 0, closed: 0, outside: 0, noPhone: 0 };
  const rows = [];
  for (const it of Array.isArray(items) ? items : []) {
    res.found++;
    const r = rowOf(it);
    if (r.skip) res[r.skip]++; else rows.push(r.row);
  }
  const saved = await addBusinesses(rows, { cat: rec.cat, searchLabel: rec.areaLabel, query: `${rec.query} in ${rec.areaLabel}`, src: 'apify', known, now });
  // What Apify reports, or our estimate if that is higher (never more than the run's cap).
  const spent = Math.min(rec.cap, Math.max(Number(run.usageTotalUsd) || 0, res.found ? estimate(res.found) : 0));
  Object.assign(rec, res, { added: saved.added.length, dupes: saved.dupes, spent: Math.round(spent * 1000) / 1000, imported: true, importedAt: new Date(now).toISOString() });
  await store.set(`apify:run:${rec.id}`, rec);
  await addUsage(rec.month || month(), { places: res.found, added: saved.added.length, spent });
  rec.businesses = saved.added; // shown once in Admin, not saved
  return rec;
}

// Runs started but never imported (Admin was closed): import the finished ones now.
export async function importPending({ fetchFn = fetch, log = () => {} } = {}) {
  if (!apifyKey()) return [];
  const out = [];
  for (const r of (await getAll('apify:run:')).filter((x) => !x.imported)) {
    try { const c = await checkRun(r.id, { fetchFn }); if (c.imported) { out.push(c); log(`Apify "${c.query}" in ${c.areaLabel}: ${c.added} new`); } }
    catch (e) { log(`Apify run ${r.id}: ${e.message || e}`); }
  }
  return out;
}
export async function recentRuns(n = 10) {
  return (await getAll('apify:run:')).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).slice(0, n);
}
