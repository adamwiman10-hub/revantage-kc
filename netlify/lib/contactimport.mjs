// Researched contact import (Admin → Import contacts).
//
// The owner uploads a research file in Admin. Its "instructions" field is the brief; every
// other value (and every linked page) is data. The file is kept privately in Blobs, never in
// the public repository.
//
//   file = { batch, research_date, instructions,
//            contacts: [{ id, priority, context, contact, phone, email, notes, source_urls,
//                         phone_tested, email_tested, records_office }],
//            matches:  [{ jurisdiction, record_id, record_type, label, address,
//                         candidate_contact_ids, internal_only_ids }] }
//
// Steps (each one is a button in Admin):
//   1. upload    the file is checked and saved: cimport:{batch}
//   2. check     each contact customers could see is rechecked against its source pages:
//                the phone or email must appear on one of them. cimport:{batch}:check:{id}
//   3. dry run   every record is matched to an existing lead (jurisdiction + exact record ID,
//                then the address and unit are confirmed). Nothing is written but the report.
//   4. apply     a rollback snapshot is saved first (cimport:{batch}:snap), then
//                leadcontacts:{leadId}, leadresearch:{leadId} and cimport:resources.
//   5. undo      puts every record the apply touched back as it was.
//
// Rules from the brief:
//   - only candidate_contact_ids can reach customers, in the listed order, and only channels
//     confirmed on a source page or approved by the admin; uncertain, stale or conflicting
//     ones are held for admin review
//   - internal_only_ids and city records offices go to admin-only records
//   - no new leads; separate records for different IDs even at one address
//   - stable keys for contacts; no phone or email twice on one lead; null never clears a field
//   - scores are outreach priority, never proof that a project is approved or taking bids
import crypto from 'node:crypto';
import { db, getAll, withLock } from './core.mjs';
import { normPhone, validBizEmail, companyKey, sameBusiness, robotsAllows } from './enrich.mjs';

const nowIso = () => new Date().toISOString();
const MAX_FILE = 2e6;
export const CHECK_PER_CALL = 4;
const UA = 'RevantageKC/1.0 (business contact finder; +https://revantagekc.netlify.app)';
const str = (v, n = 500) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const http = (u) => /^https?:\/\/[^\s]+$/i.test(String(u || ''));
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const batchKey = (b) => String(b || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

/* ---------- 1. reading the file ---------- */
export function parseFile(raw) {
  let f = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_FILE) throw new Error('That file is too big (over 2 MB).');
    try { f = JSON.parse(raw); } catch { throw new Error('That is not a JSON file. Export the research as JSON and try again.'); }
  }
  if (!f || typeof f !== 'object' || Array.isArray(f)) throw new Error('The file must be one JSON object with batch, contacts and matches.');
  const batch = batchKey(f.batch);
  if (!batch) throw new Error('The file has no "batch" name.');
  if (!Array.isArray(f.contacts) || !Array.isArray(f.matches)) throw new Error('The file needs a "contacts" list and a "matches" list.');
  if (f.contacts.length > 2000 || f.matches.length > 5000) throw new Error('Too many rows for one import.');
  const contacts = new Map();
  for (const c of f.contacts) {
    const id = String(c?.id ?? '').trim();
    if (!id) throw new Error('Every contact needs an "id".');
    if (contacts.has(id)) throw new Error(`Contact id ${id} is listed twice.`);
    contacts.set(id, {
      id, rating: Math.max(0, Math.min(10, Number(c.priority) || 0)), context: str(c.context, 300), label: str(c.contact, 200),
      phone: c.phone == null ? '' : str(c.phone, 40), email: c.email == null ? '' : str(c.email, 160).toLowerCase(),
      notes: str(c.notes, 1000), sourceUrls: (Array.isArray(c.source_urls) ? c.source_urls : []).map((u) => str(u, 600)).filter(http).slice(0, 8),
      tested: { phone: c.phone_tested === true, email: c.email_tested === true }, recordsOffice: c.records_office === true,
    });
  }
  const ids = (v) => (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean);
  const matches = f.matches.map((m, i) => ({
    i, jurisdiction: str(m?.jurisdiction, 80), recordId: str(m?.record_id, 60), recordType: str(m?.record_type, 60), label: str(m?.label, 200), address: str(m?.address, 200),
    candidates: ids(m?.candidate_contact_ids), internal: ids(m?.internal_only_ids),
  }));
  const researchDate = /^\d{4}-\d{2}-\d{2}/.test(String(f.research_date || '')) ? String(f.research_date).slice(0, 10) : '';
  return { batch, researchDate, instructions: str(f.instructions, 6000), contacts, matches };
}
const toJsonFile = (p) => ({ batch: p.batch, researchDate: p.researchDate, instructions: p.instructions, contacts: [...p.contacts.values()], matches: p.matches });
const fromSaved = (s) => ({ ...s, contacts: new Map((s.contacts || []).map((c) => [c.id, c])) });

/* ---------- contacts: stable keys, role, labels ---------- */
const digits = (v) => normPhone(v)?.digits || '';
// One key per contact, the same in every batch: who it is plus its first channel.
export const contactKey = (c) => 'rc_' + sha(`${companyKey(c.label) || c.label.toLowerCase()}|${digits(c.phone) || c.email || ''}`).slice(0, 16);
const GENERIC_INBOX = /^(info|office|hello|contact|admin|sales|support|team|general|mail|inquiries|enquiries|frontdesk|reception|prequal|trades?|bids?|bidding|estimating|purchasing|procurement|projects?|careers|leasing|marketing|service)\b/i;
// Who they are, so customers know whom they are calling (the brief: developer, contractor, property manager, leasing, general office).
export function roleOf(c) {
  const label = c.label, all = `${c.label} ${c.context}`;
  if (/\bleasing\b|listing contact|property leasing/i.test(label)) return 'Leasing representative';
  if (/\b(buyer|procurement|purchasing|facilities)\b/i.test(label)) return 'Buyer';
  if (/\bhomes?\b|\bbuilders?\b/i.test(label)) return 'Builder';
  if (/\bdevelop(er|ment)\b|\breal estate\b/i.test(label) || /\bdeveloper named\b/i.test(c.notes)) return 'Developer';
  if (/\bconstruction\b|\bcontractors?\b|trade partner|bid desk|preconstruction|estimat/i.test(label)) return 'Contractor';
  if (/property (office|management|operations)|on-site office|\bmanagement\b|community office|\bhousing\b/i.test(all)) return 'Property manager';
  if (/\b(ceo|coo|cfo|gm|owner|president|founder)\b|store office|location office|\bbranch\b|business office|\bstation\b|\bbank\b|\bspa\b|sports facility/i.test(label)) return 'Owner or business';
  return 'General office';
}
// How to reach them (the brief: office, buyer, leasing or direct).
export function kindOf(c, role = roleOf(c)) {
  if (/\bdirect (phone|line|dial)\b/i.test(c.notes)) return 'direct';
  if (role === 'Buyer' || /trade partner|prequal|bid desk/i.test(c.label)) return 'buyer';
  if (role === 'Leasing representative') return 'leasing';
  return 'office';
}
const phoneLabelOf = (c) => (/\bdirect (phone|line|dial)\b/i.test(c.notes) ? 'Direct line' : /switchboard|main (desk|routing|office|line)/i.test(`${c.label} ${c.notes}`) ? 'Main line' : 'Office line');
// A shared inbox is never presented as one person's email, and a shared phone never as one person's line.
const emailLabelOf = (c) => (GENERIC_INBOX.test(c.email.split('@')[0]) || /shared email/i.test(c.notes) ? 'Shared inbox' : 'Named email');
// Only the "what to ask for" sentences of the notes are shown to customers; the research notes stay in Admin.
export const askOf = (notes) => (String(notes || '').match(/[^.!?]+[.!?]?/g) || []).map((s) => s.trim()).filter((s) => /^(ask|request|reference|escalate|use)\b/i.test(s)).join(' ').slice(0, 300);

