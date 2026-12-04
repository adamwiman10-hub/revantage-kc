// Builds the "<trade> in <city>" quote pages from the Kansas City trade pages,
// then rewrites public/sitemap.xml. Run after editing a trade page:
//   node dev/build-city-pages.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SITE = 'https://revantagekc.netlify.app';

export const TRADES = [
  { slug: 'concrete-contractors', name: 'Concrete and driveway contractors', short: 'concrete', example: 'Replace a cracked 20 by 24 foot driveway and the front walk.', job: 'driveways, patios, sidewalks and parking lots' },
  { slug: 'fence-companies', name: 'Fence companies', short: 'fence', example: 'Put in about 150 feet of 6 foot privacy fence with one gate.', job: 'wood, vinyl, chain link and aluminum fences and gates' },
  { slug: 'roofing-contractors', name: 'Roofing contractors', short: 'roofing', example: 'Shingles blew off after the storm and the ceiling has a water spot.', job: 'roof repair, storm damage, full replacement and gutters' },
  { slug: 'plumbers', name: 'Plumbers and HVAC contractors', short: 'plumbing or HVAC', example: 'Water heater is leaking and we have no hot water.', job: 'leaks, water heaters, sewer lines, furnaces and air conditioning' },
  { slug: 'remodeling-contractors', name: 'Remodeling and repair contractors', short: 'remodeling', example: 'Remodel a small bathroom: new tub surround, vanity and floor.', job: 'kitchens, bathrooms, basements, decks and repairs' },
  { slug: 'landscaping', name: 'Landscaping, lawn care and snow removal', short: 'landscaping', example: 'Weekly mowing for a half-acre yard, plus spring cleanup.', job: 'mowing, landscaping, tree work and snow removal' },
  { slug: 'electricians', name: 'Electricians', short: 'electrical', example: 'Add outlets in the garage and replace an old breaker panel.', job: 'panels, outlets, lighting, EV chargers and generators' },
];
export const CITIES = [
  { slug: 'overland-park-ks', name: 'Overland Park', st: 'KS', county: 'Johnson County', near: ['olathe-ks', 'lenexa-ks', 'shawnee-ks'], note: 'We check Overland Park building permits every morning, so we know which local contractors are busy on new homes, additions and commercial work in the city.' },
  { slug: 'olathe-ks', name: 'Olathe', st: 'KS', county: 'Johnson County', near: ['overland-park-ks', 'lenexa-ks', 'shawnee-ks'], note: 'Olathe is the Johnson County seat and one of the fastest-growing cities in the metro, so good contractors book up early in spring and summer.' },
  { slug: 'lenexa-ks', name: 'Lenexa', st: 'KS', county: 'Johnson County', near: ['overland-park-ks', 'olathe-ks', 'shawnee-ks'], note: 'Lenexa homeowners and businesses can use contractors from anywhere in Johnson County, which gives you more choices on price and timing.' },
  { slug: 'shawnee-ks', name: 'Shawnee', st: 'KS', county: 'Johnson County', near: ['lenexa-ks', 'overland-park-ks', 'kansas-city-ks'], note: 'Shawnee sits between Johnson and Wyandotte counties, so contractors from both sides of I-435 work here.' },
  { slug: 'kansas-city-ks', name: 'Kansas City', st: 'KS', county: 'Wyandotte County', near: ['shawnee-ks', 'overland-park-ks', 'kansas-city-mo'], note: 'Kansas City, Kansas is run by the Unified Government of Wyandotte County, which handles building permits for the city.' },
  { slug: 'lees-summit-mo', name: "Lee's Summit", st: 'MO', county: 'Jackson County', near: ['blue-springs-mo', 'independence-mo', 'kansas-city-mo'], note: "Lee's Summit is one of the larger suburbs on the Missouri side, with plenty of local contractors who also work in Blue Springs and Raytown." },
  { slug: 'independence-mo', name: 'Independence', st: 'MO', county: 'Jackson County', near: ['blue-springs-mo', 'lees-summit-mo', 'kansas-city-mo'], note: 'Independence has many older homes, so repair work and updates are common jobs for local contractors.' },
  { slug: 'blue-springs-mo', name: 'Blue Springs', st: 'MO', county: 'Jackson County', near: ['independence-mo', 'lees-summit-mo', 'kansas-city-mo'], note: 'Blue Springs is served by contractors from across eastern Jackson County.' },
  { slug: 'liberty-mo', name: 'Liberty', st: 'MO', county: 'Clay County', near: ['kansas-city-mo', 'independence-mo', 'blue-springs-mo'], note: 'Liberty is the Clay County seat, north of the river, where many Northland contractors are based.' },
];
const cityName = (c) => (c.slug === 'kansas-city-mo' ? 'Kansas City, MO' : `${c.name}, ${c.st}`);
const KCMO = { slug: 'kansas-city-mo', name: 'Kansas City', st: 'MO' };
const fileFor = (t, c) => (c.slug === 'kansas-city-mo' ? `${t.slug}-kansas-city.html` : `${t.slug}-${c.slug}.html`);
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const cityLinks = (t) => `<p>${[KCMO, ...CITIES].map((c) => `<a href="${fileFor(t, c)}">${esc(c.slug === 'kansas-city-mo' ? 'Kansas City, MO' : `${c.name}, ${c.st}`)}</a>`).join(' · ')}</p>`;

