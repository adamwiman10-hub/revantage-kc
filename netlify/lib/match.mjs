import { fitTrades } from './tradefit.mjs';
// Scores an opportunity against a customer profile, using the factors and
// points published on how-it-works.html. Unknown information earns half
// credit and is labelled unknown; a recorded barrier caps the score at 40.

// NAICS prefixes for each industry choice on the forms, used when a customer
// does not give their own NAICS codes.
export const INDUSTRY_NAICS = {
  concrete: ['23811','23731','32412','32732'],
  cleaning: ['56172','56174','56179'],
  landscaping: ['56173','1151','44422'],
  construction: ['236','2383','23839'],
  electrical: ['23821','3351','3359','4236'],
  hvac: ['23822','3334','42372','42373'],
  roofing: ['23816','324122'],
  metal: ['332','23812'],
  masonry: ['23814','23819'],
  cabinets: ['33711','33721','23835','337212'],
  excavation: ['23891','23711','23799'],
  security: ['5616'],
  pest: ['56171'],
  engineering: ['5413'],
  rental: ['5324','53212'],
  printing: ['3231','33995','5418'],
  catering: ['722'],
  waste: ['562'],
  it: ['5415','5182','5112','5132','4234','5191'],
  // older choices
  facilities: ['5617','5612','8113'],
  professional: ['5411','5412','5416','5419','6114','6116','5611'],
  transportation: ['48','49','5321'],
  supplies: ['42','33','32','31'],
  food: ['722','311','4244','4245'],
  health: ['62','4234','4242','3391'],
  marketing: ['5418','3231','5121','5414'],
  environmental: ['562','2213','5622'],
};
export const INDUSTRY_LABELS = {
  concrete: 'Concrete and asphalt',
  cleaning: 'Commercial cleaning',
  landscaping: 'Landscaping',
  construction: 'General construction',
  electrical: 'Electrical',
  hvac: 'Plumbing and HVAC',
  roofing: 'Roofing',
  metal: 'Metal fabrication',
  masonry: 'Masonry and restoration',
  cabinets: 'Cabinets and millwork',
  excavation: 'Excavation',
  security: 'Security',
  pest: 'Pest control',
  engineering: 'Engineering',
  rental: 'Equipment rental',
  printing: 'Commercial printing',
  catering: 'Catering',
  waste: 'Waste management',
  it: 'IT services',
  other: 'Other',
  // older choices
  facilities: 'Janitorial and facility services',
  professional: 'Professional and consulting services',
  transportation: 'Transportation and logistics',
  supplies: 'Supplies and equipment',
  food: 'Food service and catering',
  health: 'Health and social services',
  marketing: 'Marketing, print and media',
  environmental: 'Waste and environmental services',
};

// The trades people can pick today (the older choices above are kept only for old profiles).
const OLD_TRADES = new Set(['facilities', 'professional', 'transportation', 'supplies', 'food', 'health', 'marketing', 'environmental']);
export const TRADE_CHOICES = Object.entries(INDUSTRY_LABELS).filter(([k]) => !OLD_TRADES.has(k));

// Words that show up in listings for each trade. A customer who wrote only a
// few words about their services still matches listings that use these.
export const INDUSTRY_WORDS = {
  concrete: 'concrete asphalt paving pavement sidewalk curb gutter driveway parking resurfacing overlay mill milling street patching flatwork crack sealing striping',
  cleaning: 'janitorial custodial cleaning floor carpet window restroom sanitation disinfecting',
  landscaping: 'landscaping landscape mowing lawn turf tree trimming snow removal irrigation grounds seeding sod',
  construction: 'construction renovation remodel building addition improvements carpentry drywall painting flooring roof facility',
  electrical: 'electrical lighting wiring generator signal conduit switchgear panel streetlight',
  hvac: 'hvac heating cooling boiler chiller plumbing mechanical ventilation furnace water heater',
  roofing: 'roofing roof reroof shingle membrane gutter',
  metal: 'steel metal fabrication welding railing structural',
  masonry: 'masonry brick stone tuckpointing restoration block',
  cabinets: 'cabinet cabinets cabinetry casework millwork woodwork woodworking countertop countertops vanity vanities shelving shelves carpentry kitchen built-in trim',
  excavation: 'excavation grading earthwork sewer water main storm drainage culvert utility trenching demolition site',
  security: 'security guard surveillance camera access control alarm',
  pest: 'pest control extermination termite rodent',
  engineering: 'engineering design survey inspection geotechnical',
  rental: 'rental equipment lease',
  printing: 'printing print signs signage banners',
  catering: 'catering food meals',
  waste: 'waste trash refuse recycling hauling disposal dumpster',
  it: 'network software computer laptop server cybersecurity penetration testing wireless switches firewall technology',
};

