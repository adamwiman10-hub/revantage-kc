// Every morning, after the leads refresh (local-daily) and before customer lead
// alerts go out: starts the contact enrichment background job.
import { db } from '../lib/core.mjs';
import { jobToken } from './enrich-background.mjs';

export default async () => {
  const site = process.env.URL || 'https://revantagekc.netlify.app';
  try {
    const r = await fetch(`${site}/.netlify/functions/enrich-background?task=daily&max=120`, { method: 'POST', headers: { 'x-rkc-job': jobToken() } });
    await db().set('log:enrich-start', { at: new Date().toISOString(), ok: r.status === 202, status: r.status });
  } catch (e) {
    await db().set('log:enrich-start', { at: new Date().toISOString(), ok: false, error: String(e.message || e) });
  }
};
export const config = { schedule: '11 12 * * *' }; // 12:11 UTC: after the 11:41 leads refresh, before 12:41 lead alerts
