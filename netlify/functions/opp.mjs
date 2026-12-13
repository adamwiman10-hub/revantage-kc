// Public details for one listing, shown on contract.html. Listings come from
// public procurement notices, so no customer information is involved.
import { json } from '../lib/core.mjs';
import { allOpps } from '../lib/opps.mjs';

const FIELDS = ['id', 'source', 'level', 'agency', 'title', 'solNumber', 'type', 'posted', 'deadline', 'meetingDate', 'naics', 'setAside', 'city', 'state', 'url', 'valueMin', 'valueMax', 'insuranceMin', 'bonding', 'summary', 'contact'];

export default async (req) => {
  const oppId = new URL(req.url).searchParams.get('id') || '';
  if (!/^(sam|man|loc)-[\w.-]{1,100}$/.test(oppId)) return json({ error: 'Not found' }, 404);
  const o = (await allOpps()).find((x) => x.id === oppId);
  if (!o) return json({ error: 'Not found' }, 404);
  return json(Object.fromEntries(FIELDS.map((k) => [k, o[k] ?? null])), 200, { 'cache-control': 'public, max-age=600' });
};
export const config = { path: '/api/opp' };
