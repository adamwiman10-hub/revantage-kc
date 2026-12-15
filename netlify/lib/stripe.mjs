// Small Stripe API client (no SDK): checkout sessions, the hosted billing
// portal, and reading a finished checkout. Needs STRIPE_SECRET_KEY.
// Prices come from STRIPE_PRICE_LEADS / _STARTER / _PROFESSIONAL / _ENTERPRISE,
// or, when those are not set, from the price on each plan's Stripe payment link.
import { db } from './core.mjs';
export const stripeOn = () => !!process.env.STRIPE_SECRET_KEY;
export const PLAN_KEYS = ['leads', 'starter', 'professional', 'enterprise'];
export const priceFor = (plan) => (PLAN_KEYS.includes(plan) && process.env[`STRIPE_PRICE_${plan.toUpperCase()}`]) || '';
const linkFor = (plan) => (PLAN_KEYS.includes(plan) && process.env[`STRIPE_LINK_${plan.toUpperCase()}`]) || '';
// Pricing buttons use our own checkout (which lands on /portal) when this is true.
export const checkoutReady = (plan) => stripeOn() && (!!priceFor(plan) || !!linkFor(plan));

// The price for a plan: STRIPE_PRICE_<PLAN>, or else the price on that plan's
// payment link (matched by STRIPE_LINK_<PLAN> or the link's metadata.plan),
// looked up once a week and saved (stripe:price:{plan}).
export async function resolvePrice(plan, { fetchFn } = {}) {
  const set = priceFor(plan);
  if (set || !stripeOn() || !PLAN_KEYS.includes(plan)) return set;
  const key = `stripe:price:${plan}`;
  const hit = await db().get(key);
  if (hit?.price && Date.now() - hit.t < 7 * 864e5) return hit.price;
  const want = linkFor(plan).split('?')[0];
  const links = (await stripeApi('GET', 'payment_links', { active: 'true', limit: 100 }, { fetchFn })).data || [];
  const link = links.find((l) => want && l.url === want) || links.find((l) => l.metadata?.plan === plan);
  if (!link) return '';
  const items = await stripeApi('GET', `payment_links/${link.id}/line_items`, { limit: 1 }, { fetchFn });
  const price = items.data?.[0]?.price?.id || '';
  if (price) await db().set(key, { price, t: Date.now(), link: link.id });
  return price;
}

// Monthly amounts in cents for each plan (full price and the founding half price).
export const AMOUNTS = { 1900: 'leads', 4900: 'starter', 9900: 'professional', 24900: 'enterprise', 950: 'leads', 2450: 'starter', 4950: 'professional', 12450: 'enterprise' };

// The plan a finished checkout was for: our checkout puts it in metadata.plan;
// a Stripe payment link carries it on the link itself.
export async function planOfSession(s, { fetchFn } = {}) {
  if (PLAN_KEYS.includes(s?.metadata?.plan)) return s.metadata.plan;
  if (s?.payment_link) {
    try { const l = await stripeApi('GET', `payment_links/${s.payment_link}`, null, { fetchFn }); if (PLAN_KEYS.includes(l.metadata?.plan)) return l.metadata.plan; } catch {}
  }
  return AMOUNTS[s?.amount_total] || '';
}

// Stripe takes nested form fields: a[b][0][c]=v
function form(obj, pre = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = pre ? `${pre}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out); else out.append(key, String(v));
  }
  return out;
}
export async function stripeApi(method, path, params, { fetchFn = fetch } = {}) {
  const url = `https://api.stripe.com/v1/${path}${method === 'GET' && params ? `?${form(params)}` : ''}`;
  const r = await fetchFn(url, {
    method, headers: { authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, ...(method === 'GET' ? {} : { 'content-type': 'application/x-www-form-urlencoded' }) },
    ...(method === 'GET' ? {} : { body: form(params || {}) }), signal: AbortSignal.timeout(10000),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(b.error?.message || `Stripe answered ${r.status}`); e.code = b.error?.code; e.status = r.status; throw e; }
  return b;
}

// Questions asked on the Stripe checkout page, so the lead page can be made right away.
export const TRADES = { concrete: 'Concrete and asphalt', landscaping: 'Landscaping', construction: 'General construction', electrical: 'Electrical', hvac: 'Plumbing and HVAC', roofing: 'Roofing', masonry: 'Masonry and restoration', excavation: 'Excavation', cleaning: 'Commercial cleaning', pest: 'Pest control', security: 'Security', metal: 'Metal fabrication', cabinets: 'Cabinets and millwork', other: 'Other' };
const customFields = () => [
  { key: 'businessname', label: { type: 'custom', custom: 'Business name' }, type: 'text', text: { maximum_length: 120 } },
  { key: 'trade', label: { type: 'custom', custom: 'Your trade' }, type: 'dropdown', dropdown: { options: Object.entries(TRADES).map(([value, label]) => ({ value, label })) } },
  { key: 'city', label: { type: 'custom', custom: 'City you work in' }, type: 'text', optional: true, text: { maximum_length: 60 } },
];

export async function createCheckout({ plan, site, email = '', ref = '' }, { fetchFn } = {}) {
  if (!stripeOn()) return null;
  const price = await resolvePrice(plan, { fetchFn });
  if (!price) return null;
  const params = {
    mode: 'subscription',
    // Stripe turns Managed Payments on by default for new accounts, and then refuses
    // products with no tax code. Our payment links have it off, so match them.
    managed_payments: { enabled: 'false' },
    line_items: [{ price, quantity: 1 }],
    success_url: `${site}/portal?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site}/pricing.html`,
    allow_promotion_codes: 'true',
    phone_number_collection: { enabled: 'true' },
    custom_fields: customFields(),
    metadata: { plan, ...(ref ? { ref } : {}) },
    subscription_data: { metadata: { plan } },
    ...(email ? { customer_email: email } : {}),
    ...(ref ? { client_reference_id: ref } : {}),
  };
  const coupon = process.env.STRIPE_FOUNDING_COUPON;
  if (coupon) {
    // Founding price while the coupon lasts; Stripe refuses it once used up, so try again without.
    try { return await stripeApi('POST', 'checkout/sessions', { ...params, allow_promotion_codes: undefined, discounts: [{ coupon }] }, { fetchFn }); } catch {}
  }
  return stripeApi('POST', 'checkout/sessions', params, { fetchFn });
}

// What the person typed into the checkout questions.
export function checkoutAnswers(s) {
  const f = Object.fromEntries((s.custom_fields || []).map((x) => [x.key, x.text?.value || x.dropdown?.value || x.numeric?.value || '']));
  return { business: f.businessname || f.business_name || '', trade: f.trade || '', city: f.city || '', name: s.customer_details?.name || '', phone: s.customer_details?.phone || '' };
}
