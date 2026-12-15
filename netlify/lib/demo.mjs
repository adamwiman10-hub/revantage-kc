// Admin-only sales demo of the customer dashboard (/portal?demo=live, opened from Admin → Live Demo).
// Everything here is made up on the fly for the prospect Adam types in: sample Kansas City leads with
// fictional 555-01xx phone numbers and example.com emails. Nothing is read from or written to real
// customer records, and the /c/ preview can't send a lead anywhere.
import { esc } from './core.mjs';
import { INDUSTRY_LABELS, TRADE_CHOICES } from './match.mjs';
import { CITY_STATE } from './provision.mjs';
import { renderClientPage, slugify } from './clients.mjs';

const PLAN_LABELS = { leads: 'Leads only', starter: 'Starter', professional: 'Professional', enterprise: 'Enterprise' };
const METRO = ['Overland Park', 'Olathe', 'Lenexa', 'Shawnee', "Lee's Summit", 'Independence', 'Blue Springs', 'Liberty', 'Kansas City', 'Raytown', 'Gladstone', 'Leawood', 'Prairie Village', 'Grandview', 'Belton', 'Merriam'];
const PEOPLE = ['Jordan P.', 'Casey R.', 'Taylor M.', 'Morgan L.', 'Riley S.', 'Jamie T.', 'Avery K.', 'Drew H.', 'Quinn B.', 'Parker W.', 'Reese C.', 'Sam D.', 'Dana F.', 'Alex G.', 'Robin N.', 'Jesse V.'];
const STREETS = ['Maple St', 'Oak Ridge Dr', 'Cedar Ct', 'Walnut Ln', 'Prairie View Rd', 'Elm Ave', 'Hillcrest Dr', 'Sunset Ln', 'Willow Way', 'Park Pl', 'Meadow Ln', 'Birch St'];
const BUILDERS = ['Prairie Lane Homes LLC', 'Stonegate Builders', 'Heartland Property Group', 'Northland Rentals LLC', 'Metro Office Partners', 'Willow Creek HOA', 'Brookside Development Co', 'Redbud Commercial LLC'];