// Reading the notes: an uncertain or stale channel, or an uncertain link to this record, is held for review.
const EMAIL_FLAG = /confirm before emailing|reconfirm the [a-z ]*inbox|\b(email|inbox)\b[^.]*\b(older|outdated|old|unverified|reconfirm)\b/i;
const PHONE_FLAG = /confirm before calling|\b(phone|number|line)\b[^.]*\b(older|outdated|unverified|reconfirm|disconnected)\b/i;
const LINK_FLAG = /\bprior\b[^.]{0,30}?\b(filings?|bids?|projects?|desk)\b|\bstale\b|\bexpired\b|\bno longer\b|\bmay not be\b|\bunconfirmed\b|\buncertain\b/i;
const staleYear = (notes, year) => [...String(notes || '').matchAll(/\b(19|20)\d\d\b/g)].some((m) => year && Number(m[0]) <= year - 3);

/* ---------- 2. rechecking the source pages ---------- */
const cfDecode = (hex) => { try { const k = parseInt(hex.slice(0, 2), 16); let s = ''; for (let i = 2; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ k); return s; } catch { return ''; } };
export function pageText(raw) {
  return String(raw || '')
    .replace(/data-cfemail="([0-9a-f]+)"/gi, (m, h) => ` ${cfDecode(h)} `).replace(/email-protection#([0-9a-f]+)/gi, (m, h) => ` ${cfDecode(h)} `)
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/%40/g, '@')
    .replace(/\s*[[(]\s*at\s*[\])]\s*/gi, '@').replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, '.');
}
export const hasPhone = (text, d) => !!d && new RegExp(`(?<!\\d)(?:\\+?1[\\s.\\-]*)?\\(?${d.slice(0, 3)}\\)?[\\s.\\-\\u2010-\\u2013\\u00a0/]*${d.slice(3, 6)}[\\s.\\-\\u2010-\\u2013\\u00a0]*${d.slice(6)}(?!\\d)`).test(text);
export const hasEmail = (text, e) => !!e && text.toLowerCase().includes(e.toLowerCase());
export const contactHash = (c) => sha(`${digits(c.phone)}|${c.email}|${c.sourceUrls.join(' ')}`).slice(0, 16);

// Reads each source page (robots.txt respected) and looks for the phone and the email on it.
export async function checkSources(c, { fetchFn = fetch, timeout = 5000 } = {}) {
  const robots = new Map();
  const get = async (u, accept, ms) => fetchFn(u, { headers: { 'user-agent': UA, accept }, redirect: 'follow', signal: AbortSignal.timeout(ms) });
  const allowed = async (u) => {
    const o = new URL(u).origin;
    if (!robots.has(o)) robots.set(o, get(`${o}/robots.txt`, 'text/plain', 3000).then((r) => (r.ok ? r.text() : null)).catch(() => null));
    return robotsAllows(await robots.get(o), new URL(u).pathname);
  };
  const d = digits(c.phone);
  const pages = await Promise.all(c.sourceUrls.slice(0, 6).map(async (url) => {
    try {
      if (!(await allowed(url))) return { url, read: false, why: 'The site asks robots not to read this page' };
      const r = await get(url, 'text/html,application/xhtml+xml,text/plain,application/pdf;q=0.8,*/*;q=0.5', timeout);
      if (!r.ok) return { url, read: false, why: `The page answered ${r.status}` };
      const buf = Buffer.from(await r.arrayBuffer()).subarray(0, 15e5);
      const pdf = /pdf/i.test(r.headers.get('content-type') || '') || buf.subarray(0, 5).toString('latin1') === '%PDF-';
      const text = pageText(buf.toString(pdf ? 'latin1' : 'utf8'));
      const phone = hasPhone(text, d), email = hasEmail(text, c.email);
      // Most PDFs are compressed: one where nothing was found was not really read, so it never counts as "not found".
      if (pdf && !phone && !email) return { url, read: false, why: 'PDF could not be read automatically' };
      return { url, read: true, phone, email };
    } catch (e) { return { url, read: false, why: /abort|timeout/i.test(String(e?.name || e)) ? 'The page took too long' : 'The page could not be reached' }; }
  }));
  const read = pages.filter((p) => p.read);
  const phoneAt = d ? read.find((p) => p.phone)?.url || '' : '';
  const emailAt = c.email ? read.find((p) => p.email)?.url || '' : '';
  const verdict = (want, at) => (!want ? 'none' : at ? 'found' : read.length ? 'not found' : 'unreachable');
  return {
    id: c.id, hash: contactHash(c), checkedAt: nowIso(),
    phone: verdict(d, phoneAt), phoneAt, email: verdict(c.email, emailAt), emailAt,
    pages: pages.map((p) => ({ url: p.url, ok: p.read, why: p.why || '' })),
  };
}

