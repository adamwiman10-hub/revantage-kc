// Runs once a day on Netlify and pulls new federal listings from SAM.gov.
import { refreshFederal } from '../lib/opps.mjs';
import { db } from '../lib/core.mjs';
export default async () => {
  try {
    const r = await refreshFederal();
    await db().set('log:sam-daily', { at: new Date().toISOString(), ok: true, ...r });
  } catch (e) {
    await db().set('log:sam-daily', { at: new Date().toISOString(), ok: false, error: String(e.message || e) });
  }
};
export const config = { schedule: '17 11 * * *' }; // 11:17 UTC, early morning in Kansas City