// Per trade: services (also used on the /c/ preview), a typical job size, quote requests
// [service, what they wrote], and local prospects [type, detail].
const TRADES = {
  roofing: { svc: ['Roof replacement', 'Storm and hail damage repair', 'Roof leak repair', 'Gutters and downspouts'], job: 11800,
    q: [['Roof replacement', 'Shingles are over 20 years old and curling. Looking for a full replacement quote.'], ['Hail damage repair', 'Insurance adjuster comes Friday. Want a roofer to look first.'], ['Roof leak repair', 'Water stain on the bedroom ceiling after the last storm.'], ['Gutters and downspouts', 'Gutters pulling away from the back of the house.']],
    p: [['Hail reported', 'Hail up to 1.25" reported on this street'], ['New home being built', 'Single-family home permit, roofing not yet awarded'], ['Re-roof permit', 'Commercial re-roof permit filed this week']] },
  hvac: { svc: ['AC repair and replacement', 'Furnace installs', 'Water heaters', 'Drain and sewer lines'], job: 7400,
    q: [['AC replacement', 'Our AC is 18 years old and blowing warm air. Need a replacement quote.'], ['Furnace repair', 'Furnace keeps short cycling and the house will not stay warm.'], ['Water heater', 'Water heater is leaking from the bottom.'], ['Drain line', 'Basement floor drain backs up when it rains.']],
    p: [['New home being built', 'Mechanical and plumbing not yet awarded'], ['Commercial remodel', 'Tenant finish-out permit, HVAC listed'], ['Property sold', 'Older home just sold, 1970s HVAC on record']] },
  electrical: { svc: ['Panel upgrades', 'EV charger installs', 'Lighting and fixtures', 'Generators and surge protection'], job: 3900,
    q: [['Panel upgrade', 'Breakers trip all the time. House still has the original 100 amp panel.'], ['EV charger install', 'Picking up an electric car next month and need a 240V charger in the garage.'], ['Lighting', 'Want recessed lights in the kitchen and living room.'], ['Generator', 'Looking for a whole-home standby generator quote.']],
    p: [['New home being built', 'Electrical not yet awarded'], ['Commercial remodel', 'Office finish-out permit, electrical listed'], ['New business license', 'Restaurant opening, build-out under way']] },
  concrete: { svc: ['Driveways', 'Patios and sidewalks', 'Foundation and flatwork repair', 'Asphalt paving and sealcoating'], job: 8600,
    q: [['Driveway replacement', 'Driveway is cracked and sinking near the garage.'], ['Patio', 'Want a 16x20 stamped concrete patio off the back door.'], ['Sidewalk repair', 'City sent a notice about our raised sidewalk panels.'], ['Parking lot sealcoat', 'Small church parking lot needs sealcoat and striping.']],
    p: [['New home being built', 'Flatwork not yet awarded'], ['Commercial site plan', 'Parking lot expansion on the planning agenda'], ['HOA project', 'HOA collecting bids for trail and sidewalk repairs']] },
  landscaping: { svc: ['Lawn care and mowing', 'Landscape design and install', 'Retaining walls', 'Snow removal'], job: 5200,
    q: [['Landscape install', 'New build with a bare yard. Need sod, beds and a few trees.'], ['Retaining wall', 'Back slope is washing out. Want a block retaining wall.'], ['Lawn care', 'Looking for weekly mowing for a corner lot.'], ['Snow removal', 'Small office needs a snow plow contract for the winter.']],
    p: [['New home being built', 'Landscaping required before occupancy'], ['HOA project', 'HOA common-area maintenance contract up for bid'], ['Commercial site plan', 'New retail center with landscape plan on file']] },
  construction: { svc: ['Kitchen and bath remodels', 'Basement finishing', 'Room additions', 'Decks and porches'], job: 24000,
    q: [['Kitchen remodel', 'Want to open up the kitchen and add an island.'], ['Basement finish', 'Unfinished basement, want a family room and a bathroom.'], ['Deck', 'Rotting deck needs to come down and be rebuilt bigger.'], ['Bathroom remodel', 'Tub to walk-in shower conversion in the main bath.']],
    p: [['Remodel permit', 'Kitchen remodel permit filed by the owner'], ['Property sold', 'Older home just sold, likely updates coming'], ['Commercial remodel', 'Tenant finish-out for a new clinic']] },
  masonry: { svc: ['Chimney repair', 'Brick and stone repair', 'Tuckpointing', 'Stone veneer and fire pits'], job: 6300,
    q: [['Chimney repair', 'Bricks crumbling at the top of the chimney.'], ['Tuckpointing', 'Mortar falling out of the brick on the front of the house.'], ['Fire pit', 'Want a stone fire pit and seat wall on the patio.'], ['Foundation wall', 'Cracks in the stone foundation in the basement.']],
    p: [['Historic building', 'Facade repair permit on an older building'], ['New home being built', 'Stone veneer listed on the plans'], ['Property sold', '1920s brick home just sold']] },
  excavation: { svc: ['Site prep and grading', 'Utility and sewer lines', 'Drainage solutions', 'Demolition'], job: 14500,
    q: [['Drainage', 'Yard floods and water gets into the basement. Need regrading or a French drain.'], ['Sewer line', 'Plumber says our sewer line has collapsed and needs digging up.'], ['Site prep', 'Clearing a lot to build a shop building.'], ['Demolition', 'Tearing down an old detached garage.']],
    p: [['Commercial site plan', 'New site plan approved, grading needed'], ['New home being built', 'Lot clearing and utilities not yet awarded'], ['Demolition permit', 'Demolition permit filed for an old building']] },
  pest: { svc: ['General pest control', 'Termite treatment', 'Rodent control', 'Mosquito treatment'], job: 650,
    q: [['Termite inspection', 'Found what look like termite tubes in the basement.'], ['Rodent control', 'Hearing mice in the attic at night.'], ['General pest control', 'Looking for quarterly pest service.'], ['Mosquito treatment', 'Want mosquito treatment for summer parties.']],
    p: [['Property sold', 'Home sale needs a termite inspection'], ['New business license', 'New restaurant needs a pest service contract'], ['Apartment complex', 'Property manager collecting bids for pest service']] },
  cleaning: { svc: ['Office cleaning', 'Post-construction cleanup', 'Floor care', 'Window cleaning'], job: 1800,
    q: [['Office cleaning', 'Small office, 3,000 sq ft, cleaning 3 nights a week.'], ['Post-construction cleanup', 'Final clean on a remodeled storefront before opening.'], ['Floor care', 'Strip and wax the floors in a daycare.'], ['Window cleaning', 'Two-story office building, inside and out.']],
    p: [['New business license', 'New office opening this month'], ['Commercial remodel', 'Finish-out near done, final clean needed'], ['Property manager', 'Office park collecting cleaning bids']] },
  cabinets: { svc: ['Custom cabinets', 'Cabinet refacing', 'Built-ins and shelving', 'Countertop installs'], job: 9800,
    q: [['Custom cabinets', 'Kitchen remodel, need new cabinets to the ceiling.'], ['Cabinet refacing', 'Cabinets are solid, just want new doors and fronts.'], ['Built-ins', 'Built-in bookshelves on both sides of the fireplace.'], ['Countertops', 'Quartz countertops for the kitchen and two baths.']],
    p: [['Remodel permit', 'Kitchen remodel permit filed'], ['New home being built', 'Cabinets not yet awarded'], ['Commercial remodel', 'Office break room build-out']] },
  metal: { svc: ['Custom fabrication', 'Railings and stairs', 'Structural steel', 'Welding and repair'], job: 7200,
    q: [['Railings', 'Need an exterior steel railing for front steps.'], ['Custom fabrication', 'Small business needs steel shelving built for a warehouse.'], ['Welding repair', 'Broken trailer hitch and frame needs welding.'], ['Stairs', 'Steel stairs to a mezzanine in a shop.']],
    p: [['Commercial site plan', 'New warehouse with steel stairs and rails'], ['New business license', 'Brewery build-out with custom metal work'], ['Commercial remodel', 'Storefront with new steel canopy']] },
  security: { svc: ['Camera systems', 'Alarm monitoring', 'Access control', 'Smart locks'], job: 3400,
    q: [['Camera system', 'Want 6 cameras around a small shop with phone viewing.'], ['Alarm system', 'New home needs an alarm and monitoring.'], ['Access control', 'Key fob entry for an office with 25 people.'], ['Smart locks', 'Smart locks on three rental properties.']],
    p: [['New business license', 'New retail store opening'], ['Commercial remodel', 'Office finish-out, low-voltage listed'], ['Apartment complex', 'Property manager upgrading gate access']] },
  engineering: { svc: ['Structural inspections', 'Site and civil design', 'Foundation evaluations', 'Permit drawings'], job: 4200,
    q: [['Foundation evaluation', 'Cracks in the basement wall. Lender wants an engineer letter.'], ['Structural inspection', 'Removing a wall and need a beam sized.'], ['Permit drawings', 'Need stamped drawings for a deck permit.'], ['Site design', 'Small commercial lot needs a site plan.']],
    p: [['Commercial site plan', 'Site plan review on the planning agenda'], ['Property sold', 'Older home sale with a foundation note'], ['New home being built', 'Plans need an engineer stamp']] },
  rental: { svc: ['Equipment rental', 'Delivery and pickup', 'Lifts and loaders', 'Event rentals'], job: 2100,
    q: [['Skid steer rental', 'Need a skid steer for a weekend landscaping job.'], ['Boom lift', 'Two-week boom lift rental for a building repair.'], ['Event rental', 'Tent, tables and chairs for 120 guests.'], ['Dumpster', 'Roll-off dumpster for a basement cleanout.']],
    p: [['Commercial site plan', 'New construction starting next month'], ['Event permit', 'Street festival permit filed'], ['Demolition permit', 'Cleanout and demolition starting']] },
  printing: { svc: ['Signs and banners', 'Vehicle wraps', 'Business cards and flyers', 'Yard signs'], job: 1600,
    q: [['Vehicle wrap', 'Full wrap for two work vans.'], ['Signs', 'New storefront sign and window graphics.'], ['Yard signs', '200 yard signs for a fall campaign.'], ['Banners', 'Banners for a grand opening.']],
    p: [['New business license', 'New business opening, needs signs'], ['Sign permit', 'Sign permit filed for a new storefront'], ['Event permit', 'Community event needs banners']] },
  catering: { svc: ['Corporate catering', 'Weddings and events', 'Boxed lunches', 'Food trucks'], job: 2800,
    q: [['Corporate lunch', 'Lunch for 60 people at an office training day.'], ['Wedding', 'Reception dinner for 150 guests in June.'], ['Boxed lunches', 'Weekly boxed lunches for a job site crew.'], ['Party', 'Graduation party for 80 people.']],
    p: [['Event permit', 'Festival permit filed, food vendors needed'], ['New business license', 'New office opening with an open house'], ['Venue booking', 'Event venue booking season starting']] },
  waste: { svc: ['Roll-off dumpsters', 'Junk removal', 'Commercial trash service', 'Construction cleanup'], job: 1400,
    q: [['Dumpster rental', '20-yard dumpster for a roof tear-off.'], ['Junk removal', 'Garage and basement cleanout after a move.'], ['Commercial trash', 'Restaurant needs trash and recycling pickup.'], ['Construction cleanup', 'Debris haul-off after a remodel.']],
    p: [['Demolition permit', 'Demolition permit filed'], ['Remodel permit', 'Large remodel, debris removal needed'], ['New business license', 'New restaurant needs a trash contract']] },
  it: { svc: ['Managed IT support', 'Network and Wi-Fi setup', 'Cybersecurity', 'Cloud and email setup'], job: 3600,
    q: [['Managed IT', 'Office of 20 needs monthly IT support.'], ['Network setup', 'New office needs Wi-Fi, cabling and a firewall.'], ['Cybersecurity', 'We had a phishing scare and want our setup checked.'], ['Email migration', 'Move our email to Microsoft 365.']],
    p: [['New business license', 'New office opening this month'], ['Commercial remodel', 'Office finish-out, low-voltage listed'], ['School district', 'School collecting bids for network upgrades']] },
  other: { svc: ['Repairs', 'New installs', 'Free estimates', 'Maintenance plans'], job: 3200,
    q: [['Repair', 'Need someone to take a look and give a price.'], ['New install', 'Looking for a quote on a new install.'], ['Estimate', 'Want a free estimate this week.'], ['Maintenance', 'Looking for a yearly maintenance plan.']],
    p: [['New home being built', 'Trades not yet awarded'], ['Commercial remodel', 'Tenant finish-out permit'], ['Property sold', 'Older home just sold']] },
};

