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
//   - Overland Park development plans and open code cases (city ArcGIS).
//   - Raymore, MO building permits with the builder's company name.
//   - National Weather Service storm reports (hail, wind, floods, snow).
//   - KCMO permits also cover new homes, finished homes, pools, house
//     demolitions, short-term rental registrations and site development.
// Each lead lists the trades it fits so it can be passed to the right
// customer. These are public records with no names or phone numbers.
import { db, withLock } from './core.mjs';
import { leadStrength } from './emails.mjs';

const UA = 'RevantageKC/1.0 (leads for Kansas City small businesses; +https://revantagekc.netlify.app)';
const API = 'https://data.kcmo.org/resource';
const DAYS = 21;

// Permit rules: [test, lead type, trades, tip]
const PERMIT_RULES = [
  [(r) => /Business License/i.test(r.work_class), 'New business opening', ['it', 'cleaning', 'security', 'pest', 'printing'], 'A new business just got its license for this address. New tenants often need IT, cleaning, security and signs.'],
  [(r) => /Certificate of Occupancy \(Commercial\)/i.test(`${r.permit_type} ${r.work_class}`), 'Commercial space about to open', ['cleaning', 'it', 'security', 'landscaping', 'pest'], 'This space is getting its occupancy permit, so it opens soon and will need ongoing services.'],
  [(r) => /Demolition \(Commercial\)/i.test(r.permit_type), 'Commercial demolition', ['excavation', 'waste', 'concrete'], 'A commercial building is coming down. Hauling, grading and new concrete usually follow.'],
  [(r) => /Building \(Commercial\)/i.test(r.permit_type) && /New|Addition/i.test(r.work_class), 'Commercial construction', ['concrete', 'construction', 'electrical', 'hvac', 'roofing', 'masonry', 'excavation', 'landscaping', 'cleaning', 'cabinets'], 'New commercial building or addition. The builder will need subcontractors, and the owner will need cleanup and grounds work at the end.'],
  [(r) => /Building \(Commercial\)/i.test(r.permit_type) && /Renovation|Remodel|Alteration|Interior|Site Improvement/i.test(r.work_class), 'Commercial remodel', ['construction', 'electrical', 'hvac', 'concrete', 'cleaning', 'cabinets'], 'A commercial space is being remodeled or the site improved. Ask the owner or builder who is doing the trade work.'],
  [(r) => /Building \(Residential\)/i.test(r.permit_type) && /(Single Family|Townhouse|Duplex|Two Family) - New/i.test(r.work_class), 'New home being built', ['concrete', 'landscaping', 'cleaning', 'construction', 'electrical', 'hvac', 'roofing', 'cabinets'], 'A new home is going up. Builders hire out flatwork, fences, landscaping and final cleaning.'],
  [(r) => /Certificate of Occupancy \(Residential\)/i.test(r.work_class) && !/Temporary/i.test(r.permit_type), 'New home finished', ['cleaning', 'landscaping', 'construction', 'pest', 'security'], 'This home just passed its final inspection. New owners often need move-in cleaning, landscaping, a fence or a security system.'],
  [(r) => /Building \(Residential\)/i.test(r.permit_type) && /Addition/i.test(r.work_class), 'Home addition', ['concrete', 'roofing', 'electrical', 'hvac', 'cleaning', 'cabinets'], 'A home addition. The general contractor may need subs, and the owner will need cleanup at the end.'],
  [(r) => /Building \(Residential\)/i.test(r.permit_type) && /Swimming Pool/i.test(r.work_class), 'Pool going in', ['construction', 'concrete', 'landscaping', 'electrical'], 'A pool is being installed. Pools need a code-compliant fence, plus patio, landscaping and electrical work.'],
  [(r) => /Demolition \(Residential\)/i.test(r.permit_type) && /Complete/i.test(r.work_class), 'House being torn down', ['excavation', 'waste', 'concrete', 'construction'], 'A house is coming down. The lot will need hauling, grading and often a new build.'],
  [(r) => /Short Term Rental/i.test(r.permit_type), 'New short-term rental', ['cleaning', 'landscaping', 'pest', 'hvac'], 'This address just registered as a short-term rental (like Airbnb). Hosts need cleaning between guests, lawn care and quick repairs.'],
  [(r) => /CPLD - Infrastructure/i.test(r.permit_type) && /^Major/i.test(r.work_class), 'Site development', ['excavation', 'concrete', 'landscaping', 'construction'], 'Streets, utilities or site work for a new development. The developer will need grading, concrete and landscaping crews.'],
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
  [(r) => /Dangerous\/Damaged Structure/i.test(r.issue_sub_type), 'Damaged building reported', ['construction', 'roofing', 'masonry', 'excavation'], 'Someone reported this building as damaged or unsafe. The owner will need repairs or demolition.'],
  [(r) => /Landlord Set Out/i.test(r.issue_sub_type), 'Rental cleanout', ['waste', 'cleaning'], 'A landlord set out a tenant\'s belongings. The unit usually needs a cleanout, hauling and cleaning before the next tenant.'],
  [(r) => /Sewer Odor/i.test(r.issue_sub_type), 'Sewer smell reported', ['hvac'], 'A sewer smell was reported. If it comes from the building, the owner needs a plumber.'],
];

