// Private API behind the admin console. Every route except login needs the
// signed session cookie; every change also needs the x-rkc header, which a
// form on another website cannot send.
import { db, getAll, json, isAdmin, sessionCookie, clearCookie, safeEqual, normEmail, validEmail, upsertCustomer, dueInfo, id, PROFILE_FIELDS, PLANS } from '../lib/core.mjs';
import { rank } from '../lib/match.mjs';
import { allOpps, refreshFederal, manualOpp } from '../lib/opps.mjs';
import { buildReport } from '../lib/report.mjs';

const fails = new Map(); // simple in-memory brake on password guessing

async function body(req) { try { return await req.json(); } catch { return {}; } }

export default async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\/admin\/?/, '');
  const m = req.method;
  if (m !== 'GET' && req.headers.get('x-rkc') !== '1') return json({ error: 'Missing header' }, 403);

  if (route === 'login' && m === 'POST') {
    if (!process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET) return json({ error: 'The admin password is not set up yet. Add ADMIN_PASSWORD and SESSION_SECRET in Netlify.' }, 503);
    const ip = req.headers.get('x-nf-client-connection-ip') || 'local';
    const f = fails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) return json({ error: 'Too many tries. Wait a few minutes.' }, 429);
    const { password } = await body(req);
    if (!safeEqual(password || '', process.env.ADMIN_PASSWORD)) {
      f.n++; if (f.n >= 5) { f.until = Date.now() + 10 * 60e3; f.n = 0; } fails.set(ip, f);
      await new Promise((r) => setTimeout(r, 600));
      return json({ error: 'That password is not right.' }, 401);
    }
    fails.delete(ip);
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(req) });
  }
  if (route === 'logout') return json({ ok: true }, 200, { 'set-cookie': clearCookie });
  if (!isAdmin(req)) return json({ error: 'Signed out' }, 401);

  const store = db();
  try {
    /* ---- overview ---- */
    if (route === 'me') {
      const fed = (await store.get('opps:federal')) || {};
      return json({
        ok: true,
        setup: {
          sam: !!process.env.SAM_API_KEY, stripeWebhook: !!process.env.STRIPE_WEBHOOK_SECRET,
          stripeLinks: ['STRIPE_LINK_STARTER', 'STRIPE_LINK_PROFESSIONAL', 'STRIPE_LINK_ENTERPRISE'].every((k) => process.env[k]),
          portal: !!process.env.STRIPE_PORTAL_LINK, states: process.env.SAM_STATES || 'MO,KS',
        },
        federal: { count: fed.items?.length || 0, fetchedAt: fed.fetchedAt || null, requests: fed.requests || {} },
        daily: await store.get('log:sam-daily'),
      });
    }

    /* ---- inbox ---- */
    if (route === 'inbox' && m === 'GET') {
      const rows = (await getAll('sub:')).sort((a, b) => b.created.localeCompare(a.created));
      return json({ rows });
    }
    if (route === 'inbox' && m === 'POST') {
      const { id: sid, status } = await body(req);
      const row = await store.get(`sub:${sid}`);
      if (!row || !['new', 'done'].includes(status)) return json({ error: 'Not found' }, 404);
      await store.set(`sub:${sid}`, { ...row, status });
      return json({ ok: true });
    }

    /* ---- customers ---- */
    if (route === 'customers' && m === 'GET') {
      const rows = (await getAll('cust:')).map((c) => ({ ...c, due: dueInfo(c) })).sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
      return json({ rows, plans: PLANS });
    }
    if (route === 'customer' && m === 'GET') {
      const c = await store.get(`cust:${normEmail(url.searchParams.get('email'))}`);
      if (!c) return json({ error: 'Not found' }, 404);
      const reports = (await getAll(`report:${c.email}:`)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20).map(({ html, ...r }) => r);
      return json({ customer: { ...c, due: dueInfo(c) }, reports });
    }
    if (route === 'customer' && m === 'POST') {
      const b = await body(req);
      const email = normEmail(b.email);
      if (!validEmail(email)) return json({ error: 'Enter a valid email address.' }, 400);
      const profile = {};
      for (const k of PROFILE_FIELDS) if (b.profile && k in b.profile) profile[k] = k === 'certifications' ? [].concat(b.profile[k] || []).map(String).slice(0, 20) : String(b.profile[k] ?? '').slice(0, 4000);
      const patch = { profile, event: b.isNew ? 'Added by hand' : 'Profile edited' };
      if ('plan' in b) patch.plan = b.plan in PLANS ? b.plan : null;
      if ('status' in b) patch.status = ['lead', 'active', 'past_due', 'canceled', 'paused', 'profile-only'].includes(b.status) ? b.status : 'lead';
      if ('adminNotes' in b) patch.adminNotes = String(b.adminNotes || '').slice(0, 4000);
      return json({ customer: await upsertCustomer(email, patch) });
    }
    if (route === 'customer' && m === 'DELETE') {
      const email = normEmail(url.searchParams.get('email'));
      await store.del(`cust:${email}`);
      for (const k of await store.keys(`report:${email}:`)) await store.del(k);
      return json({ ok: true });
    }

    /* ---- opportunities ---- */
    if (route === 'opps' && m === 'GET') {
      const fed = (await store.get('opps:federal')) || { items: [] };
      const manual = (await getAll('opp:')).sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9'));
      return json({ manual, federal: fed.items.sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9')), fetchedAt: fed.fetchedAt });
    }
    if (route === 'opps' && m === 'POST') {
      const b = await body(req);
      if (!b.title || !b.agency) return json({ error: 'Title and agency are required.' }, 400);
      const key = b.id && String(b.id).startsWith('man-') ? b.id.slice(4) : id();
      const o = manualOpp(b, key);
      await store.set(`opp:${key}`, o);
      return json({ opp: o });
    }
    if (route === 'opps' && m === 'DELETE') {
      const oid = String(url.searchParams.get('id') || '');
      if (!oid.startsWith('man-')) return json({ error: 'Only hand-entered listings can be deleted.' }, 400);
      await store.del(`opp:${oid.slice(4)}`);
      return json({ ok: true });
    }
    if (route === 'refresh' && m === 'POST') {
      const b = await body(req);
      return json(await refreshFederal({ days: Math.min(Math.max(Number(b.days) || 0, 0), 90) || undefined }));
    }

    /* ---- matching and reports ---- */
    if (route === 'match' && m === 'GET') {
      const c = await store.get(`cust:${normEmail(url.searchParams.get('email'))}`);
      if (!c) return json({ error: 'Not found' }, 404);
      const sent = new Set((await getAll(`report:${c.email}:`)).flatMap((r) => r.oppIds || []));
      const rows = rank(c.profile, await allOpps()).slice(0, 60).map((r) => ({ ...r, sentBefore: sent.has(r.opp.id) }));
      return json({ rows });
    }
    if (route === 'report' && m === 'POST') {
      const b = await body(req);
      const c = await store.get(`cust:${normEmail(b.email)}`);
      if (!c) return json({ error: 'Not found' }, 404);
      const ids = new Set([].concat(b.ids || []).map(String));
      const picked = rank(c.profile, await allOpps(), Date.now() - 2 * 86400e3).filter((r) => ids.has(r.opp.id));
      const order = [].concat(b.ids || []).map(String);
      picked.sort((a, z) => order.indexOf(a.opp.id) - order.indexOf(z.opp.id));
      const rep = buildReport(c, picked, b.intro, new Date(), process.env.SITE_URL || new URL(req.url).origin);
      if (b.save) {
        const at = new Date().toISOString();
        await store.set(`report:${c.email}:${at}`, { at, oppIds: [...ids], count: picked.length, subject: rep.subject, html: rep.html });
        await upsertCustomer(c.email, { lastReportAt: at, event: `Report sent with ${picked.length} match${picked.length === 1 ? '' : 'es'}` });
      }
      return json(rep);
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
};
export const config = { path: '/api/admin/*' };