/* ---------- 3. matching records to leads ---------- */
const JUR_OF_PREFIX = { kcp: 'kcmo', kc311: 'kcmo', kcdb: 'kcmo', opp: 'op', opdev: 'op', opcode: 'op', oprent: 'op', olathe: 'olathe', olplan: 'olathe', ray: 'raymore' };
const JUR_NAME = { kcmo: 'Kansas City, MO', op: 'Overland Park, KS', olathe: 'Olathe, KS', raymore: 'Raymore, MO' };
export function jurOfText(s) {
  const t = String(s || '').toLowerCase();
  if (/^kcmo$|kansas city,?\s*(mo|missouri)\b/.test(t)) return 'kcmo';
  if (/overland park/.test(t)) return 'op';
  if (/olathe/.test(t)) return 'olathe';
  if (/raymore/.test(t)) return 'raymore';
  return '';
}
const prefixOf = (l) => String(l.id || '').split('-')[0];
// Record IDs compared after formatting only: case, spaces, "Permit"/"Case" words and 311 prefixes.
export const normRef = (s) => String(s || '').toUpperCase().trim().replace(/^(PERMIT|CASE)\s+/, '').replace(/^311\s*[#:-]\s*|^311\s+/, '').replace(/^#\s*/, '').replace(/\s+/g, '');
export function leadIndex(items) {
  const idx = new Map();
  for (const l of items || []) {
    const jur = l.later || JUR_OF_PREFIX[prefixOf(l)];
    if (!jur) continue;
    for (const r of new Set([normRef(String(l.id).slice(prefixOf(l).length + 1)), normRef(l.ref)])) {
      if (!r) continue;
      const k = `${jur}|${r}`; const list = idx.get(k) || [];
      if (!list.includes(l)) list.push(l);
      idx.set(k, list);
    }
  }
  return idx;
}

// Addresses compared word by word after the usual abbreviations; the house number, street, and
// unit must agree. Intersections: both streets and the corner must agree.
const ABBR = { street: 'st', streets: 'st', avenue: 'ave', av: 'ave', boulevard: 'blvd', road: 'rd', drive: 'dr', lane: 'ln', terrace: 'ter', trafficway: 'trfy', parkway: 'pkwy', place: 'pl', court: 'ct', circle: 'cir', highway: 'hwy', trail: 'trl',
  suite: 'ste', floor: 'fl', building: 'bld', bldg: 'bld', apartment: 'apt', room: 'rm', north: 'n', south: 's', east: 'e', west: 'w', northwest: 'nw', northeast: 'ne', southwest: 'sw', southeast: 'se', interstate: 'i' };
const SUFFIX = new Set(['st', 'ave', 'blvd', 'rd', 'dr', 'ln', 'ter', 'trfy', 'pkwy', 'pl', 'ct', 'cir', 'hwy', 'way', 'trl']);
const DIRS = new Set(['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se']);
const UNIT = new Set(['ste', 'fl', 'bld', 'unit', 'apt', 'rm', '#']);
const toks = (s) => String(s || '').toLowerCase().replace(/[‐-―]/g, '-').replace(/#/g, ' # ').replace(/\bi-(\d+)/g, 'i $1').replace(/[^a-z0-9#\- ]/g, ' ')
  .split(/\s+/).filter(Boolean).map((w) => ABBR[w] || w);
// The street part of a lead address: everything before ", City, ST 12345".
const streetPart = (a) => String(a || '').replace(/,\s*[^,]+,\s*(MO|KS|Missouri|Kansas)\b.*$/i, '').replace(/,\s*(MO|KS)\b.*$/i, '');
function parseStreet(s) {
  const t = toks(s);
  if (!/^\d+(-\d+)?[a-z]?$/.test(t[0] || '')) return null;
  const out = { num: t[0], dir: '', suffix: '', core: [], unit: '' };
  for (let i = 1; i < t.length; i++) {
    const w = t[i];
    if (UNIT.has(w)) { out.unit = (t[i + 1] || '').replace(/^#/, ''); i++; continue; }
    if (DIRS.has(w) && !out.core.length && !out.dir) { out.dir = w; continue; }
    if (SUFFIX.has(w) && out.core.length) { out.suffix = w; continue; }
    out.core.push(w);
  }
  return out;
}
function parseCorner(s) {
  const t = String(s || '').toLowerCase();
  if (!/\band\b|&/.test(t) || /^\s*\d/.test(t)) return null;
  const words = toks(t.replace(/&/g, ' and '));
  const m = t.match(/\b(north|south)\s*-?\s*(east|west)\s+corner\b/);
  let corner = m ? ABBR[`${m[1]}${m[2]}`] : '';
  if (!corner && DIRS.has(words[0]) && words[0].length === 2) corner = words[0];
  const body = words.join(' ').replace(/^.*\bcorner of\b/, '').replace(/^(nw|ne|sw|se)\s+/, '');
  const streets = body.split(/\band\b/).map((p) => p.split(' ').filter((w) => w && !SUFFIX.has(w) && !DIRS.has(w) && !['the', 'of', 'vicinity', 'corner'].includes(w))).filter((x) => x.length);
  return streets.length >= 2 ? { corner, streets } : null;
}
export function sameAddress(recordAddr, leadAddr) {
  if (!str(recordAddr)) return { ok: false, why: 'The file gives no address to confirm' };
  const lead = streetPart(leadAddr);
  const a = parseStreet(recordAddr), b = parseStreet(lead);
  if (a || b) {
    if (!a || !b) return { ok: false, why: `Address differs: file "${recordAddr}", lead "${lead}"` };
    if (a.num !== b.num || a.core.join(' ') !== b.core.join(' ')) return { ok: false, why: `Address differs: file "${recordAddr}", lead "${lead}"` };
    if (a.dir && b.dir && a.dir !== b.dir) return { ok: false, why: `Street direction differs: file "${recordAddr}", lead "${lead}"` };
    if (a.suffix && b.suffix && a.suffix !== b.suffix) return { ok: false, why: `Street type differs: file "${recordAddr}", lead "${lead}"` };
    if (a.unit !== b.unit) return { ok: false, why: `Unit differs: file "${a.unit || 'none'}", lead "${b.unit || 'none'}"` };
    return { ok: true };
  }
  const x = parseCorner(recordAddr), y = parseCorner(lead);
  // A place name with no street number or corner (Olathe planning records): the words must be the same.
  if (!x && !y && toks(recordAddr).join(' ') === toks(lead).join(' ')) return { ok: true };
  if (!x || !y) return { ok: false, why: `Address could not be compared: file "${recordAddr}", lead "${lead}"` };
  const have = new Set(y.streets.flat());
  if (!x.streets.every((s) => s.every((w) => have.has(w)))) return { ok: false, why: `Intersection differs: file "${recordAddr}", lead "${lead}"` };
  if (x.corner && y.corner && x.corner !== y.corner) return { ok: false, why: `Corner differs: file "${recordAddr}", lead "${lead}"` };
  return { ok: true };
}

export function findLead(m, idx) {
  const jur = jurOfText(m.jurisdiction);
  if (!jur) return { status: 'skipped', why: `Unknown jurisdiction "${m.jurisdiction}"` };
  const ref = normRef(m.recordId);
  if (!ref) return { status: 'skipped', why: 'No record ID' };
  const is311 = /311/.test(m.recordType);
  const found = (idx.get(`${jur}|${ref}`) || []).filter((l) => (is311 ? prefixOf(l) === 'kc311' : prefixOf(l) !== 'kc311'));
  if (!found.length) return { status: 'missing', why: `No ${JUR_NAME[jur]} lead has record ID ${m.recordId}` };
  if (found.length > 1) return { status: 'ambiguous', why: `${found.length} leads share record ID ${m.recordId}: ${found.map((l) => l.id).join(', ')}`, leads: found.map((l) => l.id) };
  const lead = found[0];
  const addr = sameAddress(m.address, lead.address);
  if (!addr.ok) return { status: 'conflict', why: addr.why, lead };
  return { status: 'matched', lead };
}

/* ---------- building one contact link ---------- */
const ctxName = (c) => c.context.split('•')[0].trim();
function linkOf(c, { batch, researchDate, order, check, takenBy, year }) {
  const role = roleOf(c);
  const p = normPhone(c.phone), email = validBizEmail(c.email) ? c.email : '';
  const k = {
    key: contactKey(c), batch, ref: c.id, order, name: c.label || ctxName(c), about: c.label && !c.label.includes('•') && ctxName(c) !== c.label ? ctxName(c) : '',
    roleType: role, kind: kindOf(c, role), phone: p?.pretty || '', phoneLabel: p ? phoneLabelOf(c) : '', email, emailLabel: email ? emailLabelOf(c) : '',
    rating: c.rating, ask: askOf(c.notes), notes: c.notes, context: c.context, sourceUrls: c.sourceUrls, researchedAt: researchDate, tested: c.tested,
    phoneStatus: '', phoneWhy: '', emailStatus: '', emailWhy: '', linkStatus: 'ok', linkWhy: '',
    checkedAt: check?.checkedAt || '', evidence: check ? { phone: check.phone, phoneAt: check.phoneAt, email: check.email, emailAt: check.emailAt, pages: check.pages } : null,
  };
  if (c.phone && !p) k.phoneWhy = `Not a usable phone number: ${c.phone}`;
  if (c.email && !email) k.emailWhy = `Not a usable business email: ${c.email}`;
  const held = (ch, why) => { k[`${ch}Status`] = 'held'; k[`${ch}Why`] = why; };
  const verdict = (ch, v) => (!check ? 'Source pages not rechecked yet' : v === 'not found' ? `Not found on the source page${c.sourceUrls.length === 1 ? '' : 's'}` : v === 'unreachable' ? 'Source pages could not be read' : '');
  if (k.phone) {
    const other = takenBy.get(p.digits);
    if (other && !sameBusiness(other, `${c.label} ${c.context}`) && !sameBusiness(c.label, other)) held('phone', `This number is saved for ${other} in our records`);
    else if (PHONE_FLAG.test(c.notes)) held('phone', 'The research notes say to confirm this number');
    else if (check?.phone === 'found') k.phoneStatus = 'confirmed';
    else held('phone', verdict('phone', check?.phone));
  }
  if (k.email) {
    if (EMAIL_FLAG.test(c.notes) || (staleYear(c.notes, year) && /\b(email|inbox|post)\b/i.test(c.notes))) held('email', 'The research notes say this email is old or should be confirmed first');
    else if (check?.email === 'found') k.emailStatus = 'confirmed';
    else held('email', verdict('email', check?.email));
  }
  if (LINK_FLAG.test(c.notes)) { k.linkStatus = 'held'; k.linkWhy = 'The research notes say the link to this project may be old or uncertain'; }
  else if (c.rating <= 4) { k.linkStatus = 'held'; k.linkWhy = `Rated ${c.rating}/10: needs verification before customers see it`; }
  return k;
}
const researchItemOf = (c, { batch, researchDate, why }) => ({
  key: contactKey(c), batch, ref: c.id, name: c.label, context: c.context, roleType: roleOf(c), phone: normPhone(c.phone)?.pretty || '', email: validBizEmail(c.email) ? c.email : '',
  rating: c.rating, notes: c.notes, sourceUrls: c.sourceUrls, researchedAt: researchDate, why,
});

// Merges a new link into a lead's list: same key, phone or email means the same contact.
// Admin decisions stay; a confirmed channel stays confirmed; null never clears a field.
const KEEP = new Set(['approved', 'rejected', 'confirmed']);
function mergeLink(old, k) {
  const out = { ...old };
  for (const f of ['name', 'about', 'roleType', 'kind', 'rating', 'ask', 'notes', 'context', 'researchedAt', 'checkedAt', 'evidence', 'batch', 'ref', 'order']) if (k[f] !== '' && k[f] != null) out[f] = k[f];
  out.sourceUrls = [...new Set([...(old.sourceUrls || []), ...(k.sourceUrls || [])])].slice(0, 10);
  out.tested = { phone: !!(old.tested?.phone || k.tested?.phone), email: !!(old.tested?.email || k.tested?.email) };
  for (const ch of ['phone', 'email']) {
    if (!k[ch]) continue; // null never clears a field
    if (old[ch] !== k[ch]) Object.assign(out, { [ch]: k[ch], [`${ch}Label`]: k[`${ch}Label`], [`${ch}Status`]: k[`${ch}Status`], [`${ch}Why`]: k[`${ch}Why`] });
    else if (!KEEP.has(old[`${ch}Status`])) Object.assign(out, { [`${ch}Status`]: k[`${ch}Status`], [`${ch}Why`]: k[`${ch}Why`] });
  }
  // an admin decision on the link stays; otherwise the link is judged again from this file
  if (!['approved', 'rejected'].includes(old.linkStatus)) Object.assign(out, { linkStatus: k.linkStatus, linkWhy: k.linkWhy });
  if (JSON.stringify(out) !== JSON.stringify(old)) out.updatedAt = nowIso();
  return out;
}
const sameContact = (a, b) => a.key === b.key || (companyKey(a.name) === companyKey(b.name) && ((a.phone && a.phone === b.phone) || (a.email && a.email === b.email)));
const visible = (k) => (k.linkStatus === 'ok' || k.linkStatus === 'approved');
const shown = (s) => s === 'confirmed' || s === 'approved';

/* ---------- the plan: what an apply would write (the dry run shows it) ---------- */
// inputs: { file, items (leads:public), existing: Map(key → record), checks: Map(id → check), phoneOwners: Map(digits → business) }
export function plan({ file, items, existing = new Map(), checks = new Map(), phoneOwners = new Map() }) {
  const idx = leadIndex(items);
  const year = Number(String(file.researchDate).slice(0, 4)) || new Date().getFullYear();
  const writes = new Map();
  const get = (k) => (writes.has(k) ? writes.get(k) : existing.get(k) || null);
  const records = [];
  const t = { records: file.matches.length, matched: 0, missing: 0, ambiguous: 0, conflict: 0, skipped: 0, phonesAdded: 0, emailsAdded: 0, contactsAdded: 0, merged: 0, dupesPrevented: 0,
    held: 0, internal: 0, leadsWithPhone: 0, leadsWithEmail: 0, leadsWithBoth: 0, unknownIds: 0 };
  const seen = new Set();
  for (const m of file.matches) {
    const r = { recordId: m.recordId, jurisdiction: m.jurisdiction, label: m.label, address: m.address, contacts: [], internal: [], notes: [] };
    const dup = `${jurOfText(m.jurisdiction)}|${normRef(m.recordId)}`;
    if (seen.has(dup)) { r.status = 'skipped'; r.why = 'This record ID is listed twice in the file'; t.skipped++; records.push(r); continue; }
    seen.add(dup);
    const f = findLead(m, idx);
    r.status = f.status; r.why = f.why || '';
    if (f.lead) { r.leadId = f.lead.id; r.leadAddress = f.lead.address; }
    if (f.status !== 'matched') { t[f.status]++; records.push(r); continue; }
    t.matched++;
    const lead = f.lead;
    const lcKey = `leadcontacts:${lead.id}`, lrKey = `leadresearch:${lead.id}`;
    const rec = get(lcKey) ? structuredClone(get(lcKey)) : { leadId: lead.id, ref: lead.ref || m.recordId, links: [] };
    const res = get(lrKey) ? structuredClone(get(lrKey)) : { leadId: lead.id, ref: lead.ref || m.recordId, items: [] };
    const before = JSON.stringify(rec), beforeRes = JSON.stringify(res);
    // customer-eligible contacts, in the listed preference order
    const fresh = [];
    m.candidates.forEach((id, order) => {
      const c = file.contacts.get(id);
      if (!c) { r.notes.push(`Contact ${id} is not in the file`); t.unknownIds++; return; }
      if (c.recordsOffice || c.rating <= 2) { res.items.push(researchItemOf(c, { batch: file.batch, researchDate: file.researchDate, why: c.recordsOffice ? 'City records office: research only, never a sales contact' : `Rated ${c.rating}/10: research only` })); r.notes.push(`Contact ${id} kept in Admin only (${c.recordsOffice ? 'city records office' : 'research only'})`); return; }
      const check = checks.get(id);
      const k = linkOf(c, { batch: file.batch, researchDate: file.researchDate, order, check: check && check.hash === contactHash(c) ? check : null, takenBy: phoneOwners, year });
      if (!k.phone && !k.email) { r.notes.push(`Contact ${id} has no usable phone or email`); return; }
      fresh.push(k);
    });
    // no phone or email twice on one lead (among the new ones, then against what is saved)
    const listed = [];
    for (const k of fresh) {
      const same = rec.links.find((o) => sameContact(o, k));
      if (same) {
        // a channel another contact on this lead already has is not copied onto this one
        for (const ch of ['phone', 'email']) if (k[ch] && k[ch] !== same[ch] && rec.links.some((o) => o !== same && o[ch] === k[ch])) { k[ch] = ''; k[`${ch}Status`] = ''; t.dupesPrevented++; }
        Object.assign(same, mergeLink(same, k)); listed.push(same.key); t.merged++; r.contacts.push({ ...view(same), action: 'already saved, updated' }); continue; }
      for (const ch of ['phone', 'email']) {
        if (k[ch] && rec.links.some((o) => o[ch] === k[ch])) { r.notes.push(`${k.name}: ${ch} ${k[ch]} is already on another contact for this lead, not added twice`); k[ch] = ''; k[`${ch}Status`] = ''; t.dupesPrevented++; }
      }
      if (!k.phone && !k.email) { t.dupesPrevented++; continue; }
      k.addedAt = nowIso();
      rec.links.push(k); listed.push(k.key); t.contactsAdded++;
      if (visible(k) && shown(k.phoneStatus)) t.phonesAdded++;
      if (visible(k) && shown(k.emailStatus)) t.emailsAdded++;
      r.contacts.push({ ...view(k), action: 'add' });
    }
    // keep the listed order first; contacts from earlier imports keep their place after them
    rec.links.sort((a, b) => { const x = listed.indexOf(a.key), y = listed.indexOf(b.key); return (x < 0 ? 1e6 : x) - (y < 0 ? 1e6 : y); });
    // admin-only research suggestions for this record
    for (const id of m.internal) {
      const c = file.contacts.get(id);
      if (!c) { r.notes.push(`Contact ${id} is not in the file`); t.unknownIds++; continue; }
      res.items.push(researchItemOf(c, { batch: file.batch, researchDate: file.researchDate, why: c.recordsOffice ? 'City records office: research only, never a sales contact' : 'Research suggestion for this record (Admin only)' }));
    }
    const uniq = [];
    for (const it of res.items) { const o = uniq.find((u) => u.key === it.key || (it.phone && u.phone === it.phone && u.name === it.name)); if (o) Object.assign(o, Object.fromEntries(Object.entries(it).filter(([, v]) => v !== '' && v != null))); else uniq.push(it); }
    res.items = uniq;
    r.internal = res.items.filter((i) => i.batch === file.batch).map((i) => ({ name: i.name, rating: i.rating, why: i.why }));
    t.internal += r.internal.length;
    for (const k of rec.links) {
      if (k.linkStatus === 'held') t.held++;
      else for (const ch of ['phone', 'email']) if (k[`${ch}Status`] === 'held') t.held++;
    }
    const pub = rec.links.filter(visible);
    const hasP = pub.some((k) => shown(k.phoneStatus)), hasE = pub.some((k) => shown(k.emailStatus));
    if (hasP) t.leadsWithPhone++;
    if (hasE) t.leadsWithEmail++;
    if (hasP && hasE) t.leadsWithBoth++;
    r.shown = pub.filter((k) => shown(k.phoneStatus) || shown(k.emailStatus)).length;
    if (JSON.stringify(rec) !== before) { rec.updatedAt = nowIso(); writes.set(lcKey, rec); }
    if (JSON.stringify(res) !== beforeRes) { res.updatedAt = nowIso(); writes.set(lrKey, res); }
    records.push(r);
  }
  // city records offices: admin research resources
  const offices = [...file.contacts.values()].filter((c) => c.recordsOffice);
  if (offices.length) {
    const cur = get('cimport:resources') ? structuredClone(get('cimport:resources')) : { items: [] };
    const before = JSON.stringify(cur);
    for (const c of offices) {
      const it = researchItemOf(c, { batch: file.batch, researchDate: file.researchDate, why: 'City records office: research only, never a sales contact' });
      const i = cur.items.findIndex((x) => x.key === it.key);
      if (i < 0) cur.items.push(it); else cur.items[i] = { ...cur.items[i], ...Object.fromEntries(Object.entries(it).filter(([, v]) => v !== '' && v != null)) };
    }
    if (JSON.stringify(cur) !== before) { cur.updatedAt = nowIso(); writes.set('cimport:resources', cur); }
  }
  t.unmatched = t.missing + t.ambiguous + t.conflict + t.skipped;
  t.offices = offices.length;
  return { records, totals: t, writes };
}
// What the admin sees of one link in the report.
const view = (k) => ({ key: k.key, ref: k.ref, name: k.name, about: k.about, role: k.roleType, kind: k.kind, rating: k.rating, phone: k.phone, phoneStatus: k.phoneStatus, phoneWhy: k.phoneWhy,
  email: k.email, emailStatus: k.emailStatus, emailWhy: k.emailWhy, linkStatus: k.linkStatus, linkWhy: k.linkWhy, sources: k.sourceUrls });

/* ---------- reading and writing ---------- */
// Contacts customers could see, for the source check.
export const toCheck = (file) => [...new Set(file.matches.flatMap((m) => m.candidates))].map((id) => file.contacts.get(id)).filter((c) => c && !c.recordsOffice && c.rating > 2 && (c.phone || c.email));

export async function upload(raw) {
  const p = parseFile(raw);
  const store = db();
  const prev = await store.get(`cimport:${p.batch}`);
  const fileHash = sha(JSON.stringify(toJsonFile(p))).slice(0, 16);
  const rec = { ...(prev || {}), batch: p.batch, researchDate: p.researchDate, file: toJsonFile(p), fileHash, uploadedAt: nowIso(), status: prev?.status === 'applied' ? 'applied' : 'uploaded',
    counts: { contacts: p.contacts.size, matches: p.matches.length, toCheck: toCheck(p).length, offices: [...p.contacts.values()].filter((c) => c.recordsOffice).length } };
  if (prev && prev.fileHash !== fileHash) delete rec.report;
  await store.set(`cimport:${p.batch}`, rec);
  return summaryOf(rec);
}
export const summaryOf = (r) => r && ({ batch: r.batch, researchDate: r.researchDate, uploadedAt: r.uploadedAt, status: r.status, counts: r.counts, appliedAt: r.appliedAt || null, rolledBackAt: r.rolledBackAt || null,
  dryRunAt: r.report?.at || null, totals: r.report?.totals || null, applied: r.applied || null });

async function loadFile(batch) {
  const r = await db().get(`cimport:${batchKey(batch)}`);
  if (!r?.file) throw new Error('That import was not found. Upload the file again.');
  return { rec: r, file: fromSaved(r.file) };
}

export async function runChecks(batch, ids, { fetchFn = fetch } = {}) {
  const { file } = await loadFile(batch);
  const want = new Set((ids || []).map(String));
  const list = toCheck(file).filter((c) => want.has(c.id)).slice(0, CHECK_PER_CALL);
  const out = await Promise.all(list.map(async (c) => { const r = await checkSources(c, { fetchFn }); await db().set(`cimport:${file.batch}:check:${c.id}`, r); return r; }));
  return out.map(({ pages, ...r }) => ({ ...r, pages: pages.map(({ url, ok, why }) => ({ url, host: hostOf(url), ok, why })) }));
}
export async function checksFor(batch) {
  const rows = await getAll(`cimport:${batchKey(batch)}:check:`);
  return new Map(rows.map((r) => [r.id, r]));
}

// Everything plan() needs from the database.
async function inputs(file) {
  const store = db();
  const items = (await store.get('leads:public'))?.items || [];
  const idx = leadIndex(items);
  const leadIds = [...new Set(file.matches.map((m) => findLead(m, idx).lead?.id).filter(Boolean))];
  const keys = [...leadIds.flatMap((id) => [`leadcontacts:${id}`, `leadresearch:${id}`]), 'cimport:resources'];
  const existing = new Map((await Promise.all(keys.map(async (k) => [k, await store.get(k)]))).filter(([, v]) => v));
  // numbers we already have for a business (enrichment and admin-entered contacts)
  const phoneOwners = new Map();
  const [recs, manual] = await Promise.all([getAll('contact:').catch(() => []), getAll('leadcontact:').catch(() => [])]);
  for (const r of [...recs, ...manual]) { const d = digits(r.phone); if (d && (r.name || r.company)) phoneOwners.set(d, r.name || r.company); }
  return { items, existing, checks: await checksFor(file.batch), phoneOwners };
}

export async function dryRun(batch) {
  const { rec, file } = await loadFile(batch);
  const p = plan({ file, ...(await inputs(file)) });
  const report = { at: nowIso(), fileHash: rec.fileHash, totals: p.totals, records: p.records, writes: [...p.writes.keys()] };
  await db().set(`cimport:${file.batch}`, { ...rec, report, status: rec.status === 'applied' ? 'applied' : 'dry-run' });
  return report;
}

export async function apply(batch) {
  return withLock('lock:cimport', async () => {
    const { rec, file } = await loadFile(batch);
    if (!rec.report || rec.report.fileHash !== rec.fileHash) throw new Error('Run the dry run first, then apply.');
    const store = db();
    const p = plan({ file, ...(await inputs(file)) });
    // rollback snapshot first: every record this apply changes, as it is now (null = did not exist)
    const snapKey = `cimport:${file.batch}:snap`;
    const snap = (await store.get(snapKey)) || { at: nowIso(), keys: {} };
    for (const k of p.writes.keys()) if (!(k in snap.keys)) snap.keys[k] = (await store.get(k)) ?? null;
    await store.set(snapKey, snap);
    for (const [k, v] of p.writes) await store.set(k, v);
    const applied = { at: nowIso(), totals: p.totals, written: p.writes.size };
    await store.set(`cimport:${file.batch}`, { ...rec, status: 'applied', appliedAt: applied.at, applied, report: { ...rec.report, totals: p.totals, records: p.records, at: applied.at, fileHash: rec.fileHash } });
    return applied;
  });
}

export async function rollback(batch) {
  return withLock('lock:cimport', async () => {
    const { rec, file } = await loadFile(batch);
    const store = db();
    const snapKey = `cimport:${file.batch}:snap`;
    const snap = await store.get(snapKey);
    if (!snap) throw new Error('There is nothing to undo for this import.');
    let restored = 0;
    for (const [k, v] of Object.entries(snap.keys)) { if (v == null) await store.del(k); else await store.set(k, v); restored++; }
    await store.del(snapKey);
    await store.set(`cimport:${file.batch}`, { ...rec, status: 'rolled-back', rolledBackAt: nowIso() });
    return { restored };
  });
}

export async function imports() {
  const rows = (await getAll('cimport:')).filter((r) => r && r.batch && r.file);
  return rows.sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt))).map(summaryOf);
}
export async function importReport(batch) {
  const { rec, file } = await loadFile(batch);
  const checks = await checksFor(file.batch);
  // the contacts customers could see, with their latest source check
  const toCheckList = toCheck(file).map((c) => { const k = checks.get(c.id); const ok = k && k.hash === contactHash(c);
    return { id: c.id, name: c.label, phone: normPhone(c.phone)?.pretty || '', email: c.email, sources: c.sourceUrls.map((u) => ({ url: u, host: hostOf(u) })),
      check: ok ? { checkedAt: k.checkedAt, phone: k.phone, email: k.email, phoneAt: k.phoneAt, emailAt: k.emailAt, pages: (k.pages || []).map((p) => ({ ...p, host: hostOf(p.url) })) } : null }; });
  return { ...summaryOf(rec), report: rec.report || null, toCheck: toCheckList, canUndo: !!(await db().get(`cimport:${rec.batch}:snap`)) };
}

/* ---------- admin review of held contacts ---------- */
export async function held() {
  const [recs, items] = await Promise.all([getAll('leadcontacts:'), db().get('leads:public')]);
  const leads = new Map((items?.items || []).map((l) => [l.id, l]));
  const groups = new Map();
  const add = (k, rec, ch, value, why) => {
    const g = groups.get(`${k.key}|${ch}`) || { key: k.key, channel: ch, value, name: k.name, about: k.about, role: k.roleType, rating: k.rating, notes: k.notes, sources: k.sourceUrls, evidence: k.evidence, why, records: [] };
    const l = leads.get(rec.leadId);
    g.records.push({ leadId: rec.leadId, ref: rec.ref, title: l?.title || '', address: l?.address || '' });
    groups.set(`${k.key}|${ch}`, g);
  };
  for (const rec of recs) for (const k of rec.links || []) {
    if (k.linkStatus === 'held') add(k, rec, 'link', k.name, k.linkWhy);
    for (const ch of ['phone', 'email']) if (k[`${ch}Status`] === 'held') add(k, rec, ch, k[ch], k[`${ch}Why`]);
  }
  return [...groups.values()].sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name));
}
// Approve or reject one held channel (or the link itself) on every lead that has it.
export async function review({ key, channel, decision, leadId }) {
  if (!['approved', 'rejected'].includes(decision)) throw new Error('Choose approve or reject.');
  if (!['phone', 'email', 'link'].includes(channel)) throw new Error('Unknown channel.');
  return withLock('lock:cimport', async () => {
    const store = db();
    let changed = 0;
    for (const rec of await getAll('leadcontacts:')) {
      if (leadId && rec.leadId !== leadId) continue;
      let hit = false;
      for (const k of rec.links || []) {
        if (k.key !== key || k[`${channel}Status`] === undefined) continue;
        if (k[`${channel}Status`] !== 'held') continue;
        k[`${channel}Status`] = decision; k[`${channel}ReviewedAt`] = nowIso(); hit = true; changed++;
      }
      if (hit) { rec.updatedAt = nowIso(); await store.set(`leadcontacts:${rec.leadId}`, rec); }
    }
    return { changed };
  });
}

