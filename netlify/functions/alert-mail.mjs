// Five times a day, 7 a.m. to 7 p.m. in Kansas City (was every 2 hours, around the clock): read new bid alert emails from the "Bid alerts" Gmail label
// and add them as listings (netlify/lib/alertmail.mjs).
import { checkAlertMail } from '../lib/alertmail.mjs';
import { db } from '../lib/core.mjs';
export default async () => {
  if (!process.env.GMAIL_APP_PASSWORD) return;
  try { await db().set('log:alert-mail', { ok: true, ...(await checkAlertMail()) }); }
  catch (e) { await db().set('log:alert-mail', { at: new Date().toISOString(), ok: false, error: String(e.message || e).slice(0, 300) }); }
};
export const config = { schedule: '17 12,15,18,21,0 * * *' }; // UTC; overnight emails are picked up at 7 a.m.
