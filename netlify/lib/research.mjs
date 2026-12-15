// Contact research: finds WHO to contact about each lead, from the official
// record behind it, before any phone or email is looked up.
//
//   KCMO permits                CompassKC lists the licensed contractor, the
//                               applicant and the business on each permit
//   Overland Park development   Planning Commission / City Council agendas say
//                               "Application made by <developer>"
//   Raymore permits             the permit carries the contractor and its phone
//   KCMO commercial permits     when the permit lists no business: businesses
//   with no business named      licensed by the city at that exact address
//
// Once a business is known, enrich.mjs finds its phone and email (company
// website, Google listing, then Outscraper if switched on). Each lead gets
// research:{leadId}:
//   { leadId, v, at, tries, status, links: [link], notes: [why] }
//   link = { company, person, title, relationship, decision, rank, confidence,
//            method, sourceUrl, sourceLabel, review, phone, email }
// confidence: high = named in an official project record
//             medium = one business licensed at the exact address
//             low = possible match (several businesses at the address); shown
//                   only after the admin approves it in Review possible matches
// Nothing is guessed: no names are made up, private homeowners are never
// named, and an admin-entered contact always wins.
import { db, getAll } from './core.mjs';
import { ENERGOV, findPermit, permitContacts, permitRole, opAgendaApplicants, kcmoLicensesAt, looksLikeBusiness } from './permits.mjs';
import { companyOf } from './reach.mjs';
import { companyKey, normPhone, validBizEmail, researchShown as shown } from './enrich.mjs';
export { shown };

export const RESEARCH_VERSION = 1;
const DAY = 864e5;
const nowIso = () => new Date().toISOString();

// Which method a lead is researched with, or why it is not.
export function researchScope(l) {
  const id = String(l.id || '');
  if (id.startsWith('kcp-') && /^[A-Z]{3,5}-\d{4}-\d+$/.test(l.ref || '')) return { method: 'permit', site: 'kcmo' };
  if (id.startsWith('opdev-')) return { method: 'planning' };
  if (id.startsWith('ray-')) return { method: 'permit-record' };
  if (id.startsWith('kcp-')) return { skip: 'KCMO short-term rental registrations are not in CompassKC' };
  if (id.startsWith('opp-') || id.startsWith('oprent-')) return { skip: "Overland Park's permit portal asks every visitor to pass a browser check, so it is not read automatically" };
  if (id.startsWith('olathe-')) return { skip: "Olathe's permit portal does not allow automated reading" };
  if (id.startsWith('olplan-')) return { skip: 'Olathe plans list only the city planner (shown on the lead); the developer is not in the record' };
  if (/^(kc311|kcdb|opcode)-/.test(id)) return { skip: 'Property complaint: the record names no business. Homeowners are never guessed; the owner lookup button covers these' };
  if (l.source === 'Uploaded' || l.ingested) return { skip: 'Uploaded lead: contacts come with the upload' };
  return { skip: 'No public record with contacts for this source yet' };
}

const COMMERCIAL_TYPE = /business opening|commercial|space about to open/i;
const AGENT = /\b(law|attorneys?|legal|polsinelli|husch|lathrop|spencer fane|stinson|seigfreid|rouse frets|white goss|engineer(?:s|ing)?|surveying|olsson|schlagel|phelps|mclaughlin|kimley|bhc|design group|architects?|consultants?)\b/i;

