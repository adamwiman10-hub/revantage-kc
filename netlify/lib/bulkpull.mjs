// Bulk pull of Kansas City commercial prospects from Google Places Text Search.
//
// One Text Search request returns up to 20 businesses (one billable "Text Search
// Enterprise" event, because we ask for the phone). Up to 3 pages per search.
// Each business is saved once, by its Google place ID (gplace:{id}), and becomes a
// "Local Prospect" lead (gp-{id}) in the lead pool for 30 days.
//
// The phone is Google's: like every Google phone on this site it is shown for
// GOOGLE_KEEP_HOURS and then hidden (Google's terms). Place IDs may be kept for
// good, so the lead keeps a link to the Google listing, where the phone is shown.
//
// Spending: every request is counted in gplaces:usage:{month}. Together with the
// enrichment job's own Google calls (enrich:stats:{month}) it must stay under
// GOOGLE_MONTHLY_CAP (default 950 of the 1,000 free a month). At the cap, nothing
// is sent to Google until the next month.
import { db } from './core.mjs';
import { companyKey, placePhone, loadStats, month, googleCap } from './enrich.mjs';
import { updatePool } from './leads.mjs';
import { TAGS } from './ingest.mjs';

const env = (k) => process.env[k] || '';
const PLACES = 'https://places.googleapis.com/v1/places:searchText';
export const FREE = 1000;
export const capOf = googleCap;
export const dailyTarget = () => { const v = env('GOOGLE_DAILY_PULL'); return v === '' ? 25 : Math.max(0, Number(v) || 0); };
export const dailyRequests = () => { const v = env('GOOGLE_DAILY_PULL_REQUESTS'); return v === '' ? 4 : Math.max(0, Math.min(20, Number(v) || 0)); };
export const ROTATE_DAYS = 90; // a search already run is not run again for 90 days
export const PULL_DAYS = 30; // pulled businesses stay in the lead pool this long
export const PER_CLICK = 10; // most Google searches one button press may use

// What contractors can sell each kind of property. Trades are the site's industry keys.
export const CATEGORIES = {
  'property-management': { label: 'Property Management', type: 'Property management company',
    queries: ['property management company', 'apartment management company', 'commercial property management'],
    trades: ['roofing', 'hvac', 'construction', 'cleaning', 'landscaping', 'electrical', 'pest', 'concrete'],
    tip: 'Manages rental or commercial properties. Ask who handles repairs and vendor bids.' },
  'commercial-buildings': { label: 'Commercial Buildings', type: 'Commercial building',
    queries: ['commercial office building', 'commercial real estate company', 'business park'],
    trades: ['roofing', 'hvac', 'electrical', 'cleaning', 'security', 'construction', 'concrete', 'landscaping'],
    tip: 'Commercial property. Ask for the building or facilities manager.' },
  'retail-plazas': { label: 'Retail Plazas', type: 'Retail plaza or shopping center',
    queries: ['shopping center', 'strip mall', 'retail plaza'],
    trades: ['concrete', 'roofing', 'cleaning', 'landscaping', 'security', 'electrical', 'waste', 'masonry'],
    tip: 'Parking lots, roofs and storefronts. Ask for the property manager.' },
  hoa: { label: 'HOAs', type: 'Homeowners association (HOA)',
    queries: ['homeowners association', 'HOA management company'],
    trades: ['landscaping', 'concrete', 'roofing', 'construction', 'cleaning', 'pest', 'masonry'],
    tip: 'Common areas, pools, entrances and fences. Ask how the board picks vendors.' },
  churches: { label: 'Churches', type: 'Church',
    queries: ['church', 'christian church', 'worship center'],
    trades: ['roofing', 'hvac', 'concrete', 'landscaping', 'cleaning', 'electrical', 'security', 'construction'],
    tip: 'Large roofs, parking lots and grounds. Ask for the facilities or trustees contact.' },
  'auto-shops': { label: 'Auto Shops', type: 'Auto shop',
    queries: ['auto repair shop', 'auto body shop', 'tire shop'],
    trades: ['concrete', 'roofing', 'hvac', 'electrical', 'cleaning', 'waste', 'construction'],
    tip: 'Shop floors, bay doors, lots and lighting. Ask for the owner or manager.' },
  apartments: { label: 'Apartment Communities', type: 'Apartment community',
    queries: ['apartment complex', 'apartment community'],
    trades: ['roofing', 'hvac', 'landscaping', 'cleaning', 'pest', 'concrete', 'construction', 'electrical'],
    tip: 'Many units and steady repair work. Ask the leasing office for the maintenance manager.' },
  warehouses: { label: 'Warehouses and Industrial', type: 'Warehouse or industrial building',
    queries: ['warehouse', 'industrial park', 'distribution center'],
    trades: ['concrete', 'roofing', 'electrical', 'hvac', 'security', 'cleaning', 'excavation', 'metal'],
    tip: 'Large slabs, roofs and docks. Ask for the facilities manager.' },
};

