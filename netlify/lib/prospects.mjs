// Businesses to invite as customers: contractors and service companies that
// hold a Kansas City, Missouri business license (data.kcmo.org, dataset
// pnm4-68wg, public record). Only business details the city publishes:
// name, trade and business address. No personal contact details.
import { db, getAll } from './core.mjs';

const UA = 'RevantageKC/1.0 (outreach list for Kansas City small businesses; +https://revantagekc.netlify.app)';
const URL_ = 'https://data.kcmo.org/resource/pnm4-68wg.json';

// The city's business types (NAICS descriptions) for each trade we serve.
export const PROSPECT_TYPES = {
  construction: ['Commercial and Institutional Building Construction', 'Residential Remodelers', 'New Single-Family Housing Construction (except For-Sale Builders)', 'New Multifamily Housing Construction (except For-Sale Builders)', 'Industrial Building Construction', 'Framing Contractors', 'Drywall and Insulation Contractors', 'Flooring Contractors', 'Tile and Terrazzo Contractors', 'Glass and Glazing Contractors', 'Siding Contractors', 'Other Building Finishing Contractors', 'All Other Specialty Trade Contractors'],
  concrete: ['Poured Concrete Foundation and Structure Contractors', 'Highway Street and Bridge Construction'],
  masonry: ['Masonry Contractors', 'Other Foundation Structure and Building Exterior Contractors'],
  hvac: ['Plumbing Heating and Air-Conditioning Contractors'],
  electrical: ['Electrical Contractors and Other Wiring Installation Contractors', 'Other Building Equipment Contractors'],
  roofing: ['Roofing Contractors'],
  landscaping: ['Landscaping Services'],
  cleaning: ['Janitorial Services', 'Carpet and Upholstery Cleaning Services'],
  excavation: ['Site Preparation Contractors', 'Water and Sewer Line and Related Structures Construction', 'Other Heavy and Civil Engineering Construction', 'Power and Communication Line and Related Structures Construction'],
  cabinets: ['Finish Carpentry Contractors'],
  metal: ['Structural Steel and Precast Concrete Contractors'],
  security: ['Security Guards and Patrol Services', 'Security Systems Services (except Locksmiths)'],
  pest: ['Exterminating and Pest Control Services'],
  waste: ['Solid Waste Collection', 'All Other Miscellaneous Waste Management Services'],
  it: ['Computer Systems Design Services', 'Custom Computer Programming Services', 'Computer Facilities Management Services', 'Other Computer Related Services'],
};
const TYPE_TRADE = Object.fromEntries(Object.entries(PROSPECT_TYPES).flatMap(([t, list]) => list.map((x) => [x, t])));

const title = (s) => String(s || '').toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(Llc|Kc|Hvac|Ii|Iii|Usa)\b/g, (w) => w.toUpperCase()).replace(/'S\b/g, "'s").trim();
const norm = (s) => String(s || '').toLowerCase().replace(/\b(llc|inc|co|corp|company|the)\b|[^a-z0-9]/g, '');

// North of the Missouri River: KC North, Gladstone, NKC, Liberty, Parkville,
// Riverside, Platte City, Smithville, Kearney, Excelsior Springs and nearby.
const NORTHLAND = new Set(['64116', '64117', '64118', '64119', '64150', '64151', '64152', '64153', '64154', '64155', '64156', '64157', '64158', '64161', '64163', '64164', '64165', '64166', '64167', '64168', '64068', '64069', '64060', '64089', '64079', '64024', '64048', '64098', '64062', '64072', '64454', '64439', '64444', '64477', '64492']);
export const areaOf = (zip) => NORTHLAND.has(zip) ? 'northland' : /^66[012]/.test(zip) ? 'kansas' : /^64[01]/.test(zip) ? 'missouri' : 'other';
const BIZ = /\b(llc|l\.l\.c|inc|corp|co|company|services?|construction|contracting|contractors?|roofing|concrete|plumbing|electric|heating|cooling|lawn|landscap|cleaning|janitorial|pest|security|solutions|group|enterprises?|builders?|homes|remodel|exteriors?|systems|kc|of)\b/i;
export function toProspect(r) {
  // Sole owners often list their own name as the trade name; show the
  // business name when only the other one looks like a business.
  let name = r.dba_name || r.business_name || '', other = r.business_name && r.dba_name && norm(r.business_name) !== norm(r.dba_name) ? r.business_name : '';
  if (other && BIZ.test(other) && !BIZ.test(name)) [name, other] = [other, name];
  const zip = String(r.zipcode || '').slice(0, 5);
  return {
    id: String(r.id),
    name: title(name),
    legal: other && BIZ.test(other) ? title(other) : '', // owners' personal names are left out
    kcArea: /^(64[01]|66[012])/.test(zip),
    area: areaOf(zip),
    type: r.business_type || '',
    trade: TYPE_TRADE[r.business_type] || 'other',
    address: title(r.address),
    city: title(r.city), state: r.state || '', zip,
    licensedThrough: /^\d{8}$/.test(r.valid_license_for || '') ? `${r.valid_license_for.slice(0, 4)}-${r.valid_license_for.slice(4, 6)}-${r.valid_license_for.slice(6)}` : '',
  };
}

// Kansas City area only (Missouri and Kansas), licensed this year or last.
export async function fetchProspects(trade, { year = new Date().getFullYear() } = {}) {
  const types = PROSPECT_TYPES[trade];
  if (!types) throw new Error('Pick a trade');
  const u = new URL(URL_);
  u.searchParams.set('$where', `business_type in (${types.map((t) => `'${t.replace(/'/g, "''")}'`).join(',')}) AND state in ('MO','KS') AND valid_license_for >= '${year - 1}1231'`);
  u.searchParams.set('$order', 'valid_license_for DESC, dba_name');
  u.searchParams.set('$limit', '3000');
  let r;
  try { r = await fetch(u, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw new Error(e.name === 'TimeoutError' ? 'data.kcmo.org took too long to answer' : 'could not reach data.kcmo.org'); }
  if (!r.ok) throw new Error(`data.kcmo.org answered ${r.status}`);
  const seen = new Set();
  return (await r.json()).map(toProspect).filter((p) => p.name && !seen.has(norm(p.name)) && seen.add(norm(p.name)))
    .sort((a, b) => b.kcArea - a.kcArea || a.name.localeCompare(b.name));
}

// Adds what you've marked (contacted, not a fit, signed up) and flags
// businesses that are already customers.
export async function withStatus(list) {
  const marks = Object.fromEntries((await getAll('prospect:')).map((m) => [m.id, m]));
  const customers = new Set((await getAll('cust:')).map((c) => norm(c.profile?.business_name)).filter(Boolean));
  return list.map((p) => ({ ...p, mark: marks[p.id] || null, customer: customers.has(norm(p.name)) || customers.has(norm(p.legal)) }));
}

export const PROSPECT_STATUS = { contacted: 'Contacted', replied: 'Replied', 'not-a-fit': 'Not a fit', customer: 'Signed up' };
export async function markProspect(p, status, note = '') {
  if (!status) return db().del(`prospect:${p.id}`);
  if (!PROSPECT_STATUS[status]) throw new Error('Unknown status');
  const m = { id: p.id, name: String(p.name || '').slice(0, 200), trade: String(p.trade || '').slice(0, 30), status, note: String(note).slice(0, 500), at: new Date().toISOString() };
  await db().set(`prospect:${p.id}`, m);
  return m;
}
