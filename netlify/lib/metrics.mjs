// Numbers for the admin summary bar: monthly recurring revenue, homeowner
// leads coming in, and paying customers who have had no leads lately.
import { db, getAll, PLANS } from './core.mjs';

// List prices in cents. A customer's own monthlyCents (what Stripe last told
// us they pay, founding discount included) wins over these.
export const PLAN_CENTS = { leads: 1900, starter: 4900, professional: 9900, enterprise: 24900 };
const DAY = 86400e3;
export const LOW_LEAD_DAYS = 14;

// Paying now: a plan, and Stripe still collecting (past_due is still retrying the card).
export const isPaying = (c) => (!!PLANS[c.plan] || /^custom-\d+$/.test(c.plan || '')) && ['active', 'past_due'].includes(c.status) && !c.inactive;
export function monthlyCents(c) {
  if (Number.isFinite(c.monthlyCents) && c.monthlyCents >= 0) return c.monthlyCents;
  const m = /^custom-(\d+)$/.exec(c.plan || '');
  return m ? Number(m[1]) : PLAN_CENTS[c.plan] || 0;
}
const t = (v) => new Date(v || 0).getTime() || 0;
const countable = (l) => !l.test && (l.event === 'lead' || l.event === 'missed_call');
const ALERT = /^Lead alert sent \((\d+) leads?\)/;

// Leads each customer received since a time: homeowner quote requests sent to
// them, requests and missed calls on their own page, and leads in lead alerts.
export function receivedSince(c, since, { quoteLeads, clientLeads }) {
  const quotes = quoteLeads.filter((q) => q.to === c.email && t(q.at) >= since).length;
  const page = c.clientSlug ? clientLeads.filter((l) => l.slug === c.clientSlug && countable(l) && t(l.at) >= since).length : 0;
  const alerts = (c.history || []).reduce((n, h) => n + (t(h.at) >= since && ALERT.test(h.text || '') ? Number(ALERT.exec(h.text)[1]) : 0), 0);
  return { quotes, page, alerts, total: quotes + page + alerts };
}

export async function loadLeadData() {
  // Page leads are saved as clientlead:{page slug}:{id}; the slug comes from the key.
  const store = db();
  const keys = await store.keys('clientlead:');
  const clientLeads = (await Promise.all(keys.map(async (k) => { const l = await store.get(k); return l && { ...l, slug: k.split(':')[1] }; }))).filter(Boolean);
  return { quoteLeads: await getAll('quotelead:'), clientLeads, quoteRequests: (await getAll('sub:')).filter((s) => s.kind === 'quote-request') };
}

// lowLead: paying customers (paying at least 14 days) with zero leads in the last 14 days.
export function lowLeadFlags(custs, data, now = Date.now()) {
  const since = now - LOW_LEAD_DAYS * DAY;
  const out = new Map();
  for (const c of custs.filter(isPaying)) {
    const start = t(c.paidSince || c.created);
    if (start && start > since) continue;
    const got = receivedSince(c, since, data);
    if (got.total === 0) out.set(c.email, { lastLeadAt: lastLeadAt(c, data) });
  }
  return out;
}
function lastLeadAt(c, { quoteLeads, clientLeads }) {
  const times = [
    ...quoteLeads.filter((q) => q.to === c.email).map((q) => t(q.at)),
    ...(c.clientSlug ? clientLeads.filter((l) => l.slug === c.clientSlug && countable(l)).map((l) => t(l.at)) : []),
    ...(c.history || []).filter((h) => ALERT.test(h.text || '') && Number(ALERT.exec(h.text)[1]) > 0).map((h) => t(h.at)),
  ].filter(Boolean);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

export async function summary(now = Date.now()) {
  const custs = await getAll('cust:');
  const data = await loadLeadData();
  const paying = custs.filter(isPaying);
  const mrrCents = paying.reduce((s, c) => s + monthlyCents(c), 0);
  const leadsIn = (days) => {
    const since = now - days * DAY;
    const quotes = data.quoteRequests.filter((s) => t(s.created) >= since && s.status !== 'unverified').length;
    const page = data.clientLeads.filter((l) => countable(l) && l.event === 'lead' && t(l.at) >= since).length;
    const missed = data.clientLeads.filter((l) => countable(l) && l.event === 'missed_call' && t(l.at) >= since).length;
    return { total: quotes + page + missed, quotes, page, missed };
  };
  const flags = lowLeadFlags(custs, data, now);
  return {
    mrrCents, paying: paying.length, pastDue: paying.filter((c) => c.status === 'past_due').length,
    leads7: leadsIn(7), leads30: leadsIn(30),
    lowLeads: paying.filter((c) => flags.has(c.email)).map((c) => ({ email: c.email, name: c.profile?.business_name || c.email, plan: c.plan, lastLeadAt: flags.get(c.email).lastLeadAt })),
    lowLeadDays: LOW_LEAD_DAYS,
  };
}
