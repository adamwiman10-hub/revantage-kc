// Runs every morning, an hour after the leads refresh in local-daily, and
// emails new private-work leads to paying customers (netlify/lib/alerts.mjs).
import { runLeadAlerts } from '../lib/alerts.mjs';
import { db } from '../lib/core.mjs';
export default async () => {
  try {
    const r = await runLeadAlerts();
    await db().set('log:lead-alerts', { at: r.at, ok: true, sent: r.sent, rows: r.rows.length });
  } catch (e) {
    await db().set('log:lead-alerts', { at: new Date().toISOString(), ok: false, error: String(e.message || e) });
  }
};
export const config = { schedule: '41 12 * * *' }; // 12:41 UTC, about 6:41 or 7:41 a.m. in Kansas City
