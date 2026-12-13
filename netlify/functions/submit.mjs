// Receives every form on the public site, saves it, and sends the visitor on.
import { notifyOwner } from '../lib/notify.mjs';
import { acceptQuote, tooMany, CONSENT_TEXT } from '../lib/intake.mjs';
import { INDUSTRY_LABELS } from '../lib/match.mjs';
import { db, id, normEmail, validEmail, upsertCustomer, redirect, htmlPage, esc, PROFILE_FIELDS, findByRef } from '../lib/core.mjs';

const FORMS = {
  'free-search':        { to: '/free-search-thanks.html', label: 'Free contract search', required: ['contact_name', 'business_name', 'email', 'industry', 'services', 'city', 'state'] },
  'free-search-quick':  { to: '/free-search-thanks.html', label: 'Free contract search (short form)', required: ['contact_name', 'business_name', 'email', 'industry', 'services', 'city', 'state'] },
  'subscriber-profile': { to: '/received.html?profile', label: 'Subscriber profile', required: ['contact_name', 'business_name', 'email', 'industry', 'services', 'city', 'state'] },
  contact:              { to: '/received.html', label: 'Contact message', required: ['name', 'email', 'subject', 'message'] },
  'weekly-signup':      { to: '/weekly-thanks.html', label: 'Weekly jobs email signup', required: ['email'] },
  'quote-request':      { to: '/quote-thanks.html', label: 'Quote request', required: ['trade', 'details', 'name', 'phone', 'consent'] },
};
export const TRADES = { concrete: 'Concrete, asphalt or paving', construction: 'Remodel, repair or building work', roofing: 'Roofing', electrical: 'Electrical', hvac: 'Plumbing, heating or cooling', excavation: 'Excavation, grading or utility lines', masonry: 'Masonry or brick', landscaping: 'Landscaping, mowing or snow removal', fence: 'Fencing or gates', cleaning: 'Cleaning or janitorial', pest: 'Pest control', it: 'Computers, network or IT', security: 'Security', waste: 'Trash hauling or dumpster', other: 'Something else' };
const NAMES = { trade: 'What you need done', details: 'Job description', address: 'Job address or city', consent: 'Permission to share your request', contact_name: 'Your name', business_name: 'Business name', email: 'Email', industry: 'Main industry', services: 'What your business does', city: 'Business city', state: 'State', name: 'Your name', subject: 'Subject', message: 'Message' };

