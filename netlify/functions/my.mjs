// Customer dashboard API behind /my.html. Customers sign in with a link
// emailed to them (no passwords). The link is single-use and expires in 30
// minutes; the session cookie lasts 30 days and is signed with SESSION_SECRET.
import crypto from 'node:crypto';
import { db, getAll, json, htmlPage, normEmail, validEmail, safeEqual, esc, PLANS, refCode } from '../lib/core.mjs';
import { allOpps } from '../lib/opps.mjs';
import { leadsFor, leadStrength } from '../lib/emails.mjs';
import { reachFor } from '../lib/reach.mjs';
import { canSendGmail, sendGmail } from '../lib/mailer.mjs';
import { notifyOwner } from '../lib/notify.mjs';
import { INDUSTRY_LABELS } from '../lib/match.mjs';
import { recentAwards, subLeadsFor } from '../lib/awards.mjs';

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
const paid = (c) => !!PLANS[c.plan] && ['active', 'trialing', 'past_due'].includes(c.status);

export default async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\/my\/?/, '');
  const m = req.method;
  const store = db();
  if (m !== 'GET' && req.headers.get('x-rkc') !== '1') return json({ error: 'Missing header' }, 403);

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
      await sendGmail({ to: email, subject: 'Your Revantage KC sign-in link',
        html: `<p>Hi,</p><p>Click below to see your contracts and leads. The link works once and expires in 30 minutes.</p><p><a href="${esc(link)}" style="display:inline-block;background:#0369a1;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">Sign in to Revantage KC</a></p><p style="color:#64748b;font-size:13px">If you didn't ask for this, you can ignore this email.</p>`,
        text: `Sign in to Revantage KC (works once, expires in 30 minutes):\n${link}\n\nIf you didn't ask for this, ignore this email.` });
    }
    return json({ ok: true });
  }
  if (route === 'verify' && m === 'GET') {
    const t = url.searchParams.get('t') || '';
    const rec = /^[A-Za-z0-9_-]{32}$/.test(t) ? await store.get(`mylogin:${t}`) : null;
    if (rec) await store.del(`mylogin:${t}`);
    if (!rec || rec.exp < Date.now()) return htmlPage('Link expired', '<h1>That sign-in link has expired</h1><p>Links work once and last 30 minutes.</p><p><a class="btn btn-primary" href="/my.html">Send a new link</a></p>', 400);
    return new Response(null, { status: 303, headers: { location: '/my.html', 'set-cookie': makeCookie(req, rec.email) } });
  }
  if (route === 'logout') return json({ ok: true }, 200, { 'set-cookie': 'rkc_my=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });

  const email = whoIs(req);
  const c = email && await store.get(`cust:${email}`);
  if (!c) return json({ error: 'Signed out' }, 401);

  /* ---- dashboard ---- */
  if (route === '' && m === 'GET') {
    const reports = (await getAll(`report:${email}:`)).sort((a, b) => b.at.localeCompare(a.at));
    const byId = new Map((await allOpps()).map((o) => [o.id, o]));
    const now = Date.now();
    const seen = new Set();
    const contracts = reports.flatMap((r) => (r.oppIds || []).map((oid) => ({ oid, sentAt: r.at })))
      .filter(({ oid }) => !seen.has(oid) && seen.add(oid))
      .map(({ oid, sentAt }) => { const o = byId.get(oid); return o && { id: oid, title: o.title, agency: o.agency, deadline: o.deadline, sentAt }; })
      .filter((o) => o && (!o.deadline || new Date(o.deadline).getTime() > now - 86400e3))
      .sort((a, b) => String(a.deadline || '9').localeCompare(String(b.deadline || '9')));
    const items = (await store.get('leads:public'))?.items || [];
    const mine = leadsFor(c.profile, items).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const s = site(req);
    return json({
      email, business: c.profile?.business_name || '', name: c.profile?.contact_name || '',
      plan: PLANS[c.plan]?.label || null, status: c.status, paid: paid(c),
      industry: INDUSTRY_LABELS[c.profile?.industry] || '',
      reports: reports.slice(0, 30).map((r) => ({ at: r.at, subject: r.subject, count: r.count, url: r.share ? `${s}/r/${r.share}` : null })),
      contracts,
      leads: paid(c) ? mine.slice(0, 100).map((l) => ({ ...l, strength: leadStrength(l), reach: reachFor(l) })) : [],
      leadCount: mine.length,
      wins: (await getAll(`win:${email}:`)).sort((a, b) => b.at.localeCompare(a.at)),
      portal: process.env.STRIPE_PORTAL_LINK || '',
      refLink: `${s}/?ref=${refCode(email)}`,
      subs: paid(c) ? subLeadsFor(c.profile, await recentAwards()).slice(0, 10).map((a) => ({ winner: a.winner, amount: a.amount, at: a.at, title: a.opp.title, agency: a.opp.agency, city: a.opp.city, state: a.opp.state })) : [],
    });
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
