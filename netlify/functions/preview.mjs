// What we found for a trade and city, for the free-search thank-you page.
// Public records only, shown with the city and no street address.
import { db, json } from '../lib/core.mjs';
import { allOpps } from '../lib/opps.mjs';
import { previewFor } from '../lib/followups.mjs';
import { INDUSTRY_LABELS } from '../lib/match.mjs';

export default async (req) => {
  const q = new URL(req.url).searchParams;
  const industry = String(q.get('trade') || '');
  if (!INDUSTRY_LABELS[industry]) return json({ error: 'Unknown trade' }, 400);
  const profile = { industry, city: String(q.get('city') || '').slice(0, 60), state: /^(MO|KS)$/i.test(q.get('state') || '') ? q.get('state').toUpperCase() : '' };
  const items = (await db().get('leads:public'))?.items || [];
  return json(previewFor(profile, items, (await allOpps()).filter((o) => !o.private)), 200, { 'cache-control': 'public, max-age=600', 'netlify-cdn-cache-control': 'public, durable, s-maxage=600, stale-while-revalidate=3600', 'netlify-vary': 'query' });
};
export const config = { path: '/api/preview' };
