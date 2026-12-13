import { stripeOn, priceFor, PLAN_KEYS } from '../lib/stripe.mjs';
// Public settings the site needs in the browser: the Stripe checkout links
// and the business phone number.
export default async () => new Response(JSON.stringify({
  stripe: {
    leads: process.env.STRIPE_LINK_LEADS || '',
    starter: process.env.STRIPE_LINK_STARTER || '',
    professional: process.env.STRIPE_LINK_PROFESSIONAL || '',
    enterprise: process.env.STRIPE_LINK_ENTERPRISE || '',
    portal: process.env.STRIPE_PORTAL_LINK || '',
  },
  // Plans that use our own Stripe Checkout (sends people to /portal when they finish).
  checkout: Object.fromEntries(PLAN_KEYS.map((k) => [k, stripeOn() && !!priceFor(k)])),
  phone: process.env.CONTACT_PHONE || '',
}), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300', 'netlify-cdn-cache-control': 'public, durable, s-maxage=300, stale-while-revalidate=1800', 'netlify-vary': 'query' } });
export const config = { path: '/api/config' };
