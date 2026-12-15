// Stripe tells us here when someone pays, changes plan, or cancels.
// The customer record is updated so the admin console knows who to serve.
import { notifyOwner } from '../lib/notify.mjs';
import crypto from 'node:crypto';
import { db, json, normEmail, upsertCustomer, safeEqual, id, getAll } from '../lib/core.mjs';
import { setBillingHold, HOLD_STATUSES, planHasPage, getClient } from '../lib/clients.mjs';
import { provisionCustomer } from '../lib/provision.mjs';
import { AMOUNTS } from '../lib/stripe.mjs';
import { seedCustomer } from '../lib/assign.mjs';
import { findByRef } from '../lib/core.mjs';

export function verify(raw, header, secret, now = Date.now()) {
  const v1 = [];
  let t = null;
  for (const kv of String(header || '').split(',')) {
    const [k, v] = kv.split('=');
    if (k === 't') t = v; else if (k === 'v1') v1.push(v);
  }
  if (!t || !v1.length) return false;
  if (Math.abs(now / 1000 - Number(t)) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return v1.some((s) => safeEqual(s, expected));
}

// Regular prices, plus the half-price founding-customer prices.
// What a subscription bills each month, after an active coupon (founding price).
// Yearly prices are divided by 12. null when Stripe did not send a price.
function monthly(sub, item) {
  const p = item.price;
  if (!p || !Number.isFinite(p.unit_amount)) return null;
  let cents = p.unit_amount * (item.quantity || 1);
  if (p.recurring?.interval === 'year') cents = Math.round(cents / 12);
  const d = sub.discount, cp = d?.coupon;
  if (cp && (!d.end || d.end * 1000 > Date.now())) cents = cp.percent_off ? Math.round(cents * (1 - cp.percent_off / 100)) : Math.max(0, cents - (cp.amount_off || 0));
  return cents;
}
const planFor = (cents) => AMOUNTS[cents] || (cents ? `custom-${cents}` : null);

// Stopped paying: pause their lead page and flag them inactive. Paying again lifts it.
// past_due is left alone: Stripe is still retrying the card.
async function billingState(email, status, site) {
  const hold = HOLD_STATUSES.has(status) ? status : ['active', 'trialing'].includes(status) ? null : undefined;
  if (hold === undefined) return;
  const cur = await db().get(`cust:${email}`);
  if (!hold && !cur?.inactive) return;
  const page = await setBillingHold(email, hold);
  const label = { canceled: 'canceled', unpaid: 'unpaid', paused: 'paused', incomplete_expired: 'never completed payment' }[hold];
  await upsertCustomer(email, hold ? { inactive: true, inactiveReason: hold, inactiveAt: new Date().toISOString(), event: `Inactive: subscription ${label}${page ? '. Lead page paused' : ''}` }
    : { inactive: false, inactiveReason: null, inactiveAt: null, event: `Active again${page ? '. Lead page back on' : ''}` });
  if (hold) await notifyOwner(`Customer inactive (${label}): ${cur?.profile?.business_name || email}`, [['Email', email], ['Stripe status', hold], ['Lead page', page ? `Paused: ${site}/c/${page.slug}/ now shows "currently unavailable"` : 'None']], `${site}/admin/#customer:${encodeURIComponent(email)}`).catch(() => {});
}
const SUB_EVENTS = new Set(['customer.subscription.updated', 'customer.subscription.deleted', 'customer.subscription.paused', 'customer.subscription.resumed']);

export default async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return json({ error: 'STRIPE_WEBHOOK_SECRET is not set' }, 500);
  const raw = await req.text();
  if (!verify(raw, req.headers.get('stripe-signature'), secret)) return json({ error: 'Bad signature' }, 400);
  const event = JSON.parse(raw);
  const store = db();
  if (await store.get(`stripe-event:${event.id}`)) return json({ ok: true, duplicate: true });
  const o = event.data?.object || {};
  let firstBatch = '';

  if (event.type === 'checkout.session.completed' && o.mode === 'subscription') {
    const email = normEmail(o.customer_details?.email || o.customer_email);
    if (email) {
      const plan = ['leads', 'starter', 'professional', 'enterprise'].includes(o.metadata?.plan) ? o.metadata.plan : planFor(o.amount_total);
      await upsertCustomer(email, {
        plan, status: 'active', ...(o.amount_total ? { monthlyCents: o.amount_total } : {}), stripeCustomer: o.customer || null, stripeSubscription: o.subscription || null, paidSince: new Date().toISOString(),
        profile: o.customer_details?.name ? { contact_name: o.customer_details.name } : {},
        event: `Subscribed to ${plan} through Stripe`,
      });
      if (o.subscription) await store.set(`stripe-sub:${o.subscription}`, { email });
      await billingState(email, 'active', (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, ''));
      // Referral code carried through checkout.
      const ref = o.metadata?.ref || o.client_reference_id;
      const cur = await store.get(`cust:${email}`);
      if (ref && !cur?.referredBy) { const r = await findByRef(String(ref).toLowerCase()); if (r && r.email !== email) await upsertCustomer(email, { referredBy: r.email, event: `Referred by ${r.email}` }); }
      // No manual step: their lead page is made now and a welcome email goes out.
      const prov = await provisionCustomer(email, o, { site: (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, ''), plan }).catch((e) => ({ error: String(e.message || e) }));
      firstBatch = email;
      const sid = id();
      await store.set(`sub:${sid}`, { id: sid, kind: 'payment', label: 'New subscription', created: new Date().toISOString(), status: 'new', email, fields: { plan, amount: (o.amount_total || 0) / 100 } });
      const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
      const dollars = (o.amount_total || 0) / 100;
      await notifyOwner(`New paying customer: ${plan || 'unknown'} plan, $${dollars} a month`, [['Email', email], ['Name', o.customer_details?.name], ['Plan', plan], ['Amount', `$${dollars} per month`], ['Lead page', prov.page ? `${site}/c/${prov.page.slug}/ (made automatically)` : prov.noPage ? 'None: the $19 Leads plan has no lead page' : `Not made: ${prov.error || 'unknown'}`], ['Welcome email', prov.welcome?.ok ? 'Sent' : prov.welcome?.error || 'Not sent (Gmail not set up)'], ['Leads in their dashboard', 'Added automatically: leads that fit their trade and city, then new ones every morning']], `${site}/admin/#customer:${encodeURIComponent(email)}`);
    }
  } else if (SUB_EVENTS.has(event.type)) {
    // Find the customer by subscription, or by their Stripe customer id.
    let link = await store.get(`stripe-sub:${o.id}`);
    if (!link?.email && o.customer) { const c = (await getAll('cust:')).find((x) => x.stripeCustomer === o.customer); if (c) link = { email: c.email }; }
    if (link?.email) {
      const item = o.items?.data?.[0] || {};
      const end = o.current_period_end || item.current_period_end;
      const status = event.type === 'customer.subscription.deleted' ? 'canceled' : event.type === 'customer.subscription.paused' ? 'paused' : o.status;
      await upsertCustomer(link.email, {
        status, ...(planFor(item.price?.unit_amount) ? { plan: planFor(item.price.unit_amount) } : {}), ...(monthly(o, item) != null ? { monthlyCents: monthly(o, item) } : {}),
        cancelAtPeriodEnd: !!o.cancel_at_period_end, periodEnd: end ? new Date(end * 1000).toISOString() : null,
        event: status === 'canceled' ? 'Subscription ended' : o.cancel_at_period_end ? 'Cancellation scheduled for end of period' : `Subscription ${status}`,
      });
      const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
      await billingState(link.email, status, site);
      // Moved up from the $19 Leads plan to Starter or higher: their lead page is made now.
      const c = await store.get(`cust:${link.email}`);
      if (c && planHasPage(c.plan) && ['active', 'trialing'].includes(status) && !(c.clientSlug && await getClient(c.clientSlug))) {
        const prov = await provisionCustomer(link.email, null, { site, sendWelcome: false }).catch((e) => ({ error: String(e.message || e) }));
        if (status === 'trialing') await upsertCustomer(link.email, { status }); // making the page marks them active; keep the trial
        if (prov.page) await notifyOwner(`Plan upgrade: ${c.profile?.business_name || link.email} is now on ${c.plan}`, [['Email', link.email], ['Plan', c.plan], ['Lead page', `${site}/c/${prov.page.slug}/ (made automatically)`]], `${site}/admin/#customer:${encodeURIComponent(link.email)}`).catch(() => {});
      }
    }
  }
  await store.set(`stripe-event:${event.id}`, { at: new Date().toISOString(), type: event.type });
  // Last, so a slow first batch can't make Stripe send the event again: their dashboard starts
  // full of leads that fit their trade and city (assign.mjs). Their first visit does it too, as a backup.
  if (firstBatch) await seedCustomer(firstBatch).catch((e) => console.error('first batch', e.message));
  return json({ ok: true });
};
export const config = { path: '/api/stripe-webhook' };
