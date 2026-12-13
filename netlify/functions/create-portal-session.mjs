// "Manage Subscription & Billing" on /portal. Opens Stripe's hosted Customer
// Portal for the signed-in customer (cancel, switch plans, update card),
// and brings them back to /portal afterwards.
import { db, json, normEmail } from '../lib/core.mjs';
import { whoIs } from './my.mjs';
import { stripeOn, stripeApi } from '../lib/stripe.mjs';

export default async (req, { fetchFn } = {}) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (req.headers.get('x-rkc') !== '1') return json({ error: 'Missing header' }, 403);
  const email = whoIs(req);
  if (!email) return json({ error: 'Please sign in again.' }, 401);
  const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
  const fallback = process.env.STRIPE_PORTAL_LINK || '';
  if (!stripeOn()) return fallback ? json({ url: `${fallback}${fallback.includes('?') ? '&' : '?'}prefilled_email=${encodeURIComponent(email)}` }) : json({ error: 'Billing is not set up yet. Email revantagekc@gmail.com and we will help.' }, 503);
  const store = db();
  const c = await store.get(`cust:${normEmail(email)}`);
  try {
    let customer = c?.stripeCustomer;
    if (!customer) {
      // Older customers: find them in Stripe by email.
      const found = await stripeApi('GET', 'customers', { email, limit: 1 }, { fetchFn });
      customer = found.data?.[0]?.id;
      if (customer && c) await store.set(`cust:${c.email}`, { ...c, stripeCustomer: customer });
    }
    if (!customer) return json({ error: 'We could not find a subscription for this email. If you paid with a different email, sign in with that one.' }, 404);
    const s = await stripeApi('POST', 'billing_portal/sessions', { customer, return_url: `${site}/portal` }, { fetchFn });
    return json({ url: s.url });
  } catch (e) {
    console.error('portal', e.message);
    return fallback ? json({ url: fallback }) : json({ error: 'Stripe could not open your billing page. Please try again in a minute.' }, 502);
  }
};
export const config = { path: '/api/create-portal-session' };
