// Private-work leads from Kansas City, MO open data (data.kcmo.org), pulled
// once a day:
//   - City Issued Permits (w8jz-wjgn): new businesses getting a business
//     license, commercial spaces about to open, commercial construction and
//     demolition.
//   - 311 Reported Issues (d4px-6rwg): problems a property owner usually has
//     to hire someone to fix (sewer backups, yard line leaks, property
//     maintenance violations, weeds, rats, rental inspections, sidewalks).
//   - Overland Park, KS building permits (city ArcGIS layer): commercial
//     construction, tenant finish, demolition, new homes, pools and additions.
// Each lead lists the trades it fits so it can be passed to the right
// customer. These are public records with no names or phone numbers.
import { db } from './core.mjs';

const UA = 'RevantageKC/1.0 (leads for Kansas City small businesses; +https://revantagekc.netlify.app)';
const API = 'https://data.kcmo.org/resource';
const DAYS = 21;

// Permit rules: [test, lead type, trades, tip]
const PERMIT_RULES = [
  [(r) => /Business License/i.test(r.work_class), 'New business opening', ['it', 'cleaning', 'security', 'pest', 'printing'], 'A new business just got its license for this address. New tenants often need IT, cleaning, security and signs.'],
  [(r) => /Certificate of Occupancy \(Commercial\)/i.test(r.permit_type), 'Commercial space about to open', ['cleaning', 'it', 'security', 'landscaping', 'pest'], 'This space is getting its occupancy permit, so it opens soon and will need ongoing services.'],
  [(r) => /Demolition \(Commercial\)/i.test(r.permit_type), 'Commercial demolition', ['excavation', 'waste', 'concrete'], 'A commercial building is coming down. Hauling, grading and new concrete usually follow.'],
  [(r) => /Building \(Commercial\)/i.test(r.permit_type) && /New|Addition/i.test(r.work_class), 'Commercial construction', ['concrete', 'construction', 'electrical', 'hvac', 'roofing', 'masonry', 'excavation', 'landscaping', 'cleaning'], 'New commercial building or addition. The builder will need subcontractors, and the owner will need cleanup and grounds work at the end.'],
  [(r) => /Building \(Commercial\)/i.test(r.permit_type) && /Renovation|Remodel|Alteration|Interior|Site Improvement/i.test(r.work_class), 'Commercial remodel', ['construction', 'electrical', 'hvac', 'concrete', 'cleaning'], 'A commercial space is being remodeled or the site improved. Ask the owner or builder who is doing the trade work.'],
];

// 311 rules by sub type (or type): [test, lead type, trades, tip]
const ISSUE_RULES = [
  [(r) => /Sewer Backup/i.test(r.issue_sub_type), 'Sewer backup reported', ['hvac'], 'A sewer backup was reported here. If the problem is on the private line, the owner needs a plumber.'],
  [(r) => /Street\/Yard Leak|Pipeline Repair Referral/i.test(r.issue_sub_type), 'Water line leak', ['hvac', 'excavation'], 'A water leak was reported. In Kansas City the line from the meter to the house is the owner\'s to fix.'],
  [(r) => /Damaged Sidewalk/i.test(r.issue_sub_type), 'Damaged sidewalk', ['concrete'], 'A damaged sidewalk was reported. Some repairs fall to the property owner.'],
  [(r) => /Rental Property/i.test(r.issue_sub_type), 'Rental inspection requested', ['construction', 'hvac', 'electrical', 'pest'], 'A rental inspection was requested. Landlords often need repairs to pass.'],
  [(r) => /Other Property Maintenance|Open to Entry/i.test(r.issue_sub_type), 'Property maintenance violation', ['construction', 'roofing'], 'The city was told this property needs repairs. The owner may be ordered to fix it.'],
  [(r) => /^Weeds$/i.test(r.issue_sub_type), 'Overgrown property', ['landscaping'], 'Weeds or tall grass were reported. The owner can be fined if it is not cut.'],
  [(r) => /Litter and Trash/i.test(r.issue_sub_type), 'Trash on property', ['waste', 'landscaping'], 'Trash on the property was reported. The owner needs it cleaned up.'],
  [(r) => /Rats/i.test(r.issue_sub_type), 'Rats reported', ['pest'], 'Rats were reported at or near this address.'],
];

