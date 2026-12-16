// Every morning, 5 minutes before the daily lead pull (local-daily, 11:41 UTC):
// pulls about 25 new Kansas City commercial businesses with phones from Google
// Places, rotating through property types and metro cities (bulkpull.mjs).
// Searches run in the last 90 days are skipped, and it stops at the Google monthly
// cap. The lead pull right after keeps these leads and sends them to customers.
import { db } from '../lib/core.mjs';
import { applySettings } from '../lib/settings.mjs';
import { dailyPull } from '../lib/bulkpull.mjs';

export default async () => {
  try {
    await applySettings({ force: true });
    await dailyPull();
    // Apify searches started in Admin that finished while nobody was watching.
    await (await import('../lib/apify.mjs')).importPending().catch(() => null);
  } catch (e) {
    await db().set('log:gplaces-daily', { at: new Date().toISOString(), ok: false, error: String(e.message || e) });
  }
};
export const config = { schedule: '36 11 * * *' }; // 11:36 UTC, about 5:36 a.m. in Kansas City (winter)
