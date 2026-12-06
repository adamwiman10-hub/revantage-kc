// Runs every morning: sends the day-3 and day-7 follow-up emails to people
// who got a free sample and haven't subscribed (netlify/lib/followups.mjs).
// Turn it off in Admin → Today → Follow-ups.
import { runFollowUps } from '../lib/followups.mjs';
import { db } from '../lib/core.mjs';
export default async () => {
  try {
    const r = await runFollowUps();
    await db().set('log:followups', { ok: true, ...r });
  } catch (e) {
    await db().set('log:followups', { at: new Date().toISOString(), ok: false, error: String(e.message || e) });
  }
};
export const config = { schedule: '23 15 * * *' }; // 15:23 UTC, about 9:23 a.m. in Kansas City