// Overland Park permit rules: [test, lead type, trades, tip]
const OP_URL = 'https://services1.arcgis.com/YQsWDBr0DjMtoTQo/arcgis/rest/services/Building_Permits/FeatureServer/0/query';
const OP_RULES = [
  [(a) => /Commercial/i.test(a.PermitType) && /Demolition/i.test(a.WorkClass), 'Commercial demolition', ['excavation', 'waste', 'concrete'], 'A commercial building is coming down. Hauling, grading and new concrete usually follow.'],
  [(a) => /Commercial/i.test(a.PermitType) && /^New/i.test(a.WorkClass), 'Commercial construction', ['concrete', 'construction', 'electrical', 'hvac', 'roofing', 'masonry', 'excavation', 'landscaping', 'cleaning', 'cabinets'], 'New commercial building. The builder will need subcontractors, and the owner will need cleanup and grounds work at the end.'],
  [(a) => /Commercial/i.test(a.PermitType) && /Tenant|Remodel|Addition/i.test(a.WorkClass), 'Commercial remodel', ['construction', 'electrical', 'hvac', 'cleaning', 'it', 'security', 'cabinets'], 'A commercial space is being finished or remodeled for a tenant. The new tenant will likely need IT, security and cleaning too.'],
  [(a) => /Commercial/i.test(a.PermitType) && /Fence/i.test(a.WorkClass), 'Commercial fence', ['construction'], 'A business is putting up a fence or wall.'],
  [(a) => /Residential/i.test(a.PermitType) && /New Single Family|New Two Family|New Multi/i.test(a.WorkClass), 'New home being built', ['concrete', 'landscaping', 'cleaning', 'construction'], 'A new home is going up. Builders hire out flatwork, fences, landscaping and final cleaning.'],
  [(a) => /Residential/i.test(a.PermitType) && /Pool|Spa/i.test(a.WorkClass), 'Pool going in', ['construction', 'concrete', 'landscaping', 'electrical'], 'A pool is being installed. Pools need a code-compliant fence, plus patio, landscaping and electrical work.'],
  [(a) => /Residential/i.test(a.PermitType) && /Addition/i.test(a.WorkClass) && (a.Valuation || 0) >= 50000, 'Home addition', ['concrete', 'roofing', 'electrical', 'hvac', 'cleaning', 'cabinets'], 'A large home addition. The general contractor may need subs, including cabinets and trim.'],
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
      id: `opp-${a.CaseNumber}`, source: 'Overland Park permits', type, trades, tip, ...(a.Valuation >= 1000 ? { value: Math.round(a.Valuation) } : {}),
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
      id: `kcp-${r.permit_number}`, source: 'KCMO permits', type, trades, tip, ...(Number(r.valuation) >= 1000 ? { value: Math.round(Number(r.valuation)) } : {}),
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

// Overland Park development proposals (city ArcGIS layer): new projects going
// through planning approval, months before anything is built. The earliest
// lead there is for builders and subcontractors.
const OP_BASE = 'https://services1.arcgis.com/YQsWDBr0DjMtoTQo/arcgis/rest/services';
const DEV_TYPES = /Development Plan|Rezoning|Special Use|Subdivision/i;
export function opDevLeads(features, now = Date.now()) {
  const seen = new Set();
  const out = [];
  for (const { attributes: a } of features) {
    const same = `${String(a.Project_Name || '').toLowerCase()}|${String(a.Location || '').toLowerCase()}`;
    if (!a.Location || !DEV_TYPES.test(a.Application_Type || '') || seen.has(a.Case_Number) || seen.has(same)) continue;
    if (/Denied|Withdrawn/i.test(a.Hearing_Status || '')) continue;
    if (a.Key_Date && a.Key_Date < now - 90 * 864e5) continue;
    seen.add(a.Case_Number); seen.add(same);
    const name = a.Project_Name && a.Project_Name !== 'NO NAME' ? a.Project_Name : '';
    const plat = /Subdivision/i.test(a.Application_Type);
    out.push({
      id: `opdev-${a.Case_Number}`, source: 'Overland Park development plans',
      type: plat ? 'New subdivision planned' : 'New project planned',
      trades: plat ? ['excavation', 'concrete', 'landscaping', 'construction', 'electrical', 'hvac', 'roofing']
        : ['construction', 'concrete', 'excavation', 'electrical', 'hvac', 'roofing', 'masonry', 'landscaping', 'cleaning', 'it', 'security', 'cabinets'],
      tip: plat ? 'New lots are being laid out. Streets, utilities and homes come next, so builders will be hiring crews.'
        : 'A new project is going through city approval. The developer picks builders and subcontractors in the next few months, so reach out early.',
      title: `${plat ? 'New subdivision' : 'New project'}${name ? `: ${titleCase(name)}` : ''}`,
      address: `${titleCase(a.Location)}, Overland Park, KS`,
      // A future hearing date is not "news" yet: the date is filled in when we
      // first see the case (see refreshLeads).
      date: a.Key_Date && a.Key_Date <= now ? new Date(a.Key_Date).toISOString() : null, ref: a.Case_Number,
      detail: [a.Application_Type, a.Hearing_Type && `${a.Hearing_Status || ''} at ${a.Hearing_Type}`.trim(),
        a.Key_Date > now && `hearing ${new Date(a.Key_Date).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })}`].filter(Boolean).join(' · '),
      url: a.More_Info || 'https://www.opkansas.org/city-services/planning-development/development-review-process/',
      ...(a.More_Info ? { caseUrl: a.More_Info } : {}),
    });
  }
  return out;
}

// Overland Park open code cases: owners told to fix their property.
const OPCODE_RULES = [
  [(a) => a.Type_ === 'Structure' && !/Address Numbers/i.test(a.Violation), 'Repair order', ['construction', 'roofing', 'masonry', 'hvac'], 'The city told the owner to repair this building. They need a contractor before the deadline.'],
  [(a) => /Sidewalks and Driveways/i.test(a.Violation), 'Driveway or sidewalk repair order', ['concrete'], 'The city told the owner to fix a driveway or sidewalk.'],
  [(a) => /Weeds|Tree and Shrub/i.test(a.Violation), 'Yard cleanup order', ['landscaping'], 'The city told the owner to cut grass, weeds or trees. They can be fined if it is not done.'],
  [(a) => /Nuisance|Exterior Storage|Sanitation/i.test(a.Violation), 'Property cleanup order', ['waste', 'landscaping', 'cleaning'], 'The city told the owner to clean up junk or trash on the property. Hauling usually solves it.'],
];
export function opCodeLeads(features) {
  const seen = new Set();
  const out = [];
  for (const { attributes: a } of features) {
    const rule = OPCODE_RULES.find(([t]) => t(a));
    if (!rule || !a.Location || seen.has(a.Case_Number) || /Closed|Complete/i.test(a.Status || '')) continue;
    seen.add(a.Case_Number);
    const [, type, trades, tip] = rule;
    out.push({
      id: `opcode-${a.Case_Number}`, source: 'Overland Park code cases', type, trades, tip, title: type,
      address: `${titleCase(a.Location)}, Overland Park, KS`,
      date: a.Key_Date ? new Date(a.Key_Date).toISOString() : null, ref: a.Case_Number,
      detail: [a.Type_, a.Violation].filter(Boolean).join(' · '),
      url: 'https://www.opkansas.org/city-services/permits-licenses-inspections-directory',
    });
  }
  return out;
}

// Olathe, KS: building permits and planning cases from the city's map server.
const OLATHE_BASE = 'https://arcgis.olatheks.org/arcgis/rest/services/Planning/Development/MapServer';
const money = (v) => Number(v) > 0 ? `$${Math.round(Number(v)).toLocaleString('en-US')}` : '';
const OLATHE_RULES = [
  [(a) => /Demolition/i.test(a.PermitType) && /Residential/i.test(a.PermitWorkclass), 'House being torn down', ['excavation', 'waste', 'concrete', 'construction'], 'A house is coming down. The lot will need hauling, grading and often a new build.'],
  [(a) => /Demolition/i.test(a.PermitType) || /^Demolition/i.test(a.DESCRIPTION || ''), 'Commercial demolition', ['excavation', 'waste', 'concrete'], 'A commercial building is coming down. Hauling, grading and new concrete usually follow.'],
  [(a) => /Residential/i.test(a.PermitType) && /Single Family|Duplex/i.test(a.PermitWorkclass), 'New home being built', ['concrete', 'landscaping', 'cleaning', 'construction', 'electrical', 'hvac', 'roofing', 'cabinets'], 'A new home is going up. Builders hire out flatwork, fences, landscaping and final cleaning.'],
  [(a) => /Commercial/i.test(a.PermitType) && /Tenant Finish/i.test(a.PermitWorkclass), 'Commercial remodel', ['construction', 'electrical', 'hvac', 'cleaning', 'it', 'security', 'cabinets'], 'A commercial space is being finished for a tenant. The new tenant will likely need IT, security and cleaning too.'],
  [(a) => /Commercial/i.test(a.PermitType) && /New|Shell|Footing/i.test(a.PermitWorkclass), 'Commercial construction', ['concrete', 'construction', 'electrical', 'hvac', 'roofing', 'masonry', 'excavation', 'landscaping', 'cleaning', 'cabinets'], 'New commercial building. The builder will need subcontractors, and the owner will need cleanup and grounds work at the end.'],
  [(a) => /Land Disturbance/i.test(a.PermitType), 'Site development', ['excavation', 'concrete', 'landscaping', 'construction'], 'Grading or site work has been approved. The developer will need grading, concrete and landscaping crews.'],
];
export function olatheLeads(features) {
  const seen = new Set();
  const out = [];
  for (const { attributes: a } of features) {
    const rule = OLATHE_RULES.find(([t]) => t(a));
    if (!rule || !a.ADDRESS || !a.PERMITNUMBER || seen.has(a.PERMITNUMBER)) continue;
    seen.add(a.PERMITNUMBER);
    const [, type, trades, tip] = rule;
    const desc = String(a.DESCRIPTION || '').trim();
    const named = desc && !/^(SFR|SFD|DUPLEX)$/i.test(desc) ? titleCase(desc.replace(/^(NEW CONSTRUCTION|TENANT FINISH)\s*-\s*/i, '')).slice(0, 80) : '';
    out.push({
      id: `olathe-${a.PERMITNUMBER}`, source: 'Olathe permits', type, trades, tip, ...(Number(a.VALUE) >= 1000 ? { value: Math.round(Number(a.VALUE)) } : {}),
      title: named && /^Commercial (remodel|construction)/.test(type) ? `${type}: ${named}` : type,
      address: `${titleCase(a.ADDRESS)}, Olathe, KS`,
      date: a.ISSUEDATE ? new Date(a.ISSUEDATE).toISOString() : null, ref: `Permit ${a.PERMITNUMBER}`,
      detail: [a.PermitWorkclass, money(a.VALUE) && `value ${money(a.VALUE)}`].filter(Boolean).join(' · '),
      url: 'https://www.olatheks.gov/government/development-services',
    });
  }
  return out;
}
const OLATHE_PLAN = /Rezoning|Site Development Plan|Final Plat|Preliminary Plat/i;
export function olathePlanLeads(features, now = Date.now()) {
  const seen = new Set();
  const out = [];
  for (const { attributes: a } of features) {
    const name = String(a.E_CASE_NAME || a.CASE_NAME || '').trim();
    if (!OLATHE_PLAN.test(a.E_PLANTYPE || '') || !name || seen.has(a.CASE_NUM) || seen.has(name.toLowerCase())) continue;
    if (/Denied|Withdrawn|Expired|Void/i.test(a.E_STATUS || '')) continue;
    if (!a.E_APP_DATE || a.E_APP_DATE < now - 180 * 864e5) continue; // last 6 months
    if (/^(revised|pdp|fdp|final plat|preliminary|lot \d|rezoning)\b|amendment/i.test(name) || name.length < 6) continue; // no real project name
    seen.add(a.CASE_NUM); seen.add(name.toLowerCase());
    const plat = /Plat/i.test(a.E_PLANTYPE);
    const desc = String(a.E_DESC || '').replace(/\s+/g, ' ').trim();
    const label = name.includes(':') ? name.split(':').slice(1).join(':').trim() || name : name;
    out.push({
      id: `olplan-${a.CASE_NUM}`, source: 'Olathe development plans',
      // The city lists the planner handling the case (a city employee's work
      // contact). They can say who the developer is.
      ...(a.E_PLANNER && (a.E_EMAIL || a.E_PHONE) ? { planner: { name: String(a.E_PLANNER).trim().slice(0, 80), title: String(a.E_JOB_TITLE || '').trim().slice(0, 60), email: /@olatheks\.org$/i.test(String(a.E_EMAIL || '').trim()) ? String(a.E_EMAIL).trim().toLowerCase() : '', phone: String(a.E_PHONE || '').trim().slice(0, 20), office: 'Olathe Planning' } } : {}),
      type: plat ? 'New subdivision planned' : 'New project planned',
      trades: plat ? ['excavation', 'concrete', 'landscaping', 'construction', 'electrical', 'hvac', 'roofing']
        : ['construction', 'concrete', 'excavation', 'electrical', 'hvac', 'roofing', 'masonry', 'landscaping', 'cleaning', 'it', 'security', 'cabinets'],
      tip: plat ? 'New lots are being laid out. Streets, utilities and buildings come next, so builders will be hiring crews.'
        : 'A new project is going through city approval. The developer picks builders and subcontractors in the next few months, so reach out early.',
      title: `${plat ? 'New subdivision' : 'New project'}: ${titleCase(label).slice(0, 80)}`,
      // Planning cases list the project, not a street address.
      address: `${titleCase(name.split(':')[0]).slice(0, 80)}, Olathe, KS`,
      date: a.E_APP_DATE && a.E_APP_DATE <= now ? new Date(a.E_APP_DATE).toISOString() : null, ref: a.CASE_NUM,
      detail: [a.E_PLANTYPE, a.E_STATUS, desc.slice(0, 160)].filter(Boolean).join(' · '),
      url: 'https://www.olatheks.gov/government/planning',
    });
  }
  return out;
}

// Raymore, MO building permits (city ArcGIS layer). These list the builder,
// so a subcontractor knows who to call.
const RAYMORE_URL = 'https://services5.arcgis.com/Xl0cAd6WMhA7fHTz/arcgis/rest/services/bldg2386/FeatureServer/0/query';
const RAYMORE_RULES = [
  [/NEW RESIDENTIAL/i, 'New home being built', ['concrete', 'landscaping', 'cleaning', 'construction', 'electrical', 'hvac', 'roofing', 'cabinets'], 'A new home is going up. Builders hire out flatwork, fences, landscaping and final cleaning.'],
  [/RESIDENTIAL ADDITION/i, 'Home addition or remodel', ['concrete', 'roofing', 'electrical', 'hvac', 'cleaning', 'cabinets'], 'A home addition or remodel. The builder may need subs, and the owner will need cleanup at the end.'],
  [/NEW COMMERCIAL/i, 'Commercial construction', ['concrete', 'construction', 'electrical', 'hvac', 'roofing', 'masonry', 'excavation', 'landscaping', 'cleaning', 'cabinets'], 'New commercial building. The builder will need subcontractors, and the owner will need cleanup and grounds work at the end.'],
  [/COMMERCIAL ADDITION/i, 'Commercial remodel', ['construction', 'electrical', 'hvac', 'cleaning', 'it', 'security', 'cabinets'], 'A commercial space is being added on to or remodeled.'],
];
const COMPANY = /\b(inc|llc|l\.l\.c|co|corp|company|homes?|builders?|building|construction|contracting|contractors?|remodel(ing)?|roofing|plumbing|electric(al)?|heating|air|hvac|mechanical|services?|group|enterprises?|development|design|exteriors?|restoration|pools?|things|solutions)\b/i;
// Company names from city records: proper capitals for LLC, Inc and the
// like, and the city's 30-letter cut-off ("COMPANY LL") put back to LLC.
export const companyName = (s) => titleCase(String(s || '').trim().replace(/\s+/g, ' '))
  .replace(/\b(L\.?L\.?C\.?|Llc)$/i, 'LLC').replace(/\b(Ll|L\.?L)$/i, 'LLC').replace(/\bLlc\b/g, 'LLC').replace(/\b(Llp|Pllc|Hvac|Kc|Usa)\b/g, (w) => w.toUpperCase())
  .replace(/\b([B-DF-HJ-NP-TV-Z][b-df-hj-np-tv-z]{1,2})\b/g, (w) => /^(Mr|Ms|Mrs|Dr|St)$/.test(w) ? w : w.toUpperCase()) // initials like KL, JRB
  .replace(/,\s*$/, '');

const rayPhone = (v) => { const d = String(v || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return /^[2-9]\d{2}[2-9]\d{6}$/.test(d) && d.slice(3, 6) !== '555' ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : ''; };
const rayKey = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(llc|inc|co|corp|the)\b/g, '').trim();
export function raymoreLeads(features) {
  const seen = new Set();
  const out = [];
  // A contractor's phone as written on any of its Raymore permits (trade permits included).
  const phoneOf = new Map();
  for (const { attributes: a } of features) {
    const n = String(a.Contractor_Company || a.Contractor_Name || a.Name || '').trim(); const ph = rayPhone(a.Contractor_Phone);
    if (n && ph && COMPANY.test(n) && !phoneOf.has(rayKey(n))) phoneOf.set(rayKey(n), ph);
  }
  for (const { attributes: a } of features) {
    const rule = RAYMORE_RULES.find(([re]) => re.test(a.Description || ''));
    const addr = a.Property || a.Match_addr;
    if (!rule || !addr || seen.has(a.Project_ID)) continue;
    seen.add(a.Project_ID);
    const [, type, trades, tip] = rule;
    // Only name the builder when it is a company; owner-builders are private people.
    const name = String(a.Contractor_Company || a.Contractor_Name || a.Name || '').trim();
    const builder = COMPANY.test(name) ? companyName(name) : '';
    // The contractor's phone as written on the city permit (only for a company, never a private owner-builder).
    const phone = builder ? rayPhone(a.Contractor_Phone) || phoneOf.get(rayKey(name)) || '' : '';
    out.push({
      id: `ray-${a.Project_ID}`, source: 'Raymore permits', type, trades,
      tip: builder ? `${tip} The builder on the permit is ${builder.replace(/\.$/, '')}.` : tip,
      title: builder ? `${type}: ${builder}` : type,
      ...(builder ? { company: { name: builder, role: 'builder', area: 'Raymore, MO', ...(phone ? { phone } : {}) } } : {}),
      address: `${titleCase(addr)}, Raymore, MO`,
      date: a.Issued_Date ? new Date(a.Issued_Date).toISOString() : null, ref: `Permit ${a.Project_ID}`,
      detail: [titleCase(a.Description || ''), a.Square_Footage && Number(a.Square_Footage) > 0 && `${a.Square_Footage} sq ft`, builder && `builder ${builder}`].filter(Boolean).join(' · '),
      url: 'https://www.raymore.com/',
    });
  }
  return out;
}

// Storm reports from the National Weather Service Kansas City office (via the
// Iowa Environmental Mesonet archive of Local Storm Reports). Grouped by
// town, day and kind, so one storm makes one lead per town, not thirty.
const LSR_URL = 'https://mesonet.agron.iastate.edu/geojson/lsr.geojson';
const KC = [39.1, -94.58];
const miles = (lat, lon) => { const r = Math.PI / 180, dLat = (lat - KC[0]) * r, dLon = (lon - KC[1]) * r; const a = Math.sin(dLat / 2) ** 2 + Math.cos(KC[0] * r) * Math.cos(lat * r) * Math.sin(dLon / 2) ** 2; return 7918 * Math.asin(Math.sqrt(a)); };
const STORM_RULES = [
  [(t, m) => t === 'HAIL' && m >= 1, 'Hail damage likely', ['roofing', 'construction'], (m) => `Hail ${m} inch${m === 1 ? '' : 'es'} across was reported. Hail that size damages roofs, siding, gutters and windows, and insurance usually pays for repairs.`],
  [(t) => t === 'TORNADO', 'Tornado damage', ['roofing', 'construction', 'landscaping', 'waste', 'electrical', 'cleaning', 'masonry'], () => 'A tornado was reported. Owners will need cleanup, tree removal, roofing and rebuilding.'],
  [(t) => /WND DMG/.test(t), 'Wind damage reported', ['roofing', 'landscaping', 'construction', 'waste', 'electrical'], () => 'Storm winds damaged trees or buildings here. Owners need tree work, debris hauling and roof or siding repairs.'],
  [(t) => /FLOOD/.test(t), 'Flooding reported', ['cleaning', 'construction', 'hvac', 'electrical'], () => 'Flooding was reported. Flooded basements and buildings need water cleanup, drying and repairs.'],
  [(t, m) => /SNOW/.test(t) && m >= 4, 'Heavy snow', ['landscaping'], (m) => `About ${m} inches of snow was reported. Businesses and homeowners need plowing and shoveling.`],
  [(t) => /ICE STORM|FREEZING RAIN/.test(t), 'Ice storm', ['landscaping', 'electrical', 'roofing'], () => 'Ice was reported. Ice brings down limbs and power lines, and lots need salting.'],
];
const townOf = (c) => String(c || '').replace(/^\d+(\.\d+)?\s+[NSEW]{1,3}\s+/i, '').trim();
export function stormLeads(features, now = Date.now()) {
  const groups = new Map();
  for (const f of features) {
    const a = f.properties || {};
    const t = String(a.typetext || '').toUpperCase();
    const m = Number(a.magnitude) || 0;
    const rule = STORM_RULES.find(([test]) => test(t, m));
    if (!rule || !['MO', 'KS'].includes(a.st || a.state) || miles(a.lat, a.lon) > 65) continue;
    // Flooded roads alone are not work for a contractor; flooded buildings are.
    if (/FLOOD/.test(t) && !/home|house|basement|building|business|structure|residen|apartment|garage|water (entered|into|in)/i.test(a.remark || '')) continue;
    const town = townOf(a.city);
    if (!town) continue;
    const day = String(a.valid || '').slice(0, 10);
    const key = `${rule[1]}|${town}|${a.st}|${day}`;
    const g = groups.get(key) || { rule, town, st: a.st, county: a.county, valid: a.valid, max: 0, n: 0, remark: '' };
    g.n++; g.max = Math.max(g.max, m); if (!g.remark && a.remark) g.remark = String(a.remark).slice(0, 180);
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => {
    const [, type, trades, tip] = g.rule;
    return {
      id: `storm-${key.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}`, source: 'Weather Service storm reports', type, trades,
      tip: `${tip(g.max)} Knock on doors or mail flyers in the area while it's fresh.`,
      title: `${type} near ${titleCase(g.town.toUpperCase())}`,
      address: `${titleCase(g.town.toUpperCase())}, ${g.st}`,
      date: g.valid, ref: `${g.n} report${g.n === 1 ? '' : 's'}`,
      detail: [`${g.county} County`, g.remark].filter(Boolean).join(' · '),
      url: 'https://www.weather.gov/eax/',
    };
  });
}

// Overland Park rental registrations. The layer has no dates, so the newest
// case numbers are taken and dated the day we first see them.
export function opRentalLeads(features) {
  return features.filter(({ attributes: a }) => a.MainAddressLine1 && /Issued|Active/i.test(a.PermitStatus || 'Issued')).map(({ attributes: a }) => ({
    id: `oprent-${a.CaseNumber}`, source: 'Overland Park rental registrations', type: 'New rental property',
    trades: ['cleaning', 'landscaping', 'pest', 'hvac', 'construction'],
    tip: 'This property was just registered as a rental. Landlords need make-ready cleaning, lawn care, pest control and repairs between tenants.',
    title: `New rental property${a.RentalPropertyType ? `: ${a.RentalPropertyType.toLowerCase()}` : ''}`,
    address: `${titleCase(a.MainAddressLine1)}, Overland Park, KS`,
    date: null, ref: a.CaseNumber,
    detail: [a.RentalPropertyType, a.NumberRentalBuildings > 1 && `${a.NumberRentalBuildings} buildings`].filter(Boolean).join(' · '),
    url: a.EPlaceLink || 'https://www.opkansas.org/',
  }));
}

export const UPLOAD_DAYS = 30;
// Changes the lead pool one writer at a time (the daily pull and uploaded lists).
// fn gets the current pool and returns the new one, which is saved and returned.
export async function updatePool(fn) {
  return withLock('poollock', async () => {
    const data = await fn((await db().get('leads:public')) || { items: [], sources: {} });
    await db().set('leads:public', data);
    return data;
  });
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
    $where: `issue_date > '${since}' AND (work_class like '%Business License%' OR permit_type like '%Commercial%' OR work_class like '%(Commercial)' OR work_class like 'Certificate of Occupancy (Residential)' OR (permit_type like '%Building (Residential)' AND (work_class like '% - New' OR work_class like '%Addition' OR work_class = 'Swimming Pool')) OR permit_type like '%Demolition (Residential)' OR permit_type like '%Short Term Rental%' OR (permit_type like 'CPLD%' AND work_class like 'Major%'))`,
    $order: 'issue_date DESC', $limit: '5000',
  })));
  const issues = await run('311', 'KCMO 311', async () => issueLeads(await socrata('d4px-6rwg', {
    $where: `open_date_time > '${since}' AND issue_type in ('Sewer and Stormwater','Water Service','Sidewalks and Curbs','Healthy Homes','Property Violations','Health Code Violations','Dangerous Buildings','Illegal Dumping')`,
    $order: 'open_date_time DESC', $limit: '4000',
  })));
  const op = await run('op', 'Overland Park permits', async () => opLeads(await arcgis(OP_URL, {
    where: `IssueDaysBack <= ${DAYS}`, outFields: 'CaseNumber,PermitType,WorkClass,Description,Project,IssueDate,Valuation,MainAddressLine1,MainAddressLine2',
    orderByFields: 'IssueDate DESC', resultRecordCount: '2000',
  })));
  const danger = await run('dangerous', 'KCMO dangerous buildings', async () => dangerousLeads(await socrata('ax3m-jhxx', { $order: 'case_opened DESC', $limit: '2000' })));
  const opDev = await run('opdev', 'Overland Park development plans', async () => opDevLeads(await arcgis(`${OP_BASE}/Development_Proposals/FeatureServer/0/query`, {
    where: '1=1', outFields: 'Case_Number,Project_Name,Application_Type,Hearing_Type,Hearing_Status,Key_Date,Location,More_Info',
    orderByFields: 'Key_Date DESC', resultRecordCount: '500',
  })));
  const opCode = await run('opcode', 'Overland Park code cases', async () => opCodeLeads(await arcgis(`${OP_BASE}/WHMN/FeatureServer/3/query`, {
    where: `Key_Date >= CURRENT_TIMESTAMP - 60`, outFields: 'Case_Number,Status,Key_Date,Location,Type_,Violation',
    orderByFields: 'Key_Date DESC', resultRecordCount: '1000',
  })));
  const ray = await run('raymore', 'Raymore permits', async () => raymoreLeads(await arcgis(RAYMORE_URL, {
    where: `Issued_Date >= CURRENT_TIMESTAMP - ${DAYS}`, outFields: 'Project_ID,Description,Property,Match_addr,Issued_Date,Square_Footage,Contractor_Company,Contractor_Name,Contractor_Phone,Name',
    orderByFields: 'Issued_Date DESC', resultRecordCount: '1000',
  })));
  const storms = await run('storms', 'Weather Service storm reports', async () => {
    const u = new URL(LSR_URL);
    u.searchParams.set('wfos', 'EAX,TOP');
    u.searchParams.set('sts', new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 16) + 'Z');
    u.searchParams.set('ets', new Date().toISOString().slice(0, 16) + 'Z');
    let r;
    try { r = await fetch(u, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(20000) }); }
    catch (e) { throw new Error(e.name === 'TimeoutError' ? `${u.host} took too long to answer` : `could not reach ${u.host}`); }
    if (!r.ok) throw new Error(`${u.host} answered ${r.status}`);
    return stormLeads((await r.json()).features || []);
  });
  const opRent = await run('oprent', 'Overland Park rental registrations', async () => opRentalLeads(await arcgis(`${OP_BASE}/Registered_Rental_Property/FeatureServer/0/query`, {
    where: `CaseNumber LIKE 'RENT${new Date().getFullYear()}-%'`, outFields: 'CaseNumber,PermitStatus,RentalPropertyType,NumberRentalBuildings,MainAddressLine1,EPlaceLink',
    orderByFields: 'CaseNumber DESC', resultRecordCount: '40',
  })));
  const olathe = await run('olathe', 'Olathe permits', async () => olatheLeads(await arcgis(`${OLATHE_BASE}/0/query`, {
    where: `ISSUEDATE >= CURRENT_TIMESTAMP - ${DAYS}`, outFields: 'PERMITNUMBER,PermitType,PermitWorkclass,DESCRIPTION,ISSUEDATE,ADDRESS,VALUE',
    orderByFields: 'ISSUEDATE DESC', resultRecordCount: '1000',
  })));
  const olPlan = await run('olplan', 'Olathe development plans', async () => olathePlanLeads(await arcgis(`${OLATHE_BASE}/9/query`, {
    where: '1=1', outFields: 'CASE_NUM,CASE_NAME,E_CASE_NAME,E_PLANTYPE,E_STATUS,E_DESC,E_APP_DATE,E_PLANNER,E_JOB_TITLE,E_PHONE,E_EMAIL',
    orderByFields: 'E_APP_DATE DESC', resultRecordCount: '300',
  })));
  const byName = { 'KCMO permits': permits, 'KCMO 311': issues, 'Overland Park permits': op, 'KCMO dangerous buildings': danger,
    'Overland Park development plans': opDev, 'Overland Park code cases': opCode, 'Raymore permits': ray, 'Weather Service storm reports': storms, 'Overland Park rental registrations': opRent, 'Olathe permits': olathe, 'Olathe development plans': olPlan };
  for (const s of Object.values(sources)) if (!s.ok) s.count = byName[s.name].length;
  const prevDate = new Map(prev.items.map((i) => [i.id, i.date]));
  const nowIso = new Date().toISOString();
  for (const i of [...opDev, ...opRent, ...olPlan]) if (!i.date) i.date = (prevDate.get(i.id) && prevDate.get(i.id) <= nowIso && prevDate.get(i.id)) || nowIso;
  const seen = new Set();
  const items = [...storms, ...opDev, ...olPlan, ...opRent, ...permits, ...op, ...olathe, ...ray, ...issues, ...opCode, ...danger].filter((i) => !seen.has(i.id) && seen.add(i.id))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  for (const i of items) i.strength = leadStrength({ type: i.type });
  // When each lead first came into the pool (assign.mjs adds new ones to customers' dashboards).
  const prevSeen = new Map(prev.items.map((i) => [i.id, i.seen || prev.fetchedAt || i.date || '']));
  for (const i of items) i.seen = prevSeen.get(i.id) || nowIso;
  // Phones and emails are added by the contact enrichment job (enrich.mjs), not here.
  // Leads we uploaded ourselves (ingest.mjs) are in no public source: they stay for 30 days.
  // Read the pool again here, so a list uploaded while this pull was running is kept.
  const data = await updatePool((latest) => {
    const have = new Set(items.map((i) => i.id));
    const cutoff = new Date(Date.now() - UPLOAD_DAYS * 864e5).toISOString();
    const kept = (latest.items || []).filter((i) => (i.uploaded || i.pulled) && !have.has(i.id) && (i.seen || i.date || '') >= cutoff);
    const all = [...items, ...kept].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const up = kept.filter((i) => i.uploaded).length, pulled = kept.length - up;
    if (up) sources.uploads = { name: 'Uploaded lead lists', ok: true, count: up };
    if (pulled) sources.gplaces = { name: 'Google business listings', ok: true, count: pulled }; // bulkpull.mjs
    return { fetchedAt: nowIso, changedAt: nowIso, items: all, sources };
  });
  // New leads go straight into the dashboards of the paying customers they fit (assign.mjs).
  let assigned;
  try { assigned = await (await import('./assign.mjs')).assignNewLeads(data); }
  catch (e) { assigned = { error: String(e.message || e).slice(0, 300) }; }
  return { count: data.items.length, sources, assigned };
}
