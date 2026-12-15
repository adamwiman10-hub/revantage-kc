// Leads we bring in ourselves, two ways:
//   - a spreadsheet (CSV) uploaded in Admin > Leads > Upload leads
//   - a connected tool, form or lead seller posting to POST /api/leads/ingest
//     with a lead partner key (Admin > Contact enrichment > Lead partners)
// Each lead is tagged one of two ways:
//   Inbound Quote:  a person asked for a quote and agreed to be contacted. Same rules
//                   as our own quote form (intake.mjs): a real phone number, permission
//                   recorded, 7-day duplicate check. Sent right away to up to 3 matching
//                   paying customers ($49+ plans first) by email or text, and shown in
//                   their /portal.
//   Local Prospect: a local business or property that may need the work (a list we
//                   built or bought). Needs a trade, a place and a phone or email. Goes
//                   into the shared lead pool and straight into the /portal list of every
//                   paying customer it fits (assign.mjs), within any plan limits. Kept 30 days.
import crypto from 'node:crypto';
import { db, getAll, validEmail, normEmail } from './core.mjs';
import { normPhone } from './enrich.mjs';
import { acceptQuote } from './intake.mjs';
import { INDUSTRY_LABELS } from './match.mjs';
import { updatePool } from './leads.mjs';
import { pickCustomers, recentCounts } from './quotes.mjs';
import { pickLeads, paying, assignNewLeads, poolStamp } from './assign.mjs';
import { TRADES } from '../functions/submit.mjs';

export const TAGS = { quote: 'Inbound Quote', prospect: 'Local Prospect' };
export const MAX_ROWS = 500; // one upload
export const MAX_QUOTES = 25; // quote requests are emailed and texted right away, so fewer per upload
export const API_MAX = 100; // one webhook call

/* ---------- which tag ---------- */
export function tagOf(v, fallback = '') {
  const s = String(v || '').toLowerCase();
  if (/quote|inbound|request/.test(s)) return 'quote';
  if (/prospect|local|list/.test(s)) return 'prospect';
  return fallback;
}

/* ---------- which trade ----------
   Accepts our own keys ("roofing"), the labels on our forms ("Plumbing, heating or cooling")
   and everyday words ("plumber", "lawn care", "kitchen remodel"). */
