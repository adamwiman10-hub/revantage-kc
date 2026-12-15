// New paying customer: customer record (active) plus, on Starter and up, their /c/ lead page,
// made the moment Stripe says checkout finished. Safe to run twice
// (the webhook and the after-checkout sign-in can both call it). Also runs when a
// $19 Leads customer moves up to Starter or higher, to make their page then.
import { db, upsertCustomer, normEmail, esc } from './core.mjs';
import { saveClient, getClient, planHasPage } from './clients.mjs';
import { TRADES, checkoutAnswers } from './stripe.mjs';
import { INDUSTRY_LABELS } from './match.mjs';
import { canSendGmail, sendGmail } from './mailer.mjs';

export const CITY_STATE = { 'overland park': 'KS', olathe: 'KS', lenexa: 'KS', shawnee: 'KS', 'kansas city ks': 'KS', leawood: 'KS', 'prairie village': 'KS', merriam: 'KS', 'lees summit': 'MO', "lee's summit": 'MO', independence: 'MO', 'blue springs': 'MO', liberty: 'MO', raytown: 'MO', grandview: 'MO', belton: 'MO', raymore: 'MO', 'north kansas city': 'MO', gladstone: 'MO' };

export async function provisionCustomer(email, session, { site, plan, sendWelcome = true } = {}) {
  email = normEmail(email);
  const a = checkoutAnswers(session || {});
  const cur = (await db().get(`cust:${email}`)) || {};
  const prof = cur.profile || {};
  const business = (a.business || prof.business_name || a.name || email.split('@')[0]).trim().slice(0, 120);
  const trade = TRADES[a.trade] ? a.trade : prof.industry || 'other';
  const city = (a.city || prof.city || 'Kansas City').trim().slice(0, 60);
  const state = prof.state || CITY_STATE[city.toLowerCase()] || 'MO';
  const profile = {
    ...(prof.business_name ? {} : { business_name: business }), ...(prof.contact_name || !a.name ? {} : { contact_name: a.name }),
    ...(prof.phone || !a.phone ? {} : { phone: a.phone }), ...(prof.industry ? {} : { industry: trade }),
    ...(prof.city ? {} : { city }), ...(prof.state ? {} : { state }),
  };
  // The lead page, unless they already have one. The $19 Leads plan has none.
  const withPage = planHasPage(plan || cur.plan);
  let page = cur.clientSlug ? await getClient(cur.clientSlug) : null;
  let made = false;
  // The webhook and the after-checkout sign-in can arrive together: the second waits for the first.
  const lockKey = `provlock:${email}`;
  const lock = withPage && !page && await db().get(lockKey);
  if (lock && Date.now() - lock.at < 20e3) {
    for (let i = 0; i < 10 && !page; i++) { await new Promise((r) => setTimeout(r, 500)); const c2 = await db().get(`cust:${email}`); if (c2?.clientSlug) page = await getClient(c2.clientSlug); }
  }
  if (withPage && !page) {
    await db().set(lockKey, { at: Date.now() });
    // Services and cities from their /portal setup, if they gave them already (an upgrade from $19).
    const list = (v, n, each) => String(v || '').split(/[,;\n]+/).map((x) => x.trim().slice(0, each)).filter(Boolean).slice(0, n);
    page = await saveClient({ isNew: true, autoSlug: true, customerEmail: email, name: business, city, state, phone: a.phone || prof.phone || '',
      niche: trade === 'other' ? 'Home services' : TRADES[trade] || INDUSTRY_LABELS[trade] || 'Home services', email, active: true, hidden: false,
      services: list(prof.services, 12, 80), areas: list(prof.service_area, 12, 40) });
    made = true;
    await db().del(lockKey);
  }
  const c = await upsertCustomer(email, { profile, ...(page ? { clientSlug: page.slug } : {}), status: 'active', ...(plan ? { plan } : {}),
    event: made ? `Lead page made automatically at /c/${page.slug}/` : withPage ? 'Checkout finished' : 'Checkout finished ($19 Leads plan: no lead page)' });
  if (!withPage) page = null; // a page kept from an earlier plan stays hidden while they're on $19
  let welcome = null;
  if (sendWelcome && !cur.welcomedAt && site && canSendGmail()) {
    try {
      await sendGmail({ to: email, subject: `Welcome to Revantage KC: your dashboard${page ? ' and lead page are' : ' is'} ready`, html: welcomeHtml(site, page, business), text: welcomeText(site, page) });
      await upsertCustomer(email, { welcomedAt: new Date().toISOString(), event: 'Welcome email sent' });
      welcome = { ok: true };
    } catch (e) { welcome = { ok: false, error: String(e.message || e) }; }
  }
  return { customer: c, page, made, welcome, ...(withPage ? {} : { noPage: 'plan' }) };
}

const welcomeText = (site, page) => [
  'Thanks for joining Revantage KC. Everything is set up:', '',
  `Your dashboard: ${site}/portal  (sign in with this email address; we send you a code)`,
  ...(page ? [`Your lead page: ${site}/c/${page.slug}/  (share it on Google, Facebook and your truck)`] : []), '',
  'To change your plan, update your card or cancel, open your dashboard and click "Manage Subscription & Billing".', '',
  'Questions? Just reply to this email.'].join('\n');
const welcomeHtml = (site, page, business) => `<div style="font-family:Arial,sans-serif;max-width:560px;color:#1e293b;line-height:1.5">
<p style="font-size:20px;font-weight:800;margin:0 0 8px">Welcome, ${esc(business)}!</p><p>Thanks for joining Revantage KC. Everything is set up and ready:</p>
<p><a href="${esc(site)}/portal" style="display:inline-block;background:#0369a1;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:8px">Open your dashboard</a></p>
<p>Sign in any time at <a href="${esc(site)}/portal">${esc(site.replace(/^https?:\/\//, ''))}/portal</a> with this email address. We email you a 6-digit code, no password needed.</p>
${page ? `<p><strong>Your lead page:</strong> <a href="${esc(site)}/c/${esc(page.slug)}/">${esc(site.replace(/^https?:\/\//, ''))}/c/${esc(page.slug)}/</a><br>Share it on Google, Facebook and your truck. Every request is emailed to you right away.</p>` : ''}
<p>To change your plan, update your card or cancel, open your dashboard and click <strong>Manage Subscription &amp; Billing</strong>.</p>
<p>Questions? Just reply to this email.</p></div>`;