const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
// The same prospect always gets the same sample leads, so the demo doesn't change under them.
function seeded(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; }
const pick = (rnd, list, n) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); };
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

// What Adam typed, cleaned up. Unknown trades become roofing; the city defaults to Kansas City.
export function demoProspect(q = {}) {
  const trade = TRADE_CHOICES.some(([k]) => k === q.trade) ? q.trade : 'roofing';
  const plan = PLAN_LABELS[q.plan] ? q.plan : 'professional';
  return { business: clean(q.business, 80) || 'Your Business', trade, city: clean(q.city, 40) || 'Kansas City', plan };
}
// Where a local prospect like this would come from.
const sourceOf = (type, city) => /hail|storm/i.test(type) ? 'Weather Service storm reports' : /license/i.test(type) ? 'Business license filings' : /site plan|planning/i.test(type) ? `${city} planning agenda`
  : /sold/i.test(type) ? 'County property sales' : /hoa|manager|apartment|school|venue/i.test(type) ? 'Local bid lists' : `${city} permits`;
const stateOf = (city) => CITY_STATE[city.toLowerCase()] || 'MO';
const areaCode = (city) => (stateOf(city) === 'KS' ? '913' : '816');

export function demoData(q, { now = Date.now(), site = '', contact = { name: 'Adam', phone: '', email: 'revantagekc@gmail.com' } } = {}) {
  const P = demoProspect(q);
  const T = TRADES[P.trade] || TRADES.other;
  const label = INDUSTRY_LABELS[P.trade] || 'Home services';
  const rnd = seeded(`${P.business}|${P.trade}|${P.city}`.toLowerCase());
  const others = pick(rnd, METRO.filter((c) => c.toLowerCase() !== P.city.toLowerCase()), 4);
  const cities = [P.city, ...others];
  const people = pick(rnd, PEOPLE, PEOPLE.length);
  const builders = pick(rnd, BUILDERS, BUILDERS.length);
  let phoneN = Math.floor(rnd() * 40) + 10;
  const phone = (city) => `(${areaCode(city)}) 555-01${String(phoneN++ % 100).padStart(2, '0')}`;
  const addr = (city) => `${100 + Math.floor(rnd() * 9800)} ${STREETS[Math.floor(rnd() * STREETS.length)]}, ${city}, ${stateOf(city)}`;
  const ago = (h) => new Date(now - h * 36e5).toISOString();
  const hasPage = P.plan !== 'leads';
  const gov = P.plan !== 'leads';
  const slug = slugify(P.business) || 'your-business';
  const amt = (f) => money(T.job * f);

  // The feed: quote requests (Inbound Quote) and local prospects, at different stages.
  const quote = (i, h, status, amount, source) => {
    const [service, message] = T.q[i % T.q.length]; const city = cities[i % cities.length]; const name = people[i];
    return { id: `demo-q${i}`, at: ago(h), name, phone: phone(city), email: '', service, address: city, message, source, tag: 'Inbound Quote', status, amount };
  };
  const prospect = (i, h, status, amount) => {
    const [type, detail] = T.p[i % T.p.length]; const city = cities[(i + 1) % cities.length];
    return { id: `demo-p${i}`, kind: 'match', at: ago(h), name: builders[i], phone: phone(city), email: '', service: type, address: addr(city), message: detail, url: '', source: sourceOf(type, city), tag: 'Local Prospect', status, amount };
  };
  const pageSrc = hasPage ? 'Your lead page' : 'Revantage KC';
  const requests = [
    quote(0, 1.5, 'new', '', pageSrc), prospect(0, 4, 'new', ''), quote(1, 20, 'new', '', 'Revantage KC'), prospect(1, 26, 'called', ''),
    quote(2, 49, 'called', '', pageSrc), quote(3, 75, 'quoted', amt(1), 'Revantage KC'), prospect(2, 120, 'quoted', amt(1.6)), quote(4, 170, 'won', amt(0.9), pageSrc),
  ].map((r, i) => ({ ...r, id: `${r.id}-${i}` }));
  // Waiting in line for "Simulate incoming lead".
  const incoming = Array.from({ length: 8 }, (_, i) => {
    const [service, message] = T.q[(i + 1) % T.q.length]; const city = cities[(i + 2) % cities.length];
    return { name: people[(i + 6) % people.length], phone: phone(city), email: '', service, address: addr(city), message, source: i % 2 && hasPage ? 'Your lead page' : 'Revantage KC', tag: 'Inbound Quote' };
  });
  const series = Array.from({ length: 14 }, (_, i) => ({ day: new Date(now - (13 - i) * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }), views: [4, 6, 5, 8, 7, 5, 9, 7, 8, 11, 8, 10, 12, 13][i], leads: [0, 1, 0, 1, 0, 0, 1, 0, 0, 2, 0, 1, 2, 2][i] }));
  const qs = new URLSearchParams({ business: P.business, trade: P.trade, city: P.city }).toString();
  const builder = (i, type, h) => { const city = cities[(i + 1) % cities.length]; const co = builders[(i + 3) % builders.length];
    return { id: `demo-b${i}`, type, title: `${type}: ${co}`, strength: 'possible', hiring: { status: i ? 'confirmed' : 'potential' }, source: sourceOf(type, city), address: addr(city), date: ago(h),
      contact: { company: co, name: i ? '' : people[12], title: i ? 'Estimating' : 'Project manager', phone: phone(city), email: 'office@example.com', verified: 'Sample contact for this demo', verifiedAt: ago(30) }, state: null, canOwner: false }; };
  const data = {
    demo: true, email: '', name: '', business: P.business, industry: label, plan: PLAN_LABELS[P.plan], planKey: P.plan, status: 'active', paid: true, tradeKnown: true, setup: null,
    contact, portal: true, refLink: `${site}/?ref=demo`, subs: [], owner: null,
    notify: { email: true, emailTo: 'office@example.com', sms: true, smsTo: `(${areaCode(P.city)}) 555-0100`, textingReady: true },
    requests,
    page: hasPage ? { url: `${site}/c/${slug}/`, preview: `/api/admin/demo-page?${qs}`, live: true, hidden: false, crm: false, sendTo: 'office@example.com', views: 128, calls: 5, leads30: 7, thisWeek: 3, lastWeek: 2, series, requests: [] } : null,
    contracts: gov ? [
      { id: 'demo-x', title: `${label}: city facilities`, agency: 'City agency', city: P.city, state: stateOf(P.city), deadline: new Date(now + 3 * 864e5).toISOString(), fit: 92, contact: { name: 'Pat Buyer', phone: `(${areaCode(P.city)}) 555-0150`, email: 'purchasing@example.gov' } },
      { id: 'demo-y', title: `${label}: county buildings`, agency: 'County agency', deadline: new Date(now + 9 * 864e5).toISOString(), fit: 86, valueMax: T.job * 12, contact: { name: 'Lee Officer', phone: '(816) 555-0161', email: 'bids@example.gov' } },
      { id: 'demo-z', title: `${label}: school district`, agency: 'School district', deadline: new Date(now + 27 * 864e5).toISOString(), fit: 74 },
    ] : [],
    leads: [builder(0, T.p[0][0], 30), builder(1, 'Commercial construction', 50), builder(2, T.p[2][0], 70)].map((l) => ({ ...l, reach: null })),
    leadCount: 3,
    wins: [{ at: ago(170), title: `${requests[7].service} for ${requests[7].name}`, amount: requests[7].amount, kind: 'private' }],
    reports: gov ? [{ at: ago(30), subject: 'Your daily contracts: 3 new matches' }, { at: ago(54), subject: 'Your daily contracts: 2 new matches' }] : [],
    month: { records: 1200 + Math.floor(rnd() * 300), leads: 14, likely: 6, contracts: gov ? 6 : 0, reports: gov ? 20 : 0, builderPhones: 3, homeowners: requests.filter((r) => r.tag === 'Inbound Quote').length },
  };
  data.stats = demoStats(requests, now);
  return { prospect: P, data, incoming, typical: money(T.job), trades: TRADE_CHOICES, plans: Object.entries(PLAN_LABELS), cities, services: T.svc };
}

