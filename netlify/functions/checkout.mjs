// Pricing buttons land here: /api/checkout?plan=starter
// Makes a Stripe Checkout page that sends the customer straight to /portal
// when they finish. Without STRIPE_SECRET_KEY and a price for the plan,
// it falls back to the plan's Stripe payment link (or the pricing page).
import { normEmail, validEmail } from '../lib/core.mjs';
import { createCheckout, PLAN_KEYS } from '../lib/stripe.mjs';

const go = (to) => new Response(null, { status: 303, headers: { location: to, 'cache-control': 'no-store' } });

export default async (req) => {
  const url = new URL(req.url);
  const plan = String(url.searchParams.get('plan') || '').toLowerCase();
  if (!PLAN_KEYS.includes(plan)) return go('/pricing.html');
  const email = normEmail(url.searchParams.get('email') || '');
  const ref = /^[0-9a-f]{8}$/.test(url.searchParams.get('ref') || '') ? url.searchParams.get('ref') : '';
  const site = (process.env.SITE_URL || url.origin).replace(/\/$/, '');
  try {
    const s = await createCheckout({ plan, site, email: validEmail(email) ? email : '', ref });
    if (s?.url) return go(s.url);
  } catch (e) { console.error('checkout', e.message); }
  const link = process.env[`STRIPE_LINK_${plan.toUpperCase()}`];
  if (link) return go(validEmail(email) ? `${link}${link.includes('?') ? '&' : '?'}prefilled_email=${encodeURIComponent(email)}` : link);
  return go(`/contact.html?subject=${encodeURIComponent(`${plan} plan`)}`);
};
export const config = { path: '/api/checkout' };
