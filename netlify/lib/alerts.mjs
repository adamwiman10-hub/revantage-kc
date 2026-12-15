// Sends private-work lead alerts to paying customers. Leads only ($19) gets
// them weekly (its leads are in /portal every day); Starter, Professional and
// Enterprise ($49+) every day there is something new. Each lead goes to a
// customer once (remembered in leadsent:<email>).
import { publishableLeads, leadPublishable } from './enrich.mjs';
import { db, getAll, PLANS } from './core.mjs';
import { leadsFor, buildLeadAlert, unsubUrl } from './emails.mjs';
import { canSendGmail, sendGmail } from './mailer.mjs';
import { rankLeads } from './match.mjs';
import { contactRank } from './reach.mjs';

const MAX = 15;
const FRESH_DAYS = 10;
export const MIN_SCORE = 55;
const everyDays = (plan) => (plan === 'leads' ? 7 : 1);

export function pendingFor(c, items, sentIds, now = Date.now()) {
  const cutoff = now - FRESH_DAYS * 86400e3;
  // Best match first (see scoreLead in match.mjs); weak fits are left out.
  const fresh = leadsFor(c.profile, items).filter((l) => leadPublishable(l) && !sentIds.has(l.id) && (!l.date || new Date(l.date).getTime() >= cutoff));
  // Leads with someone to call or email go first.
  return rankLeads(c.profile, fresh, now).filter((r) => r.score >= MIN_SCORE).sort((a, b) => contactRank(b.lead) - contactRank(a.lead) || b.score - a.score).slice(0, MAX).map((r) => r.lead);
}
export const alertDue = (c, now = Date.now()) =>
  !!PLANS[c.plan] && ['active', 'trialing'].includes(c.status) && c.leadAlerts !== false &&
  (!c.lastLeadAlertAt || new Date(c.lastLeadAlertAt).getTime() + everyDays(c.plan) * 86400e3 - 3 * 3600e3 <= now);

/* dry: report who would get what, send nothing. only: one customer email. */
export async function runLeadAlerts({ site, dry = false, only = '', force = false } = {}) {
  const store = db();
  const items = await publishableLeads((await store.get('leads:public'))?.items);
  site = (site || process.env.SITE_URL || 'https://revantagekc.netlify.app').replace(/\/$/, '');
  const address = process.env.MAILING_ADDRESS || '';
  const out = [];
  for (const c of await getAll('cust:')) {
    if (only && c.email !== only) continue;
    if (!force && !alertDue(c)) continue;
    if (force && (!PLANS[c.plan] || c.leadAlerts === false)) continue;
    const sent = (await store.get(`leadsent:${c.email}`)) || { ids: [] };
    const leads = pendingFor(c, items, new Set(sent.ids));
    const row = { email: c.email, business: c.profile?.business_name || '', plan: c.plan, count: leads.length };
    if (!leads.length || dry) { out.push(row); continue; }
    if (!canSendGmail()) { out.push({ ...row, error: 'Email sending is not set up (GMAIL_APP_PASSWORD).' }); continue; }
    try {
      await sendLeadAlert(c, leads, site);
      out.push({ ...row, sent: true });
    } catch (e) { out.push({ ...row, error: String(e.message || e) }); }
  }
  return { at: new Date().toISOString(), dry, rows: out, sent: out.filter((r) => r.sent).length };
}

/* Emails these leads to one customer and remembers them as sent. */
export async function sendLeadAlert(c, leads, site) {
  const store = db();
  site = (site || process.env.SITE_URL || 'https://revantagekc.netlify.app').replace(/\/$/, '');
  const unsub = unsubUrl(site, 'alerts', c.email);
  const mail = buildLeadAlert({ customer: c, leads, site, unsub, address: process.env.MAILING_ADDRESS || '' });
  await sendGmail({ to: c.email, subject: mail.subject, html: mail.html, text: mail.text, unsubscribe: unsub });
  const at = new Date().toISOString();
  const sent = (await store.get(`leadsent:${c.email}`)) || { ids: [] };
  await store.set(`leadsent:${c.email}`, { at, ids: [...sent.ids, ...leads.map((l) => l.id)].slice(-1500) });
  const fresh = (await store.get(`cust:${c.email}`)) || c;
  await store.set(`cust:${c.email}`, { ...fresh, lastLeadAlertAt: at, history: [...(fresh.history || []), { at, text: `Lead alert sent (${leads.length} leads)` }].slice(-50) });
  return { at, subject: mail.subject };
}