// Turns one permit contact into a link, or null when it names only a private person.
export function permitLink(x, lead, permit) {
  const role = permitRole(x.type);
  const company = x.company && (looksLikeBusiness(x.company) || /contractor|builder/i.test(x.type)) ? x.company : '';
  if (!company) return null; // a private person with no business: never shown
  let { relationship, decision, rank } = role;
  if (/applicant/i.test(x.type) && /business opening/i.test(lead.type)) { relationship = 'Business opening here (applied for the permit)'; decision = true; rank = 2; }
  else if (/applicant/i.test(x.type) && AGENT.test(company)) { relationship = 'Architect, engineer or agent who applied for the permit'; decision = false; rank = 5; }
  return { company: titleCase(company), person: x.person, title: x.person ? (decision ? x.type.replace(/\s*\(.*\)/, '') : x.type) : '', relationship, decision, rank,
    confidence: 'high', method: 'permit', sourceUrl: permit.url, sourceLabel: `Permit ${permit.number} on CompassKC`, review: 'auto', ...(validBizEmail(x.email) ? { email: x.email } : {}) };
}
const KEEP_UPPER = /^(LLC|INC|LP|LLP|PC|PLLC|II|III|IV|KC|MO|KS|USA|HVAC|LTD|CO|DBA|JV|PA|GC|LC)$/;
export const titleCase = (s) => String(s || '').trim().split(/\s+/).map((w) => (KEEP_UPPER.test(w.replace(/[.,]/g, '')) ? w.toUpperCase() : w.length <= 2 && /^[A-Z&]+$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(' ')
  .replace(/\bMc([a-z])/g, (m, c) => `Mc${c.toUpperCase()}`);

// Agenda applicants, read at most once a day (the agendas are slow to load).
export async function agendaCases({ fetchFn = fetch, maxAgeMs = 20 * 3600e3, now = Date.now() } = {}) {
  const store = db();
  const cur = await store.get('planning:op');
  if (cur?.at && now - new Date(cur.at).getTime() < maxAgeMs) return new Map(Object.entries(cur.cases || {}));
  const fresh = await opAgendaApplicants({ fetchFn, meetings: 12 });
  const cases = { ...(cur?.cases || {}) }; // keep cases from older agendas that dropped off the list
  for (const [k, v] of fresh) cases[k] = { ...v, seen: nowIso() };
  await store.set('planning:op', { at: nowIso(), cases });
  return new Map(Object.entries(cases));
}

// Researches one lead. Returns the record (also saved).
export async function researchLead(l, { fetchFn = fetch, agenda = null, prev = null } = {}) {
  const scope = researchScope(l);
  const rec = { leadId: l.id, v: RESEARCH_VERSION, at: nowIso(), tries: (prev?.tries || 0) + 1, status: 'none', links: [], notes: [] };
  // admin decisions on earlier matches are kept
  const decided = new Map((prev?.links || []).filter((x) => x.review === 'approved' || x.review === 'rejected').map((x) => [companyKey(x.company), x.review]));
  try {
    if (scope.skip) { rec.status = 'skipped'; rec.notes.push(scope.skip); }
    else if (scope.method === 'permit') {
      const site = ENERGOV[scope.site];
      const p = await findPermit(site, l.ref, { fetchFn });
      if (!p) { rec.notes.push(`Permit ${l.ref} was not found on CompassKC`); }
      else {
        rec.permit = { url: p.url, status: p.status, type: p.type, description: p.description };
        const contacts = await permitContacts(site, p.caseId, { fetchFn });
        const people = contacts.filter((x) => !x.company).length;
        // the same business listed twice (applicant and contractor): keep its best role
        for (const x of contacts) {
          const k = permitLink(x, l, p); if (!k) continue;
          const j = rec.links.findIndex((y) => companyKey(y.company) === companyKey(k.company));
          if (j < 0) rec.links.push(k);
          else if (k.rank < rec.links[j].rank) rec.links[j] = { ...k, person: k.person || rec.links[j].person, title: k.title || rec.links[j].title, email: k.email || rec.links[j].email };
          else { if (!rec.links[j].person && k.person) Object.assign(rec.links[j], { person: k.person, title: k.title }); if (!rec.links[j].email && k.email) rec.links[j].email = k.email; }
        }
        if (!contacts.length) rec.notes.push('The permit lists no contacts');
        else if (!rec.links.length) rec.notes.push(people ? 'The permit lists only private persons, who are not shown' : 'No business is named on the permit');
        if (!rec.links.some((x) => x.decision) && COMMERCIAL_TYPE.test(l.type || '')) await licenseLinks(l, rec, fetchFn);
      }
    } else if (scope.method === 'planning') {
      const cases = agenda || await agendaCases({ fetchFn });
      const a = cases.get(String(l.ref || '').toUpperCase());
      if (!a) rec.notes.push(`Case ${l.ref} is not on a recent Planning Commission or City Council agenda yet`);
      else {
        const agent = AGENT.test(a.applicant);
        rec.links.push({ company: a.applicant, person: '', title: '', relationship: agent ? 'Attorney, engineer or agent who applied for the developer' : 'Developer (applied for this case)',
          decision: !agent, rank: agent ? 5 : 1, confidence: 'high', method: 'planning', sourceUrl: a.url, sourceLabel: `${a.meeting || 'City agenda'}, case ${l.ref}`, review: 'auto' });
      }
    } else if (scope.method === 'permit-record') {
      const co = companyOf(l);
      if (co?.name) rec.links.push({ company: co.name, person: '', title: '', relationship: 'Contractor on the permit', decision: true, rank: 1, confidence: 'high', method: 'permit',
        sourceUrl: l.caseUrl || l.url || '', sourceLabel: `Permit ${l.ref || ''} (City of Raymore)`, review: 'auto', phone: normPhone(co.phone)?.pretty || '' });
      else rec.notes.push('The permit names no contractor');
    }
  } catch (e) {
    rec.status = 'error'; rec.error = String(e.message || e).slice(0, 200); rec.notes.push(`Could not read the record: ${rec.error}`);
  }
  for (const k of rec.links) { const d = decided.get(companyKey(k.company)); if (d) k.review = d; }
  rec.links.sort((a, b) => (b.decision ? 1 : 0) - (a.decision ? 1 : 0) || a.rank - b.rank || CONF[a.confidence] - CONF[b.confidence]);
  if (rec.status !== 'error' && rec.status !== 'skipped') rec.status = rec.links.some(shown) ? 'found' : rec.links.length ? 'review' : rec.retry ? 'error' : 'none'; // a failed lookup is tried again tomorrow
  await db().set(`research:${l.id}`, rec);
  return rec;
}
const CONF = { high: 0, medium: 1, low: 2 };

async function licenseLinks(l, rec, fetchFn) {
  const street = String(l.address || '').split(',')[0];
  let names;
  try { names = await kcmoLicensesAt(street, { fetchFn }); } catch (e) { rec.notes.push(`Business license search failed: ${e.message || e}`); rec.retry = true; return; }
  const have = new Set(rec.links.map((x) => companyKey(x.company)));
  names = names.filter((n) => !have.has(companyKey(n)));
  if (!names.length) { rec.notes.push('No business holds a city license at this address'); return; }
  if (names.length > 4) { rec.notes.push(`${names.length} businesses are licensed at this address (a multi-tenant building), so none is picked`); return; }
  const one = names.length === 1;
  const src = `https://data.kcmo.org/resource/pnm4-68wg.json?$where=${encodeURIComponent(`upper(address)='${street.toUpperCase()}'`)}`;
  for (const n of names) rec.links.push({ company: titleCase(n), person: '', title: '', relationship: 'Business licensed at this address', decision: true, rank: 3,
    confidence: one ? 'medium' : 'low', method: 'license', sourceUrl: src, sourceLabel: 'KCMO business license holders (data.kcmo.org)', review: one ? 'auto' : 'pending' });
}

// The leads due for research: never researched (newest first), then errors after a day,
// then found/none records older than 30 days (contractors are often added to a permit later).
export function researchDue(items, recs, { mode = 'new', now = Date.now() } = {}) {
  const age = (r) => now - new Date(r.at).getTime();
  const due = [];
  for (const l of items) {
    if (researchScope(l).skip) continue;
    const r = recs.get(l.id);
    if (!r || r.v !== RESEARCH_VERSION) { due.push([0, l]); continue; }
    if (r.status === 'error' && (mode === 'retry' || age(r) > DAY)) { due.push([1, l]); continue; }
    if (mode === 'retry' && r.status === 'none' && age(r) > DAY) { due.push([2, l]); continue; }
    if (mode === 'verify' && age(r) > DAY) { due.push([3, l]); continue; }
    if (['found', 'none', 'review'].includes(r.status) && age(r) > 30 * DAY) due.push([3, l]);
  }
  return due.sort((a, b) => a[0] - b[0] || String(b[1].date || '').localeCompare(String(a[1].date || ''))).map((x) => x[1]);
}

// Researches due leads within a time budget. log(line) reports progress.
export async function runResearch({ mode = 'new', max = 400, timeMs = 6 * 60e3, fetchFn = fetch, log = () => {}, items = null, concurrency = 3 } = {}) {
  const started = Date.now();
  const store = db();
  items ||= (await store.get('leads:public'))?.items || [];
  const recs = new Map((await getAll('research:')).map((r) => [r.leadId, r]));
  const manual = new Set((await getAll('leadcontact:')).map((m) => m.leadId));
  const due = researchDue(items.filter((l) => !manual.has(l.id)), recs, { mode }).slice(0, max);
  const out = { due: due.length, done: 0, found: 0, review: 0, none: 0, errors: 0, companies: new Set(), stopped: false };
  if (!due.length) return out;
  let agenda = null;
  if (due.some((l) => researchScope(l).method === 'planning')) {
    try { agenda = await agendaCases({ fetchFn }); } catch (e) { log(`Overland Park agendas could not be read: ${e.message || e}`); agenda = new Map(); }
  }
  let i = 0; let errRun = 0;
  const worker = async () => {
    while (i < due.length) {
      if (Date.now() - started > timeMs) { out.stopped = true; return; }
      if (errRun >= 8) { out.stopped = true; out.halted = 'Too many errors in a row; the record sites may be down. The rest run next time.'; return; }
      const l = due[i++];
      const r = await researchLead(l, { fetchFn, agenda, prev: recs.get(l.id) });
      out.done++;
      if (r.status === 'error') { out.errors++; errRun++; } else errRun = 0;
      if (r.status === 'found') { out.found++; for (const k of r.links.filter(shown)) out.companies.add(k.company); }
      if (r.status === 'review') out.review++;
      if (r.status === 'none') out.none++;
      const top = r.links.find(shown);
      log(`${l.ref || l.id}: ${top ? `${top.company} (${top.relationship}, ${top.confidence})` : r.status === 'review' ? 'possible match, waiting for your review' : r.notes[0] || 'nothing named'}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, 4)) }, worker));
  if (out.halted) log(out.halted);
  return out;
}

// Companies found by research, for enrichCompany: { name, role, area, leads, phone }.
export function researchCompanies(items, recs) {
  const out = new Map();
  for (const l of items) {
    const r = recs.get(l.id);
    for (const k of (r?.links || []).filter(shown)) {
      const key = companyKey(k.company); if (!key) continue;
      const e = out.get(key) || { name: k.company, role: k.relationship, area: [l.address?.split(',')[1], l.address?.split(',')[2]?.trim().split(' ')[0]].filter(Boolean).map((s) => s.trim()).join(', '), leads: 0, phone: k.phone || '', email: k.email || '', research: true };
      e.leads++; out.set(key, e);
    }
  }
  return [...out.values()];
}