// Admin view of one lead: every researched contact, held ones and research suggestions included.
export async function leadView(leadId) {
  const [rec, res] = await Promise.all([db().get(`leadcontacts:${leadId}`), db().get(`leadresearch:${leadId}`)]);
  return { contacts: (rec?.links || []).map(view), research: res?.items || [] };
}
export async function resources() { return (await db().get('cimport:resources'))?.items || []; }

/* ---------- next research batch: leads that still need contacts ---------- */
// The same format as an import file, so the next batch of research can be filled in and uploaded.
// Permit and planning records only: homeowner complaints never get a researched contact.
export async function researchRequest({ limit = 200 } = {}) {
  const store = db();
  const items = (await store.get('leads:public'))?.items || [];
  const have = new Set((await getAll('leadcontacts:')).filter((r) => (r.links || []).some((k) => visible(k) && (shown(k.phoneStatus) || shown(k.emailStatus)))).map((r) => r.leadId));
  const manual = new Set((await getAll('leadcontact:')).map((m) => m.leadId));
  const rows = items.filter((l) => ['kcp', 'opp', 'opdev', 'olathe', 'olplan', 'ray'].includes(prefixOf(l)) && !have.has(l.id) && !manual.has(l.id))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, limit);
  return {
    batch: `revantage-kc-request-${new Date().toISOString().slice(0, 10)}`, research_date: null,
    instructions: 'Research request from Revantage KC. Fill "contacts" (id, priority, context, contact, phone, email, notes, source_urls, phone_tested, email_tested, records_office) and, for each record below, candidate_contact_ids (customers may see, best first) and internal_only_ids (Admin only). Only published business contacts with a source page; never guess, never private homeowners.',
    contacts: [],
    matches: rows.map((l) => ({ jurisdiction: JUR_NAME[JUR_OF_PREFIX[prefixOf(l)]], record_id: normRef(l.ref || String(l.id).slice(prefixOf(l).length + 1)), record_type: 'permit_or_planning',
      label: str(l.title, 120), address: streetPart(l.address), candidate_contact_ids: [], internal_only_ids: [] })),
  };
}

