// Contact enrichment: finds a business phone and email for every private lead
// that names a company (builder, developer, contractor on the permit).
//
// Order tried for each company, stopping early only when both a phone and an
// email are found:
//   1. the project documents themselves (the lead's own record)
//   2. the company's official website, when we already know it
//   3. Google Places (New): finds the business listing, its phone and website
//   4. the company's official website and its contact / team pages
//   5. Outscraper Emails & Contacts for the company's website domain, when its
//      key is set and the owner switched it on in Admin (outscraper.mjs)
//   6. licensed contact APIs that are switched on (Hunter, or any provider
//      added through CONTACT_API_n_* environment variables)
//   7. the admin research queue (a person checks it by hand)
//
// Which company to contact for a lead comes from the lead itself (builder on
// the permit) or from contact research (research.mjs: permit contacts, planning
// agendas, business licenses at the address).
//
// Leads with no company name (street address only):
//   1. Google Places Text Search for the exact address. If Google lists an
//      operating business with a phone at that same address, it is shown.
//   2. Otherwise the property owner, from the owner lookup in skiptrace.mjs
//      (BatchData), when SKIPTRACE_API_KEY is set. Do Not Call and litigator
//      numbers are hidden; contractors are told to call only, never text.
//
// Rules: nothing is
// ever made up: every phone and email saved here was read from a document, a
// company website, a business listing, a licensed API or typed in by the admin.
//
// Storage (Netlify Blobs):
//   contact:{companyKey}   what we know about one company, reused for all its projects
//   leadcontact:{leadId}   a contact the admin added by hand for one lead
//   enrich:stats:{YYYY-MM} calls, hits, misses, errors and estimated cost per provider
//   enrich:cfg             providers the admin switched off
import { db, getAll } from './core.mjs';
import { companyOf, cityOf, stateOf } from './reach.mjs';
import { applySettings } from './settings.mjs';
import { oscLookup, oscKey, oscTermsOk, oscCost, oscFree, oscLimit } from './outscraper.mjs';

const UA = 'RevantageKC/1.0 (business contact finder; +https://revantagekc.netlify.app)';
const env = (k) => process.env[k] || '';
export const month = (d = new Date()) => d.toISOString().slice(0, 7);
const nowIso = () => new Date().toISOString();

/* ---------- small helpers ---------- */
export function normPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d.length !== 10 || /^[01]/.test(d) || /^(\d)\1{9}$/.test(d) || /^\d{3}555/.test(d)) return null;
  return { pretty: `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`, e164: `+1${d}`, digits: d };
}
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g;
const BAD_EMAIL = /(noreply|no-reply|donotreply|example\.|sentry|wixpress|godaddy|domain\.com|yourdomain|email\.com|privacy@|abuse@|webmaster@|postmaster@|\.(png|jpe?g|gif|webp|svg)$)/i;
export const validBizEmail = (e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,24}$/i.test(e || '') && !BAD_EMAIL.test(e) && e.length <= 120;
const STOP = ['inc', 'llc', 'the', 'and', 'company', 'co', 'corp', 'corporation', 'group', 'ltd', 'llp', 'pllc', 'of'];
const words = (s) => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.includes(w));
export const companyKey = (name) => words(name).join('-').slice(0, 120);
// A listing or website must share the company's main name word before we trust it.
export const sameBusiness = (want, got) => { const g = new Set(words(got)); const w = words(want).filter((x) => x.length > 2); return w.length > 0 && g.has(w[0]); };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
const baseDomain = (h) => h.split('.').slice(-2).join('.');

