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
  phone: process.env.CONTACT_PHONE || '',
}), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
export const config = { path: '/api/config' };
