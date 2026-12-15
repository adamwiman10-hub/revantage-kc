// Readers for official project records: who is on a permit, who applied for a
// development case, which business is licensed at an address. All free public
// government sources. Nothing here guesses: a name is used only when the record
// itself lists it.
//
//   KCMO permits      CompassKC (EnerGov self-service): the permit's contact list
//                     (licensed contractor, applicant, owner, architect)
//   Overland Park     Planning Commission and City Council agendas list
//   development       "Application made by ..." for every case number
//   KCMO addresses    Business License Holders (data.kcmo.org): businesses
//                     licensed at the exact street address
//
// Overland Park's and Olathe's permit portals ask browsers to pass a bot check,
// so their permit contact lists are not read automatically.

const UA = 'RevantageKC/1.0 (contact research for Kansas City contractors; +https://revantagekc.netlify.app)';
const timeout = (ms) => AbortSignal.timeout(ms);
const clean = (s, n = 120) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/* ---------- EnerGov self-service (CompassKC) ---------- */
export const ENERGOV = {
  kcmo: { host: 'https://compasskc.kcmo.org', tenantId: '7', tenant: 'KansasCityMOProd', label: 'CompassKC (City of Kansas City, MO)' },
};
const egApi = (site) => `${site.host}/energov_prod/selfservice/api`;
const egHeaders = (site) => ({ 'content-type': 'application/json;charset=UTF-8', accept: 'application/json', 'user-agent': UA,
  tenantId: site.tenantId, tenantName: site.tenant, 'Tyler-TenantUrl': site.tenant, 'Tyler-Tenant-Culture': 'en-US' });
export const permitPage = (site, caseId) => `${site.host}/EnerGov_Prod/SelfService#/permit/${caseId}`;

let criteria = null; // the site's blank search form, fetched once per run
async function egCriteria(site, fetchFn) {
  if (criteria?.site === site.host) return structuredClone(criteria.body);
  const r = await fetchFn(`${egApi(site)}/energov/search/criteria`, { headers: egHeaders(site), signal: timeout(15000) });
  if (!r.ok) throw new Error(`${new URL(site.host).host} answered ${r.status}`);
  const b = (await r.json())?.Result;
  if (!b) throw new Error('the permit site sent no search form');
  criteria = { site: site.host, body: b };
  return structuredClone(b);
}

// One permit by its number: { caseId, number, type, workclass, status, project, description, address, url }.
export async function findPermit(site, number, { fetchFn = fetch } = {}) {
  const c = await egCriteria(site, fetchFn);
  Object.assign(c, { Keyword: number, ExactMatch: true, SearchModule: 1, FilterModule: 2, PageNumber: 1, PageSize: 5, SortBy: 'relevance', SortAscending: true });
  for (const k of Object.keys(c)) if (/Criteria$/.test(k) && c[k] && typeof c[k] === 'object') Object.assign(c[k], { PageNumber: 1, PageSize: 5, SortBy: 'relevance' });
  const r = await fetchFn(`${egApi(site)}/energov/search/search`, { method: 'POST', headers: egHeaders(site), body: JSON.stringify(c), signal: timeout(20000) });
  if (!r.ok) throw new Error(`permit search answered ${r.status}`);
  const hit = ((await r.json())?.Result?.EntityResults || []).find((e) => String(e.CaseNumber).toUpperCase() === String(number).toUpperCase());
  if (!hit) return null;
  return { caseId: hit.CaseId, number: hit.CaseNumber, type: clean(hit.CaseType), workclass: clean(hit.CaseWorkclass), status: clean(hit.CaseStatus),
    project: clean(hit.ProjectName), description: clean(hit.Description, 300), address: clean(hit.AddressDisplay), url: permitPage(site, hit.CaseId) };
}

// "Aaron" + "AARON MORRIS" -> "Aaron Morris"
export function personName(first, last) {
  const f = clean(first, 40), l = clean(last, 60);
  const full = (l.toUpperCase().startsWith(f.toUpperCase() + ' ') ? l : [f, l].filter(Boolean).join(' ')).replace(/\s*-?\s*master record\b/i, '');
  return clean(full, 80).toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bMc([a-z])/g, (m, c) => `Mc${c.toUpperCase()}`);
}