/* ---------- providers ---------- */
// cost = estimated dollars per call after any free monthly allowance.
export function providers() {
  const list = [
    { id: 'docs', name: 'Project documents (permit and planning records)', kind: 'record', cost: 0, free: Infinity,
      configured: true, terms: 'Public government records.', signup: '' },
    { id: 'website', name: 'Official company websites (contact and team pages)', kind: 'website', cost: 0, free: Infinity,
      configured: true, terms: "Reads the company's own public contact pages and obeys each site's robots.txt.", signup: '' },
    { id: 'google', name: 'Google Places API (New)', kind: 'directory', cost: 0.035, free: 1000, needs: 'GOOGLE_PLACES_API_KEY',
      configured: !!env('GOOGLE_PLACES_API_KEY'), terms: 'Show "Google Maps" next to phones from Google. Google limits how long its data may be kept, so Google-only phones are refreshed from the listing instead of kept.',
      signup: 'https://console.cloud.google.com/google/maps-apis/start' },
    { id: 'hunter', name: 'Hunter.io (business emails by domain)', kind: 'api', cost: Number(env('HUNTER_COST_PER_SEARCH')) || 0.1, free: 25, needs: 'HUNTER_API_KEY and HUNTER_TERMS_OK=yes',
      configured: !!env('HUNTER_API_KEY') && env('HUNTER_TERMS_OK') === 'yes',
      terms: 'Only switch on after Hunter confirms in writing that you may show its data to your paying customers. Then set HUNTER_TERMS_OK=yes.',
      signup: 'https://hunter.io/users/sign_up' },
    { id: 'outscraper', name: 'Outscraper Emails & Contacts (emails and phones from company website domains)', kind: 'api', cost: oscCost(), free: oscFree(),
      needs: 'OUTSCRAPER_API_KEY in Netlify, then "Outscraper license confirmed" in Admin settings', configured: !!oscKey() && oscTermsOk(),
      terms: `Used only for companies whose website is known and still missing a phone or email. Each domain is looked up once every 90 days. ${oscFree()} domains free a month, then about $${oscCost()} a domain, only with "Allow paid Outscraper use" on, never past $${oscLimit()} a month. Confirm with Outscraper (legal@outscraper.com) that you may show its results to paying customers before switching it on.`,
      signup: 'https://app.outscraper.com/signup' },
  ];
  list.push({ id: 'skiptrace', name: `Property owner lookup (${skipProvider() === 'batchdata' ? 'BatchData' : skipProvider()}), for street addresses with no company`, kind: 'residential', cost: skipCost(), free: 0,
    needs: 'SKIPTRACE_API_KEY', configured: skipOn(),
    terms: `Homeowner numbers: Do Not Call and TCPA-litigator numbers are hidden${showDnc() ? ' (turned off by SKIPTRACE_SHOW_DNC)' : ''}. Calls only, no texts or autodialers. At most ${skipDailyMax()} lookups a day.`,
    signup: 'https://batchdata.io' });
  for (let n = 1; n <= 5; n++) {
    const url = env(`CONTACT_API_${n}_URL`);
    if (!url) continue;
    list.push({ id: `custom${n}`, name: env(`CONTACT_API_${n}_NAME`) || `Contact provider ${n}`, kind: 'api', cost: Number(env(`CONTACT_API_${n}_COST`)) || 0, free: 0,
      needs: `CONTACT_API_${n}_URL, CONTACT_API_${n}_KEY and CONTACT_API_${n}_TERMS_OK=yes`, configured: env(`CONTACT_API_${n}_TERMS_OK`) === 'yes',
      terms: 'Only switch on a provider whose license lets you show its contacts to paying customers.', custom: n });
  }
  return list;
}
export const getCfg = async () => (await db().get('enrich:cfg')) || { off: {} };
export async function setEnabled(id, on) { const c = await getCfg(); c.off ||= {}; if (on) delete c.off[id]; else c.off[id] = true; await db().set('enrich:cfg', c); return c; }

/* ---------- usage stats and spending ---------- */
export function newStats() { return {}; }
export async function loadStats(m = month()) { return (await db().get(`enrich:stats:${m}`)) || {}; }
export const bump = (stats, id, what, err) => {
  const s = (stats[id] ||= { calls: 0, ok: 0, miss: 0, fail: 0, lastError: '', lastAt: '' });
  if (what !== 'skip') s.calls++;
  if (what === 'ok') s.ok++; else if (what === 'miss') s.miss++; else if (what === 'fail') { s.fail++; s.lastError = String(err || '').slice(0, 300); s.lastErrorAt = nowIso(); }
  s.lastAt = nowIso();
};
export function costOf(stats) {
  const by = {}; let total = 0;
  for (const p of providers()) {
    const calls = stats[p.id]?.calls || 0;
    const extra = p.id === 'google' ? Math.max(0, (stats.googleDetails?.calls || 0) - 1000) * 0.02 : 0;
    by[p.id] = Math.max(0, calls - (p.free === Infinity ? calls : p.free)) * p.cost + extra;
    total += by[p.id];
  }
  return { by, total: Math.round(total * 100) / 100 };
}
import { withResearched } from './leadcontacts.mjs';
import { skipOn, skipProvider, skipCost, skipDailyMax, showDnc, addrKey, parseAddress, bestPhone } from './skiptrace.mjs';
export { addrKey, parseAddress };
export const budget = () => Number(env('ENRICH_MONTHLY_BUDGET')) || 10;
// Google Text Search and Place Details each have 1,000 free Enterprise events a month. Lookups stop at this many of each.
export const googleCap = () => { const v = Number(env('GOOGLE_MONTHLY_CAP')); return v > 0 ? Math.min(v, 100000) : 950; };

/* ---------- 3. Google Places ---------- */
const PLACES = 'https://places.googleapis.com/v1';
// Every Google lookup asks for the listing's phone and website. internationalPhoneNumber is only a fallback.
export const PLACE_FIELDS = ['id', 'displayName', 'nationalPhoneNumber', 'internationalPhoneNumber', 'websiteUri', 'formattedAddress'];
export const placeMask = (extra = [], prefix = 'places.') => [...PLACE_FIELDS, ...extra].map((f) => prefix + f).join(',');
// The listing's phone as (816) 204-3300, or '' when Google has none.
export const placePhone = (p) => normPhone(p?.nationalPhoneNumber)?.pretty || normPhone(p?.internationalPhoneNumber)?.pretty || '';
const placeSite = (p) => (/^https?:\/\//i.test(p?.websiteUri || '') ? p.websiteUri : '');
export async function googleFind(name, area, { key = env('GOOGLE_PLACES_API_KEY'), fetchFn = fetch } = {}) {
  const r = await fetchFn(`${PLACES}/places:searchText`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'x-goog-fieldmask': placeMask() },
    body: JSON.stringify({ textQuery: `${name} ${area || 'Kansas City'}`, pageSize: 5, regionCode: 'US' }),
    signal: AbortSignal.timeout(10000),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google ${r.status}: ${body.error?.message || body.error?.status || 'no message'}`);
  const p = (body.places || []).find((x) => sameBusiness(name, x.displayName?.text));
  if (!p) return null;
  return { placeId: p.id, phone: placePhone(p), website: placeSite(p), listed: p.displayName?.text || '', address: p.formattedAddress || '' };
}
export async function googleDetails(placeId, { key = env('GOOGLE_PLACES_API_KEY'), fetchFn = fetch } = {}) {
  const r = await fetchFn(`${PLACES}/places/${encodeURIComponent(placeId)}`, {
    headers: { 'x-goog-api-key': key, 'x-goog-fieldmask': placeMask([], '') }, signal: AbortSignal.timeout(10000),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google ${r.status}: ${body.error?.message || body.error?.status || 'no message'}`);
  return { phone: placePhone(body), website: placeSite(body) };
}

