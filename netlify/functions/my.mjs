// Customer dashboard API behind /my.html. Customers sign in with a link
// emailed to them (no passwords). The link is single-use and expires in 30
// minutes; the session cookie lasts 30 days and is signed with SESSION_SECRET.
import crypto from 'node:crypto';
import { db, getAll, json, htmlPage, normEmail, validEmail, safeEqual, esc, PLANS, refCode, isAdmin, upsertCustomer } from '../lib/core.mjs';
import { allOpps } from '../lib/opps.mjs';
import { leadsFor, leadStrength } from '../lib/emails.mjs';
import { reachFor, contactRank, companyOf } from '../lib/reach.mjs';
import { loadContacts, attachContacts, leadPublishable, contractPublishable, hiringStatus, usable, companyKey, getCfg, loadStats, costOf, budget, month as statMonth } from '../lib/enrich.mjs';
import { skipOn, ownerPerCustomer, lookupOwner, saveOwner, addrKey, parseAddress } from '../lib/skiptrace.mjs';
import { applySettings } from '../lib/settings.mjs';
import { notifyPrefs, textingReady } from '../lib/leadnotify.mjs';
import { normPhone } from '../lib/clients.mjs';
import { canSendGmail, sendGmail } from '../lib/mailer.mjs';
import { stripeOn, stripeApi, priceFor, planOfSession } from '../lib/stripe.mjs';
import { provisionCustomer, CITY_STATE } from '../lib/provision.mjs';
import { syncCustomer, assignedFor, tradeKnown, ASSIGNED_ID, poolStamp } from '../lib/assign.mjs';
import { notifyOwner } from '../lib/notify.mjs';
import { INDUSTRY_LABELS, TRADE_CHOICES, score, rankLeads } from '../lib/match.mjs';
import { getClient, saveClient, statsFor, leadsFor as pageLeads, planHasPage } from '../lib/clients.mjs';
import { recentAwards, subLeadsFor } from '../lib/awards.mjs';
import { byLikelyWin, byAskingFirst } from '../lib/leadorder.mjs';