// The four top numbers, worked out from the feed (the demo page does the same after each click).
export function demoStats(requests, now = Date.now()) {
  const ym = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }).slice(0, 7);
  const n = (v) => Number(String(v || '').replace(/[^\d.]/g, '')) || 0;
  return { total: requests.length, thisMonth: requests.filter((q) => ym(q.at) === ym(now)).length, newCount: requests.filter((q) => q.status === 'new').length,
    quoted: requests.filter((q) => q.status === 'quoted').reduce((s, q) => s + n(q.amount), 0), won: requests.filter((q) => q.status === 'won').reduce((s, q) => s + n(q.amount), 0), wonCount: requests.filter((q) => q.status === 'won').length };
}

// What the prospect's own /c/ lead page would look like. The form and call button can't send
// anything: there is no client behind it, sendBeacon is switched off and submitting only shows a note.
export function demoPage(q, { site = '' } = {}) {
  const P = demoProspect(q);
  const T = TRADES[P.trade] || TRADES.other;
  const { cities } = demoData(P);
  const c = { slug: '', name: P.business, city: P.city, state: stateOf(P.city), niche: P.trade === 'other' ? 'Home services' : INDUSTRY_LABELS[P.trade], phone: `(${areaCode(P.city)}) 555-0100`,
    headline: '', intro: '', services: T.svc, badges: [], areas: cities, hidden: true };
  const host = (site || '').replace(/^https?:\/\//, '') || 'revantagekc.netlify.app';
  const bar = `<div style="position:sticky;top:0;z-index:60;background:#0f172a;color:#fde68a;font:600 14px/1.45 system-ui,sans-serif;padding:9px 14px;text-align:center">👀 Preview of ${esc(P.business)}'s lead page at <span style="text-decoration:underline">${esc(host)}/c/${esc(slugify(P.business) || 'your-business')}/</span>. Sample only: nothing on this page is sent.</div>`;
  const done = JSON.stringify(`<h2>✅ Request received (demo)</h2><p>On the live page, this request goes straight to ${esc(P.business)} by text and email, and shows up in their Revantage KC dashboard within seconds.</p>`).replace(/</g, '\\u003c');
  const guard = `<script>(function(){try{navigator.sendBeacon=function(){return true}}catch(e){}
document.addEventListener('submit',function(e){var f=e.target;e.preventDefault();setTimeout(function(){var b=f.querySelector('[data-submit]');if(b&&b.disabled)f.innerHTML=${done}},0)},true)})();</script>`;
  return renderClientPage(c).replace('action="/api/client-lead"', 'action="#"').replace('<body>', `<body>${bar}`).replace('</body>', `${guard}</body>`);
}