// Overland Park permit rules: [test, lead type, trades, tip]
const OP_URL = 'https://services1.arcgis.com/YQsWDBr0DjMtoTQo/arcgis/rest/services/Building_Permits/FeatureServer/0/query';
const OP_RULES = [
  [(a) => /Commercial/i.test(a.PermitType) && /Demolition/i.test(a.WorkClass), 'Commercial demolition', ['excavation', 'waste', 'concrete'], 'A commercial building is coming down. Hauling, grading and new concrete usually follow.'],
  [(a) => /Commercial/i.test(a.PermitType) && /^New/i.test(a.WorkClass), 'Commercial construction', ['concrete', 'construction', 'electrical', 'hvac', 'roofing', 'masonry', 'excavation', 'landscaping', 'cleaning'], 'New commercial building. The builder will need subcontractors, and the owner will need cleanup and grounds work at the end.'],
  [(a) => /Commercial/i.test(a.PermitType) && /Tenant|Remodel|Addition/i.test(a.WorkClass), 'Commercial remodel', ['construction', 'electrical', 'hvac', 'cleaning', 'it', 'security'], 'A commercial space is being finished or remodeled for a tenant. The new tenant will likely need IT, security and cleaning too.'],
  [(a) => /Commercial/i.test(a.PermitType) && /Fence/i.test(a.WorkClass), 'Commercial fence', ['construction'], 'A business is putting up a fence or wall.'],
  [(a) => /Residential/i.test(a.PermitType) && /New Single Family|New Two Family|New Multi/i.test(a.WorkClass), 'New home being built', ['concrete', 'landscaping', 'cleaning', 'construction'], 'A new home is going up. Builders hire out flatwork, fences, landscaping and final cleaning.'],
  [(a) => /Residential/i.test(a.PermitType) && /Pool|Spa/i.test(a.WorkClass), 'Pool going in', ['construction', 'concrete', 'landscaping', 'electrical'], 'A pool is being installed. Pools need a code-compliant fence, plus patio, landscaping and electrical work.'],
  [(a) => /Residential/i.test(a.PermitType) && /Addition/i.test(a.WorkClass) && (a.Valuation || 0) >= 50000, 'Home addition', ['concrete', 'roofing', 'electrical', 'hvac', 'cleaning'], 'A large home addition. The general contractor may need subs.'],
];
const titleCase = (s) => String(s).replace(/\b([A-Z])([A-Z]+)\b/g, (_, f, r) => f + r.toLowerCase()).replace(/(\d)(ST|ND|RD|TH)\b/g, (_, d, x) => d + x.toLowerCase());

export function opLeads(features) {
  const out = [];
  for (const { attributes: a } of features) {
    const rule = OP_RULES.find(([t]) => t(a));
    if (!rule || !a.MainAddressLine1 || /^TEST/i.test(a.Description || '')) continue;
    const [, type, trades, tip] = rule;
    const value = a.Valuation >= 1000 ? `$${Math.round(a.Valuation).toLocaleString('en-US')}` : '';
    const project = a.Project && a.Project !== 'NO NAME' ? a.Project : '';
    out.push({
      id: `opp-${a.CaseNumber}`, source: 'Overland Park permits', type, trades, tip,
      title: project ? `${type}: ${project}` : type,
      address: [titleCase(a.MainAddressLine1), a.MainAddressLine2].filter(Boolean).join(', '),
      date: a.IssueDate ? new Date(a.IssueDate).toISOString() : null, ref: a.CaseNumber,
      detail: [a.PermitType, a.WorkClass, value && `value ${value}`].filter(Boolean).join(' · ') + (a.Description ? ` · ${String(a.Description).trim().slice(0, 140)}` : ''),
      url: 'https://www.opkansas.org/city-services/permits-licenses-inspections-directory',
    });
  }
  return out;
}

async function arcgis(url, params) {
  const u = new URL(url);
  for (const [k, v] of Object.entries({ f: 'json', returnGeometry: 'false', ...params })) u.searchParams.set(k, v);
  let r;
  try { r = await fetch(u, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw new Error(e.name === 'TimeoutError' ? `${u.host} took too long to answer` : `could not reach ${u.host}`); }
  if (!r.ok) throw new Error(`${u.host} answered ${r.status}`);
  const d = await r.json();
  if (d.error) throw new Error(`${u.host}: ${d.error.message || 'error'}`);
  return d.features || [];
}

const day = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 19);

