// Public details for one listing, shown on contract.html. Listings come from
// public procurement notices, so no customer information is involved.
import { json, isAdmin, db, PLANS } from '../lib/core.mjs';
import { whoIs } from './my.mjs';
import { allOpps } from '../lib/opps.mjs';

const FIELDS = ['id', 'source', 'level', 'agency', 'title', 'solNumber', 'type', 'posted', 'deadline', 'meetingDate', 'naics', 'setAside', 'city', 'state', 'url', 'valueMin', 'valueMax', 'insuranceMin', 'bonding', 'summary', 'contact'];

export default async (req) => {
  const oppId = new URL(req.url).searchParams.get('id') || '';
  if (!/^(sam|man|loc)-[\w.-]{1,100}$/.test(oppId)) return json({ error: 'Not found' }, 404);
  const o = (await allOpps()).find((x) => x.id === oppId);
  if (!o) return json({ error: 'Not found' }, 404);
  // Private invitations to bid are for paying customers (and the admin) only.
  if (o.private) {
    const email = whoIs(req); const c = email && await db().get(`cust:${email}`);
    const paying = c && PLANS[c.plan] && ['active', 'trialing', 'past_due'].includes(c.status);
    if (!isAdmin(req) && !paying) return json({ error: 'Sign in to see this invitation to bid.' }, 404);
    return json(Object.fromEntries(FIELDS.map((k) => [k, o[k] ?? null])), 200, { 'cache-control': 'private, no-store' });
  }
  return json(Object.fromEntries(FIELDS.map((k) => [k, o[k] ?? null])), 200, { 'cache-control': 'public, max-age=600', 'netlify-cdn-cache-control': 'public, durable, s-maxage=600, stale-while-revalidate=3600', 'netlify-vary': 'query' });
};
export const config = { path: '/api/opp' };
