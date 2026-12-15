// Homeowner quote requests from get-quotes.html go straight to paying
// customers who do that work: up to 3. Enterprise first, then the other $49+
// plans, then Leads only; within a plan nearby first, then sharing them out fairly.
// The homeowner agreed to be contacted by up to 3 local contractors.
// Each customer gets an email with the phone number on top, and the request
// shows on their dashboard (quotelead:{customer email}:{request id}).
import { db, getAll, upsertCustomer, validEmail, PLANS } from './core.mjs';
import { tradesFor, buildQuoteLead } from './emails.mjs';
import { areaCities } from './match.mjs';
import { canSendGmail, sendGmail } from './mailer.mjs';
import { notifyPrefs, textContractor } from './leadnotify.mjs';
import { getClient } from './clients.mjs';

export const MAX_SEND = 3;
// Quote form trades that customers list under a different industry.
const ALSO = { fence: ['construction', 'landscaping'], masonry: ['masonry', 'concrete'], excavation: ['excavation', 'concrete'] };
const paying = (c) => !!PLANS[c.plan] && ['active', 'trialing', 'past_due'].includes(c.status);
// Priority: Enterprise first, then Starter and Professional, then the $19 Leads plan
// (it gets requests when no $49+ customer fits, or when there is room left of the 3).
const tier = (c) => ({ enterprise: 0, professional: 1, starter: 1 }[c.plan] ?? 2);

export function pickCustomers(customers, quote, recent = new Map()) {
  const f = quote.fields || {};
  const want = new Set([f.trade, ...(ALSO[f.trade] || [])].filter(Boolean));
  const addr = String(f.address || '').toLowerCase();
  const state = (addr.match(/\b(mo|ks|missouri|kansas)\b/) || [])[1]?.slice(0, 2);
  return customers
    .filter((c) => paying(c) && c.quoteLeads !== false && [...tradesFor(c.profile || {})].some((t) => want.has(t)))
    .map((c) => {
      const p = c.profile || {};
      const city = String(p.city || '').toLowerCase().trim();
      const near = (city && addr.includes(city) || [...areaCities(p)].some((a) => addr.includes(a)) ? 2 : 0) + (state && String(p.state || '').toLowerCase().startsWith(state) ? 1 : 0) + (p.nationwide ? 0 : 0);
      return { c, near, got: recent.get(c.email) || 0 };
    })
    .sort((a, b) => tier(a.c) - tier(b.c) || b.near - a.near || a.got - b.got || String(a.c.email).localeCompare(b.c.email))
    .slice(0, MAX_SEND)
    .map((x) => x.c);
}

// How many requests each customer got in the last 30 days (to share them out fairly).
export async function recentCounts() {
  const monthAgo = Date.now() - 30 * 86400e3;
  const recent = new Map();
  for (const q of await getAll('quotelead:')) if (new Date(q.at).getTime() >= monthAgo) recent.set(q.to, (recent.get(q.to) || 0) + 1);
  return recent;
}

// opts.customers and opts.recent can be passed in when sending many at once (an uploaded list).
export async function routeQuote(sub, opts = {}) {
  const recent = opts.recent || await recentCounts();
  const picked = pickCustomers(opts.customers || await getAll('cust:'), sub, recent);
  const sent = [];
  for (const c of picked) { sent.push(await deliverQuote(c, sub, opts)); recent.set(c.email, (recent.get(c.email) || 0) + 1); }
  if (sent.length) await markSent(sub.id, sent, 'Sent automatically to matching customers');
  return sent;
}

// One homeowner request to one customer: email and/or text (their choice) and
// a row in their dashboard's lead list.
export async function deliverQuote(c, sub, { tradeLabel = '', send = sendGmail, canSend = canSendGmail, site = (process.env.SITE_URL || 'https://revantagekc.netlify.app').replace(/\/$/, ''), fetchFn } = {}) {
  const mail = buildQuoteLead({ customer: c, quote: sub, tradeLabel });
  let email = { ok: false, error: 'Email sending is not set up' };
  if (!notifyPrefs(c).email) email = { ok: false, skipped: true, error: 'Email alerts turned off in their dashboard' };
  else if (canSend()) {
    try { await send({ to: c.email, subject: mail.subject, html: mail.html, text: mail.text, ...(validEmail(sub.fields?.email || '') ? { replyTo: sub.fields.email } : {}) }); email = { ok: true }; }
    catch (e) { email = { ok: false, error: String(e.message || e).slice(0, 200) }; }
  }
  const at = new Date().toISOString();
  const text = notifyPrefs(c).sms ? await textContractor(c, c.clientSlug ? await getClient(c.clientSlug) : null, { event: 'lead', fields: { ...sub.fields, service: sub.fields?.service || tradeLabel } }, { dashboard: `${site}/portal`, fetchFn }) : { ok: false, skipped: true };
  await db().set(`quotelead:${c.email}:${sub.id}`, { id: sub.id, to: c.email, at, fields: sub.fields, trade: tradeLabel, status: 'new', email, text });
  await upsertCustomer(c.email, { event: `Homeowner quote request sent: ${tradeLabel || 'job'} in ${sub.fields?.address || ''}` });
  return { email: c.email, name: c.profile?.business_name || c.email, ok: email.ok };
}

// Admin's Leads page shows who each request went to.
export async function markSent(id, sent, note) {
  const prev = await db().get(`leadmark:${id}`);
  const sentTo = [...new Set([...String(prev?.sentTo || '').split(', ').filter(Boolean), ...sent.map((s) => s.name)])].join(', ');
  await db().set(`leadmark:${id}`, { id, sentTo, note, at: new Date().toISOString() });
}