async function socrata(dataset, params) {
  const u = new URL(`${API}/${dataset}.json`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  let r;
  try { r = await fetch(u, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw new Error(e.name === 'TimeoutError' ? 'data.kcmo.org took too long to answer' : 'could not reach data.kcmo.org'); }
  if (!r.ok) throw new Error(`data.kcmo.org answered ${r.status}`);
  return r.json();
}

export function permitLeads(rows) {
  const out = [];
  for (const r of rows) {
    const rule = PERMIT_RULES.find(([t]) => t(r));
    if (!rule || !r.main_address_line1) continue;
    const [, type, trades, tip] = rule;
    out.push({
      id: `kcp-${r.permit_number}`, source: 'KCMO permits', type, trades, tip,
      title: r.project ? `${type}: ${r.project}` : type,
      address: [r.main_address_line1, r.main_address_line2].filter(Boolean).join(', '),
      date: r.issue_date || r.application_date, ref: r.permit_number,
      detail: [r.permit_type?.replace(/^CPPU - /, ''), r.work_class].filter(Boolean).join(' · '),
      url: 'https://compasskc.kcmo.org/',
    });
  }
  return out;
}

export function issueLeads(rows) {
  const out = [];
  for (const r of rows) {
    const rule = ISSUE_RULES.find(([t]) => t(r));
    if (!rule || !r.incident_address || /resolved|closed|cancel|duplicate/i.test(r.current_status || '')) continue;
    const [, type, trades, tip] = rule;
    out.push({
      id: `kc311-${r.reported_issue}`, source: 'KCMO 311', type, trades, tip, title: type,
      address: r.incident_address.replace(/\s+Kansas City\s+(\d{5})$/i, ', Kansas City, MO $1'),
      date: r.open_date_time, ref: `311 #${r.reported_issue}`,
      detail: [r.issue_type, r.issue_sub_type].filter(Boolean).join(' · ') + (r.current_status ? ` (${r.current_status})` : ''),
      url: 'https://data.kcmo.org/d/d4px-6rwg',
    });
  }
  return out;
}

// Dangerous Buildings List (ax3m-jhxx): open cases where the owner must repair
// or tear down. Cases already handed to a city demolition contractor are left
// out, since the owner is no longer hiring.
const OWNER_STAGES = /Ongoing|On Hold|By Owner/i;
export function dangerousLeads(rows) {
  const out = [];
  for (const r of rows) {
    if (!r.address || !OWNER_STAGES.test(r.statusofcase || '')) continue;
    out.push({
      id: `kcdb-${r.casenumber}`, source: 'KCMO dangerous buildings', type: 'Dangerous building', title: 'Dangerous building: owner must repair or demolish',
      trades: ['construction', 'roofing', 'excavation', 'waste', 'masonry'],
      tip: 'The city has declared this building dangerous. The owner has to fix it or tear it down, so they need a contractor, a demolition crew or both.',
      address: r.location || `${r.address}, Kansas City, MO ${r.zip_code || ''}`.trim(),
      date: r.case_opened, ref: `Case ${r.casenumber}`,
      detail: [r.statusofcase, r.neighborhood && titleCase(r.neighborhood)].filter(Boolean).join(' · '),
      url: 'https://data.kcmo.org/d/ax3m-jhxx',
    });
  }
  return out;
}

export async function refreshLeads() {
  const since = day(DAYS);
  const sources = {};
  const prev = (await db().get('leads:public')) || { items: [], sources: {} };
  const run = async (key, name, fn) => {
    try { const items = await fn(); sources[key] = { name, ok: true, count: items.length }; return items; }
    catch (e) {
      sources[key] = { name, ok: false, error: String(e.message || e), count: 0 };
      return prev.items.filter((i) => i.source === name); // keep the last good list
    }
  };
  const permits = await run('permits', 'KCMO permits', async () => permitLeads(await socrata('w8jz-wjgn', {
    $where: `issue_date > '${since}' AND (work_class like '%Business License%' OR permit_type like '%Commercial%')`,
    $order: 'issue_date DESC', $limit: '2000',
  })));
  const issues = await run('311', 'KCMO 311', async () => issueLeads(await socrata('d4px-6rwg', {
    $where: `open_date_time > '${since}' AND issue_type in ('Sewer and Stormwater','Water Service','Sidewalks and Curbs','Healthy Homes','Property Violations','Health Code Violations')`,
    $order: 'open_date_time DESC', $limit: '4000',
  })));
  const op = await run('op', 'Overland Park permits', async () => opLeads(await arcgis(OP_URL, {
    where: `IssueDaysBack <= ${DAYS}`, outFields: 'CaseNumber,PermitType,WorkClass,Description,Project,IssueDate,Valuation,MainAddressLine1,MainAddressLine2',
    orderByFields: 'IssueDate DESC', resultRecordCount: '2000',
  })));
  const danger = await run('dangerous', 'KCMO dangerous buildings', async () => dangerousLeads(await socrata('ax3m-jhxx', { $order: 'case_opened DESC', $limit: '2000' })));
  const byName = { 'KCMO permits': permits, 'KCMO 311': issues, 'Overland Park permits': op, 'KCMO dangerous buildings': danger };
  for (const s of Object.values(sources)) if (!s.ok) s.count = byName[s.name].length;
  const seen = new Set();
  const items = [...permits, ...op, ...issues, ...danger].filter((i) => !seen.has(i.id) && seen.add(i.id))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const data = { fetchedAt: new Date().toISOString(), items, sources };
  await db().set('leads:public', data);
  return { count: items.length, sources };
}