/* ---------- pasting a table (Admin → Import contacts → Paste a table) ---------- */
// Turns a table copied from a spreadsheet (tab-separated, first row = headers) into the same
// import file. Each row is one contact on one record. The record ID finds the lead; a row whose
// ID matches no lead, or more than one, is listed as skipped and never guessed.
// Columns are found by their header words: Score, Record, Lead, Connection (or Match/Use),
// Contact (or Company + Person + Job title), Phone, Email, Notes (or Caution/Purpose), Source 1…N.
// Connection "Hold" (or Review) waits for admin approval; "Research" or "Records" stays admin-only.
const HEAD = [
  ['score', /^(score|priority|rating)\b/i], ['record', /^record( id)?$|^record id|^permit|^case/i], ['lead', /^(lead|project)\b/i],
  ['conn', /^(connection|match|use|status)\b/i], ['contact', /^contact$/i], ['company', /^company/i], ['person', /^(person|buyer)/i], ['title', /^(job )?title|^role/i],
  ['phone', /phone/i], ['email', /e-?mail/i], ['notes', /^(notes?|caution|purpose)|caution or purpose/i],
];
const jurOfRecord = (r) => { const t = String(r || '').trim().toUpperCase();
  return /^311\b/.test(t) || /^C[A-Z]{3}-\d{4}-/.test(t) ? 'kcmo' : /^(PDP|DEV|PLT|REZ|SUP)\d{4}-|^PROP-|^BLD-/.test(t) ? 'op' : /^(BR|RZ|PR|FP|PAR|LDP|BC)\d\d-/.test(t) ? 'olathe' : /^C?\d{5,6}$/.test(t) ? 'raymore' : ''; };
