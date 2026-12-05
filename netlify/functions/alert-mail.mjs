// Every 2 hours: read new bid alert emails from the "Bid alerts" Gmail label
// and add them as listings (netlify/lib/alertmail.mjs).
import { checkAlertMail } from '../lib/alertmail.mjs';
import { db } from '../lib/core.mjs';
export default async () => {
  if (!process.env.GMAIL_APP_PASSWORD) return;
  try { await db().set('log:alert-mail', { ok: true, ...(await checkAlertMail()) }); }
  catch (e) { await db().set('log:alert-mail', { at: new Date().toISOString(), ok: false, error: String(e.message || e).slice(0, 300) }); }
};
export const config = { schedule: '17 */2 * * *' };