// Cities in the Kansas City metro. A job anywhere in the metro is a short
// drive for a KC business, even across the state line.
const KC_METRO = new Set(['kansas city', 'overland park', 'olathe', 'lenexa', 'shawnee', 'leawood', 'merriam', 'prairie village', 'mission', 'roeland park', 'gardner', 'edgerton', 'spring hill', 'de soto', 'bonner springs', 'edwardsville', 'basehor', 'lansing', 'leavenworth', 'tonganoxie', 'fairway', 'westwood', 'mission hills', 'lake quivira', 'lee\'s summit', 'lees summit', 'independence', 'blue springs', 'liberty', 'gladstone', 'raytown', 'grandview', 'belton', 'raymore', 'kearney', 'smithville', 'parkville', 'riverside', 'north kansas city', 'grain valley', 'oak grove', 'harrisonville', 'peculiar', 'pleasant hill', 'excelsior springs', 'platte city', 'sugar creek', 'greenwood', 'lake lotawana', 'claycomo', 'pleasant valley', 'kansas city international airport']);
export const inMetro = (city) => KC_METRO.has(String(city || '').trim().toLowerCase().replace(/[’]/g, "'").replace(/,.*$/, ''));

// SAM.gov set-aside codes mapped to the certification boxes on the forms.
const SET_ASIDES = {
  SBA: ['small'], SBP: ['small'],
  '8A': ['8a'], '8AN': ['8a'],
  HZC: ['hubzone'], HZS: ['hubzone'],
  SDVOSBC: ['sdvosb'], SDVOSBS: ['sdvosb'],
  WOSB: ['wosb', 'edwosb'], WOSBSS: ['wosb', 'edwosb'],
  EDWOSB: ['edwosb'], EDWOSBSS: ['edwosb'],
  VSA: ['vosb', 'sdvosb'], VSS: ['vosb', 'sdvosb'],
  ISBEE: ['iee'], IEE: ['iee'],
  LOCAL: ['slbe'], MBE: ['mbe'], WBE: ['wbe'], DBE: ['dbe'],
};