// The contacts the city lists on a permit: [{ type, company, person }].
export async function permitContacts(site, caseId, { fetchFn = fetch } = {}) {
  const r = await fetchFn(`${egApi(site)}/energov/entity/contacts/search/search`, { method: 'POST', headers: egHeaders(site),
    body: JSON.stringify({ EntityId: caseId, ModuleId: 1, PageNumber: 1, PageSize: 20, SortField: '', IsSortedInAscendingOrder: true }), signal: timeout(20000) });
  if (!r.ok) throw new Error(`permit contacts answered ${r.status}`);
  const b = await r.json();
  return (b?.Result || []).map(contactOf).filter((x) => x.company || x.person);
}
// One permit contact: { type, company, person, email }. Clerks sometimes type the
// applicant's email into a name box; it is kept as the email written on the permit.
const EMAIL_IN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/;
const nameWords = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !/^(llc|inc|co|corp|ltd|the|and)$/.test(w));
export function contactOf(x) {
  const company = clean(x.GlobalEntityName);
  const raw = `${x.FirstName || ''} ${x.LastName || ''}`;
  const email = (raw.match(EMAIL_IN) || [''])[0].toLowerCase();
  const strip = (v) => String(v || '').replace(EMAIL_IN, ' ').trim();
  let person = personName(strip(x.FirstName), strip(x.LastName));
  // a "person" that is really the company name again is dropped
  const cw = new Set(nameWords(company));
  if (person && (looksLikeBusiness(person) || (nameWords(person).length && nameWords(person).every((w) => cw.has(w))))) person = '';
  return { type: clean(x.ContactTypeName, 60), company, person, email };
}

// What a contact type on a permit means for a subcontractor.
// decision: the party that hires subcontractors or buys the work.
export function permitRole(type) {
  const t = String(type || '');
  if (/contractor|builder/i.test(t)) return { relationship: 'Licensed contractor on the permit', decision: true, rank: 1 };
  if (/developer/i.test(t)) return { relationship: 'Developer on the permit', decision: true, rank: 1 };
  if (/tenant|business(?!.*contractor)/i.test(t)) return { relationship: 'Business on the permit', decision: true, rank: 2 };
  if (/owner/i.test(t)) return { relationship: 'Property owner on the permit', decision: true, rank: 3 };
  if (/applicant/i.test(t)) return { relationship: 'Permit applicant', decision: false, rank: 4 };
  if (/architect|engineer|design/i.test(t)) return { relationship: 'Architect or engineer on the permit', decision: false, rank: 5 };
  return { relationship: `${clean(t, 40) || 'Contact'} on the permit`, decision: false, rank: 6 };
}

/* ---------- Overland Park planning agendas ---------- */
const CIVIC = 'https://opkansas.civicweb.net';
const CASE_RE = /\b[A-Z]{2,4}\d{4}-\d{5}\b/g;
const IS_CASE = /\b[A-Z]{2,4}\d{4}-\d{5}\b/;
export const htmlText = (h) => String(h || '').replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&[a-z]+;/g, ' ')
  .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

