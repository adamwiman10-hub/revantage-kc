// Public list of open Kansas City area government jobs for /jobs.html, the
// page you can share in Facebook groups. Listings are public procurement
// notices; no customer information is involved.
import { json } from '../lib/core.mjs';
import { allOpps } from '../lib/opps.mjs';
import { INDUSTRY_NAICS, INDUSTRY_LABELS } from '../lib/match.mjs';

const TRADES = ['concrete', 'excavation', 'construction', 'roofing', 'electrical', 'hvac', 'masonry', 'cabinets', 'metal', 'landscaping', 'cleaning', 'pest', 'security', 'it', 'engineering', 'printing', 'waste', 'rental', 'catering'];
export function tradeOf(naics) {
  const code = String(naics || '');
  if (!code) return 'other';
  let best = 'other', len = 0;
  for (const t of TRADES) for (const p of INDUSTRY_NAICS[t] || []) if (code.startsWith(p) && p.length > len) { best = t; len = p.length; }
  return best;
}
const KC_STATES = new Set(['MO', 'KS']);

export default async () => {
  const now = Date.now();
  const items = (await allOpps())
    .filter((o) => o.deadline && new Date(o.deadline) > now && (o.id.startsWith('loc-') || o.id.startsWith('man-') || KC_STATES.has(o.state)))
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .slice(0, 400)
    .map((o) => ({ id: o.id, title: o.title, agency: o.agency, deadline: o.deadline, city: o.city || '', state: o.state || '', local: !o.id.startsWith('sam-'), trade: tradeOf(o.naics) }));
  return json({ updated: new Date().toISOString(), labels: { ...INDUSTRY_LABELS, other: 'Other' }, items }, 200, { 'cache-control': 'public, max-age=900', 'netlify-cdn-cache-control': 'public, durable, s-maxage=900, stale-while-revalidate=5400', 'netlify-vary': 'query' });
};
export const config = { path: '/api/jobs' };