export default async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
  let fd;
  try { fd = await req.formData(); } catch { return htmlPage('Something went wrong', '<h1>We could not read that form</h1><p><a href="javascript:history.back()">Go back</a> and try again.</p>', 400); }
  const kind = String(fd.get('form-name') || '');
  const form = FORMS[kind];
  if (!form) return htmlPage('Unknown form', '<h1>Unknown form</h1><p><a href="/">Back to the home page</a></p>', 400);
  if (String(fd.get('company_fax') || '').trim()) return redirect(form.to); // spam trap: pretend it worked
  // Filled in faster than a person can type: a bot. Pretend it worked.
  const ts = Number(fd.get('ts')); if (ts && Date.now() - ts < 2500) return redirect(form.to);

  const fields = {};
  for (const [k, v] of fd) {
    if (typeof v !== 'string' || ['form-name', 'company_fax', 'form', 'ref', 'ts', 'consent_text'].includes(k)) continue;
    const val = v.trim().slice(0, k === 'message' || k === 'notes' || k === 'services' ? 4000 : 400);
    if (k === 'certifications') (fields.certifications ||= []).push(val.slice(0, 20));
    else if (val) fields[k] = val;
  }
  fields.email = normEmail(fields.email);
  const missing = form.required.filter((k) => !fields[k]);
  if (fields.email && !validEmail(fields.email)) missing.push('email');
  if (missing.length) {
    return htmlPage('Please check the form', `<h1>A few details are missing</h1><p>Please go back and fill in:</p><ul>${[...new Set(missing)].map((k) => `<li>${esc(NAMES[k] || k)}${k === 'email' && fields.email ? ' (that address does not look right)' : ''}</li>`).join('')}</ul><p><a class="btn btn-primary" href="javascript:history.back()">Go back to the form</a></p>`, 422);
  }

  if (kind === 'weekly-signup') {
    // Only the list entry is kept, not an inbox item, so signups do not crowd the inbox.
    const cur = await db().get(`wsub:${fields.email}`);
    if (!cur) await db().set(`wsub:${fields.email}`, { email: fields.email, trade: (fields.trade || '').slice(0, 30), created: new Date().toISOString(), from: (fields.from || '').slice(0, 60) });
    else if (fields.trade) await db().set(`wsub:${fields.email}`, { ...cur, trade: fields.trade.slice(0, 30) });
    return redirect(form.to);
  }
  const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
  if (kind === 'quote-request') return quoteRequest(req, fd, fields, form, site);
  const sub = { id: id(), kind, label: form.label, created: new Date().toISOString(), status: 'new', email: fields.email, fields };
  await db().set(`sub:${sub.id}`, sub);

  if (kind !== 'contact' && kind !== 'quote-request') {
    const profile = {};
    for (const k of PROFILE_FIELDS) if (fields[k] != null) profile[k] = fields[k];
    if (kind === 'free-search' || kind === 'free-search-quick') profile.certifications ||= [];
    const cur = await db().get(`cust:${fields.email}`);
    // Referral: remember who sent them, once, and never self-referrals.
    const referrer = !cur?.referredBy && await findByRef(String(fd.get('ref') || '').trim().toLowerCase());
    if (referrer && referrer.email !== fields.email) {
      sub.referredBy = referrer.email;
      await db().set(`sub:${sub.id}`, sub);
      await upsertCustomer(referrer.email, { event: `Referred ${fields.business_name || fields.email}` });
    }
    await upsertCustomer(fields.email, {
      ...(referrer && referrer.email !== fields.email ? { referredBy: referrer.email } : {}),
      profile,
      marketing: fields.marketing === '1' || cur?.marketing || false,
      ...(cur ? {} : { status: kind === 'subscriber-profile' ? 'profile-only' : 'lead' }),
      event: `${form.label} received`,
    });
  }
  // Alert the owner so new requests do not sit unanswered.
  const f = fields;
  const where = [f.city, f.state].filter(Boolean).join(', ');
  const subject = kind === 'contact' ? `New message from ${f.name}: ${f.subject}`
    : kind === 'subscriber-profile' ? `New customer profile: ${f.business_name}`
    : `New free search: ${f.business_name} (${INDUSTRY_LABELS[f.industry] || f.industry}, ${where})`;
  const rows = kind === 'contact' ? [['Name', f.name], ['Email', f.email], ['Phone', f.phone], ['Subject', f.subject], ['Message', f.message]]
    : [['Business', f.business_name], ['Contact', f.contact_name], ['Email', f.email], ['Phone', f.phone], ['Industry', INDUSTRY_LABELS[f.industry] || f.industry], ['Services', f.services], ['Location', where], ['Certifications', (f.certifications || []).join(', ')], ['NAICS', f.naics], ['Notes', f.notes], ['Referred by', sub.referredBy], ['Received', new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' })]];
  await notifyOwner(subject, rows, kind === 'contact' ? `${site}/admin/#inbox` : `${site}/admin/#customer:${encodeURIComponent(f.email)}`);
  // The thank-you page shows what we found for this trade and city (no personal details in the link).
  if (kind.startsWith('free-search') && INDUSTRY_LABELS[f.industry]) return redirect(`${form.to}?${new URLSearchParams({ trade: f.industry, city: (f.city || '').slice(0, 60), state: (f.state || '').slice(0, 2) })}`);
  return redirect(form.to);
};

// Quote requests: phone checked, duplicates stopped, permission recorded, then
// straight to up to 3 paying customers who do this work.
const back = (msg, status = 422) => htmlPage('Please check the form', `<h1>Please check the form</h1><p>${esc(msg)}</p><p><a class="btn btn-primary" href="javascript:history.back()">Go back to the form</a></p>`, status);
async function quoteRequest(req, fd, f, form, site) {
  const ip = req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
  if (await tooMany(ip)) return back('Too many requests from this connection. Please try again in an hour, or email us.', 429);
  const tradeLabel = TRADES[f.trade] || '';
  let r;
  try {
    r = await acceptQuote(f, { source: 'Website', photos: fd.getAll('photos'),
      consent: { given: f.consent === '1', text: 'zip' in f || 'city' in f ? CONSENT_TEXT : 'I agree that Revantage KC may share this request with up to 3 local contractors who do this work, so they can call or email me about a quote.', at: new Date().toISOString(), ip, userAgent: req.headers.get('user-agent') || '', url: req.headers.get('referer') || '' } }, { tradeLabel });
  } catch (e) { return back(e.status === 422 ? e.message : 'Something went wrong saving your request. Please try again.', e.status || 500); }
  if (r.error) return back(r.error, r.status);
  if (r.duplicate) return redirect(`${form.to}?again=1`);
  if (r.verify) return redirect(`/verify-phone.html?id=${encodeURIComponent(r.sub.id)}&t=${encodeURIComponent(r.token)}`);
  const sub = r.sub; const sent = sub.sentTo || [];
  await notifyOwner(`New quote request: ${tradeLabel || f.trade} in ${sub.fields.address}`,
    [['Needs', tradeLabel || f.trade], ['Job', f.details], ['Budget', BUDGET_LABEL(f.budget)], ['Start', f.start_date], ['Best way to reach', f.contact_method], ['For', { home: 'Their home', business: 'Their business', property: 'A property they manage' }[f.who] || f.who], ['Where', sub.fields.address], ['Name', f.name], ['Phone', sub.fields.phone], ['Email', sub.fields.email], ['Photos', sub.photos?.length ? `${sub.photos.length}` : ''], ['Sent to', sent.length ? sent.map((x) => `${x.name}${x.ok ? '' : ' (email failed)'}`).join(', ') : 'Nobody yet: no paying customer does this work. Send it by hand from Leads.']],
    `${site}/admin/#leads`);
  return redirect(form.to);
}
const BUDGET_LABEL = (k) => ({ u1k: 'Under $1,000', '1to5k': '$1,000 to $5,000', '5to15k': '$5,000 to $15,000', '15to50k': '$15,000 to $50,000', o50k: 'Over $50,000', unsure: 'Not sure yet' }[k] || '');
export const config = { path: '/api/submit' };
