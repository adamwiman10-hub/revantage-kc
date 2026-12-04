// Stripe tells us here when someone pays, changes plan, or cancels.
// The customer record is updated so the admin console knows who to serve.
import { notifyOwner } from '../lib/notify.mjs';
import crypto from 'node:crypto';
import { db, json, normEmail, upsertCustomer, safeEqual, id } from '../lib/core.mjs';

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
const AMOUNTS = { 1900: 'leads', 4900: 'starter', 9900: 'professional', 24900: 'enterprise', 950: 'leads', 2450: 'starter', 4950: 'professional', 12450: 'enterprise' };
const planFor = (cents) => AMOUNTS[cents] || (cents ? `custom-${cents}` : null);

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

  if (event.type === 'checkout.session.completed' && o.mode === 'subscription') {
    const email = normEmail(o.customer_details?.email || o.customer_email);
    if (email) {
      const plan = planFor(o.amount_total);
      await upsertCustomer(email, {
        plan, status: 'active', stripeCustomer: o.customer || null, stripeSubscription: o.subscription || null, paidSince: new Date().toISOString(),
        profile: o.customer_details?.name ? { contact_name: o.customer_details.name } : {},
        event: `Subscribed to ${plan} through Stripe`,
      });
      if (o.subscription) await store.set(`stripe-sub:${o.subscription}`, { email });
      const sid = id();
      await store.set(`sub:${sid}`, { id: sid, kind: 'payment', label: 'New subscription', created: new Date().toISOString(), status: 'new', email, fields: { plan, amount: (o.amount_total || 0) / 100 } });
      const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
      const dollars = (o.amount_total || 0) / 100;
      await notifyOwner(`New paying customer: ${plan || 'unknown'} plan, $${dollars} a month`, [['Email', email], ['Name', o.customer_details?.name], ['Plan', plan], ['Amount', `$${dollars} per month`]], `${site}/admin/#customer:${encodeURIComponent(email)}`);
    }
  } else if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const link = await store.get(`stripe-sub:${o.id}`);
    if (link?.email) {
      const item = o.items?.data?.[0] || {};
      const end = o.current_period_end || item.current_period_end;
      const status = event.type === 'customer.subscription.deleted' ? 'canceled' : o.status;
      await upsertCustomer(link.email, {
        status, ...(planFor(item.price?.unit_amount) ? { plan: planFor(item.price.unit_amount) } : {}),
        cancelAtPeriodEnd: !!o.cancel_at_period_end, periodEnd: end ? new Date(end * 1000).toISOString() : null,
        event: status === 'canceled' ? 'Subscription ended' : o.cancel_at_period_end ? 'Cancellation scheduled for end of period' : `Subscription ${status}`,
      });
    }
  }
  await store.set(`stripe-event:${event.id}`, { at: new Date().toISOString(), type: event.type });
  return json({ ok: true });
};
export const config = { path: '/api/stripe-webhook' };
