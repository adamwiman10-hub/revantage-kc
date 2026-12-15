// Runs once a day on Netlify and pulls open bids from local and state
// procurement pages (see netlify/lib/local.mjs for the list of sources), then
// private-work leads from Kansas City open data (netlify/lib/leads.mjs).
import { refreshLocal } from '../lib/local.mjs';
import { refreshLeads } from '../lib/leads.mjs';
import { db } from '../lib/core.mjs';
export default async () => {
  try {
    const r = await refreshLocal();
    await db().set('log:local-daily', { at: new Date().toISOString(), ok: true, count: r.count });
  } catch (e) {
    await db().set('log:local-daily', { at: new Date().toISOString(), ok: false, error: String(e.message || e) });
  }
  try {
    const r = await refreshLeads();
    await db().set('log:leads-daily', { at: new Date().toISOString(), ok: true, count: r.count, assigned: r.assigned ? { customers: r.assigned.customers, added: r.assigned.added, error: r.assigned.error } : null });
  } catch (e) {
    await db().set('log:leads-daily', { at: new Date().toISOString(), ok: false, error: String(e.message || e) });
  }
};
export const config = { schedule: '41 11 * * *' }; // 11:41 UTC, early morning in Kansas City