/* ---------- 3b. a business at a street address (leads with no company name) ---------- */
const DIR = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'north', 'south', 'east', 'west']);
const streetId = (street) => { const w = String(street || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean); const num = w.shift() || ''; return { num, word: w.find((x) => !DIR.has(x)) || '' }; };
// Google answers an address search with the address itself (a "premise"). Only real businesses count.
const NOT_BIZ = new Set(['premise', 'subpremise', 'street_address', 'route', 'geocode', 'intersection', 'locality', 'political', 'postal_code', 'neighborhood', 'sublocality', 'administrative_area_level_1', 'administrative_area_level_2', 'country', 'plus_code']);
const PUBLIC_BODY = new Set(['local_government_office', 'city_hall', 'courthouse', 'police', 'fire_station', 'post_office', 'embassy', 'school', 'primary_school', 'secondary_school', 'university', 'cemetery', 'park']);
export function businessAtAddress(places, a) {
  const want = streetId(a.street);
  return (places || []).find((p) => {
    const types = p.types || [];
    if (!types.some((t) => !NOT_BIZ.has(t)) || types.some((t) => PUBLIC_BODY.has(t))) return false;
    if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') return false;
    const name = p.displayName?.text || '';
    if (!name || /^\d+\s/.test(name)) return false; // a name that is just the address
    if (!placePhone(p)) return false;
    const fa = String(p.formattedAddress || '');
    const got = streetId(fa.split(',')[0]);
    if (got.num !== want.num || got.word !== want.word) return false; // must be this exact address, not a neighbour
    const low = fa.toLowerCase();
    return low.includes(a.city.toLowerCase()) || (a.zip && low.includes(a.zip));
  }) || null;
}
// Text Search for the exact street address. Returns the business listed there, or null for a plain home.
export async function googleAtAddress(address, { key = env('GOOGLE_PLACES_API_KEY'), fetchFn = fetch } = {}) {
  const a = typeof address === 'string' ? parseAddress(address) : address;
  if (!a) return null;
  const r = await fetchFn(`${PLACES}/places:searchText`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'x-goog-fieldmask': placeMask(['types', 'businessStatus']) },
    body: JSON.stringify({ textQuery: [a.street, a.city, `${a.state}${a.zip ? ` ${a.zip}` : ''}`].join(', '), pageSize: 5, regionCode: 'US' }),
    signal: AbortSignal.timeout(10000),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google ${r.status}: ${body.error?.message || body.error?.status || 'no message'}`);
  const p = businessAtAddress(body.places, a);
  if (!p) return null;
  return { placeId: p.id, name: p.displayName.text, phone: placePhone(p), website: placeSite(p), address: p.formattedAddress || '' };
}
// Checks one address and saves addrbiz:{key}. Google's phone is shown for GOOGLE_KEEP_HOURS, then refreshed by place ID.
export async function checkAddress(address, { stats = {}, fetchFn = fetch } = {}) {
  const key = addrKey(address);
  if (!key) return null;
  const store = db();
  const rec = (await store.get(`addrbiz:${key}`)) || { key, address, created: nowIso(), tries: 0 };
  try {
    if (rec.placeId) {
      const d = await googleDetails(rec.placeId, { fetchFn });
      (stats.googleDetails ||= { calls: 0 }).calls++; stats.google ||= { calls: 0, ok: 0, miss: 0, fail: 0 };
      if (normPhone(d.phone)) { rec.phone = d.phone; rec.website = d.website || rec.website || ''; rec.googleAt = nowIso(); rec.status = 'found'; }
      else { rec.phone = ''; rec.status = 'none'; delete rec.placeId; }
    } else {
      const g = await googleAtAddress(address, { fetchFn });
      bump(stats, 'google', g ? 'ok' : 'miss');
      if (g) Object.assign(rec, { placeId: g.placeId, name: g.name, phone: g.phone, website: g.website, listedAddress: g.address, googleAt: nowIso(), status: 'found' });
      else rec.status = 'none'; // a home or an empty lot: no business listing
    }
  } catch (e) { bump(stats, 'google', 'fail', e.message); rec.status = rec.status || 'error'; rec.lastError = String(e.message || e).slice(0, 300); }
  rec.tries = (rec.tries || 0) + 1;
  rec.lastTry = nowIso();
  await store.set(`addrbiz:${key}`, rec);
  return rec;
}
export function usableAddr(rec, now = Date.now()) {
  if (!rec || rec.status !== 'found' || !rec.phone || !rec.name) return null;
  if (!rec.googleAt || now - new Date(rec.googleAt).getTime() > googleKeepMs()) return null;
  return rec;
}

/* ---------- 4. official company website ---------- */
async function getText(url, fetchFn, max = 400000) {
  const r = await fetchFn(url, { headers: { 'user-agent': UA, accept: 'text/html,text/plain' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const t = await r.text();
  return t.slice(0, max);
}
export function robotsAllows(robots, path) {
  if (!robots) return true;
  let applies = false, rules = [], mine = [];
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue;
    const [k, ...v] = line.split(':'); const val = v.join(':').trim(); const key = k.toLowerCase();
    if (key === 'user-agent') { applies = val === '*' || /revantage/i.test(val); if (/revantage/i.test(val)) mine = rules = []; continue; }
    if (applies && (key === 'disallow' || key === 'allow')) rules.push([key, val]);
  }
  const all = mine.length ? mine : rules;
  let best = null;
  for (const [k, v] of all) { if (!v) continue; if (path.startsWith(v) && (!best || v.length > best[1].length)) best = [k, v]; }
  return !best || best[0] === 'allow';
}
const TITLE_RE = /(estimat\w*|purchasing|procurement|pre-?construction|project manager|subcontract\w*|bids?|superintendent|operations manager|owner|president)/i;
const RANK_EMAIL = (e) => { const l = e.split('@')[0]; return /estimat|bid|purchas|procure|precon|subcontract|vendor/i.test(l) ? 0 : /project|pm\b|construct|build/i.test(l) ? 1 : /info|office|contact|sales|hello|admin/i.test(l) ? 2 : 3; };
export function extractContacts(html, siteHost) {
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ');
  const phones = new Map(); const emails = new Map();
  const addPhone = (raw, ctx, weight) => {
    if (/fax/i.test(ctx)) return;
    const p = normPhone(raw); if (!p) return;
    phones.set(p.pretty, (phones.get(p.pretty) || 0) + weight);
  };
  for (const m of text.matchAll(/href=["']tel:([^"']+)["']/gi)) addPhone(decodeURIComponent(m[1]), '', 3);
  const plain = text.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ');
  for (const m of plain.matchAll(/(?:\+?1[\s.-]?)?\(?\b([2-9]\d{2})\)?[\s.-]?(\d{3})[\s.-](\d{4})\b/g)) addPhone(m[0], plain.slice(Math.max(0, m.index - 12), m.index), 1);
  const found = [...text.matchAll(/mailto:([^"'?>\s]+)/gi)].map((m) => decodeURIComponent(m[1])).concat(plain.match(EMAIL_RE) || []);
  for (const raw of found) {
    const e = raw.toLowerCase().replace(/^mailto:/, '');
    if (!validBizEmail(e) || emails.has(e)) continue;
    const at = plain.toLowerCase().indexOf(e);
    const ctx = at >= 0 ? plain.slice(Math.max(0, at - 140), at + e.length + 60) : '';
    const title = (ctx.match(TITLE_RE) || [])[1] || '';
    const local = e.split('@')[0];
    const person = /^[a-z]{2,}\.[a-z]{2,}$/.test(local) ? local.split('.').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') : '';
    const ownDomain = siteHost && baseDomain(e.split('@')[1]) === baseDomain(siteHost);
    emails.set(e, { email: e, title: title ? title[0].toUpperCase() + title.slice(1).toLowerCase() : '', person, own: ownDomain });
  }
  const phoneList = [...phones.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  let emailList = [...emails.values()];
  if (emailList.some((x) => x.own)) emailList = emailList.filter((x) => x.own);
  const hirer = (x) => (/estimat|purchas|procure|pre-?con|project manager|subcontract|bid/i.test(x.title) ? 0 : RANK_EMAIL(x.email));
  emailList.sort((a, b) => hirer(a) - hirer(b) || (b.title ? 1 : 0) - (a.title ? 1 : 0));
  return { phones: phoneList, emails: emailList };
}
export async function scrapeWebsite(site, { fetchFn = fetch } = {}) {
  let home;
  try { home = new URL(site); } catch { return null; }
  if (!/^https?:$/.test(home.protocol)) return null;
  const origin = home.origin;
  const robots = await getText(`${origin}/robots.txt`, fetchFn, 50000).catch(() => null);
  if (!robotsAllows(robots, home.pathname || '/')) return { blocked: true, phones: [], emails: [] };
  const html = await getText(home.href, fetchFn);
  if (!html) return null;
  const pages = [html];
  const links = [...html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map(([, href, label]) => { try { return { u: new URL(href, origin), label: label.replace(/<[^>]+>/g, ' ') }; } catch { return null; } })
    .filter((x) => x && x.u.origin === origin && /contact|about|team|staff|people|estimat|bid|subcontract|vendor|trade partner/i.test(x.u.pathname + ' ' + x.label))
    .map((x) => x.u.href.split('#')[0]);
  for (const u of [...new Set(links)].slice(0, 3)) {
    if (!robotsAllows(robots, new URL(u).pathname)) continue;
    const t = await getText(u, fetchFn).catch(() => null);
    if (t) pages.push(t);
  }
  return extractContacts(pages.join('\n'), home.hostname);
}

/* ---------- 5. licensed contact APIs ---------- */
async function hunterSearch(domain, name, { fetchFn = fetch } = {}) {
  const u = new URL('https://api.hunter.io/v2/domain-search');
  if (domain) u.searchParams.set('domain', domain); else u.searchParams.set('company', name);
  u.searchParams.set('limit', '10'); u.searchParams.set('api_key', env('HUNTER_API_KEY'));
  const r = await fetchFn(u, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Hunter ${r.status}: ${body.errors?.[0]?.details || 'no message'}`);
  const list = (body.data?.emails || []).filter((e) => validBizEmail(e.value) && (e.confidence ?? 100) >= 80)
    .map((e) => ({ email: e.value.toLowerCase(), person: [e.first_name, e.last_name].filter(Boolean).join(' '), title: e.position || '', phone: normPhone(e.phone_number)?.pretty || '' }));
  list.sort((a, b) => (TITLE_RE.test(b.title) ? 1 : 0) - (TITLE_RE.test(a.title) ? 1 : 0) || RANK_EMAIL(a.email) - RANK_EMAIL(b.email));
  return list;
}
// Any JSON contact API: CONTACT_API_n_URL with {name}, {city} and {domain} in it.
function pickDeep(o, re, test, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 5) return '';
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string' && re.test(k) && test(v)) return v;
  }
  for (const v of Object.values(o)) { const f = pickDeep(v, re, test, depth + 1); if (f) return f; }
  return '';
}
async function customSearch(n, { name, area, domain }, { fetchFn = fetch } = {}) {
  const url = env(`CONTACT_API_${n}_URL`).replace('{name}', encodeURIComponent(name)).replace('{city}', encodeURIComponent(area || '')).replace('{domain}', encodeURIComponent(domain || ''));
  const key = env(`CONTACT_API_${n}_KEY`);
  const r = await fetchFn(url, { headers: { 'user-agent': UA, accept: 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(10000) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status}: ${body.error?.message || body.message || 'no message'}`);
  return { phone: normPhone(pickDeep(body, /phone/i, (v) => !!normPhone(v)))?.pretty || '', email: pickDeep(body, /email/i, validBizEmail).toLowerCase(),
    person: pickDeep(body, /^(full_?name|name)$/i, (v) => v.length < 80), title: pickDeep(body, /title|position/i, (v) => v.length < 80) };
}

/* ---------- the fallback chain for one company ---------- */
export const googleKeepMs = () => (Number(env('GOOGLE_KEEP_HOURS')) || 24) * 3600e3;
// What may be shown right now: Google-only details expire and must be refreshed from the listing.
export function usable(rec, now = Date.now()) {
  if (!rec) return null;
  const gOld = rec.phoneSrc === 'google' && (!rec.googleAt || now - new Date(rec.googleAt).getTime() > googleKeepMs());
  const phone = gOld ? '' : rec.phone || '';
  const email = rec.email || '';
  if (!phone && !email) return null;
  return { phone, email, website: rec.website || '', person: rec.person || '', title: rec.title || '', verified: rec.verified || '', verifiedAt: rec.verifiedAt || '', phoneSrc: rec.phoneSrc || '', emailSrc: rec.emailSrc || '', listing: rec.phoneSrc === 'google' };
}
// A Google phone is refreshed once it is half its allowed time old, so the daily job renews it
// before it would be hidden (a phone fetched at 12:14 would otherwise be gone at 12:14 the next day).
export const googleDue = (rec, now = Date.now()) => !rec?.googleAt || now - new Date(rec.googleAt).getTime() > googleKeepMs() / 2;
const emailVerified = (rec) => ({ website: "From the company's website", hunter: 'From Hunter.io', docs: 'From the project documents', outscraper: "From the company's website (Outscraper)" }[rec.emailSrc] || 'Found by a contact provider');

// Renews a company's Google listing phone: one Place Details call by place ID, no website visits.
// A Google error keeps the saved number (it is still hidden once it is too old).
export async function refreshListing(rec, { stats = {}, fetchFn = fetch } = {}) {
  try {
    const d = await googleDetails(rec.placeId, { fetchFn });
    (stats.googleDetails ||= { calls: 0 }).calls++; stats.google ||= { calls: 0, ok: 0, miss: 0, fail: 0 };
    if (d.phone) { rec.phone = d.phone; rec.googleAt = rec.verifiedAt = nowIso(); }
    else { rec.phone = ''; rec.phoneSrc = ''; rec.status = rec.email ? 'found' : 'missing'; rec.verified = rec.email ? emailVerified(rec) : ''; } // the listing has no phone any more
    if (d.website && !rec.website) rec.website = d.website;
  } catch (e) { bump(stats, 'google', 'fail', e.message); rec.googleFailedAt = nowIso(); }
  rec.lastTry = nowIso();
  await db().set(`contact:${rec.key}`, rec);
  return rec;
}

export async function enrichCompany(co, { stats = {}, cfg = { off: {} }, force = false, fetchFn = fetch, want = 'both', spent = 0, oscWaitMs = 45000, googleRoom = () => true } = {}) {
  const store = db();
  const key = companyKey(co.name);
  if (!key) return null;
  const rec = (await store.get(`contact:${key}`)) || { key, name: co.name.replace(/\.$/, ''), area: co.area || '', created: nowIso(), tries: 0, sourcesTried: [] };
  rec.area ||= co.area || '';
  const on = (id) => !cfg.off?.[id] && providers().find((p) => p.id === id)?.configured;
  const paidOk = () => spent + costOf(stats).total < budget();
  const tried = new Set();
  const phones = []; const emails = [];
  const need = () => (want !== 'email' && !phones.length) || (want !== 'phone' && !emails.length);

  // 1. project documents
  if (on('docs')) {
    tried.add('docs');
    const p = normPhone(co.phone)?.pretty; const e = validBizEmail(co.email) ? co.email.toLowerCase() : '';
    if (p) phones.push({ v: p, src: 'docs' });
    if (e) emails.push({ email: e, src: 'docs', person: co.person || '', title: co.title || '' });
    bump(stats, 'docs', p || e ? 'ok' : 'miss');
  }
  // admin-entered details always win and are kept
  if (rec.adminAt) return rec;

  let site = rec.website || co.website || '';
  let g = null; let googleAnswered = false;
  const scrape = async () => {
    if (!site || tried.has('website') || !on('website')) return;
    tried.add('website');
    try {
      const s = await scrapeWebsite(site, { fetchFn });
      if (!s) { bump(stats, 'website', 'fail', `Could not open ${hostOf(site)}`); return; }
      if (s.blocked) { bump(stats, 'website', 'miss'); rec.siteBlocked = true; return; }
      for (const p of s.phones.slice(0, 3)) phones.push({ v: p, src: 'website' });
      for (const e of s.emails.slice(0, 3)) emails.push({ ...e, src: 'website' });
      bump(stats, 'website', s.phones.length || s.emails.length ? 'ok' : 'miss');
    } catch (e) { bump(stats, 'website', 'fail', `${hostOf(site)}: ${e.message || e}`); }
  };
  // 2. website we already know
  await scrape();
  // 3. Google Places: listing phone and the official website
  if (on('google') && (need() || force || rec.phoneSrc === 'google') && paidOk() && googleRoom(rec.placeId && !force ? 'details' : 'text')) {
    tried.add('google');
    try {
      g = rec.placeId && !force ? await googleDetails(rec.placeId, { fetchFn }) : await googleFind(rec.name, rec.area, { fetchFn });
      if (rec.placeId && !force) { (stats.googleDetails ||= { calls: 0 }).calls++; stats.google ||= { calls: 0, ok: 0, miss: 0, fail: 0 }; }
      else bump(stats, 'google', g ? 'ok' : 'miss');
      if (g?.placeId) rec.placeId = g.placeId;
      if (g?.phone) phones.push({ v: g.phone, src: 'google' });
      if (g?.website && !site) site = g.website;
      if (g) rec.googleAt = nowIso();
      googleAnswered = true;
    } catch (e) { bump(stats, 'google', 'fail', e.message); }
  }
  // 4. official website found through the listing
  await scrape();
  const domain = hostOf(site);
  // 5. Outscraper, for the company's own website domain (gated by key, license, approval and monthly limit)
  if (need() && on('outscraper') && domain) {
    tried.add('outscraper');
    try {
      const o = await oscLookup(site, { fetchFn, normPhone, validBizEmail, waitMs: oscWaitMs });
      if (o.skipped) rec.oscNote = o.why;
      else if (o.pending) rec.oscNote = 'Outscraper is still working; picked up on the next run';
      else {
        rec.oscNote = '';
        const own = (e) => baseDomain(e.email.split('@')[1] || '') === baseDomain(domain);
        const list = [...o.emails.filter(own), ...o.emails.filter((e) => !own(e))].sort((a, b) => (TITLE_RE.test(b.title) ? 1 : 0) - (TITLE_RE.test(a.title) ? 1 : 0) || RANK_EMAIL(a.email) - RANK_EMAIL(b.email));
        for (const e of list.slice(0, 3)) emails.push({ email: e.email, person: e.person || '', title: e.title || '', src: 'outscraper' });
        for (const p of o.phones.slice(0, 3)) phones.push({ v: p.phone, src: 'outscraper' });
        if (!o.cached) bump(stats, 'outscraper', o.emails.length || o.phones.length ? 'ok' : 'miss');
      }
    } catch (e) { bump(stats, 'outscraper', 'fail', e.message); }
  }
  // 6. licensed APIs
  if (need() && on('hunter') && paidOk()) {
    tried.add('hunter');
    try {
      const list = await hunterSearch(domain, rec.name, { fetchFn });
      for (const x of list.slice(0, 3)) { emails.push({ ...x, src: 'hunter' }); if (x.phone) phones.push({ v: x.phone, src: 'hunter' }); }
      bump(stats, 'hunter', list.length ? 'ok' : 'miss');
    } catch (e) { bump(stats, 'hunter', 'fail', e.message); }
  }
  for (const p of providers().filter((x) => x.custom)) {
    if (!need() || !on(p.id) || !paidOk()) continue;
    tried.add(p.id);
    try {
      const f = await customSearch(p.custom, { name: rec.name, area: rec.area, domain }, { fetchFn });
      if (f.phone) phones.push({ v: f.phone, src: p.id });
      if (f.email) emails.push({ email: f.email, person: f.person, title: f.title, src: p.id });
      bump(stats, p.id, f.phone || f.email ? 'ok' : 'miss');
    } catch (e) { bump(stats, p.id, 'fail', e.message); }
  }

  // choose: a phone two sources agree on beats one source; the company's own site beats a listing
  const count = new Map(); for (const p of phones) count.set(p.v, new Set([...(count.get(p.v) || []), p.src]));
  const order = { docs: 0, website: 1, outscraper: 2, hunter: 2, google: 3 };
  const best = [...count.entries()].sort((a, b) => b[1].size - a[1].size || Math.min(...[...a[1]].map((s) => order[s] ?? 2)) - Math.min(...[...b[1]].map((s) => order[s] ?? 2)))[0];
  const em = emails[0];
  if (best) {
    const srcs = [...best[1]];
    rec.phone = best[0];
    rec.phoneSrc = srcs.includes('docs') ? 'docs' : srcs.includes('website') ? 'website' : srcs[0];
    rec.verified = srcs.length > 1 ? 'Verified by 2 sources' : { docs: 'From the project documents', website: "From the company's website", google: 'From their Google business listing', hunter: 'From Hunter.io', outscraper: "From the company's website (Outscraper)" }[srcs[0]] || `From ${providers().find((p) => p.id === srcs[0])?.name || srcs[0]}`;
  } else if (rec.phoneSrc === 'google' && googleAnswered) { rec.phone = ''; rec.phoneSrc = ''; } // Google says the listing has no phone now; an error (bad key, outage) keeps the saved number
  if (em && (!rec.email || rec.emailSrc !== 'admin')) { rec.email = em.email; rec.emailSrc = em.src; rec.person = em.person || rec.person || ''; rec.title = em.title || rec.title || ''; }
  if (site && /^https?:\/\//i.test(site)) rec.website = site;
  rec.tries = (rec.tries || 0) + 1;
  rec.lastTry = nowIso();
  rec.sourcesTried = [...tried];
  rec.status = rec.phone || rec.email ? 'found' : 'missing';
  if (tried.has('google') && !googleAnswered) rec.googleFailedAt = nowIso();
  if (rec.status === 'found' && (best || em)) rec.verifiedAt = nowIso();
  if (!rec.verified && rec.email) rec.verified = emailVerified(rec);
  await store.set(`contact:${key}`, rec);
  return rec;
}

/* ---------- applying contacts to leads ---------- */
export async function loadContacts() {
  await applySettings();
  // leadcontacts: researched contacts from Admin → Import contacts. leadresearch: (Admin-only suggestions) is never read here.
  const [recs, manual, addrs, owners, research, imported] = await Promise.all([getAll('contact:'), getAll('leadcontact:'), getAll('addrbiz:'), getAll('owner:'), getAll('research:'), getAll('leadcontacts:').catch(() => [])]);
  return { byKey: new Map(recs.map((r) => [r.key, r])), byLead: new Map(manual.map((m) => [m.leadId, m])), byAddr: new Map(addrs.map((r) => [r.key, r])), byOwner: new Map(owners.map((o) => [o.key, o])),
    byResearch: new Map(research.filter((r) => r.leadId).map((r) => [r.leadId, r])), byImport: new Map(imported.filter((r) => r.leadId).map((r) => [r.leadId, r])) };
}
// A researched contact shown to customers: high or medium confidence, or a low one the admin approved. Never a rejected one.
export const researchShown = (k) => !!k && !!k.company && k.review !== 'rejected' && (k.confidence !== 'low' || k.review === 'approved');
// Who to contact for a lead, from research: the first shown link (decision-makers first).
export const researchTop = (r) => (r?.links || []).find(researchShown) || null;
const linkMeta = (k, r) => (k ? { relationship: k.relationship || '', confidence: k.confidence || '', decision: !!k.decision, sourceUrl: k.sourceUrl || '', sourceLabel: k.sourceLabel || '', method: k.method || '', checkedAt: r?.at || '' } : {});
// Adds what we know to each lead: lead.contact = { name, company, title, phone, email, website, verified, verifiedAt, source },
// and the number to call on the lead itself (lead.phone, lead.website), which /portal shows as a tap-to-call link.
// This happens each time leads are read, never saved into leads:public, so a Google number is only shown while it is fresh.
const withPhone = (l) => (l.contact?.phone ? { ...l, phone: l.contact.phone, website: l.contact.website || l.website || '' } : l);
// Researched contacts (leadcontacts.mjs) are added as lead.contacts: only confirmed or admin-approved ones.
export function attachContacts(items, book, now = Date.now()) {
  const imp = book.byImport || new Map();
  return attachEach(items, book, now).map((l) => withResearched(l, imp.get(l.id))).map(withPhone);
}
function attachEach(items, { byKey, byLead, byAddr = new Map(), byOwner = new Map(), byResearch = new Map() }, now) {
  return items.map((l) => {
    const m = byLead.get(l.id);
    if (m) return { ...l, contact: { company: m.company || companyOf(l)?.name || '', name: m.name || '', title: m.title || '', phone: m.phone || '', email: m.email || '', website: m.website || '', verified: m.verified || 'Checked by Revantage KC', verifiedAt: m.at, source: 'admin',
      relationship: m.relationship || 'Checked by Revantage KC', confidence: 'high', decision: m.decision !== false, sourceUrl: m.sourceUrl || '', sourceLabel: m.sourceUrl ? 'Source' : '', method: 'admin', checkedAt: m.at } };
    const r = byResearch.get(l.id);
    const top = researchTop(r);
    let co = companyOf(l);
    // research named the business to contact (permit contractor, developer on the agenda, licensed business at the address)
    if (!co && top) co = { name: top.company, role: top.relationship, area: [cityOf(l.address), stateOf(l.address)].filter(Boolean).join(', '), research: true, ...(top.phone ? { phone: top.phone } : {}), ...(top.email ? { email: top.email } : {}) };
    const meta = co && top && companyKey(top.company) === companyKey(co.name) ? linkMeta(top, r)
      : co ? { relationship: co.role ? `${co.role.charAt(0).toUpperCase()}${co.role.slice(1)} on the record` : 'Named on the record', confidence: 'high', decision: true, sourceUrl: l.caseUrl || l.url || '', sourceLabel: l.source || '', method: 'record', checkedAt: '' } : {};
    if (co) {
      const u = usable(byKey.get(companyKey(co.name)), now);
      const person = top && companyKey(top.company) === companyKey(co.name) ? top.person || '' : '';
      const ptitle = person ? top.title || '' : '';
      if (!u) {
        // not looked up yet: show what the record itself says (a phone written on the permit)
        const dp = normPhone(co.phone)?.pretty || ''; const de = validBizEmail(co.email) ? co.email.toLowerCase() : '';
        return { ...l, company: co, contact: { company: co.name.replace(/\.$/, ''), name: person, title: ptitle, phone: dp, email: de, website: co.website || '', verified: dp || de ? 'From the project documents' : '', verifiedAt: '', source: dp || de ? 'docs' : meta.method || 'record', ...meta } };
      }
      return { ...l, company: { ...co, phone: u.phone, email: u.email, website: u.website }, contact: { company: co.name.replace(/\.$/, ''), name: u.person || person, title: u.person ? u.title : ptitle || u.title, phone: u.phone, email: u.email, website: u.website, verified: u.verified, verifiedAt: u.verifiedAt, source: u.phoneSrc || u.emailSrc, listing: u.listing, ...meta } };
    }
    {
      // No company named: first a business Google lists at this exact address.
      const b = usableAddr(byAddr.get(addrKey(l.address)), now);
      if (b) return { ...l, contact: { company: b.name, name: '', title: 'Business at this address', phone: b.phone, email: '', website: b.website || '', verified: 'Business listed at this address on Google Maps', verifiedAt: b.googleAt, source: 'google', listing: true, atAddress: true,
        relationship: /rental/i.test(`${l.type} ${l.source}`) ? 'Leasing or property management office at this address (Google Maps)' : 'Business at this address (Google Maps)', confidence: 'medium', decision: true, sourceUrl: '', sourceLabel: 'Google Maps', method: 'address', checkedAt: b.googleAt } };
      // Then the property owner, from the owner lookup.
      const o = byOwner.get(addrKey(l.address));
      if (!o || o.removed || !o.found) return l;
      const { pick, hidden } = bestPhone(o);
      const name = pick?.name || o.people?.[0]?.name || '';
      if (!pick && !name) return l;
      return { ...l, contact: { company: '', name, title: 'Property owner', phone: pick?.number || '', phoneType: pick?.type || '', dnc: !!pick?.dnc, email: '', website: '',
        residential: true, hiddenNumbers: hidden, verified: `Property owner record (${o.provider === 'batchdata' ? 'BatchData' : o.provider})`, verifiedAt: o.at, source: 'skiptrace',
        relationship: 'Property owner (property records)', confidence: 'medium', decision: true, sourceUrl: '', sourceLabel: o.provider === 'batchdata' ? 'BatchData' : o.provider, method: 'owner', checkedAt: o.at } };
    }
  });
}

/* ---------- strict contact rules ---------- */
const COMMERCIAL = /commercial|business|office|retail|apartment|multi|development|subdivision/i;
// A private lead may be shown to a paying customer only when someone who can hire can be reached.
// Contact rules are OFF unless CONTACT_RULES=strict is set in Netlify.
// Off: every lead and contract is shown, with whatever contact details we have.
// Strict: a lead needs a phone (builders) or phone/email (commercial), a contract needs name, phone and email.
export const strictRules = () => /^strict$/i.test(process.env.CONTACT_RULES || '');
export const leadPublishable = (l) => !strictRules() || hasContact(l);
export const contractPublishable = (o) => !strictRules() || contractHasContact(o);
export function hasContact(l) {
  const c = l.contact;
  if (!c) return false;
  const phone = !!normPhone(c.phone); const email = validBizEmail(c.email);
  if (c.source === 'admin' || c.source === 'research-import') return phone || email;
  if (COMMERCIAL.test(`${l.type} ${l.title}`)) return phone || email;
  return phone; // builders and developers need a phone
}
// Government contracts need the buyer's name, phone and email.
export const contractHasContact = (o) => o?.private ? !!(normPhone(o.contact?.phone) || validBizEmail(o.contact?.email)) : !!(o?.contact?.name && normPhone(o.contact.phone) && validBizEmail(o.contact.email));
export const hiringStatus = (l) => (l.hiring === 'confirmed' || /bid|rfp|rfq|invitation|quote request/i.test(`${l.kind || ''} ${l.type || ''}`))
  ? { status: 'confirmed', label: 'Accepting bids' } : { status: 'potential', label: 'Possible work, based on a building or planning record' };

// Leads worth a person's time in the research queue: a named business with no contact, or a development project whose developer is unknown.
export const researchable = (l) => !hasContact(l) && (!!companyOf(l) || /development|subdivision|commercial/i.test(`${l.type} ${l.title} ${l.source}`));

// Leads ready for paying customers: contacts attached, incomplete ones removed.
export async function publishableLeads(items) { return attachContacts(items || [], await loadContacts()).filter(leadPublishable); }