// Lead types for any search (Apify): the categories plus a catch-all. Not part of the morning rotation.
export const LEAD_TYPES = { ...CATEGORIES, other: { label: 'Other commercial', type: 'Commercial business',
  trades: ['roofing', 'hvac', 'electrical', 'cleaning', 'landscaping', 'concrete', 'construction', 'pest'],
  tip: 'Local business with its own building or lot. Ask for the owner or facilities manager.' } };

// Kansas City metro cities. A ZIP code can be used too (zip-64081).
export const AREAS = [
  ['kansas-city-mo', 'Kansas City, MO'], ['overland-park', 'Overland Park, KS'], ['lees-summit', "Lee's Summit, MO"],
  ['independence', 'Independence, MO'], ['blue-springs', 'Blue Springs, MO'], ['olathe', 'Olathe, KS'],
  ['kansas-city-ks', 'Kansas City, KS'], ['lenexa', 'Lenexa, KS'], ['shawnee', 'Shawnee, KS'], ['leawood', 'Leawood, KS'],
  ['liberty', 'Liberty, MO'], ['gladstone', 'Gladstone, MO'], ['raytown', 'Raytown, MO'], ['grandview', 'Grandview, MO'],
  ['belton', 'Belton, MO'], ['raymore', 'Raymore, MO'], ['north-kansas-city', 'North Kansas City, MO'], ['merriam', 'Merriam, KS'],
  ['prairie-village', 'Prairie Village, KS'], ['grain-valley', 'Grain Valley, MO'], ['parkville', 'Parkville, MO'],
  ['mission', 'Mission, KS'], ['bonner-springs', 'Bonner Springs, KS'], ['gardner', 'Gardner, KS'],
].map(([id, label]) => ({ id, label, q: label }));
const KC_ZIP = /^(64[01]\d\d|660\d\d|661\d\d|662\d\d)$/;
export function areaFor(id) {
  const s = String(id || '').trim().toLowerCase();
  const z = s.replace(/^zip-/, '');
  if (KC_ZIP.test(z)) return { id: `zip-${z}`, label: `ZIP ${z}`, q: z, zip: z };
  return AREAS.find((a) => a.id === s) || null;
}
// Only addresses in the KC metro ZIP codes.
export const inMetro = (addr) => /\b(MO|KS)\s+(64[01]\d\d|660\d\d|661\d\d|662\d\d)\b/.test(String(addr || ''));
export const cityState = (addr) => { const m = String(addr || '').match(/,\s*([^,]+),\s*(MO|KS)\s+\d{5}/); return m ? `${m[1]}, ${m[2]}` : ''; };
const cleanAddr = (addr) => String(addr || '').replace(/,\s*USA$/, '');
export const mapsUrl = (placeId) => `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(placeId)}`;

/* ---------- the monthly counter ---------- */
const usageKey = (m = month()) => `gplaces:usage:${m}`;
// Text Search and Place Details each have 1,000 free Enterprise events a month.
export async function googleUsage(m = month()) {
  const [stats, b] = await Promise.all([loadStats(m), db().get(usageKey(m))]);
  const bulk = b || {};
  const enrichText = stats.google?.calls || 0;
  const text = enrichText + (bulk.text || 0);
  const details = stats.googleDetails?.calls || 0;
  const cap = capOf();
  const [y, mo] = m.split('-').map(Number);
  const daysLeft = Math.max(1, Math.ceil((Date.UTC(y, mo, 1) - Date.now()) / 864e5));
  return { month: m, free: FREE, cap, text, details, bulkText: bulk.text || 0, enrichText, added: bulk.added || 0,
    textLeft: Math.max(0, cap - text), detailsLeft: Math.max(0, cap - details), daysLeft, byDay: bulk.byDay || {} };
}
async function count(requests, added) {
  const store = db(); const k = usageKey(); const day = new Date().toISOString().slice(0, 10);
  const u = (await store.get(k)) || { text: 0, added: 0, byDay: {} };
  u.text = (u.text || 0) + requests; u.added = (u.added || 0) + added;
  const d = (u.byDay ||= {})[day] ||= { text: 0, added: 0 };
  d.text += requests; d.added += added;
  await store.set(k, u);
}

