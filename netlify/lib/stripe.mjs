// Small Stripe API client (no SDK): checkout sessions, the hosted billing
// portal, and reading a finished checkout. Needs STRIPE_SECRET_KEY.
// Prices come from STRIPE_PRICE_LEADS / _STARTER / _PROFESSIONAL / _ENTERPRISE.
export const stripeOn = () => !!process.env.STRIPE_SECRET_KEY;
export const PLAN_KEYS = ['leads', 'starter', 'professional', 'enterprise'];
export const priceFor = (plan) => (PLAN_KEYS.includes(plan) && process.env[`STRIPE_PRICE_${plan.toUpperCase()}`]) || '';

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
  const price = priceFor(plan);
  if (!stripeOn() || !price) return null;
  const params = {
    mode: 'subscription',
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