const DAYS = 30;
const key = () => `my|${process.env.SESSION_SECRET || ''}`;
const sig = (v) => crypto.createHmac('sha256', key()).update(v).digest('base64url');
const makeCookie = (req, email) => {
  const exp = Date.now() + DAYS * 86400e3;
  const v = `${Buffer.from(email).toString('base64url')}.${exp}`;
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `rkc_my=${v}.${sig(v)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure}`;
};
export function whoIs(req) {
  if (!process.env.SESSION_SECRET) return null;
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)rkc_my=([^;]+)/);
  if (!m) return null;
  const [e, exp, s] = m[1].split('.');
  if (!e || !exp || !s || Number(exp) < Date.now() || !safeEqual(s, sig(`${e}.${exp}`))) return null;
  return Buffer.from(e, 'base64url').toString();
}
const site = (req) => (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
async function body(req) { try { return await req.json(); } catch { return {}; } }
export const codeHash = (email, code) => crypto.createHmac('sha256', key()).update(`code|${email}|${code}`).digest('base64url');
const paid = (c) => !!PLANS[c.plan] && ['active', 'trialing', 'past_due'].includes(c.status);

/* ---- first visit after checkout: a short setup (see route 'setup') ----
   Shown to paying customers who haven't finished it and whose profile has no trade or services yet
   (people who filled in the full profile form already are not asked again). */
const PLAN_49 = new Set(['starter', 'professional', 'enterprise']);
export const needsSetup = (c) => paid(c) && !c.onboardedAt && !(tradeKnown(c.profile || {}) && String(c.profile?.services || '').trim());
// "example.com", "https://…", or a Google Business / Maps link. Empty is fine (the question is optional).
export function cleanLink(v) {
  let u = String(v ?? '').trim().slice(0, 300);
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  try { const x = new URL(u); return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(x.hostname) ? x.href : null; } catch { return null; }
}
const listOf = (v, n, each) => String(v || '').split(/[,;\n]+/).map((x) => x.trim().slice(0, each)).filter(Boolean).slice(0, n);

export default async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\/my\/?/, '');
  const m = req.method;
  const store = db();
  if (m !== 'GET' && req.headers.get('x-rkc') !== '1') return json({ error: 'Missing header' }, 403);
  await applySettings();

  /* ---- sign in by email link ---- */
  if (route === 'login' && m === 'POST') {
    const email = normEmail((await body(req)).email);
    if (!validEmail(email)) return json({ error: 'Please enter a valid email address.' }, 400);
    if (!process.env.SESSION_SECRET || !canSendGmail()) return json({ error: 'Sign-in is not switched on yet. Email revantagekc@gmail.com and we will help.' }, 503);
    const c = await store.get(`cust:${email}`);
    const recent = await store.get(`myrate:${email}`);
    // Same answer whether or not the address is a customer, so the form
    // can't be used to find out who our customers are.
    if (c && !(recent && Date.now() - recent.at < 60e3)) {
      const t = crypto.randomBytes(24).toString('base64url');
      await store.set(`mylogin:${t}`, { email, exp: Date.now() + 30 * 60e3 });
      await store.set(`myrate:${email}`, { at: Date.now() });
      const link = `${site(req)}/api/my/verify?t=${t}`;
      // A 6-digit code too, for typing in on /portal (handy on a phone).
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      await store.set(`mycode:${email}`, { h: codeHash(email, code), exp: Date.now() + 15 * 60e3, tries: 0 });
      await sendGmail({ to: email, subject: `${code} is your Revantage KC sign-in code`,
        html: `<p>Hi,</p><p>Your sign-in code is:</p><p style="font-size:30px;font-weight:800;letter-spacing:6px;margin:8px 0 16px">${code}</p><p>Type it on the sign-in page. It works for 15 minutes.</p><p>Or click below to sign in straight away (works once, for 30 minutes):</p><p><a href="${esc(link)}" style="display:inline-block;background:#0369a1;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:700">Sign in</a></p><p style="color:#64748b;font-size:13px">If you didn't ask for this, ignore this email.</p>`,
        text: `Your Revantage KC sign-in code: ${code}\n(works for 15 minutes)\n\nOr sign in with this link (works once, 30 minutes):\n${link}\n\nIf you didn't ask for this, ignore this email.` });
    }
    return json({ ok: true });
  }
  if (route === 'verify' && m === 'GET') {
    const t = url.searchParams.get('t') || '';
    const rec = /^[A-Za-z0-9_-]{32}$/.test(t) ? await store.get(`mylogin:${t}`) : null;
    if (rec) await store.del(`mylogin:${t}`);
    if (!rec || rec.exp < Date.now()) return htmlPage('Link expired', '<h1>That sign-in link has expired</h1><p>Links work once and last 30 minutes.</p><p><a class="btn btn-primary" href="/portal">Send a new link</a></p>', 400);
    return new Response(null, { status: 303, headers: { location: '/portal', 'set-cookie': makeCookie(req, rec.email) } });
  }
  // The 6-digit code from the sign-in email. Five wrong tries and the code stops working.
  if (route === 'code' && m === 'POST') {
    const b = await body(req);
    const email = normEmail(b.email), code = String(b.code || '').replace(/\D/g, '');
    const rec = validEmail(email) && await store.get(`mycode:${email}`);
    const fail = (msg) => json({ error: msg }, 400);
    if (!rec || rec.exp < Date.now() || rec.tries >= 5) { if (rec) await store.del(`mycode:${email}`); return fail('That code has expired. Ask for a new one.'); }
    if (code.length !== 6 || !safeEqual(codeHash(email, code), rec.h)) { await store.set(`mycode:${email}`, { ...rec, tries: rec.tries + 1 }); return fail(rec.tries + 1 >= 5 ? 'Too many tries. Ask for a new code.' : 'That code is not right. Check the email and try again.'); }
    await store.del(`mycode:${email}`);
    return json({ ok: true }, 200, { 'set-cookie': makeCookie(req, email) });
  }
  // Straight back from Stripe Checkout: /portal?session_id=... signs them in.
  // The session must be paid, under 2 hours old, and is used once.
  if (route === 'checkout' && m === 'GET') {
    const sid = url.searchParams.get('session_id') || '';
    const back = (q) => new Response(null, { status: 303, headers: { location: `/portal${q}` } });
    if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(sid) || !stripeOn()) return back('?paid=1');
    if (await store.get(`checkoutlogin:${sid}`)) return back('?paid=1');
    let s;
    try { s = await stripeApi('GET', `checkout/sessions/${sid}`); } catch { return back('?paid=1'); }
    const email = normEmail(s.customer_details?.email || s.customer_email);
    if (s.status !== 'complete' || !validEmail(email) || Date.now() / 1000 - s.created > 2 * 3600) return back('?paid=1');
    await store.set(`checkoutlogin:${sid}`, { at: new Date().toISOString(), email });
    // If Stripe's webhook hasn't arrived yet, set them up now (it is safe to run twice).
    // Works for our own checkout and for Stripe payment links (the plan is on the link).
    const plan = await planOfSession(s);
    const cur = await store.get(`cust:${email}`);
    if (!cur?.clientSlug || !['active', 'trialing', 'past_due'].includes(cur?.status)) {
      if (!cur || !['active', 'trialing', 'past_due'].includes(cur.status)) await upsertCustomer(email, { status: 'active', stripeCustomer: s.customer || null, stripeSubscription: s.subscription || null, paidSince: new Date().toISOString(), ...(plan ? { plan } : {}), event: 'Paid through Stripe Checkout' });
      await provisionCustomer(email, s, { site: site(req), plan }).catch((e) => console.error('provision', e.message));
    }
    return new Response(null, { status: 303, headers: { location: '/portal?welcome=1', 'set-cookie': makeCookie(req, email) } });
  }
  if (route === 'logout') return json({ ok: true }, 200, { 'set-cookie': 'rkc_my=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });

  // Admin can look at any customer's dashboard (read-only) with ?as=their email.
  const as = url.searchParams.get('as');
  if (as && !isAdmin(req)) return json({ error: 'Signed out' }, 401);
  if (as && m !== 'GET') return json({ error: 'This is a read-only view of their dashboard.' }, 403);
  const email = as ? normEmail(as) : whoIs(req);
  const c = email && await store.get(`cust:${email}`);
  if (!c) return json({ error: as ? 'No customer with that email' : 'Signed out' }, as ? 404 : 401);

  /* ---- dashboard ---- */
  const contact = { name: process.env.SENDER_NAME || 'Adam', phone: process.env.CONTACT_PHONE || '', email: process.env.CONTACT_EMAIL || 'revantagekc@gmail.com' };
  if (route === '' && m === 'GET' && !paid(c)) {
    // Not paying (yet, or any more): no data, just what they'd get and how to start.
    const pre = (u) => u ? `${u}${u.includes('?') ? '&' : '?'}prefilled_email=${encodeURIComponent(email)}` : '';
    return json({
      locked: true, email, business: c.profile?.business_name || '', name: c.profile?.contact_name || '',
      plan: PLANS[c.plan]?.label || null, status: c.status, contact,
      links: Object.fromEntries(['leads', 'starter', 'professional', 'enterprise'].map((k) => [k, priceFor(k) && stripeOn() ? `/api/checkout?plan=${k}&email=${encodeURIComponent(email)}` : pre(process.env[`STRIPE_LINK_${k.toUpperCase()}`])])),
      portal: stripeOn() || !!process.env.STRIPE_PORTAL_LINK,
    });
  }
  if (route === '' && m === 'GET') {
    const reports = (await getAll(`report:${email}:`)).sort((a, b) => b.at.localeCompare(a.at));
    const byId = new Map((await allOpps()).map((o) => [o.id, o]));
    const now = Date.now();
    const seen = new Set();
    const contracts = reports.flatMap((r) => (r.oppIds || []).map((oid) => ({ oid, sentAt: r.at })))
      .filter(({ oid }) => !seen.has(oid) && seen.add(oid))
      .map(({ oid, sentAt }) => { const o = byId.get(oid); if (!o) return null; let fit = null; try { fit = score(c.profile || {}, o, now).score; } catch {} return { id: oid, title: o.title, agency: o.agency, deadline: o.deadline, city: o.city || '', state: o.state || '', valueMax: o.valueMax ?? o.valueMin ?? null, fit, contact: o.contact || null, url: o.url || '', sentAt }; })
      .filter((o) => o && (!o.deadline || new Date(o.deadline).getTime() > now - 86400e3) && contractPublishable(o))
      .sort((a, b) => String(a.deadline || '9').localeCompare(String(b.deadline || '9')));
    const contactBook = await loadContacts();
    // "Get owner's phone": street-address leads with no phone yet, never looked up.
    const ownerOn = skipOn() && !(await getCfg()).off?.skiptrace;
    const ownerable = (l) => ownerOn && !l.contact?.phone && !companyOf(l) && !!parseAddress(l.address) && !contactBook.byOwner.has(addrKey(l.address));
    // Leads with a phone or email are shown; with strict rules on, so are leads whose owner can still be looked up.
    const pub = (await store.get('leads:public')) || {};
    const pool = attachContacts(pub.items || [], contactBook);
    const items = pool.filter((l) => leadPublishable(l) || ownerable(l));
    // Their lead list is kept up to date: a first batch on the first visit after checkout (usually the
    // webhook did it already), then new leads that fit them as they come in.
    if (!as) await syncCustomer(email, { pool: { items: pool, fetchedAt: poolStamp(pub) } }).catch((e) => console.error('assign', e.message));
    const ownerUsed = (await store.get(`ownerclicks:${email}:${statMonth()}`))?.n || 0;
    const states = new Map((await getAll(`leadstate:${email}:`)).map((x) => [x.id, x]));
    const mine = leadsFor(c.profile, items).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const s = site(req);
    // Their lead page: quote requests, visits and calls.
    let page = null;
    const cl0 = c.clientSlug ? await getClient(c.clientSlug) : null;
    // The $19 Leads plan has no lead page: it stays hidden (here and on the web) until they move up.
    const cl = cl0 && planHasPage(c.plan) ? cl0 : null;
    // Quote requests and missed calls from their page, newest first (kept in their list even on $19).
    const fromPage = cl0 ? (await pageLeads(cl0.slug, 5000)).filter((l) => (l.event === 'lead' || l.event === 'missed_call') && !l.test) : [];
    const pageRequests = fromPage.map((l) => ({ id: l.id, at: l.at, name: l.event === 'missed_call' ? 'Missed call' : l.fields.name, phone: l.fields.phone, email: l.fields.email, service: l.fields.service, address: l.fields.address || [l.missed?.city, l.missed?.state].filter(Boolean).join(', '), message: l.fields.message, source: l.event === 'missed_call' ? 'Missed call' : 'Your lead page', tag: 'Inbound Quote', status: l.status || 'new', amount: l.amount || '' }));
    if (cl) {
      const st = await statsFor(cl.slug, 30, now);
      const byDay = new Map(st.rows.map((r) => [r.day, r]));
      const series = Array.from({ length: 14 }, (_, i) => { const d = new Date(now - (13 - i) * 86400e3).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }); const r = byDay.get(d) || {}; return { day: d, views: r.views || 0, leads: (r.leads || 0) + (r.calls || 0) }; });
      const all = fromPage;
      const wk = (a, b) => all.filter((l) => { const t = now - new Date(l.at).getTime(); return t >= a * 86400e3 && t < b * 86400e3; }).length;
      page = {
        url: `${s}/c/${cl.slug}/`, live: cl.active !== false, hidden: !!cl.hidden, crm: !!cl.webhook, sendTo: cl.email || '',
        views: st.views, calls: st.calls, leads30: st.leads, thisWeek: wk(0, 7), lastWeek: wk(7, 14), series,
        requests: pageRequests,
      };
    }
    // Every row is tagged: Inbound Quote (a person asked for a quote) or Local Prospect (a lead we found).
    // Homeowners who asked Revantage KC for quotes and were sent to this customer.
    const homeowners = (await getAll(`quotelead:${email}:`)).map((q) => ({ id: q.id, at: q.at, name: q.fields?.name, phone: q.fields?.phone, email: q.fields?.email, service: q.trade || q.fields?.trade, address: q.fields?.address, message: q.fields?.details, source: 'Revantage KC', tag: 'Inbound Quote', status: q.status || 'new', amount: q.amount || '' }));
    // Leads we matched to them automatically (assign.mjs). Phone and email are the latest we have.
    const poolById = new Map(pool.map((l) => [l.id, l]));
    const matched = (await assignedFor(email)).items.map((a) => {
      const l = poolById.get(a.leadId) || a.lead || {};
      const ct = l.contact || a.lead?.contact || {};
      const st = states.get(a.leadId) || {};
      return { id: a.id, leadId: a.leadId, kind: 'match', at: a.at, name: ct.company || ct.name || companyOf(l)?.name || l.title || l.type || 'Lead', phone: l.phone || ct.phone || '', email: ct.email || '',
        service: l.type || '', address: l.address || '', url: l.url || '', source: l.source || 'Revantage KC', tag: 'Local Prospect', status: st.status || (st.contacted ? 'called' : 'new'), amount: st.amount || '' };
    });
    const routed = [...pageRequests, ...homeowners, ...matched].sort(byAskingFirst);
    const requests = routed.slice(0, 300);
    if (page) page.requests = page.requests.slice(0, 50);
    // Top cards: every lead sent to them, this calendar month (Kansas City time), and the ones not called yet.
    const ym = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }).slice(0, 7);
    const amt = (v) => Number(String(v || '').replace(/[^\d.]/g, '')) || 0;
    const stats = {
      total: routed.length, thisMonth: routed.filter((q) => ym(q.at) === ym(now)).length, newCount: routed.filter((q) => q.status === 'new').length,
      quoted: routed.filter((q) => q.status === 'quoted').reduce((n, q) => n + amt(q.amount), 0), won: routed.filter((q) => q.status === 'won').reduce((n, q) => n + amt(q.amount), 0),
      wonCount: routed.filter((q) => q.status === 'won').length,
    };
    const np = notifyPrefs(c);
    const notify = { email: np.email, emailTo: cl?.email || email, sms: np.sms, smsTo: np.smsTo || c.profile?.phone || '', textingReady: textingReady(cl) };
    const ranked = rankLeads(c.profile || {}, mine, now).map((r) => ({ ...r, contact: contactRank(r.lead) })).sort(byLikelyWin);
    const monthAgo = now - 30 * 86400e3;
    const recentLeads = mine.filter((l) => l.date && new Date(l.date).getTime() >= monthAgo);
    const month = {
      records: items.length, leads: recentLeads.length, likely: recentLeads.filter((l) => leadStrength(l) === 'likely').length,
      contracts: reports.filter((r) => new Date(r.at).getTime() >= monthAgo).reduce((n, r) => n + (r.oppIds || []).length, 0),
      reports: reports.filter((r) => new Date(r.at).getTime() >= monthAgo).length,
      builderPhones: mine.filter((l) => l.contact?.phone).length,
      homeowners: (await getAll(`quotelead:${email}:`)).filter((q) => new Date(q.at).getTime() >= monthAgo).length,
    };
    return json({
      contact, month, page, requests, stats, notify, planKey: c.plan, tradeKnown: tradeKnown(c.profile || {}),
      // The after-checkout setup, filled in with what they gave at checkout.
      setup: !as && needsSetup(c) ? {
        plan49: PLAN_49.has(c.plan), hasPage: !!cl, trades: TRADE_CHOICES,
        prefill: { business_name: c.profile?.business_name || '', industry: tradeKnown(c.profile || {}) ? c.profile.industry : '', city: c.profile?.city || '',
          phone: c.notify?.smsTo || c.profile?.phone || '', service_area: c.profile?.service_area || '', services: c.profile?.services || '', website: c.profile?.website || '' },
      } : null,
      email, business: c.profile?.business_name || '', name: c.profile?.contact_name || '',
      plan: PLANS[c.plan]?.label || null, status: c.status, paid: paid(c),
      industry: INDUSTRY_LABELS[c.profile?.industry] || '',
      reports: reports.slice(0, 30).map((r) => ({ at: r.at, subject: r.subject, count: r.count, url: r.share ? `${s}/r/${r.share}` : null })),
      contracts,
      // Leads with a phone or email to reach first, then the best fits for their trade.
      // Leads with someone to call or email come first; address-only leads are listed apart.
      leads: ranked.slice(0, 100).map((r) => ({ ...r.lead, strength: leadStrength(r.lead), reach: reachFor(r.lead), hiring: hiringStatus(r.lead), state: states.get(r.lead.id) || null, canOwner: ownerable(r.lead) })),
      owner: ownerOn ? { left: Math.max(0, ownerPerCustomer() - ownerUsed), perMonth: ownerPerCustomer() } : null,
      leadCount: mine.length,
      wins: (await getAll(`win:${email}:`)).sort((a, b) => b.at.localeCompare(a.at)),
      portal: stripeOn() || !!process.env.STRIPE_PORTAL_LINK,
      refLink: `${s}/?ref=${refCode(email)}`,
      // Contract winners hire subcontractors. Shown only once we have their business phone or email (found by the enrichment job).
      subs: paid(c) ? subLeadsFor(c.profile, await recentAwards()).map((a) => {
        const biz = usable(contactBook.byKey.get(companyKey(a.winner)));
        return biz && { winner: a.winner, amount: a.amount, at: a.at, title: a.opp.title, agency: a.opp.agency, city: a.opp.city, state: a.opp.state, phone: biz.phone, email: biz.email, website: biz.website, person: biz.person, jobTitle: biz.title, verified: biz.verified, verifiedAt: biz.verifiedAt };
      }).filter(Boolean).slice(0, 10) : [],
    });
  }

  /* ---- after-checkout setup: business name, trade and city (from checkout) plus 4 questions ----
     Saved on their customer record: profile (business_name, industry, city, state, service_area,
     services, website, phone if they had none) and notify.smsTo (the number for lead alert texts;
     texts only go out if they ticked the box). $49+ plans: their /c/ page shows the services and cities. */
  if (route === 'setup' && m === 'POST') {
    if (!paid(c)) return json({ error: 'Not found' }, 404);
    const b = await body(req);
    const one = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    const f = { business_name: one(b.business_name, 120), industry: String(b.industry || ''), city: one(b.city, 80), service_area: one(b.service_area, 300), services: String(b.services ?? '').trim().slice(0, 2000) };
    const ph = normPhone(b.phone);
    const website = cleanLink(b.website);
    const bad = !f.business_name ? 'Enter your business name.' : !TRADE_CHOICES.some(([k]) => k === f.industry) ? 'Choose your trade.' : !f.city ? 'Enter the city your business is in.'
      : !ph ? 'Enter a 10-digit phone number for lead alerts.' : !f.service_area ? 'List the cities you cover.' : !f.services ? 'List your top services.'
      : website === null ? 'That website or Google link does not look right. Leave it empty if you have none.' : '';
    if (bad) return json({ error: bad }, 400);
    const p = c.profile || {};
    const now = new Date().toISOString();
    const profile = { ...f, website, state: CITY_STATE[f.city.toLowerCase()] || p.state || 'MO', ...(p.phone ? {} : { phone: ph.pretty }) };
    // Texts need their OK for this number; email alerts stay as they were.
    const prev = c.notify || {};
    const same = !!prev.sms && prev.smsTo === ph.pretty;
    const sms = !!b.sms || same;
    const notify = { ...prev, email: prev.email !== false, sms, smsTo: ph.pretty, smsConsentAt: sms ? (same && prev.smsConsentAt) || now : prev.smsConsentAt || null };
    let pageUrl = null;
    if (PLAN_49.has(c.plan) && c.clientSlug) {
      const cl = await getClient(c.clientSlug);
      if (cl) {
        try {
          const changed = (k) => profile[k] !== p[k];
          const pg = await saveClient({ slug: cl.slug, name: changed('business_name') ? profile.business_name : cl.name, city: changed('city') ? profile.city : cl.city, state: changed('city') ? profile.state : cl.state,
            niche: changed('industry') && profile.industry !== 'other' ? INDUSTRY_LABELS[profile.industry] : cl.niche, services: listOf(profile.services, 12, 80), areas: listOf(profile.service_area, 12, 40) });
          pageUrl = `${site(req)}/c/${pg.slug}/`;
        } catch (e) { console.error('setup page', e.message); }
      }
    }
    await upsertCustomer(email, { profile, notify, onboardedAt: now, event: `Finished setup in /portal: ${INDUSTRY_LABELS[profile.industry]} in ${profile.city}, covers ${profile.service_area}; alerts to ${ph.pretty}${sms ? ' (texts on)' : ''}${pageUrl ? '; lead page updated' : ''}` });
    return json({ ok: true, page: pageUrl });
  }

  /* ---- how they hear about new leads: email and/or text ---- */
  if (route === 'notify' && m === 'POST') {
    if (!paid(c)) return json({ error: 'Not found' }, 404);
    const b = await body(req);
    const sms = !!b.sms;
    const ph = normPhone(b.smsTo);
    if (sms && !ph) return json({ error: 'Enter a 10-digit mobile number for texts.' }, 400);
    const prev = c.notify || {};
    const notify = { email: b.email !== false, sms, smsTo: ph ? ph.pretty : (prev.smsTo || ''), smsConsentAt: sms ? (prev.sms && prev.smsTo === ph.pretty ? prev.smsConsentAt : new Date().toISOString()) : prev.smsConsentAt || null };
    await upsertCustomer(email, { notify, event: `Lead alerts: email ${notify.email ? 'on' : 'off'}, texts ${notify.sms ? `on to ${notify.smsTo}` : 'off'}` });
    return json({ ok: true, notify: { email: notify.email, sms: notify.sms, smsTo: notify.smsTo } });
  }

  /* ---- "Get owner's phone": one property owner lookup, paid per click ---- */
  if (route === 'owner' && m === 'POST') {
    if (!paid(c)) return json({ error: 'Not found' }, 404);
    if (!skipOn() || (await getCfg()).off?.skiptrace) return json({ error: 'Owner lookups are not switched on yet.' }, 503);
    const id = String((await body(req)).id || '');
    const lead = ((await store.get('leads:public'))?.items || []).find((l) => l.id === id);
    if (!lead || companyOf(lead) || !parseAddress(lead.address)) return json({ error: 'This lead has no street address to look up.' }, 400);
    const key = addrKey(lead.address);
    const prev = await store.get(`owner:${key}`);
    if (prev?.removed) return json({ error: 'The owner asked not to be contacted.' }, 410);
    const usedKey = `ownerclicks:${email}:${statMonth()}`;
    let used = (await store.get(usedKey))?.n || 0;
    // Someone already looked this address up in the last 90 days: free.
    if (!prev || Date.now() - new Date(prev.at).getTime() > 90 * 864e5) {
      if (used >= ownerPerCustomer()) return json({ error: `You have used all ${ownerPerCustomer()} owner lookups for this month. They reset on the 1st.` }, 429);
      const stats = await loadStats();
      if (costOf(stats).total >= budget()) return json({ error: 'Owner lookups are paused until next month. Contact us if you need one now.' }, 429);
      const s = (stats.skiptrace ||= { calls: 0, ok: 0, miss: 0, fail: 0, lastError: '', lastAt: '' });
      s.calls++; s.lastAt = new Date().toISOString();
      try {
        const r = await lookupOwner(lead.address);
        await saveOwner(lead.address, { ...r, at: new Date().toISOString(), by: email });
        if (r.found) s.ok++; else s.miss++;
      } catch (e) {
        s.fail++; s.lastError = String(e.message || e).slice(0, 300); s.lastErrorAt = s.lastAt;
        await store.set(`enrich:stats:${statMonth()}`, stats);
        return json({ error: 'The owner lookup did not work this time. Try again later.' }, 502);
      }
      await store.set(`enrich:stats:${statMonth()}`, stats);
      used++; await store.set(usedKey, { n: used });
    }
    const [l] = attachContacts([lead], await loadContacts());
    const st = await store.get(`leadstate:${email}:${id}`);
    return json({ ok: true, found: !!l.contact?.phone, left: Math.max(0, ownerPerCustomer() - used),
      lead: { ...l, strength: leadStrength(l), reach: reachFor(l), hiring: hiringStatus(l), state: st || null, canOwner: false } });
  }

  /* ---- mark a quote request: called, quoted, won, lost ---- */
  if (route === 'quote-status' && m === 'POST') {
    const b = await body(req);
    if (!paid(c)) return json({ error: 'Not found' }, 404);
    const id = String(b.id || '');
    const ok = /^[A-Za-z0-9_-]{6,64}$/.test(id);
    let k = ok && c.clientSlug ? `clientlead:${c.clientSlug}:${id}` : '';
    let lead = k ? await store.get(k) : null;
    if (!lead && ok) { k = `quotelead:${email}:${id}`; lead = await store.get(k); }
    const am = !lead && id.match(ASSIGNED_ID);
    if (am) {
      const a = ((await store.get(`assigned:${email}:${am[1]}-${am[2]}`))?.items || []).find((x) => x.id === id);
      if (!a) return json({ error: 'That lead was not found.' }, 404);
      const status = ['new', 'called', 'quoted', 'won', 'lost'].includes(b.status) ? b.status : 'new';
      const sk = `leadstate:${email}:${a.leadId}`;
      const cur = (await store.get(sk)) || { id: a.leadId };
      const amount = String(b.amount ?? cur.amount ?? '').replace(/[^\d.,$]/g, '').slice(0, 20);
      const at = new Date().toISOString();
      await store.set(sk, { ...cur, status, amount, statusAt: at, contacted: status !== 'new', contactedAt: status !== 'new' ? cur.contactedAt || at : null, at });
      if (status === 'won' && cur.status !== 'won') await store.set(`win:${email}:${at}`, { at, email, business: c.profile?.business_name || '', title: `${a.lead?.type || 'Job'} at ${a.lead?.address || 'a matched lead'} (matched by Revantage KC)`, kind: 'private', amount, quote: '', share: false });
      return json({ ok: true, status, amount });
    }
    if (!lead) return json({ error: 'That request was not found.' }, 404);
    lead.fields ||= {};
    const status = ['new', 'called', 'quoted', 'won', 'lost'].includes(b.status) ? b.status : 'new';
    const amount = String(b.amount ?? lead.amount ?? '').replace(/[^\d.,$]/g, '').slice(0, 20);
    await store.set(k, { ...lead, status, amount, statusAt: new Date().toISOString() });
    if (status === 'won' && lead.status !== 'won') {
      const at = new Date().toISOString();
      await store.set(`win:${email}:${at}`, { at, email, business: c.profile?.business_name || '', title: `${lead.fields.service || lead.trade || 'Job'} for ${lead.fields.name}${k.startsWith('clientlead:') ? ' (from your lead page)' : ' (from Revantage KC)'}`, kind: 'private', amount, quote: '', share: false });
    }
    return json({ ok: true, status, amount });
  }

  /* ---- save a lead, or mark it contacted ---- */
  if (route === 'lead-state' && m === 'POST') {
    if (!paid(c)) return json({ error: 'Not found' }, 404);
    const b = await body(req);
    const id = String(b.id || '');
    if (!/^[\w.:-]{1,120}$/.test(id)) return json({ error: 'Missing lead' }, 400);
    const k = `leadstate:${email}:${id}`;
    const cur = (await store.get(k)) || { id };
    if ('saved' in b) cur.saved = !!b.saved;
    if ('contacted' in b) { cur.contacted = !!b.contacted; cur.contactedAt = b.contacted ? new Date().toISOString() : null; }
    cur.at = new Date().toISOString();
    await store.set(k, cur);
    return json({ ok: true, state: cur });
  }

  /* ---- report a win ---- */
  if (route === 'win' && m === 'POST') {
    const b = await body(req);
    const title = String(b.title || '').trim().slice(0, 300);
    if (!title) return json({ error: 'Tell us what you won.' }, 400);
    const at = new Date().toISOString();
    const win = { at, email, business: c.profile?.business_name || '', title, kind: b.kind === 'private' ? 'private' : 'government',
      amount: String(b.amount || '').replace(/[^\d.,$]/g, '').slice(0, 20), quote: String(b.quote || '').trim().slice(0, 1000), share: !!b.share };
    await store.set(`win:${email}:${at}`, win);
    await notifyOwner(`A customer reported a win: ${win.business || email}`, [['Customer', win.business], ['Won', title], ['Type', win.kind], ['Amount', win.amount], ['What they said', win.quote], ['OK to quote on the website', win.share ? 'Yes' : 'No']], `${site(req)}/admin/#today`);
    return json({ ok: true, win });
  }
  return json({ error: 'Not found' }, 404);
};
export const config = { path: ['/api/my', '/api/my/*'] };