/* ---------- one Google request ---------- */
const MASK = ['id', 'displayName', 'formattedAddress', 'nationalPhoneNumber', 'internationalPhoneNumber', 'websiteUri', 'types', 'businessStatus']
  .map((f) => `places.${f}`).concat('nextPageToken').join(',');
export async function searchPage(query, { pageToken = '', key = env('GOOGLE_PLACES_API_KEY'), fetchFn = fetch } = {}) {
  const body = { textQuery: query, pageSize: 20, regionCode: 'US',
    locationBias: { circle: { center: { latitude: 39.0997, longitude: -94.5786 }, radius: 50000 } } };
  if (pageToken) body.pageToken = pageToken; // a next page must repeat the same request
  const r = await fetchFn(PLACES, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'x-goog-fieldmask': MASK } });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google ${r.status}: ${b.error?.message || b.error?.status || 'no message'}`);
  return { places: b.places || [], next: b.nextPageToken || '' };
}

/* ---------- what we already have ---------- */
// Place IDs already pulled, and every company already in the contact book or named on a lead.
export async function knownBusinesses() {
  const store = db();
  const [ids, contacts, pool] = await Promise.all([store.keys('gplace:'), store.keys('contact:'), store.get('leads:public')]);
  const companies = new Set(contacts.map((k) => k.slice('contact:'.length)));
  const areas = new Map(); // company key -> area, for companies named on leads
  for (const l of pool?.items || []) if (l.company?.name) { const k = companyKey(l.company.name); companies.add(k); if (l.company.area) areas.set(k, l.company.area); }
  return { ids: new Set(ids.map((k) => k.slice('gplace:'.length))), companies, areas };
}
const digits = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const townOf = (area) => String(area || '').split(',')[0].trim().toLowerCase();
// Is the business we already have under this name the same one Google just gave us?
// Same place ID, same phone, same town, or no town on record (when unsure, don't add it twice).
async function sameBusinessAs(k, p, phone, area, known) {
  const r = await db().get(`contact:${k}`);
  const exArea = r?.area || known.areas?.get(k) || '';
  if (r?.placeId === p.id || (digits(r?.phone) && digits(r.phone) === digits(phone))) return true;
  return !exArea || townOf(exArea) === townOf(area);
}

export function leadFor(p, cat, nowIso) {
  const c = LEAD_TYPES[cat] || LEAD_TYPES.other;
  return {
    id: `gp-${p.placeId}`, source: 'Google business listings', tag: TAGS.prospect, pulled: true,
    title: p.name, type: p.typeName || c.type, tip: c.tip, trades: c.trades, strength: 'possible',
    company: { name: p.company, role: 'business', area: p.area },
    address: p.address, date: nowIso, seen: nowIso, ref: 'Google business listing',
    detail: `${c.label} · ${p.area || p.searchArea}`, url: mapsUrl(p.placeId),
  };
}

/* ---------- saving businesses (Google pulls and Apify imports) ----------
   rows: [{ placeId, name, phone (pretty), address (as listed), website, types, typeName }], already filtered
   to open KC metro businesses with a phone. src: 'google' (Places API: the phone expires after
   GOOGLE_KEEP_HOURS) or 'apify'. Each business is saved once by place ID; a business already in the
   contact book is skipped. Answers { added: [...], dupes }. */
export async function addBusinesses(rows, { cat = 'other', searchLabel = '', query = '', src = 'google', known = null, now = Date.now() } = {}) {
  const store = db(); const nowIso = new Date(now).toISOString();
  known ||= await knownBusinesses();
  const out = { added: [], dupes: 0 }; const leads = [];
  for (const p of rows) {
    if (!p.placeId || known.ids.has(p.placeId)) { out.dupes++; continue; }
    const name = String(p.name || '').trim(); const area = cityState(p.address);
    // Two businesses can share a name (First Baptist Church): the second one gets its city.
    let company = name;
    if (known.companies.has(companyKey(company))) {
      if (await sameBusinessAs(companyKey(company), { id: p.placeId }, p.phone, area, known)) { out.dupes++; continue; }
      company = `${name} (${area.split(',')[0] || searchLabel})`;
      if (known.companies.has(companyKey(company))) { out.dupes++; continue; }
    }
    const rec = { placeId: p.placeId, name, company, phone: p.phone, website: /^https?:\/\//i.test(p.website || '') ? p.website : '',
      address: cleanAddr(p.address), area, types: (p.types || []).slice(0, 8), ...(p.typeName ? { typeName: p.typeName } : {}),
      cat, searchArea: searchLabel, query, src, firstSeen: nowIso, ...(src === 'google' ? { googleAt: nowIso } : {}) };
    known.ids.add(p.placeId); known.companies.add(companyKey(company)); known.areas?.set(companyKey(company), area);
    const key = companyKey(company);
    await Promise.all([
      store.set(`gplace:${p.placeId}`, rec),
      // A Places API phone is a Google phone (hidden after GOOGLE_KEEP_HOURS); an Apify phone is kept.
      store.set(`contact:${key}`, { key, name: company, area, created: nowIso, tries: 1, sourcesTried: [src], lastTry: nowIso,
        phone: p.phone, phoneSrc: src, placeId: p.placeId, ...(src === 'google' ? { googleAt: nowIso } : {}), website: rec.website, status: 'found',
        verified: src === 'google' ? 'From their Google business listing' : 'From their Google Maps listing (Apify)', verifiedAt: nowIso, bulk: true }),
    ]);
    leads.push(leadFor(rec, cat, nowIso));
    out.added.push({ placeId: p.placeId, name, phone: p.phone, address: rec.address, website: rec.website, category: p.typeName || (LEAD_TYPES[cat] || LEAD_TYPES.other).label });
  }
  if (leads.length) {
    await updatePool((latest) => {
      const have = new Set((latest.items || []).map((l) => l.id));
      const all = [...leads.filter((l) => !have.has(l.id)), ...(latest.items || [])].sort((x, y) => String(y.date).localeCompare(String(x.date)));
      const sources = { ...(latest.sources || {}), gplaces: { name: 'Google business listings', ok: true, count: all.filter((l) => l.pulled).length } };
      return { ...latest, items: all, sources, changedAt: nowIso };
    });
  }
  return out;
}

/* ---------- one page of one search ----------
   cat: a CATEGORIES key. area: an AREAS id or zip-NNNNN. v: which search wording (0, 1, 2).
   pageToken: Google's token for page 2 or 3 of the same search.
   force: run a search again even if it ran in the last 90 days.
   Answers { query, added: [...], dupes, noPhone, outside, closed, next, skipped, capped, usage } */
export async function pullPage({ cat, area, v = 0, pageToken = '', force = false, fetchFn = fetch, known = null, now = Date.now() } = {}) {
  const c = CATEGORIES[cat]; const a = areaFor(area);
  if (!c) throw new Error('Pick a category.');
  if (!a) throw new Error('Pick a Kansas City metro city, or type a KC metro ZIP code.');
  if (!c.queries[v]) return { done: true, usage: await googleUsage() };
  if (!env('GOOGLE_PLACES_API_KEY')) throw new Error('Add GOOGLE_PLACES_API_KEY in Netlify first.');
  const store = db();
  const query = `${c.queries[v]} in ${a.q}`;
  const comboKey = `gpull:combo:${cat}|${a.id}|${v}`;
  const combo = await store.get(comboKey);
  // A search we already ran gives the same businesses: skip it without asking Google.
  if (!pageToken && !force && combo?.at && now - Date.parse(combo.at) < ROTATE_DAYS * 864e5) {
    return { query, skipped: 'recent', lastAt: combo.at, lastAdded: combo.added || 0, added: [], usage: await googleUsage() };
  }
  const before = await googleUsage();
  if (before.textLeft <= 0) return { query, capped: true, added: [], usage: before };

  let res, error;
  try { res = await searchPage(query, { pageToken, fetchFn }); }
  catch (e) { error = String(e.message || e); }
  const nowIso = new Date(now).toISOString();
  known ||= await knownBusinesses();
  const out = { query, added: [], dupes: 0, noPhone: 0, outside: 0, closed: 0, next: res?.next || '' };
  const rows = [];
  for (const p of res?.places || []) {
    if (!p.id || known.ids.has(p.id)) { out.dupes++; continue; }
    if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') { out.closed++; continue; }
    if (!inMetro(p.formattedAddress)) { out.outside++; continue; }
    const phone = placePhone(p); const name = String(p.displayName?.text || '').trim();
    if (!phone || !name) { out.noPhone++; continue; }
    rows.push({ placeId: p.id, name, phone, address: p.formattedAddress, website: p.websiteUri, types: p.types });
  }
  const saved = await addBusinesses(rows, { cat, searchLabel: a.label, query, src: 'google', known, now });
  out.added = saved.added; out.dupes += saved.dupes;
  await count(1, out.added.length); // counted even when Google answered with an error: better to undercount what's left
  // A failed search is not marked as done, so it runs again later.
  await store.set(comboKey, error ? { ...(combo || {}), query, lastError: error, errorAt: nowIso }
    : { at: nowIso, query, pages: pageToken ? (combo?.pages || 0) + 1 : 1, added: (pageToken ? combo?.added || 0 : 0) + out.added.length });
  if (error) { out.error = error; out.next = ''; }
  out.usage = await googleUsage();
  return out;
}

/* ---------- the morning rotation ----------
   Every (category, city, wording) search in an order that changes category and city each step.
   Searches run in the last 90 days are skipped, so no request is spent on businesses we already have. */
export function rotation() {
  const cats = Object.keys(CATEGORIES); const list = [];
  const depth = Math.max(...cats.map((c) => CATEGORIES[c].queries.length));
  for (let v = 0; v < depth; v++) {
    for (let i = 0; i < AREAS.length * cats.length; i++) {
      const cat = cats[i % cats.length]; const area = AREAS[(Math.floor(i / cats.length) + (i % cats.length)) % AREAS.length].id;
      if (CATEGORIES[cat].queries[v]) list.push({ cat, area, v });
    }
  }
  return list;
}
export async function dailyPull({ target = dailyTarget(), maxRequests = dailyRequests(), fetchFn = fetch, now = Date.now(), log = () => {} } = {}) {
  const store = db();
  const res = { requests: 0, added: 0, searches: [], capped: false };
  if (!target || !maxRequests || !env('GOOGLE_PLACES_API_KEY')) return { ...res, off: true };
  const list = rotation();
  const state = (await store.get('gpull:cursor')) || { i: 0 };
  const known = await knownBusinesses();
  let i = state.i % list.length; let looked = 0;
  while (res.added < target && res.requests < maxRequests && looked < list.length) {
    const s = list[i]; i = (i + 1) % list.length; looked++;
    const combo = await store.get(`gpull:combo:${s.cat}|${s.area}|${s.v}`);
    if (combo?.at && now - Date.parse(combo.at) < ROTATE_DAYS * 864e5) continue;
    let token = '';
    for (let page = 0; page < 3 && res.added < target && res.requests < maxRequests; page++) {
      const r = await pullPage({ ...s, pageToken: token, fetchFn, known, now });
      if (r.capped) { res.capped = true; log('Google monthly cap reached; the morning pull stops until next month.'); break; }
      res.requests++; res.added += r.added.length;
      res.searches.push({ query: r.query, page: page + 1, added: r.added.length, dupes: r.dupes, error: r.error || '' });
      log(`${r.query} (page ${page + 1}): ${r.added.length} new${r.dupes ? `, ${r.dupes} already had` : ''}${r.error ? `, ${r.error}` : ''}`);
      if (r.error) { res.error = r.error; break; }
      if (!r.next) break;
      token = r.next;
    }
    if (res.capped || res.error) break; // Google is refusing: stop instead of spending more requests
  }
  await store.set('gpull:cursor', { i, at: new Date(now).toISOString() });
  await store.set('log:gplaces-daily', { at: new Date(now).toISOString(), ok: !res.error, ...res, searches: res.searches.slice(0, 20) });
  return res;
}