export function fromTable(text, items, { date = nowIso().slice(0, 10) } = {}) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (lines.length < 2) throw new Error('Paste the whole table, with its header row on top.');
  if (!lines[0].includes('\t')) throw new Error('Copy the table straight from the spreadsheet (the columns must be tab-separated).');
  if (lines.length > 3000) throw new Error('Too many rows for one paste (3,000 max).');
  const head = lines[0].split('\t').map((h) => h.trim());
  const col = {};
  head.forEach((h, i) => { if (!h) return; if (/^source\b(?! set)|^url/i.test(h)) (col.src ||= []).push(i); else for (const [k, re] of HEAD) if (col[k] == null && re.test(h)) { col[k] = i; break; } });
  if (col.record == null) throw new Error('The table needs a Record column (the permit or case ID) so rows can be matched to leads.');
  if (col.contact == null && col.company == null) throw new Error('The table needs a Contact or Company column.');
  const byRef = new Map();
  for (const l of items || []) {
    const pre = prefixOf(l); if (!JUR_OF_PREFIX[pre]) continue;
    for (const r of new Set([normRef(String(l.id).slice(pre.length + 1)), normRef(l.ref)])) if (r) { const a = byRef.get(r) || []; if (!a.includes(l)) a.push(l); byRef.set(r, a); }
  }
  const contacts = new Map(), recs = new Map(), skipped = [];
  lines.slice(1).forEach((line, n) => {
    const v = line.split('\t'); const g = (k) => (col[k] == null ? '' : str(v[col[k]], 1000));
    const rec = g('record'), lead = g('lead');
    const found = byRef.get(normRef(rec)) || [];
    // Not in the lead list yet (a newer permit): kept when the ID shows the city and the Lead column is a
    // street address, so the dry run can still confirm it against the live lead; otherwise skipped.
    const later = !found.length && jurOfRecord(rec) && /^\d+\s+\S/.test(lead) ? { id: `?${jurOfRecord(rec)}-${normRef(rec)}`, ref: rec, title: lead, address: lead, later: jurOfRecord(rec) } : null;
    if (later) found.push(later);
    if (!rec || found.length !== 1) { skipped.push({ row: n + 2, record: rec, lead, why: !rec ? 'No record ID' : found.length ? `${found.length} leads share this ID` : 'No lead has this record ID' }); return; }
    const conn = g('conn').toLowerCase();
    const label = g('contact') || [g('company'), g('person'), g('title')].filter(Boolean).join(' • ');
    const phone = g('phone'), email = g('email').toLowerCase();
    if (!label || (!phone && !email && !/research|record/.test(conn))) { skipped.push({ row: n + 2, record: rec, lead, why: 'No contact, phone or email' }); return; }
    const score = Math.round(Number(g('score')));
    const office = /research|record/.test(conn);
    const rating = office ? 2 : /hold|review/.test(conn) ? 4 : Math.max(5, Math.min(10, Number.isFinite(score) && score > 0 ? score : 7));
    const k = `${label.toLowerCase()}|${digits(phone)}|${email}`;
    let c = contacts.get(k);
    const urls = (col.src || []).map((i) => str(v[i], 600)).filter(http);
    if (!c) { c = { id: contacts.size + 1, priority: rating, context: lead, contact: label, phone: phone || null, email: email || null, notes: g('notes') || (office ? 'Research lead only.' : ''), source_urls: urls.slice(0, 8), phone_tested: false, email_tested: false, records_office: office }; contacts.set(k, c); }
    else { if (rating > c.priority && !c.records_office) c.priority = rating; c.source_urls = [...new Set([...c.source_urls, ...urls])].slice(0, 8); }
    const l = found[0]; const list = recs.get(l.id) || { l, ids: [] };
    if (!list.ids.includes(c.id)) list.ids.push(c.id);
    recs.set(l.id, list);
  });
  const byId = new Map([...contacts.values()].map((c) => [c.id, c]));
  const matches = [...recs.values()].map(({ l, ids }) => {
    const jur = l.later || JUR_OF_PREFIX[prefixOf(l)];
    const sorted = [...ids].sort((a, b) => (byId.get(b).priority > 4) - (byId.get(a).priority > 4) || ids.indexOf(a) - ids.indexOf(b));
    return { jurisdiction: JUR_NAME[jur], record_id: l.ref || String(l.id).slice(prefixOf(l).length + 1), record_type: prefixOf(l) === 'kc311' || /^311/.test(l.ref) ? '311' : 'permit_or_planning',
      label: String(l.title || '').replace(/^[^:]*:\s*/, ''), address: streetPart(l.address), candidate_contact_ids: sorted.filter((id) => !byId.get(id).records_office), internal_only_ids: sorted.filter((id) => byId.get(id).records_office) };
  });
  if (!matches.length) throw new Error(`None of the ${lines.length - 1} rows matched a lead by record ID.`);
  const file = { batch: `table-${date.replace(/-/g, '')}-${sha(text).slice(0, 6)}`, research_date: date, instructions: 'Pasted in Admin from a research table.', contacts: [...contacts.values()], matches };
  return { file, rows: lines.length - 1, skipped };
}

// Admin route: converts the pasted table and uploads it like a file.
export async function uploadTable(text) {
  const items = (await db().get('leads:public'))?.items || [];
  const { file, rows, skipped } = fromTable(text, items);
  return { import: await upload(JSON.stringify(file)), rows, skipped };
}