const written = [];
for (const t of TRADES) {
  const tplPath = path.join(pub, `${t.slug}-kansas-city.html`);
  let base = await fs.readFile(tplPath, 'utf8');
  // Fix the job example and add a "by city" block on the Kansas City page itself.
  base = base.replace(/placeholder="Example:[^"]*"/, `placeholder="Example: ${esc(t.example)}"`)
    .replace(/<section class="section" style="padding-top:0"><div class="wrap"><h2>(?:Find a contractor by trade|[^<]*by city)<\/h2>[\s\S]*?<\/section><\/main>/, '</main>');
  const tradeBlockMatch = (await fs.readFile(tplPath, 'utf8')).match(/<section class="section" style="padding-top:0"><div class="wrap"><h2>Find a contractor by trade<\/h2>[\s\S]*?<\/div><\/section>/);
  const tradeBlock = tradeBlockMatch ? tradeBlockMatch[0] : '';
  const blocks = (c) => `<section class="section" style="padding-top:0"><div class="wrap"><h2>${esc(t.name)} by city</h2>${cityLinks(t)}</div></section>${tradeBlock.replace(/href="([a-z-]+)-kansas-city\.html"/g, (m, s) => c.slug === 'kansas-city-mo' || !TRADES.some((x) => x.slug === s) ? m : `href="${s}-${c.slug}.html"`)}`;
  await fs.writeFile(tplPath, base.replace('</main>', `${blocks(KCMO)}</main>`));
  for (const c of CITIES) {
    const where = cityName(c);
    const near = c.near.map((s) => (s === 'kansas-city-mo' ? KCMO : CITIES.find((x) => x.slug === s))).map((n) => `<a href="${fileFor(t, n)}">${esc(t.short)} in ${esc(n.slug === 'kansas-city-mo' ? 'Kansas City, MO' : n.name)}</a>`).join(', ');
    const extra = `<section class="section" style="padding-top:0"><div class="wrap prose"><h2>Hiring for ${esc(t.short)} work in ${esc(c.name)}</h2>
<p>We pass ${esc(c.name)} requests for ${esc(t.job)} to independent local contractors who work in ${esc(c.county)}. ${esc(c.note)}</p>
<p>Before work starts, ask for a written quote, proof of insurance, and whether a City of ${esc(c.name)} permit is needed. Most contractors pull the permit for you. Getting two or three quotes is normal and helps you compare price and timing.</p>
<p>Also nearby: ${near}.</p></div></section>`;
    let html = base
      .replace(/<title>[^<]*<\/title>/, `<title>${esc(t.name)} in ${esc(where)}: free quotes | Revantage KC</title>`)
      .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="Get free quotes from local ${esc(t.short)} contractors in ${esc(where)} for ${esc(t.job)}. Tell us about the job and a ${esc(c.county)} area contractor will contact you.">`)
      .replace(/<h1>[^<]*<\/h1><p>/, `<h1>${esc(t.name)} in ${esc(where)}: get free quotes</h1><p>Serving ${esc(c.name)} and the rest of ${esc(c.county)}. `)
      .replace(/placeholder="Street address, or just the city"/, `placeholder="Street address in ${esc(c.name)}, or just the city"`)
      .replace('</main>', `${extra}${blocks(c)}</main>`);
    html = html.replace('<link rel="icon"', `<link rel="canonical" href="${SITE}/${fileFor(t, c)}">\n<link rel="icon"`);
    await fs.writeFile(path.join(pub, fileFor(t, c)), html);
    written.push(fileFor(t, c));
  }
}

// Sitemap: every public page that is not marked noindex, plus the
// government jobs pages by trade.
const files = (await fs.readdir(pub)).filter((f) => f.endsWith('.html')).sort();
const urls = [];
for (const f of files) {
  const s = await fs.readFile(path.join(pub, f), 'utf8');
  if (/name="robots" content="noindex/.test(s) || (f.startsWith('sample-') && f !== 'sample-leads.html')) continue;
  urls.push(f === 'index.html' ? `${SITE}/` : `${SITE}/${f}`);
}
const { JOB_TRADES } = await import('../netlify/functions/trade-jobs.mjs');
urls.push(`${SITE}/government-jobs/`, ...Object.keys(JOB_TRADES).map((k) => `${SITE}/government-jobs/${k}`));
await fs.writeFile(path.join(pub, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`);
console.log(`${written.length} city pages, ${urls.length} sitemap URLs`);