const STOP = new Set('with from that this have will your their they into over under about other services service work works working company business provide providing including such also only each more than per year years county city state school district federal government public agency department office general various related support contract contracts project projects request proposal proposals bid bids notice'.split(' '));
// Stemmed word -> the word as written, so notes can quote the listing.
const words = (s) => { const m = new Map(); for (const raw of String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)) { const w = raw.replace(/(ing|ed|es|s|e)$/, ''); if (raw.length >= 4 && w.length >= 3 && !STOP.has(w) && !m.has(w)) m.set(w, raw); } return m; };
const list = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,\s]+/)).map((x) => String(x).trim()).filter(Boolean);
const money = (v) => { const n = Number(String(v ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
const daysUntil = (iso, now) => Math.ceil((new Date(iso).getTime() - now) / 86400e3);

// Trades that usually work under a general contractor: a building job that
// mentions their kind of work is a real fit, even though the listing is
// coded as general construction.
const RELATED = { cabinets: ['236', '2383'], electrical: ['236'], hvac: ['236'], roofing: ['236'], masonry: ['236'], concrete: ['236'] };
const hitsAny = (p, opp) => { const t = words(`${opp.title} ${opp.summary || ''}`); return [...words(`${p.services || ''} ${INDUSTRY_WORDS[p.industry] || ''}`).keys()].some((w) => t.has(w)); };

export function score(profile, opp, now = Date.now()) {
  const p = profile || {};
  const parts = [], barriers = [], verify = [];
  const add = (factor, max, points, status, note) => parts.push({ factor, max, points: Math.round(points * 10) / 10, status, note });

  // Industry (30)
  const naics = list(p.naics).filter((c) => /^\d{2,6}$/.test(c));
  const prefixes = INDUSTRY_NAICS[p.industry] || [];
  const on = String(opp.naics || '');
  if (!on) add('Industry', 30, 15, 'unknown', 'Industry code not published');
  else if (naics.includes(on)) add('Industry', 30, 30, 'good', `Matches your NAICS code ${on}`);
  else if (naics.some((c) => c.slice(0, 4) === on.slice(0, 4))) add('Industry', 30, 27, 'good', `Close to your NAICS codes (${on})`);
  else if (prefixes.some((x) => on.startsWith(x))) add('Industry', 30, 27, 'good', `Fits ${INDUSTRY_LABELS[p.industry] || 'your industry'}`);
  else if (naics.some((c) => c.slice(0, 3) === on.slice(0, 3))) add('Industry', 30, 14, 'partial', `Related industry (${on})`);
  else if ((RELATED[p.industry] || []).some((x) => on.startsWith(x)) && hitsAny(p, opp)) add('Industry', 30, 22, 'partial', 'Building job that needs your trade');
  else if (opp.naicsGuessed) add('Industry', 30, 6, 'poor', 'Probably outside your industry');
  else add('Industry', 30, 0, 'poor', `Outside your industry (NAICS ${on})`);

  // Services (20)
  const mine = words(p.services);
  const theirs = words(`${opp.title} ${opp.summary || ''}`);
  const hits = [...mine.keys()].filter((w) => theirs.has(w)).map((w) => theirs.get(w));
  // Typical words for the customer's trade count too, so a short profile
  // still finds listings worded differently.
  for (const w of words(INDUSTRY_WORDS[p.industry]).keys()) if (theirs.has(w) && !hits.includes(theirs.get(w))) hits.push(theirs.get(w));
  const industryKnown = !!on;
  if (!mine.size && !hits.length) add('Services', 20, 10, 'unknown', 'No services on your profile');
  else if (hits.length >= 2) add('Services', 20, 20, 'good', `Mentions ${hits.slice(0, 3).join(', ')}`);
  else if (hits.length === 1 && industryKnown) add('Services', 20, 15, 'partial', `Mentions ${hits[0]}`);
  else if (hits.length === 1) add('Services', 20, 8, 'partial', `Mentions ${hits[0]} (one word only)`);
  else add('Services', 20, 0, 'poor', 'Title does not mention your services');

  // Location (20)
  const home = String(p.state || '').toUpperCase();
  const served = list(p.service_states).map((s) => s.toUpperCase());
  const os = String(opp.state || '').toUpperCase();
  const sameCity = opp.city && p.city && opp.city.trim().toLowerCase() === p.city.trim().toLowerCase();
  if (!os) add('Location', 20, 10, 'unknown', 'Place of performance not published');
  else if (os === home && sameCity) add('Location', 20, 20, 'good', `In ${opp.city}, your home city`);
  else if (inMetro(opp.city) && inMetro(p.city) && (os === home || served.includes(os) || ['MO', 'KS'].includes(os))) add('Location', 20, os === home ? 19 : 18, 'good', `In ${opp.city}, in the Kansas City area`);
  else if (os === home) { add('Location', 20, 16, 'good', `In your state${opp.city ? ` (${opp.city})` : ''}`); if (p.travel_radius) verify.push(`Check the distance to ${opp.city || 'the site'} against your ${p.travel_radius}-mile radius`); }
  else if (served.includes(os)) add('Location', 20, 14, 'good', `In ${os}, a state you serve`);
  else if (p.nationwide) add('Location', 20, 12, 'partial', `In ${os}; you take work nationwide`);
  else add('Location', 20, 0, 'poor', `In ${os}, outside the area you serve`);

  // Project size (10)
  const lo = money(p.pref_min), hi = money(p.pref_max);
  const vmin = money(opp.valueMin), vmax = money(opp.valueMax) ?? vmin;
  if (vmin == null && vmax == null) add('Project size', 10, 8, 'unknown', 'Value not published');
  else if (lo == null && hi == null) add('Project size', 10, 8, 'unknown', 'No preferred size on your profile');
  else if ((hi == null || (vmin ?? vmax) <= hi) && (lo == null || (vmax ?? vmin) >= lo)) add('Project size', 10, 10, 'good', 'Inside your preferred range');
  else add('Project size', 10, 2, 'poor', 'Outside your preferred range');

  // Certifications (10)
  const certs = list(p.certifications);
  const code = String(opp.setAsideCode || '').toUpperCase();
  const need = SET_ASIDES[code];
  if (!code && !opp.setAside) add('Certifications', 10, 10, 'good', 'Open to all businesses');
  else if (need && need.some((c) => certs.includes(c))) add('Certifications', 10, 10, 'good', `${opp.setAside || code} matches your certifications`);
  else if (need) { add('Certifications', 10, 0, 'poor', `Set aside: ${opp.setAside || code}`); barriers.push(`Set aside for ${opp.setAside || code}, which is not on your profile`); }
  else { add('Certifications', 10, 5, 'unknown', `Set aside: ${opp.setAside || code}`); verify.push(`Confirm you qualify for the set-aside: ${opp.setAside || code}`); }
  if (opp.level === 'Federal' && !certs.includes('sam')) verify.push('Federal bids need an active SAM.gov registration');

  // Insurance and bonding (5)
  const ins = money(p.insurance_amount), bond = money(p.bonding_capacity), insMin = money(opp.insuranceMin);
  let ib = 0, ibStatus = 'good', ibNote = [];
  if (insMin == null) { ib += 2.5; ibStatus = 'unknown'; ibNote.push('insurance minimum not recorded'); }
  else if (ins != null && ins >= insMin) { ib += 3; ibNote.push('insurance meets the minimum'); }
  else { ibStatus = 'poor'; ibNote.push(`needs $${insMin.toLocaleString('en-US')} liability coverage`); verify.push(`Liability coverage of $${insMin.toLocaleString('en-US')} is required`); }
  if (!opp.bonding) { ib += opp.bonding === false ? 2 : 1.5; if (opp.bonding == null && ibStatus === 'good') ibStatus = 'unknown'; }
  else if (bond && bond > 0) { ib += 2; ibNote.push('bonding required and you can be bonded'); }
  else { ibStatus = 'poor'; ibNote.push('bonding required'); verify.push('A bid or performance bond is required'); }
  add('Insurance and bonding', 5, ib, ibStatus, ibNote.join('; ') || 'No recorded requirements');

  // Experience (5)
  const xp = { extensive: [5, 'good', 'Extensive government experience'], some: [4, 'good', 'Some government experience'], sub: [3, 'partial', 'Subcontracting experience'], none: [2, 'partial', 'First government contract'] }[p.experience];
  if (xp) add('Experience', 5, ...xp); else add('Experience', 5, 4, 'unknown', 'Experience not on your profile');

  // Dates
  if (opp.meetingDate) {
    const d = daysUntil(opp.meetingDate, now);
    if (d < 0) barriers.push('The mandatory pre-bid meeting has passed');
    else verify.push(`Mandatory pre-bid meeting in ${d} day${d === 1 ? '' : 's'}`);
  }
  if (opp.deadline) {
    const d = daysUntil(opp.deadline, now);
    if (d < 0) barriers.push('The response deadline has passed');
    else if (d <= 5) verify.push(`Due in ${d} day${d === 1 ? '' : 's'}`);
  } else verify.push('Response deadline not published');

  let total = Math.round(parts.reduce((s, x) => s + x.points, 0));
  if (barriers.length) total = Math.min(total, 40);
  const ind = parts[0], svc = parts[1];
  if (ind.status !== 'good' && svc.points === 0) total = Math.min(total, 35); // neither the industry nor the services fit
  if (ind.status === 'unknown' && svc.points < 20) total = Math.min(total, 60); // no industry code and only a weak word match
  return { score: total, parts, barriers, verify };
}

export function rank(profile, opps, now = Date.now()) {
  return opps
    .filter((o) => !o.deadline || new Date(o.deadline).getTime() >= now - 86400e3)
    .map((o) => ({ opp: o, ...score(profile, o, now) }))
    .sort((a, b) => b.score - a.score || String(a.opp.deadline || '9').localeCompare(String(b.opp.deadline || '9')));
}

/* ---------- private leads ----------
   Scores one public-record lead (permit, 311 report, code case…) for one
   customer, out of 100: Trade 40, Services 15, Location 25, How new 15,
   Job size 5. Leads outside the customer's trade are capped at 30. */
const LEAD_ALIAS = { facilities: ['cleaning'], environmental: ['waste'] };
const BIG_LEADS = /tornado|hail|project planned|subdivision|commercial construction|new home being built|demolition|torn down|dangerous|site development|commercial remodel/i;
// Cities they listed as their service area ("Olathe, Lenexa, Overland Park KS"), lowercased.
export const areaCities = (p = {}) => new Set(String(p?.service_area || '').split(/[,;\n]+|\band\b/i)
  .map((x) => x.trim().toLowerCase().replace(/[’]/g, "'").replace(/[\s,]+(mo|ks|missouri|kansas)\.?$/i, '').trim()).filter((x) => x.length >= 3));
export const leadCity = (addr) => (String(addr || '').match(/(?:^|,)\s*([A-Za-z .']+?),?\s+(MO|KS)\b/) || [])[1]?.trim() || '';
export function scoreLead(profile = {}, lead, now = Date.now()) {
  const p = profile || {};
  const parts = [];
  const add = (factor, max, points, status, note) => parts.push({ factor, max, points, status, note });
  const mine = [p.industry, ...(LEAD_ALIAS[p.industry] || [])].filter(Boolean);
  const lt = fitTrades(lead);
  const idx = Math.min(...mine.map((t) => lt.indexOf(t)).filter((i) => i >= 0), 99);
  const label = (INDUSTRY_LABELS[p.industry] || 'your trade').toLowerCase();
  if (!p.industry) add('Trade', 40, 15, 'unknown', 'No main industry on their profile');
  else if (idx < 3) add('Trade', 40, 40, 'good', `Main trade for this job: ${label}`);
  else if (idx < 99) add('Trade', 40, 32, 'good', `Also needs ${label}`);
  else add('Trade', 40, 0, 'poor', `Doesn't usually need ${label}`);

  // Not the title: project and place names ("Oak Park") would match by accident.
  const text = words(`${lead.type} ${lead.tip} ${lead.detail}`);
  // Their own services words count most; general trade words a little.
  const own = words(p.services);
  const gen = words(INDUSTRY_WORDS[p.industry]);
  const hits = [...own.keys()].filter((w) => text.has(w)).map((w) => own.get(w));
  const genHits = [...gen.keys()].filter((w) => text.has(w) && !own.has(w)).map((w) => gen.get(w));
  if (hits.length >= 2) add('Services', 15, 15, 'good', `Mentions ${hits.slice(0, 3).join(', ')}`);
  else if (hits.length === 1) add('Services', 15, 12, 'good', `Mentions ${hits[0]}`);
  else if (genHits.length) add('Services', 15, 8, 'ok', `Mentions ${genHits.slice(0, 2).join(', ')}`);
  else add('Services', 15, idx < 99 ? 5 : 0, 'unknown', 'None of their services named');

  const city = leadCity(lead.address);
  const home = String(p.city || '').trim().toLowerCase();
  if (!city) add('Location', 25, 15, 'unknown', 'City not listed');
  else if (home && city.toLowerCase() === home) add('Location', 25, 25, 'good', `In ${city}, their home city`);
  else if (areaCities(p).has(city.toLowerCase())) add('Location', 25, 25, 'good', `In ${city}, in their service area`);
  else if (inMetro(city) && (!home || inMetro(home))) add('Location', 25, home ? 22 : 18, home ? 'good' : 'unknown', `In ${city}, in the Kansas City area`);
  else add('Location', 25, 8, 'poor', `In ${city}, outside their area`);

  const age = lead.date ? (now - new Date(lead.date).getTime()) / 864e5 : 30;
  if (age <= 3) add('How new', 15, 15, 'good', 'New in the last 3 days');
  else if (age <= 7) add('How new', 15, 12, 'good', 'New this week');
  else if (age <= 14) add('How new', 15, 8, 'ok', `${Math.round(age)} days old`);
  else add('How new', 15, 4, 'poor', `${Math.round(age)} days old`);

  if (BIG_LEADS.test(`${lead.type} ${lead.title}`)) add('Job size', 5, 5, 'good', 'Bigger job');
  else add('Job size', 5, 3, 'ok', 'Smaller job');

  let total = parts.reduce((s, x) => s + x.points, 0);
  if (p.industry && idx === 99) total = Math.min(total, 30);
  return { lead, score: Math.round(total), parts };
}
export const rankLeads = (profile, leads, now = Date.now()) =>
  leads.map((l) => scoreLead(profile, l, now)).sort((a, b) => b.score - a.score || String(b.lead.date || '').localeCompare(String(a.lead.date || '')));