// From agenda text: case number -> { applicant, project }. An agenda item reads
// "Final Plat - PLT2026-00053 - CityPlace Eighth Plat - Vicinity of ... Application
// made by TGC Group. (Related Case No. PLT2019-00015)." The heading can also sit on
// its own line just above the description.
export function parseAgenda(lines) {
  const out = new Map();
  let pending = [];
  for (const line of lines) {
    const cases = [...line.matchAll(CASE_RE)].map((m) => m[0]);
    const made = line.match(/Application made by\s+(.+?)\.\s*(?:\(|$)/i);
    if (!made) { if (cases.length && line.length < 120) pending = cases; else if (line.length > 200) pending = []; continue; }
    const before = line.slice(0, made.index);
    const own = [...before.matchAll(CASE_RE)].map((m) => m[0]);
    const primary = own.length ? own : pending;
    const related = [...line.slice(made.index).matchAll(CASE_RE)].map((m) => m[0]);
    const parts = before.split(/\s+-\s+/).map((x) => x.trim()).filter(Boolean);
    const idx = parts.findIndex((x) => IS_CASE.test(x));
    const project = clean(parts.slice(idx + 1).find((x) => !/^Vicinity/i.test(x) && !IS_CASE.test(x)) || '', 120);
    const applicant = clean(made[1], 120);
    for (const c of primary) if (!out.has(c)) out.set(c, { applicant, project, related: related.filter((r) => r !== c) });
    // Older related cases (a rezoning from 1994) belong to someone else, so they
    // are not given this applicant.
    pending = [];
  }
  return out;
}

// Reads the latest Planning Commission and City Council agendas. Returns
// Map(case -> { applicant, project, url, meeting }).
export async function opAgendaApplicants({ fetchFn = fetch, meetings = 8 } = {}) {
  const get = async (u) => { const r = await fetchFn(u, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: timeout(20000) }); if (!r.ok) throw new Error(`${new URL(u).host} answered ${r.status}`); return r.text(); };
  const list = await get(`${CIVIC}/Portal/MeetingTypeList.aspx`);
  const ids = [...list.matchAll(/MeetingInformation\.aspx\?Id=(\d+)">((?:Planning Commission|Mayor and Council)[^<]*)/g)].map((m) => ({ id: m[1], name: clean(m[2]) }));
  const seen = new Set(); const pick = ids.filter((m) => !seen.has(m.id) && seen.add(m.id)).slice(0, meetings);
  const all = new Map();
  for (const m of pick) {
    try {
      const page = `${CIVIC}/Portal/MeetingInformation.aspx?Id=${m.id}`;
      const html = await get(page);
      const doc = html.match(/\/document\/\d+\/[^"' <>]+/);
      if (!doc) continue;
      const text = await get(CIVIC + doc[0].replace(/&amp;/g, '&'));
      for (const [c, v] of parseAgenda(htmlText(text))) if (!all.has(c)) all.set(c, { ...v, url: page, meeting: m.name });
    } catch { /* one agenda failing does not stop the rest */ }
  }
  return all;
}

/* ---------- KCMO business licenses at an address ---------- */
const streetKey = (s) => String(s || '').toUpperCase().replace(/[.,#]/g, ' ').replace(/\b(STREET)\b/g, 'ST').replace(/\b(AVENUE)\b/g, 'AVE').replace(/\b(ROAD)\b/g, 'RD').replace(/\b(DRIVE)\b/g, 'DR')
  .replace(/\b(BOULEVARD)\b/g, 'BLVD').replace(/\b(PARKWAY)\b/g, 'PKWY').replace(/\b(TERRACE)\b/g, 'TER').replace(/\b(PLACE)\b/g, 'PL').replace(/\b(COURT)\b/g, 'CT')
  .replace(/\b(NORTH)\b/g, 'N').replace(/\b(SOUTH)\b/g, 'S').replace(/\b(EAST)\b/g, 'E').replace(/\b(WEST)\b/g, 'W').replace(/\s+/g, ' ').trim();
export { streetKey };
// Businesses holding a current Kansas City license at this street address.
export async function kcmoLicensesAt(street, { fetchFn = fetch } = {}) {
  const k = streetKey(street);
  if (!/^\d+\s+\S/.test(k)) return [];
  const u = new URL('https://data.kcmo.org/resource/pnm4-68wg.json');
  u.searchParams.set('$where', `upper(address) = '${k.replace(/'/g, "''")}' AND upper(city) = 'KANSAS CITY'`);
  u.searchParams.set('$limit', '25');
  const r = await fetchFn(u, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: timeout(15000) });
  if (!r.ok) throw new Error(`data.kcmo.org answered ${r.status}`);
  const rows = await r.json();
  const seen = new Set();
  // Sole proprietors are listed under the owner's own name: those are people, not
  // businesses, so only names that read as a business are kept.
  return rows.map((x) => [x.dba_name, x.business_name].map((n) => clean(n)).find(looksLikeBusiness)).filter((n) => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
}
const BIZ_WORD = /\b(LLC|L\.L\.C|INC|CORP|CORPORATION|CO|COMPANY|LTD|LP|LLP|PC|PLLC|PA|GROUP|SERVICES?|ENTERPRISES?|HOLDINGS|PROPERTIES|MANAGEMENT|PARTNERS|ASSOCIATES|CONSTRUCTION|BUILDERS?|HOMES|CONTRACTORS?|RESTAURANT|CAFE|BAR|GRILL|KITCHEN|SALON|SPA|STORE|SHOP|MARKET|CHURCH|CLINIC|CENTER|CENTRE|STUDIO|BAKERY|DENTAL|CHIROPRACTIC|AUTO|MOTORS|HOTEL|INN|FITNESS|DESIGN|REALTY|APARTMENTS|BREWING|BREWERY|PIZZA|BBQ|FOODS?|SUPPLY|INDUSTRIES|SOLUTIONS|SYSTEMS|TECHNOLOGIES|HEALTH|CARE|ACADEMY|SCHOOL|BANK|INSURANCE|AGENCY|FOUNDATION|TRUST|LOUNGE|BOUTIQUE|GALLERY|THEATRE|THEATER|DELI|TACOS?|WAREHOUSE|LOGISTICS|PHARMACY)\b/i;
export const looksLikeBusiness = (n) => !!n && BIZ_WORD.test(n);