const WORDS = {
  facilities: 'cleaning', environmental: 'waste',
  paving: 'concrete', driveway: 'concrete', asphalt: 'concrete', flatwork: 'concrete', sidewalk: 'concrete', patio: 'concrete',
  remodel: 'construction', remodeling: 'construction', renovation: 'construction', repair: 'construction', repairs: 'construction', handyman: 'construction',
  painting: 'construction', painter: 'construction', drywall: 'construction', flooring: 'construction', carpentry: 'construction', deck: 'construction',
  kitchen: 'construction', bathroom: 'construction', basement: 'construction', windows: 'construction', builder: 'construction',
  plumbing: 'hvac', plumber: 'hvac', heating: 'hvac', cooling: 'hvac', ac: 'hvac', furnace: 'hvac', drain: 'hvac', sewer: 'hvac',
  'air conditioning': 'hvac', 'water heater': 'hvac',
  roof: 'roofing', roofer: 'roofing', gutter: 'roofing', gutters: 'roofing', siding: 'roofing', hail: 'roofing',
  electric: 'electrical', electrician: 'electrical', lighting: 'electrical', generator: 'electrical',
  lawn: 'landscaping', mowing: 'landscaping', snow: 'landscaping', landscape: 'landscaping', landscaper: 'landscaping', tree: 'landscaping',
  irrigation: 'landscaping', sprinkler: 'landscaping', yard: 'landscaping',
  fencing: 'fence', gate: 'fence', gates: 'fence',
  brick: 'masonry', chimney: 'masonry', tuckpointing: 'masonry', stonework: 'masonry',
  janitorial: 'cleaning', cleaner: 'cleaning', maid: 'cleaning', 'pressure washing': 'cleaning', 'power washing': 'cleaning',
  junk: 'waste', dumpster: 'waste', hauling: 'waste', trash: 'waste',
  grading: 'excavation', excavating: 'excavation', septic: 'excavation',
  exterminator: 'pest', termite: 'pest', termites: 'pest', rodent: 'pest',
  network: 'it', computer: 'it', computers: 'it', cabling: 'it',
  alarm: 'security', camera: 'security', cameras: 'security', locksmith: 'security',
  cabinet: 'cabinets', millwork: 'cabinets', countertops: 'cabinets',
  welding: 'metal', fabrication: 'metal', signs: 'printing',
};
const SKIP = new Set(['other', 'professional', 'supplies']);
const KNOWN = new Set([...Object.keys(TRADES), ...Object.keys(INDUSTRY_LABELS)].filter((k) => !SKIP.has(k)));
const LABELS = new Map([...Object.entries(TRADES), ...Object.entries(INDUSTRY_LABELS)].filter(([k]) => !SKIP.has(k)).map(([k, v]) => [v.toLowerCase(), k]));
export function normTrade(v) {
  const s = String(v || '').toLowerCase().replace(/[’']/g, '').trim();
  if (!s) return '';
  const one = (w) => WORDS[w] || (KNOWN.has(w) ? w : '');
  if (one(s) || LABELS.has(s)) return one(s) || LABELS.get(s);
  for (const [k, t] of Object.entries(WORDS)) if (k.includes(' ') && s.includes(k)) return t;
  for (const w of s.split(/[^a-z]+/)) if (one(w)) return one(w);
  return '';
}
const label = (t) => TRADES[t] || INDUSTRY_LABELS[t] || t;
const leadLabel = (t) => INDUSTRY_LABELS[t] || TRADES[t] || t;
// Quote requests use the quote form's list; prospects use our lead trades (what customers pick as their industry).
const quoteTrade = (t) => (TRADES[t] ? t : { cabinets: 'construction', metal: 'construction' }[t] || 'other');
const leadTrades = (t) => (t === 'fence' ? ['construction', 'landscaping'] : [t]);

/* ---------- CSV ---------- */
const HEADERS = {
  tag: ['tag', 'lead_tag', 'lead_type', 'kind'],
  name: ['name', 'contact', 'contact_name', 'full_name', 'person', 'customer_name'],
  first_name: ['first_name', 'first'], last_name: ['last_name', 'last'],
  company: ['company', 'business', 'business_name', 'company_name', 'organization'],
  title: ['title', 'headline', 'lead_title', 'opportunity'],
  contact_title: ['contact_title', 'job_title', 'role', 'position'],
  phone: ['phone', 'phone_number', 'mobile', 'cell', 'telephone', 'tel'],
  email: ['email', 'email_address', 'e_mail'],
  address: ['address', 'street', 'street_address', 'address1', 'address_1', 'job_address', 'property_address'],
  city: ['city', 'town'], state: ['state', 'st'], zip: ['zip', 'zipcode', 'zip_code', 'postal_code', 'postal'],
  trade: ['trade', 'category', 'service', 'service_type', 'industry', 'work', 'job_type', 'trade_category', 'service_needed'],
  details: ['details', 'description', 'notes', 'job_description', 'message', 'project', 'comments'],
  budget: ['budget'], start_date: ['start_date', 'start'], contact_method: ['contact_method', 'preferred_contact'],
  property_type: ['property_type', 'customer_type'],
  consent: ['consent', 'opt_in', 'optin', 'permission', 'agreed', 'consent_given'],
  consent_text: ['consent_text', 'consent_language', 'opt_in_text', 'consent_wording'],
  consent_at: ['consent_at', 'consent_date', 'opt_in_date', 'consent_time'],
  source: ['source', 'lead_source', 'list', 'list_name'],
  lead_id: ['lead_id', 'id', 'external_id', 'ref', 'reference'],
  date: ['date', 'lead_date', 'created', 'created_at'],
  url: ['url', 'link', 'source_url'], website: ['website', 'web', 'site'],
};
const ALIAS = new Map(Object.entries(HEADERS).flatMap(([k, list]) => list.map((a) => [a, k])));
export const headerKey = (h) => { const k = String(h || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); return ALIAS.get(k) || k; };
// Template: public/admin/lead-upload-template.csv
// Quoted fields, "" for a quote mark, line breaks inside quotes, commas, tabs or semicolons.
export function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const head = s.split(/\r?\n/, 1)[0];
  const count = (ch) => head.split(ch).length - 1;
  const delim = count('\t') > count(',') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"' && !cell.trim()) { q = true; cell = ''; continue; }
    if (ch === delim) { row.push(cell); cell = ''; continue; }
    if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const used = rows.filter((r) => r.some((c) => c.trim()));
  if (!used.length) return { headers: [], rows: [] };
  const headers = used[0].map(headerKey);
  return { headers, rows: used.slice(1).map((r, i) => ({ _row: i + 2, ...Object.fromEntries(headers.map((h, j) => [h, String(r[j] ?? '').trim()]).filter(([h]) => h)) })) };
}

/* ---------- one lead ---------- */
const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const yes = (v) => v === true || /^(y|yes|true|1|x|agreed|opted in|opt in)$/i.test(String(v ?? '').trim());
const isoOr = (v, dflt) => { const t = Date.parse(v || ''); return Number.isNaN(t) ? dflt : new Date(t).toISOString(); };

// Turns a CSV row or a JSON lead into { tag, f, error }. strictConsent: webhook rules (exact words and time).
export function readLead(raw = {}, { tag: fallbackTag = '', source = '', strictConsent = false, now = Date.now() } = {}) {
  const tag = tagOf(raw.tag || raw.lead_tag || raw.type, tagOf(fallbackTag));
  const name = clean(raw.name || [raw.first_name, raw.last_name].filter(Boolean).join(' '), 100);
  const phone = normPhone(raw.phone || raw.phone_number || '');
  const email = normEmail(raw.email || '');
  const trade = normTrade(raw.trade || raw.category || raw.service || raw.industry);
  const f = {
    name, company: clean(raw.company || raw.business_name, 120), title: clean(raw.title, 120), contactTitle: clean(raw.contact_title, 80),
    phone: phone?.pretty || '', phoneDigits: phone?.digits || '', rawPhone: clean(raw.phone, 30), email: validEmail(email) ? email : '', rawEmail: email,
    street: clean(raw.address, 200), city: clean(raw.city, 80), state: clean(raw.state, 20).toUpperCase().replace(/^MISSOURI$/, 'MO').replace(/^KANSAS$/, 'KS'),
    zip: String(raw.zip ?? '').replace(/[^\d]/g, '').slice(0, 5), trade, tradeText: clean(raw.trade || raw.category || raw.service || raw.industry, 60),
    details: String(raw.details || raw.description || raw.notes || '').trim().slice(0, 4000), budget: clean(raw.budget, 20), start_date: clean(raw.start_date, 10),
    contact_method: clean(raw.contact_method, 10).toLowerCase(), who: clean(raw.property_type, 20), source: clean(raw.source, 80) || clean(source, 80),
    leadId: clean(raw.lead_id || raw.id, 100), date: isoOr(raw.date, new Date(now).toISOString()), url: /^https?:\/\//i.test(raw.url || '') ? clean(raw.url, 500) : '',
    website: clean(raw.website, 200),
  };
  // Consent: { given, text, at } from the webhook, or consent / consent_text / consent_at columns.
  const c = raw.consent && typeof raw.consent === 'object' ? raw.consent : { given: yes(raw.consent), text: raw.consent_text, at: raw.consent_at };
  f.consent = { given: c.given === true || yes(c.given), text: clean(c.text, 1000), at: c.at ? isoOr(c.at, '') : '', ip: clean(c.ip, 64), url: clean(c.url, 300) };
  const place = [f.street, f.city, [f.state, f.zip].filter(Boolean).join(' ')].filter(Boolean);
  f.address = place.join(', ');
  const err = (e) => ({ tag, f, error: e });
  if (!tag) return err('Tag must be "Inbound Quote" or "Local Prospect".');
  if (tag === 'quote') {
    if (!phone) return err('An Inbound Quote needs a 10-digit phone number.');
    if (!f.name) return err('An Inbound Quote needs the person\'s name.');
    if (!f.details) return err('An Inbound Quote needs a job description (details).');
    if (!f.city && !f.zip && !f.street) return err('Add the job\'s city or ZIP code.');
    if (!f.consent.given) return err('Inbound Quotes need permission to share (consent = yes). Use Local Prospect if the person did not ask for quotes.');
    if (strictConsent && (f.consent.text.length < 20 || !f.consent.at)) return err('consent.text (the exact words they agreed to) and consent.at (when) are required.');
    return { tag, f };
  }
  if (!trade) return err(f.tradeText ? `We don't know the trade "${f.tradeText}". Use one like roofing, concrete, hvac, landscaping, cleaning.` : 'A Local Prospect needs a trade (roofing, concrete, hvac, landscaping...).');
  if (!f.company && !f.name) return err('A Local Prospect needs a business or person\'s name.');
  if (!phone && !f.email) return err(f.rawPhone || f.rawEmail ? 'That phone number or email does not look right.' : 'A Local Prospect needs a phone number or email.');
  if (!f.city && !f.zip && !f.street) return err('Add the city, ZIP code or address.');
  return { tag, f };
}

// The same business for the same trade is one lead, however often it is uploaded.
export const prospectId = (f) => `up-${crypto.createHash('sha1').update(`${f.phoneDigits || f.email}|${f.trade}`).digest('hex').slice(0, 16)}`;
function prospectItem(f, nowIso) {
  return {
    id: prospectId(f), title: f.company || f.name, type: f.title || `May need ${leadLabel(f.trade).toLowerCase()}`,
    tip: f.details || `From a local prospect list. Call to ask if they need ${leadLabel(f.trade).toLowerCase()} work.`,
    address: f.address, date: f.date, source: f.source || 'Local prospect list', url: f.url, trades: leadTrades(f.trade),
    detail: `From ${f.source || 'an uploaded list'}`, ref: f.leadId, strength: 'possible', uploaded: true, tag: TAGS.prospect, seen: nowIso,
  };
}
const contactOf = (f, id, nowIso) => ({ leadId: id, company: f.company, name: f.name, title: f.contactTitle, phone: f.phone, email: f.email, website: f.website, at: nowIso, verified: `From ${f.source || 'an uploaded lead list'}` });

/* ---------- a batch ----------
   rows: CSV rows or JSON leads. opts: { tag (when a row has none), source, dry, partner, now, budgetMs, quotesOnly }
   dry: check every row and show who would get it, change nothing.
   budgetMs: stop sending Inbound Quotes after this long (a web request has about 10 seconds); the rest
     come back as "waiting" with more: true. Sending the same rows again is safe: what was sent is a duplicate.
   quotesOnly: skip Local Prospects (a second round, to send the waiting quotes).
   Local Prospects go first (one quick batch), then Inbound Quotes one by one (each is emailed or texted).
   Answers { dry, more, counts, results: [{ row, tag, name, trade, place, status, error, id, sentTo }], assigned } */
export async function ingestLeads(rows, opts = {}) {
  const { dry = false, partner = null, now = Date.now(), budgetMs = Infinity, quotesOnly = false } = opts;
  const started = Date.now();
  const nowIso = new Date(now).toISOString();
  const store = db();
  const custs = (await getAll('cust:')).filter(paying);
  const bizName = (c) => c.profile?.business_name || c.email;
  const results = [];
  let quotes = 0;
  const prospects = []; // [{ res, f }]
  const sends = []; // Inbound Quotes to send: [{ res, fields, meta, trade }]
  const recent = await recentCounts();
  for (const [i, raw] of rows.entries()) {
    const { tag, f, error } = readLead(raw, { tag: opts.tag, source: opts.source, strictConsent: !!partner, now });
    if (quotesOnly && tag !== 'quote') continue;
    const res = { row: raw?._row ?? i + 1, tag: TAGS[tag] || '', name: f.company || f.name || '', trade: f.trade ? (tag === 'quote' ? label(quoteTrade(f.trade)) : leadLabel(f.trade)) : f.tradeText, place: f.city || f.zip || f.street || '', status: 'ready', sentTo: [] };
    results.push(res);
    if (i >= (partner ? API_MAX : MAX_ROWS)) { res.status = 'error'; res.error = `Only ${partner ? API_MAX : MAX_ROWS} leads at a time. Send the rest separately.`; continue; }
    if (error) { res.status = 'error'; res.error = error; continue; }
    if (tag === 'quote') {
      if (++quotes > MAX_QUOTES) { res.status = 'error'; res.error = `Only ${MAX_QUOTES} Inbound Quotes at a time (each is emailed and texted right away). Send the rest separately.`; continue; }
      const trade = quoteTrade(f.trade);
      const fields = { name: f.name, phone: f.phone, email: f.email, city: f.city, zip: f.zip, address: f.street ? f.address : '', trade, details: f.details, budget: f.budget, start_date: f.start_date, contact_method: f.contact_method, who: f.who };
      if (dry) {
        const dup = await store.get(`quotedupe:${f.phoneDigits}:${trade}`);
        if (dup && now - new Date(dup.at).getTime() < 7 * 864e5) { res.status = 'duplicate'; res.id = dup.id; continue; }
        res.sentTo = pickCustomers(custs, { fields: { trade, address: f.address } }, recent).map(bizName);
        continue;
      }
      const consent = { given: true, at: f.consent.at || nowIso, ip: f.consent.ip, url: f.consent.url,
        text: f.consent.text || `Permission to be contacted by local contractors, confirmed by Revantage KC when uploading the list "${f.source || 'uploaded list'}".` };
      const meta = partner
        ? { source: `Lead feed: ${partner.name}`, partner: partner.id, partnerLeadId: f.leadId || '', consent }
        : { source: `Uploaded list${f.source ? `: ${f.source}` : ''}`, imported: true, consent };
      sends.push({ res, fields, meta, trade });
      continue;
    }
    prospects.push({ res, f });
  }

  // Local Prospects: into the pool, then into the /portal lists of the customers they fit.
  let assigned = null;
  if (prospects.length) {
    const pool = (await store.get('leads:public')) || { items: [] };
    const inPool = new Set((pool.items || []).map((l) => l.id));
    const seen = new Set();
    for (const p of prospects) {
      p.item = prospectItem(p.f, nowIso);
      p.res.id = p.item.id;
      if (seen.has(p.item.id)) { p.skip = true; p.res.status = 'duplicate'; p.res.error = 'Same business and trade as an earlier row.'; continue; }
      seen.add(p.item.id);
      if (inPool.has(p.item.id)) p.res.status = 'duplicate';
    }
    const fresh = prospects.filter((p) => p.res.status === 'ready');
    if (dry) {
      const idx = new Map(await Promise.all(custs.map(async (c) => [c.email, new Set(((await store.get(`assignidx:${c.email}`)) || { ids: [] }).ids)])));
      for (const p of fresh) {
        const lead = { ...p.item, contact: { company: p.f.company, name: p.f.name, phone: p.f.phone, email: p.f.email, source: 'admin' } };
        p.res.sentTo = custs.filter((c) => pickLeads(c.profile, [lead], idx.get(c.email), 1, now).length).map(bizName);
      }
    } else {
      // Contacts first, so the assignment sees the phone and email.
      // Rows already in the pool are refreshed (newer phone, email or notes) but not sent again.
      const use = prospects.filter((p) => !p.skip);
      for (let i = 0; i < use.length; i += 25) await Promise.all(use.slice(i, i + 25).map((p) => store.set(`leadcontact:${p.item.id}`, contactOf(p.f, p.item.id, nowIso))));
      const byId = new Map(use.map((p) => [p.item.id, p.item]));
      const data = await updatePool((latest) => {
        const items = (latest.items || []).map((l) => (byId.has(l.id) ? { ...byId.get(l.id), seen: l.seen || nowIso } : l));
        const have = new Set(items.map((l) => l.id));
        const add = [...byId.values()].filter((l) => !have.has(l.id));
        const all = [...add, ...items].sort((a, b) => String(b.date).localeCompare(String(a.date)));
        const sources = { ...(latest.sources || {}), uploads: { name: 'Uploaded lead lists', ok: true, count: all.filter((l) => l.uploaded).length } };
        return { ...latest, items: all, sources, changedAt: nowIso };
      });
      // Every fitting prospect goes out, not just the 20 a day the daily pull allows (plan limits still apply).
      assigned = await assignNewLeads({ items: data.items, fetchedAt: poolStamp(data) }, { now, perRun: MAX_ROWS });
      // Who got each new one (only customers that just got something can have it).
      const got = (assigned.rows || []).filter((r) => r.added);
      const lists = await Promise.all(got.map(async (r) => [r.email, new Set(((await store.get(`assignidx:${r.email}`)) || { ids: [] }).ids)]));
      const names = new Map(custs.map((c) => [c.email, bizName(c)]));
      for (const p of fresh) {
        p.res.status = 'added';
        p.res.sentTo = lists.filter(([, ids]) => ids.has(p.item.id)).map(([e]) => names.get(e) || e);
      }
    }
  }
  // Inbound Quotes: sent one at a time to up to 3 matching customers, until the time budget runs out.
  let more = false;
  for (const { res, fields, meta, trade } of sends) {
    if (Date.now() - started > budgetMs) { res.status = 'waiting'; more = true; continue; }
    const r = await acceptQuote(fields, meta, { tradeLabel: TRADES[trade] || '', route: { customers: custs, recent } });
    if (r.error) { res.status = 'error'; res.error = r.error; }
    else if (r.duplicate) { res.status = 'duplicate'; res.id = r.id; }
    else { res.status = 'sent'; res.id = r.sub.id; res.sentTo = (r.sub.sentTo || []).map((x) => x.name); }
  }
  return { dry, more, counts: countResults(results), results, assigned: assigned && { customers: assigned.customers, added: assigned.added } };
}
export function countResults(results) {
  const counts = { quote: { ok: 0, duplicate: 0, error: 0, waiting: 0 }, prospect: { ok: 0, duplicate: 0, error: 0, waiting: 0 }, untagged: 0 };
  for (const r of results) {
    const k = r.tag === TAGS.quote ? 'quote' : r.tag === TAGS.prospect ? 'prospect' : '';
    if (!k) { counts.untagged++; continue; }
    counts[k][['error', 'duplicate', 'waiting'].includes(r.status) ? r.status : 'ok']++;
  }
  return counts;
}
