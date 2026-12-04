// Indexable pages of open Kansas City area government jobs by trade:
// /government-jobs/ and /government-jobs/<trade>. Rendered on the server so
// Google sees the listings, and cached for an hour.
import { esc } from '../lib/core.mjs';
import { allOpps } from '../lib/opps.mjs';
import { openJobs } from '../lib/emails.mjs';
import { HEADER, FOOTER } from '../lib/chrome.mjs';
import { tradeOf } from './jobs.mjs';

export const JOB_TRADES = {
  concrete: { name: 'Concrete, asphalt and paving', blurb: 'street resurfacing, sidewalks, curbs, parking lots and airfield paving' },
  construction: { name: 'Construction and building', blurb: 'new buildings, renovations, design-build and general contracting' },
  excavation: { name: 'Excavation and utilities', blurb: 'grading, water and sewer lines, storm drainage and site work' },
  roofing: { name: 'Roofing', blurb: 'roof replacement and repair on public buildings' },
  electrical: { name: 'Electrical', blurb: 'lighting, signals, generators and building electrical work' },
  hvac: { name: 'Plumbing and HVAC', blurb: 'heating, cooling, plumbing and mechanical systems' },
  landscaping: { name: 'Landscaping and mowing', blurb: 'mowing, tree work, landscaping and snow removal' },
  cleaning: { name: 'Janitorial and cleaning', blurb: 'building cleaning, custodial services and floor care' },
  it: { name: 'IT and technology', blurb: 'networks, software, security testing and computer equipment' },
  security: { name: 'Security', blurb: 'guard services, cameras and access control' },
  waste: { name: 'Waste and environmental', blurb: 'trash hauling, recycling and environmental services' },
  pest: { name: 'Pest control', blurb: 'pest control for public buildings and housing' },
  engineering: { name: 'Engineering', blurb: 'design, inspection and engineering studies' },
  printing: { name: 'Printing and signs', blurb: 'printing, signs and marketing services' },
};
const day = (d) => new Date(d).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' });

function page({ title, desc, canonical, body }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | Revantage KC</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(canonical)}">
<meta name="theme-color" content="#0f172a"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/app.css"><script src="/app.js" defer></script></head>
<body><a class="skip" href="#main">Skip to content</a>${HEADER}<main id="main">${body}</main>${FOOTER}</body></html>`;
}

export default async (req) => {
  const url = new URL(req.url);
  const site = (process.env.SITE_URL || url.origin).replace(/\/$/, '');
  const slug = url.pathname.replace(/^\/government-jobs\/?/, '').replace(/\/$/, '');
  const jobs = openJobs(await allOpps()).map((o) => ({ ...o, trade: tradeOf(o.naics) }));
  const links = Object.entries(JOB_TRADES).map(([k, t]) => `<a href="/government-jobs/${k}">${esc(t.name)} (${jobs.filter((j) => j.trade === k).length})</a>`).join(' · ');
  const signup = `<div class="panel" style="margin:24px 0"><div class="row between"><div><h2 style="margin:0">Want the ones that fit your business?</h2><p style="margin:.3em 0 0">We match open jobs to your company and explain the requirements in plain English. Free to try.</p></div><a class="btn btn-primary" href="/free-search.html">Get my free contract search</a></div></div>`;
  const head = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=600', 'netlify-cdn-cache-control': 'public, max-age=3600, stale-while-revalidate=86400' };

  if (!slug) {
    return new Response(page({ title: 'Kansas City government jobs by trade', desc: `${jobs.length} open government bids around Kansas City, sorted by trade and updated every morning.`, canonical: `${site}/government-jobs/`,
      body: `<section class="band"><div class="wrap"><h1>Kansas City government jobs by trade</h1><p>${jobs.length} open bids from KC area cities, counties, schools, transit, the State of Missouri, Kansas and federal agencies. Updated every morning.</p></div></section>
<section class="section"><div class="wrap"><h2>Pick your trade</h2><p>${links}</p>${signup}<p><a href="/jobs.html">See every open job in one list</a></p></div></section>` }), { headers: head });
  }
  const t = JOB_TRADES[slug];
  if (!t) return new Response(page({ title: 'Page not found', desc: '', canonical: `${site}/government-jobs/`, body: `<section class="band"><div class="wrap"><h1>Page not found</h1><p><a href="/government-jobs/">See jobs by trade</a></p></div></section>` }), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  const list = jobs.filter((j) => j.trade === slug);
  const rows = list.map((o) => `<tr><td><a href="/contract.html?id=${encodeURIComponent(o.id)}">${esc(o.title)}</a><br><span class="muted small">${esc(o.agency || '')}${o.city ? ` · ${esc(o.city)}` : ''}${o.state ? `, ${esc(o.state)}` : ''}</span></td><td>${esc(day(o.deadline))}</td></tr>`).join('');
  return new Response(page({
    title: `${t.name} government bids in Kansas City`,
    desc: `${list.length} open ${t.name.toLowerCase()} government bids around Kansas City: ${t.blurb}. Updated every morning.`,
    canonical: `${site}/government-jobs/${slug}`,
    body: `<section class="band"><div class="wrap"><h1>${esc(t.name)} government bids in Kansas City</h1><p>Open bids for ${esc(t.blurb)} from cities, counties, schools and state and federal agencies around Kansas City. Updated ${esc(day(new Date()))}.</p></div></section>
<section class="section"><div class="wrap">
${list.length ? `<div class="table-wrap"><table><thead><tr><th>Job</th><th>Due</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p>No ${esc(t.name.toLowerCase())} bids are open right now. New ones are posted most weeks. <a href="/jobs.html">See all open jobs</a> or sign up below and we'll watch for you.</p>`}
${signup}
<h2>How to bid on ${esc(t.name.toLowerCase())} government work</h2>
<ol><li>Open the job and read the full notice from the agency, including the due date and time.</li><li>Register as a vendor where the agency asks (many use Bonfire, Public Purchase, MissouriBUYS or SAM.gov). It's free.</li><li>Check insurance, bonding and certification requirements before you price the job.</li><li>Submit your bid the way the notice says, before the deadline. Late bids are usually rejected.</li></ol>
<p>Want help with a bid? <a href="/pricing.html">Bid help is $150 per bid.</a></p>
<h2>Other trades</h2><p>${links}</p>
<p class="hint">Always confirm details in the agency's official notice. Revantage KC is a private company, not a government agency.</p>
</div></section>` }), { headers: head });
};
export const config = { path: ['/government-jobs', '/government-jobs/*'] };
