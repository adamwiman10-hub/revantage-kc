// Private API behind the admin console. Every route except login needs the
// signed session cookie; every change also needs the x-rkc header, which a
// form on another website cannot send.
import { db, getAll, json, isAdmin, sessionCookie, clearCookie, safeEqual, normEmail, validEmail, upsertCustomer, dueInfo, id, PROFILE_FIELDS, PLANS, refCode } from '../lib/core.mjs';
import { demoData, demoPage } from '../lib/demo.mjs';
import { rank, rankLeads, INDUSTRY_LABELS } from '../lib/match.mjs';
import { allOpps, refreshFederal, manualOpp } from '../lib/opps.mjs';
import { refreshLocal } from '../lib/local.mjs';
import { refreshLeads } from '../lib/leads.mjs';
import { parseBidText } from '../lib/parsebid.mjs';
import { buildReport } from '../lib/report.mjs';
import { canSendGmail, sendGmail, gmailUser, saveGmailDraft } from '../lib/mailer.mjs';
import { openJobs, buildWeekly, unsubUrl, buildQuoteLead } from '../lib/emails.mjs';
import { runLeadAlerts, pendingFor, sendLeadAlert } from '../lib/alerts.mjs';
import { checkAlertMail, alertQueue, alertLabel } from '../lib/alertmail.mjs';
import { tradeOf } from './jobs.mjs';
import { runFollowUps, autoFollowOn } from '../lib/followups.mjs';
import { fetchProspects, withStatus, markProspect, PROSPECT_TYPES } from '../lib/prospects.mjs';
import { twilioOn, ringSeconds } from '../lib/twilio.mjs';
import { lookupOwner, saveOwner, parseAddress, addrKey, skipCost } from '../lib/skiptrace.mjs';
import { stripeOn, priceFor, PLAN_KEYS } from '../lib/stripe.mjs';
import { summary, lowLeadFlags, loadLeadData } from '../lib/metrics.mjs';
import { getClient, saveClient, deleteClient, leadPageInfo, statsFor, leadsFor as clientLeads, captureLead, resendFailed, planHasPage } from '../lib/clients.mjs';
import { hasContact, contractHasContact } from '../lib/enrich.mjs';
import { publishableLeads, providers, getCfg, setEnabled, loadStats, costOf, budget, loadContacts, attachContacts, leadPublishable, contractPublishable, researchable, companyKey, normPhone as bizPhone, validBizEmail, googleFind, scrapeWebsite, placeMask, placePhone } from '../lib/enrich.mjs';
import { createPartner, photoUrl } from '../lib/intake.mjs';
import { companiesToCheck, TASKS as ENRICH_TASKS } from '../lib/enrichjob.mjs';
import { applySettings, settingsView, saveSettings } from '../lib/settings.mjs';
import { companyOf } from '../lib/reach.mjs';
import { contactAnalytics } from '../lib/contactstats.mjs';
import { oscUsage, oscGate, oscKey, oscLimit, oscFree, oscPaidOk, oscTermsOk } from '../lib/outscraper.mjs';
import { researchScope } from '../lib/research.mjs';
import { recordSent, backfill, toCheck, saveAward, recentAwards, subLeadsFor, introToWinner, lookupSamAward } from '../lib/awards.mjs';

// Monday (Kansas City time) of the current week, so a weekly send can be
// finished over several clicks without anyone getting it twice.
const weekKey = (d = new Date()) => { const c = new Date(d.toLocaleString('en-US', { timeZone: 'America/Chicago' })); c.setDate(c.getDate() - ((c.getDay() + 6) % 7)); return c.toISOString().slice(0, 10); };

const token = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_');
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
  await applySettings();
  try {

    /* ---- SETTINGS (saved in Blobs: no deploy needed) ---- */
    if (route === 'settings' && m === 'GET') return json({ settings: await settingsView() });
    if (route === 'settings' && m === 'POST') {
      try { return json({ ok: true, settings: await saveSettings(await body(req)) }); } catch (e) { return json({ error: e.message }, 400); }
    }

    /* ---- CONTACT ENRICHMENT ---- */
    if (route === 'enrichment' && m === 'GET') {
      const [pub, contacts, stats, cfg, job, skips, opps] = await Promise.all([store.get('leads:public'), loadContacts(), loadStats(), getCfg(), store.get('enrich:job'), getAll('researchskip:'), allOpps().catch(() => [])]);
      const items = attachContacts(pub?.items || [], contacts);
      const skip = new Set(skips.map((x) => x.id));
      const withC = items.filter((l) => l.contact?.phone || l.contact?.email);
      const ph = withC.filter((l) => bizPhone(l.contact.phone)).length, em = withC.filter((l) => validBizEmail(l.contact.email)).length;
      const both = withC.filter((l) => bizPhone(l.contact.phone) && validBizEmail(l.contact.email)).length;
      const publishable = items.filter(hasContact);
      const queueLeads = items.filter((l) => researchable(l) && !skip.has(l.id));
      const openOpps = opps.filter((o) => !o.deadline || new Date(o.deadline) > new Date());
      const queueOpps = openOpps.filter((o) => !contractHasContact(o) && !skip.has(`opp:${o.id}`));
      const cost = costOf(stats);
      const failed = Object.values(stats).reduce((n, s) => n + (s.fail || 0), 0);
      // Hunter tells us how many searches are left
      let hunterLeft = null;
      if (process.env.HUNTER_API_KEY) {
        try { const r = await fetch(`https://api.hunter.io/v2/account?api_key=${encodeURIComponent(process.env.HUNTER_API_KEY)}`, { signal: AbortSignal.timeout(6000) }); const b = await r.json(); const s = b.data?.requests?.searches; if (s) hunterLeft = s.available - s.used; } catch {}
      }
      const companies = [...contacts.byKey.values()];
      const osc = await oscUsage();
      const oscState = { ...osc, limit: oscLimit(), free: oscFree(), keySet: !!oscKey(), termsOk: oscTermsOk(), paidOk: oscPaidOk(), gate: oscGate(osc) };
      const analytics = contactAnalytics(items, { research: contacts.byResearch, spend: cost.total + (osc.spent || 0), osc: oscState });
      return json({
        analytics,
        totals: { leads: items.length, withPhone: ph, withEmail: em, withBoth: both, missing: queueLeads.length, publishable: publishable.length,
          success: publishable.length + queueLeads.length ? Math.round((100 * publishable.length) / (publishable.length + queueLeads.length)) : 0,
          failed, cost: cost.total, budget: budget(), awaiting: queueLeads.length + queueOpps.length, contracts: openOpps.length, contractsReady: openOpps.length - queueOpps.length,
          companies: companies.length, companiesFound: companies.filter((c) => c.status === 'found').length },
        providers: providers().map((p) => ({ id: p.id, name: p.name, configured: p.configured, enabled: !cfg.off?.[p.id], needs: p.needs || '', terms: p.terms, signup: p.signup || '',
          cost: p.cost, free: p.free === Infinity ? null : p.free, stats: stats[p.id] || { calls: 0, ok: 0, miss: 0, fail: 0 }, spent: Math.round((cost.by[p.id] || 0) * 100) / 100,
          left: p.id === 'hunter' ? hunterLeft : p.id === 'google' ? Math.max(0, 1000 - (stats.google?.calls || 0)) : null })),
        job, tasks: ENRICH_TASKS,
        queue: [
          ...queueLeads.slice(0, 150).map((l) => ({ kind: 'lead', id: l.id, title: l.title, address: l.address, source: l.source, url: l.caseUrl || l.url, date: l.date,
            company: companyOf(l)?.name || '', key: companyOf(l) ? companyKey(companyOf(l).name) : '', tried: companyOf(l) ? contacts.byKey.get(companyKey(companyOf(l).name))?.sourcesTried || [] : [],
            planner: l.planner || null })),
          ...queueOpps.slice(0, 50).map((o) => ({ kind: 'contract', id: o.id, title: o.title, agency: o.agency, url: o.url, date: o.deadline, contact: o.contact || null })),
        ],
        companies: companies.sort((a, b) => String(b.lastTry || '').localeCompare(String(a.lastTry || ''))).slice(0, 200),
      });
    }
    if (route === 'enrichment/test' && m === 'POST') {
      const { id: pid, real } = await body(req);
      const p = providers().find((x) => x.id === pid);
      if (!p) return json({ error: 'Unknown provider' }, 400);
      try {
        if (pid === 'docs') return json({ ok: true, message: 'Reads phones and emails written on permit and planning records. Nothing to connect.' });
        if (pid === 'website') { const s = await scrapeWebsite(`${new URL(req.url).origin}/contact.html`); return json({ ok: !!s, message: s ? `Read a test page and found ${s.phones.length} phone(s) and ${s.emails.length} email(s).` : 'Could not open the test page.' }); }
        if (pid === 'outscraper') {
          if (!process.env.OUTSCRAPER_API_KEY) return json({ ok: false, message: 'Not connected. Add OUTSCRAPER_API_KEY in Netlify (Site configuration, Environment variables), then deploy.' });
          // Reads the request history, which Outscraper does not charge for, to check the key.
          const r = await fetch('https://api.app.outscraper.com/requests?type=finished&pageSize=1', { headers: { 'X-API-KEY': process.env.OUTSCRAPER_API_KEY }, signal: AbortSignal.timeout(8000) });
          const g = oscGate(await oscUsage());
          return json({ ok: r.ok, message: r.ok ? `Key works. ${g.ok ? 'Lookups are on.' : `Lookups are paused: ${g.why}.`}` : `Outscraper answered ${r.status}${r.status === 401 ? ' (the key is wrong)' : ''}.` });
        }
        if (!p.configured) return json({ ok: false, message: `Not connected. Needs ${p.needs}.` });
        if (pid === 'skiptrace') {
          if (!real) return json({ ok: true, message: `Key is set. Click Test on this row to run one real lookup (about $${skipCost().toFixed(2)}).` });
          const sample = ((await store.get('leads:public'))?.items || []).find((l) => !companyOf(l) && parseAddress(l.address));
          if (!sample) return json({ ok: false, message: 'No street-address lead to test with yet.' });
          const r = await lookupOwner(sample.address);
          await saveOwner(sample.address, { ...r, at: new Date().toISOString() });
          const ph = r.people.reduce((k, p) => k + p.phones.length, 0);
          return json({ ok: true, message: r.found ? `Working. ${sample.address}: ${r.people[0].name || 'owner found'}, ${ph} phone number${ph === 1 ? '' : 's'}.` : `Connected, but no owner was found for ${sample.address}.` });
        }
        if (pid === 'google') { const f = await googleFind('Clayton Properties Group', 'Kansas City'); return json({ ok: true, message: f ? `Working. Found ${f.listed}${f.phone ? `, ${f.phone}` : ''}.` : 'Working, but the test business was not found.' }); }
        if (pid === 'hunter') { const r = await fetch(`https://api.hunter.io/v2/account?api_key=${encodeURIComponent(process.env.HUNTER_API_KEY)}`, { signal: AbortSignal.timeout(8000) }); const b = await r.json(); return json({ ok: r.ok, message: r.ok ? `Working. Searches used ${b.data?.requests?.searches?.used ?? '?'} of ${b.data?.requests?.searches?.available ?? '?'}.` : (b.errors?.[0]?.details || `Hunter answered ${r.status}`) }); }
        const r = await fetch(process.env[`CONTACT_API_${p.custom}_URL`].replace('{name}', 'Clayton%20Properties%20Group').replace('{city}', 'Kansas%20City').replace('{domain}', ''), { headers: process.env[`CONTACT_API_${p.custom}_KEY`] ? { authorization: `Bearer ${process.env[`CONTACT_API_${p.custom}_KEY`]}` } : {}, signal: AbortSignal.timeout(8000) });
        return json({ ok: r.ok, message: r.ok ? 'Working.' : `It answered ${r.status}.` });
      } catch (e) { return json({ ok: false, message: String(e.message || e) }); }
    }
    if (route === 'enrichment/enable' && m === 'POST') {
      const b = await body(req);
      if (!providers().some((p) => p.id === b.id)) return json({ error: 'Unknown provider' }, 400);
      return json({ ok: true, cfg: await setEnabled(b.id, !!b.on) });
    }
    // The admin found a contact by hand: for a company (used on all its leads), one lead, or a contract.
    if (route === 'enrichment/contact' && m === 'POST') {
      const b = await body(req);
      const phone = String(b.phone || '').trim() ? bizPhone(b.phone)?.pretty : '';
      if (String(b.phone || '').trim() && !phone) return json({ error: 'That phone number does not look right. Use 10 digits.' }, 400);
      const email = String(b.email || '').trim().toLowerCase();
      if (email && !validBizEmail(email)) return json({ error: 'That email does not look right.' }, 400);
      const website = /^https?:\/\/\S+$/i.test(String(b.website || '').trim()) ? String(b.website).trim() : '';
      const clean = (v, n = 120) => String(v || '').trim().slice(0, n);
      const at = new Date().toISOString();
      if (b.kind === 'contract') {
        const o = (await allOpps()).find((x) => x.id === b.id);
        if (!o) return json({ error: 'Contract not found' }, 404);
        await store.set(`oppcontact:${b.id}`, { id: b.id, name: clean(b.name), phone, email, at });
        return json({ ok: true });
      }
      if (!phone && !email) return json({ error: 'Add a phone number or an email.' }, 400);
      if (b.key) {
        const k = `contact:${companyKey(b.key.replace(/-/g, ' '))}`;
        const cur = (await store.get(k)) || { key: companyKey(b.key.replace(/-/g, ' ')), name: clean(b.company) || b.key, created: at };
        Object.assign(cur, { phone, email, website: website || cur.website || '', person: clean(b.name), title: clean(b.title), phoneSrc: phone ? 'admin' : '', emailSrc: email ? 'admin' : '', verified: 'Checked by Revantage KC', verifiedAt: at, adminAt: at, status: 'found' });
        await store.set(k, cur);
        return json({ ok: true });
      }
      if (!/^[\w.:-]{1,120}$/.test(String(b.id || ''))) return json({ error: 'Missing lead' }, 400);
      await store.set(`leadcontact:${b.id}`, { leadId: b.id, company: clean(b.company), name: clean(b.name), title: clean(b.title), phone, email, website, at });
      return json({ ok: true });
    }
    /* ---- lead partners (inbound API keys) ---- */
    if (route === 'partners' && m === 'GET') {
      const rows = (await getAll('partner:')).map(({ keyHash, ...p }) => p).sort((a, z) => z.created.localeCompare(a.created));
      const site = (process.env.SITE_URL || url.origin).replace(/\/$/, '');
      return json({ rows, endpoint: `${site}/api/partner/leads`, ingest: `${site}/api/leads/ingest` });
    }
    if (route === 'partners' && m === 'POST') {
      const b = await body(req);
      if (b.id) { const p = await store.get(`partner:${b.id}`); if (!p) return json({ error: 'Not found' }, 404); p.active = !!b.active; await store.set(`partner:${b.id}`, p); return json({ ok: true }); }
      if (!String(b.name || '').trim()) return json({ error: 'Give the partner a name.' }, 400);
      const { partner, key } = await createPartner(b.name);
      return json({ ok: true, id: partner.id, key }); // shown once, never stored in plain text
    }
    // A homeowner asked not to be contacted: by street address, phone number, or both.
    if (route === 'enrichment/owner-remove' && m === 'POST') {
      const b = await body(req);
      const digits = (v) => String(v || '').replace(/\D/g, '').slice(-10);
      const ph = digits(b.phone), k = addrKey(String(b.address || ''));
      if (!k && ph.length !== 10) return json({ error: 'Enter a full street address (street, city, state) or a 10-digit phone number.' }, 400);
      let removed = 0;
      const at = new Date().toISOString();
      if (k) { const cur = await store.get(`owner:${k}`); await store.set(`owner:${k}`, { ...(cur || { key: k, address: b.address }), people: [], found: false, removed: true, removedAt: at }); removed++; }
      if (ph.length === 10) {
        for (const o of await getAll('owner:')) {
          if (!(o.people || []).some((p) => p.phones.some((x) => digits(x.number) === ph))) continue;
          await store.set(`owner:${o.key}`, { ...o, people: [], found: false, removed: true, removedAt: at }); removed++;
        }
        await store.set(`ownerblock:${ph}`, { at });
      }
      return json({ ok: true, removed });
    }
    // Review possible matches: approve shows a low-confidence business to customers, reject hides it for good.
    if (route === 'research/review' && m === 'POST') {
      const b = await body(req);
      const r = await store.get(`research:${String(b.leadId || '').slice(0, 120)}`);
      const k = r?.links?.[Number(b.i)];
      if (!k) return json({ error: 'That match was not found. Reload the page.' }, 404);
      if (!['approved', 'rejected'].includes(b.decision)) return json({ error: 'Choose approve or reject.' }, 400);
      k.review = b.decision; k.reviewedAt = new Date().toISOString();
      if (b.decision === 'approved') k.confidence = 'medium';
      const shownNow = r.links.some((x) => x.review !== 'rejected' && (x.confidence !== 'low' || x.review === 'approved'));
      r.status = shownNow ? 'found' : r.links.some((x) => x.review === 'pending') ? 'review' : 'none';
      await store.set(`research:${r.leadId}`, r);
      return json({ ok: true, status: r.status });
    }
    // Research one lead now (from the admin lead list).
    if (route === 'research/lead' && m === 'POST') {
      const b = await body(req);
      const l = ((await store.get('leads:public'))?.items || []).find((x) => x.id === b.id);
      if (!l) return json({ error: 'Lead not found' }, 404);
      const scope = researchScope(l);
      if (scope.skip) return json({ ok: false, message: scope.skip });
      const { researchLead } = await import('../lib/research.mjs');
      const r = await researchLead(l, { prev: await store.get(`research:${l.id}`) });
      return json({ ok: true, record: r });
    }
    // Backup: every customer, contact and research record as one JSON file (nothing is changed).
    if (route === 'backup' && m === 'GET') {
      const prefixes = ['cust:', 'contact:', 'leadcontact:', 'addrbiz:', 'owner:', 'assigned:', 'leadstate:', 'quotelead:', 'client:', 'win:', 'research:', 'oppcontact:', 'researchskip:', 'outscraper:', 'award:', 'leadcontacts:', 'leadresearch:'];
      const out = { at: new Date().toISOString(), note: 'Revantage KC backup. Keep this file private: it holds customer details.', data: {} };
      for (const p of prefixes) out.data[p] = await getAll(p).catch(() => []);
      for (const k of ['settings:main', 'enrich:cfg', 'leads:public', 'planning:op', 'cimport:resources']) out.data[k] = await store.get(k).catch(() => null);
      return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="revantage-backup-${out.at.slice(0, 10)}.json"`, 'cache-control': 'no-store' } });
    }
    if (route === 'enrichment/skip' && m === 'POST') {
      const b = await body(req);
      const k = `${b.kind === 'contract' ? 'opp:' : ''}${String(b.id || '').slice(0, 120)}`;
      await store.set(`researchskip:${k}`, { id: k, at: new Date().toISOString() });
      return json({ ok: true });
    }

    /* ---- is the Google phone key working? (shows Google's answer, never the key) ---- */
    /* ---- Bulk Pull KC Leads: Google Places Text Search (bulkpull.mjs) ---- */
    if (route === 'bulk' && m === 'GET') {
      const B = await import('../lib/bulkpull.mjs');
      const cat = url.searchParams.get('cat'), area = B.areaFor(url.searchParams.get('area'));
      const combos = cat && B.CATEGORIES[cat] && area
        ? await Promise.all(B.CATEGORIES[cat].queries.map(async (q, v) => ({ v, query: `${q} in ${area.q}`, ...((await store.get(`gpull:combo:${cat}|${area.id}|${v}`)) || {}) })))
        : [];
      const [usage, pulled, last] = await Promise.all([B.googleUsage(), store.keys('gplace:'), store.get('log:gplaces-daily')]);
      return json({
        keySet: !!process.env.GOOGLE_PLACES_API_KEY, usage, pulled: pulled.length, combos, rotateDays: B.ROTATE_DAYS, perClick: B.PER_CLICK, keepHours: Number(process.env.GOOGLE_KEEP_HOURS) || 24,
        daily: { target: B.dailyTarget(), requests: B.dailyRequests(), last },
        categories: Object.entries(B.CATEGORIES).map(([id, c]) => ({ id, label: c.label, queries: c.queries })),
        areas: B.AREAS.map(({ id, label }) => ({ id, label })),
      });
    }
    if (route === 'bulk/pull' && m === 'POST') {
      const B = await import('../lib/bulkpull.mjs');
      const b = await body(req);
      try {
        return json(await B.pullPage({ cat: String(b.cat || ''), area: String(b.area || ''), v: Math.max(0, Math.min(5, Number(b.v) || 0)), pageToken: String(b.pageToken || '').slice(0, 2000), force: !!b.force }));
      } catch (e) { return json({ error: String(e.message || e) }, 400); }
    }
    /* ---- Apify: any search, imported as leads (apify.mjs) ---- */
    if (route === 'apify' && m === 'GET') {
      const A = await import('../lib/apify.mjs'); const B = await import('../lib/bulkpull.mjs');
      // Runs that finished while nobody was watching are imported now (a few at a time).
      const pending = (await A.recentRuns(20)).filter((r) => !r.imported).slice(0, 3);
      for (const r of pending) await A.checkRun(r.id).catch(() => null);
      const runs = (await A.recentRuns(10)).map(({ businesses, ...r }) => r);
      return json({ keySet: !!A.apifyKey(), usage: await A.apifyUsage(), runs, maxPerRun: A.MAX_PER_RUN,
        leadTypes: Object.entries(B.LEAD_TYPES).map(([id, c]) => ({ id, label: c.label })), areas: B.AREAS.map(({ id, label }) => ({ id, label })) });
    }
    if (route === 'apify/start' && m === 'POST') {
      const A = await import('../lib/apify.mjs');
      const b = await body(req);
      try { return json({ run: await A.startRun({ query: b.query, area: String(b.area || ''), max: b.max, cat: String(b.cat || 'other') }), usage: await A.apifyUsage() }); }
      catch (e) { return json({ error: String(e.message || e) }, 400); }
    }
    if (route === 'apify/run' && m === 'GET') {
      const A = await import('../lib/apify.mjs');
      try { return json({ run: await A.checkRun(url.searchParams.get('id')), usage: await A.apifyUsage() }); }
      catch (e) { return json({ error: String(e.message || e) }, 400); }
    }
    /* ---- Import researched contacts (contactimport.mjs). The file is kept privately in Blobs, never in the repo. ---- */
    if (route === 'cimport' || route.startsWith('cimport/')) {
      const C = await import('../lib/contactimport.mjs');
      try {
        if (route === 'cimport' && m === 'GET') return json({ imports: await C.imports(), held: (await C.held()).length, resources: await C.resources(), perCall: C.CHECK_PER_CALL });
        if (route === 'cimport/table' && m === 'POST') { const b = await body(req); return json(await C.uploadTable(String(b.table || '').slice(0, 2e6))); }
        if (route === 'cimport/upload' && m === 'POST') { const b = await body(req); return json({ import: await C.upload(typeof b.file === 'string' ? b.file : JSON.stringify(b.file ?? '')) }); }
        if (route === 'cimport/report' && m === 'GET') return json(await C.importReport(url.searchParams.get('batch')));
        if (route === 'cimport/check' && m === 'POST') { const b = await body(req); return json({ results: await C.runChecks(String(b.batch || ''), Array.isArray(b.ids) ? b.ids : []) }); }
        if (route === 'cimport/dryrun' && m === 'POST') { const b = await body(req); return json({ report: await C.dryRun(String(b.batch || '')) }); }
        if (route === 'cimport/apply' && m === 'POST') { const b = await body(req); return json({ applied: await C.apply(String(b.batch || '')) }); }
        if (route === 'cimport/rollback' && m === 'POST') { const b = await body(req); return json(await C.rollback(String(b.batch || ''))); }
        if (route === 'cimport/held' && m === 'GET') return json({ held: await C.held() });
        if (route === 'cimport/review' && m === 'POST') { const b = await body(req); return json(await C.review({ key: String(b.key || ''), channel: String(b.channel || ''), decision: String(b.decision || '') })); }
        if (route === 'cimport/lead' && m === 'GET') return json(await C.leadView(String(url.searchParams.get('id') || '').slice(0, 120)));
        if (route === 'cimport/request' && m === 'GET') {
          const r = await C.researchRequest();
          return new Response(JSON.stringify(r, null, 2), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="${r.batch}.json"`, 'cache-control': 'no-store' } });
        }
      } catch (e) { return json({ error: String(e.message || e) }, 400); }
    }
    if (route === 'places-test') {
      const key = process.env.GOOGLE_PLACES_API_KEY;
      if (!key) return json({ ok: false, problem: 'GOOGLE_PLACES_API_KEY is not set for Functions. Add it in Netlify, then redeploy.' });
      const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'x-goog-fieldmask': placeMask() }, // the same fields the daily lookups ask for, phone and website included
        body: JSON.stringify({ textQuery: 'Clayton Properties Group Kansas City', pageSize: 3, regionCode: 'US' }),
        signal: AbortSignal.timeout(10000),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) return json({ ok: false, googleStatus: r.status, googleSays: body.error?.message || body.error?.status || 'no message' });
      return json({ ok: true, found: (body.places || []).map((p) => `${p.displayName?.text}: ${placePhone(p) || 'no phone'}${p.websiteUri ? ` · ${p.websiteUri}` : ''}`) });
    }

    /* ---- overview ---- */
    if (route === 'me') {
      const fed = (await store.get('opps:federal')) || {};
      return json({
        ok: true,
        setup: {
          sam: !!process.env.SAM_API_KEY, stripeWebhook: !!process.env.STRIPE_WEBHOOK_SECRET,
          checkout: stripeOn() && PLAN_KEYS.every((k) => priceFor(k)), stripeKey: stripeOn(),
          stripeLinks: ['STRIPE_LINK_STARTER', 'STRIPE_LINK_PROFESSIONAL', 'STRIPE_LINK_ENTERPRISE'].every((k) => process.env[k]),
          portal: !!process.env.STRIPE_PORTAL_LINK, phone: !!process.env.CONTACT_PHONE, alerts: !!process.env.RESEND_API_KEY || canSendGmail(), gmail: canSendGmail(), states: process.env.SAM_STATES || 'MO,KS',
        },
        federal: { count: fed.items?.length || 0, fetchedAt: fed.fetchedAt || null, requests: fed.requests || {} },
        local: await store.get('opps:local').then((l) => ({ count: l?.items?.length || 0, fetchedAt: l?.fetchedAt || null })),
        daily: await store.get('log:sam-daily'),
        site: (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, ''),
        sender: process.env.SENDER_NAME || 'Adam',
        offer: process.env.FOLLOWUP_OFFER || '',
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

    /* ---- LIVE DEMO (sales): sample data only, nothing saved. See lib/demo.mjs ---- */
    if (route === 'demo' && m === 'GET') {
      const site = (process.env.SITE_URL || url.origin).replace(/\/$/, '');
      const contact = { name: process.env.SENDER_NAME || 'Adam', phone: process.env.CONTACT_PHONE || '', email: process.env.CONTACT_EMAIL || 'revantagekc@gmail.com' };
      return json(demoData(Object.fromEntries(url.searchParams), { site, contact }));
    }
    if (route === 'demo-page' && m === 'GET') {
      const site = (process.env.SITE_URL || url.origin).replace(/\/$/, '');
      return new Response(demoPage(Object.fromEntries(url.searchParams), { site }), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' } });
    }

    /* ---- customers ---- */
    if (route === 'summary' && m === 'GET') return json(await summary());
    if (route === 'customers' && m === 'GET') {
      const clients = await getAll('client:');
      const bySlug = new Map(clients.map((cl) => [cl.slug, cl]));
      const custs = await getAll('cust:');
      const linked = new Set(custs.map((c) => c.clientSlug).filter(Boolean));
      const flags = lowLeadFlags(custs, await loadLeadData());
      const rows = [];
      for (const c of custs.sort((a, b) => (b.updated || '').localeCompare(a.updated || ''))) {
        const cl = c.clientSlug && bySlug.get(c.clientSlug);
        rows.push({ ...c, due: dueInfo(c), lowLead: flags.get(c.email) || null, leadPage: cl ? { slug: cl.slug, active: cl.active, hidden: cl.hidden, billingHold: cl.billingHold || null, planHidden: !planHasPage(c.plan), leads: (await statsFor(cl.slug)).leads } : null });
      }
      // Lead pages made before Customers and Clients were merged.
      const unlinked = clients.filter((cl) => !linked.has(cl.slug)).map((cl) => ({ slug: cl.slug, name: cl.name, niche: cl.niche, city: cl.city, active: cl.active, hidden: cl.hidden }));
      return json({ rows, plans: PLANS, unlinked });
    }
    if (route === 'customer' && m === 'GET') {
      const c = await store.get(`cust:${normEmail(url.searchParams.get('email'))}`);
      if (!c) return json({ error: 'Not found' }, 404);
      const reports = (await getAll(`report:${c.email}:`)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20).map(({ html, ...r }) => r);
      const site = (process.env.SITE_URL || url.origin).replace(/\/$/, '');
      const leadPage = c.clientSlug ? await leadPageInfo(await getClient(c.clientSlug), site) : null;
      return json({ customer: { ...c, due: dueInfo(c), refCode: refCode(c.email) }, reports, leadPage });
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
      // Their lead page is saved with the customer: made, updated or paused.
      const cur = await store.get(`cust:${email}`);
      if (b.isNew && cur) return json({ error: 'There is already a customer with that email. Open them from the list to edit.' }, 400);
      const lp = b.leadPage;
      if (lp && typeof lp === 'object') {
        const prof = { ...(cur?.profile || {}), ...profile };
        try {
          const had = cur?.clientSlug ? await getClient(cur.clientSlug) : null;
          if (lp.on) {
            const cl = await saveClient({
              slug: had ? had.slug : undefined, isNew: !had, autoSlug: true, customerEmail: email,
              name: prof.business_name || '', city: lp.city || prof.city || '', state: prof.state || '', phone: prof.phone || '',
              niche: lp.niche || INDUSTRY_LABELS[prof.industry] || '', email: lp.email || email, webhook: lp.webhook || '', trackingNumber: lp.trackingNumber ?? undefined, forwardTo: lp.forwardTo ?? undefined,
              services: String(prof.services || '').split(/[,;\n]+/).map((x) => x.trim()).filter((x) => x.length > 1).map((x) => x[0].toUpperCase() + x.slice(1)),
              badges: lp.badges ?? undefined, hidden: !!lp.hidden, active: true,
            });
            patch.clientSlug = cl.slug;
            if (!had) patch.event = `${patch.event}; lead page made at /c/${cl.slug}/`;
          } else if (had) {
            const cl = had;
            if (cl.active) { await saveClient({ ...cl, active: false }); patch.event = `${patch.event}; lead page paused`; }
          }
        } catch (e) { return json({ error: e.message.replace('Enter the business name', 'Enter the business name to make their lead page') }, 400); }
      }
      return json({ customer: await upsertCustomer(email, patch) });
    }
    if (route === 'customer' && m === 'DELETE') {
      const email = normEmail(url.searchParams.get('email'));
      const cur = await store.get(`cust:${email}`);
      if (cur?.clientSlug && await getClient(cur.clientSlug)) await deleteClient(cur.clientSlug);
      await store.del(`cust:${email}`);
      for (const k of await store.keys(`report:${email}:`)) await store.del(k);
      return json({ ok: true });
    }

    /* ---- opportunities ---- */
    if (route === 'opps' && m === 'GET') {
      const fed = (await store.get('opps:federal')) || { items: [] };
      const manual = (await getAll('opp:')).sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9'));
      const local = (await store.get('opps:local')) || { items: [], sources: {} };
      return json({ manual, federal: fed.items.sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9')), fetchedAt: fed.fetchedAt,
        local: local.items.sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9')), localAt: local.fetchedAt || null, localSources: local.sources || {} });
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
    if (route === 'parse-bid' && m === 'POST') {
      const b = await body(req);
      const text = String(b.text || '');
      if (text.trim().length < 20) return json({ error: 'Paste the whole bid email first.' }, 400);
      const fields = parseBidText(text);
      // Already in the system? Same bid number, or the same title.
      const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const dup = fields.title && (await allOpps()).find((o) => (fields.solNumber && norm(o.solNumber) === norm(fields.solNumber) && norm(o.agency).split(' ')[2] === norm(fields.agency).split(' ')[2]) || norm(o.title) === norm(fields.title));
      return json({ fields, duplicate: dup ? { id: dup.id, title: dup.title, agency: dup.agency, source: dup.source } : null });
    }
    if (route === 'refresh-local' && m === 'POST') return json(await refreshLocal());

    /* ---- bid alert emails read from Gmail ---- */
    if (route === 'alert-mail' && m === 'GET') return json({ label: alertLabel(), gmail: canSendGmail(), log: await store.get('log:alert-mail'), queue: (await alertQueue()).map(({ text, ...q }) => q) });
    if (route === 'alert-mail' && m === 'POST') {
      try { const r = await checkAlertMail(); await store.set('log:alert-mail', { ok: true, ...r }); return json(r); }
      catch (e) { await store.set('log:alert-mail', { at: new Date().toISOString(), ok: false, error: String(e.message || e).slice(0, 300) }); return json({ error: String(e.message || e) }, 400); }
    }
    if (route === 'alert-dismiss' && m === 'POST') {
      const b = await body(req);
      if (/^[a-z0-9]{1,20}$/.test(b.id || '')) await store.del(`alertq:${b.id}`);
      return json({ ok: true });
    }

    /* ---- private-work leads ---- */
    if (route === 'leads' && m === 'GET') {
      const [pub, subs, marks, custs] = await Promise.all([store.get('leads:public'), getAll('sub:'), getAll('leadmark:'), getAll('cust:')]);
      return json({
        public: pub || { items: [], sources: {}, fetchedAt: null },
        quotes: subs.filter((s) => s.kind === 'quote-request').sort((a, b) => b.created.localeCompare(a.created)).map((q) => ({ ...q, photoLinks: (q.photos || []).map((k) => photoUrl((process.env.SITE_URL || url.origin).replace(/\/$/, ''), k)) })),
        marks: Object.fromEntries(marks.map((x) => [x.id, x])),
        customers: custs.map((c) => ({ email: c.email, name: c.profile?.business_name || c.email, industry: c.profile?.industry || '', services: c.profile?.services || '', status: c.status || '' })),
      });
    }
    if (route === 'refresh-leads' && m === 'POST') return json(await refreshLeads());
    /* ---- upload leads from a spreadsheet (CSV): Inbound Quotes and Local Prospects (lib/ingest.mjs) ---- */
    if (route === 'leads-upload' && m === 'POST') {
      const b = await body(req);
      const { parseCsv, ingestLeads, MAX_ROWS } = await import('../lib/ingest.mjs');
      const { rows } = parseCsv(String(b.csv || '').slice(0, 2e6));
      if (!rows.length) return json({ error: 'No rows found. The first line must be the column names (download the template).' }, 400);
      if (rows.length > MAX_ROWS) return json({ error: `That file has ${rows.length} rows. Upload up to ${MAX_ROWS} at a time.` }, 400);
      // About 10 seconds per request: quotes that don't fit come back "waiting" and the page sends again.
      return json(await ingestLeads(rows, { tag: b.tag || '', source: String(b.source || '').slice(0, 80), dry: b.dry !== false, quotesOnly: !!b.quotesOnly, budgetMs: 7000 }));
    }
    /* ---- match private leads to one customer ---- */
    if (route === 'lead-match' && m === 'GET') {
      const c = await store.get(`cust:${normEmail(url.searchParams.get('email'))}`);
      if (!c) return json({ error: 'Not found' }, 404);
      const sent = new Set(((await store.get(`leadsent:${c.email}`)) || { ids: [] }).ids);
      // Only leads with a phone or email can be sent to a customer.
      const items = await publishableLeads((await store.get('leads:public'))?.items);
      const rows = rankLeads(c.profile, items).filter((r) => r.score > 30).slice(0, 80).map((r) => ({ ...r, sentBefore: sent.has(r.lead.id) }));
      return json({ rows, customer: { email: c.email, name: c.profile?.business_name || c.email, industry: c.profile?.industry || '', city: c.profile?.city || '' }, canSend: canSendGmail() });
    }
    if (route === 'lead-send' && m === 'POST') {
      const b = await body(req);
      const c = await store.get(`cust:${normEmail(b.email)}`);
      if (!c) return json({ error: 'Not found' }, 404);
      if (!canSendGmail()) return json({ error: 'Email sending is not set up (GMAIL_APP_PASSWORD).' }, 400);
      const ids = new Set([].concat(b.ids || []).map(String).slice(0, 30));
      const leads = (await publishableLeads((await store.get('leads:public'))?.items)).filter((l) => ids.has(l.id));
      if (!leads.length) return json({ error: 'Pick at least one lead that has a phone or email.' }, 400);
      const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
      const r = await sendLeadAlert(c, leads, site);
      const name = c.profile?.business_name || c.email;
      for (const l of leads) await store.set(`leadmark:${l.id}`, { id: l.id, sentTo: name, note: 'Emailed from Find matches', at: r.at });
      // They show in the customer's dashboard lead list too.
      await (await import('../lib/assign.mjs')).assignByHand(c, attachContacts(leads, await loadContacts())).catch(() => {});
      return json({ ok: true, count: leads.length, ...r });
    }
    if (route === 'quote-send' && m === 'POST') {
      const b = await body(req);
      const c = await store.get(`cust:${normEmail(b.email)}`);
      const q = await store.get(`sub:${String(b.id || '').slice(0, 80)}`);
      if (!c || !q || q.kind !== 'quote-request') return json({ error: 'Not found' }, 404);
      if (!canSendGmail()) return json({ error: 'Email sending is not set up (GMAIL_APP_PASSWORD).' }, 400);
      const { TRADES } = await import('./submit.mjs');
      const mail = buildQuoteLead({ customer: c, quote: q, tradeLabel: TRADES[q.fields?.trade] || '' });
      await sendGmail({ to: c.email, subject: mail.subject, html: mail.html, text: mail.text, ...(validEmail(q.fields?.email || '') ? { replyTo: q.fields.email } : {}) });
      const name = c.profile?.business_name || c.email;
      const prev = await store.get(`leadmark:${q.id}`);
      const sentTo = [...new Set([...String(prev?.sentTo || '').split(', ').filter(Boolean), name])].join(', ');
      const mark = { id: q.id, sentTo, note: 'Emailed with contact details', at: new Date().toISOString() };
      await store.set(`leadmark:${q.id}`, mark);
      await upsertCustomer(c.email, { event: `Quote request sent: ${TRADES[q.fields?.trade] || 'job'} in ${q.fields?.address || ''}` });
      // It shows in the customer's dashboard lead list, and counts toward the 3-contractor limit.
      if (!(await store.get(`quotelead:${c.email}:${q.id}`))) await store.set(`quotelead:${c.email}:${q.id}`, { id: q.id, to: c.email, at: mark.at, fields: q.fields, trade: TRADES[q.fields?.trade] || '', status: 'new', email: { ok: true } });
      if (!(q.sentTo || []).some((x) => x.email === c.email)) await store.set(`sub:${q.id}`, { ...q, sentTo: [...(q.sentTo || []), { email: c.email, name, ok: true }] });
      return json({ ok: true, mark });
    }
    if (route === 'lead-mark' && m === 'POST') {
      const b = await body(req);
      const lid = String(b.id || '').slice(0, 80);
      if (!lid) return json({ error: 'Missing lead' }, 400);
      if (!b.sentTo && !b.note) { await store.del(`leadmark:${lid}`); return json({ ok: true }); }
      const mark = { id: lid, sentTo: String(b.sentTo || '').slice(0, 200), note: String(b.note || '').slice(0, 500), at: new Date().toISOString() };
      await store.set(`leadmark:${lid}`, mark);
      return json({ ok: true, mark });
    }
    /* ---- wins customers report from their dashboard ---- */
    if (route === 'wins' && m === 'GET') return json({ rows: (await getAll('win:')).sort((a, b) => b.at.localeCompare(a.at)) });

    /* ---- free weekly jobs email ---- */
    if (route === 'weekly' || route === 'weekly-send') {
      const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
      const subs = (await getAll('wsub:')).sort((a, b) => b.created.localeCompare(a.created));
      const jobs = openJobs(await allOpps());
      const weekAgo = Date.now() - 7 * 86400e3;
      const leadCount = ((await store.get('leads:public'))?.items || []).filter((l) => l.date && new Date(l.date).getTime() >= weekAgo).length;
      const address = process.env.MAILING_ADDRESS || '';
      const build = (email, trade) => buildWeekly({ jobs, leadCount, site, unsub: unsubUrl(site, 'weekly', email), address, trade, tradeOf });
      const wk = weekKey();
      const sentKeys = new Set((await store.keys(`wsent:${wk}:`)).map((k) => k.slice(`wsent:${wk}:`.length)));
      if (m === 'GET') {
        const p = build('you@example.com', url.searchParams.get('trade') || '');
        return json({ subs, week: wk, sentThisWeek: subs.filter((x) => sentKeys.has(x.email)).length, preview: { subject: p.subject, html: p.html }, address: !!address, gmail: canSendGmail(), log: await store.get('log:weekly') });
      }
      if (m === 'POST') {
        if (!canSendGmail()) return json({ error: 'Email sending is not set up yet. Add GMAIL_APP_PASSWORD in Netlify.' }, 400);
        const b = await body(req);
        if (b.test) { const p = build(gmailUser(), b.trade || ''); await sendGmail({ to: gmailUser(), subject: `[Test] ${p.subject}`, html: p.html, text: p.text }); return json({ ok: true, test: true }); }
        if (!jobs.length) return json({ error: 'There are no open jobs to send.' }, 400);
        // Gmail is slow per message, so send in batches of 20 per click.
        const todo = subs.filter((x) => !sentKeys.has(x.email)).slice(0, 20);
        const errors = [];
        let sent = 0;
        for (const x of todo) {
          try {
            const p = build(x.email, x.trade);
            await sendGmail({ to: x.email, subject: p.subject, html: p.html, text: p.text, unsubscribe: unsubUrl(site, 'weekly', x.email) });
            await store.set(`wsent:${wk}:${x.email}`, { at: new Date().toISOString() });
            sent++;
          } catch (e) { errors.push(`${x.email}: ${e.message}`); if (/app password|not set up/i.test(e.message)) break; }
        }
        const remaining = subs.length - sentKeys.size - sent;
        await store.set('log:weekly', { at: new Date().toISOString(), week: wk, sent: sentKeys.size + sent, total: subs.length });
        return json({ ok: true, sent, remaining: Math.max(remaining, 0), errors });
      }
    }
    if (route === 'weekly-remove' && m === 'POST') {
      const b = await body(req);
      await store.del(`wsub:${normEmail(b.email)}`);
      return json({ ok: true });
    }

    /* ---- private lead alerts ---- */
    if (route === 'lead-alerts' && m === 'GET') {
      return json({ preview: await runLeadAlerts({ dry: true, force: true }), log: await store.get('log:lead-alerts'), gmail: canSendGmail() });
    }
    if (route === 'lead-alerts' && m === 'POST') {
      const b = await body(req);
      const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
      return json(await runLeadAlerts({ site, only: b.email ? normEmail(b.email) : '', force: !!b.email }));
    }
    if (route === 'refresh' && m === 'POST') {
      const b = await body(req);
      return json(await refreshFederal({ days: Math.min(Math.max(Number(b.days) || 0, 0), 90) || undefined }));
    }

    /* ---- matching and reports ---- */
    /* ---- reports that build themselves: best picks for every due customer ---- */
    if (route === 'drafts' && m === 'GET') {
      const due = (await getAll('cust:')).filter((c) => dueInfo(c).due);
      if (!due.length) return json({ rows: [] });
      const opps = await allOpps();
      const leadItems = await publishableLeads((await store.get('leads:public'))?.items);
      const rows = await Promise.all(due.map(async (c) => {
        const sent = new Set((await getAll(`report:${c.email}:`)).flatMap((r) => r.oppIds || []));
        const picks = rank(c.profile, opps).filter((r) => r.score >= 60 && !sent.has(r.opp.id) && contractPublishable(r.opp)).slice(0, 8);
        const leadSent = new Set(((await store.get(`leadsent:${c.email}`)) || { ids: [] }).ids);
        const leads = pendingFor(c, leadItems, leadSent).length;
        return { email: c.email, picks: picks.length, top: picks[0]?.score || 0, leads: Math.min(leads, 6) };
      }));
      return json({ rows });
    }
    /* ---- client funnels ---- */
    if (route === 'clients' && m === 'GET') {
      const site = (process.env.SITE_URL || url.origin).replace(/\/$/, '');
      const list = await getAll('client:');
      const rows = [];
      for (const c of list.sort((a, z) => a.name.localeCompare(z.name))) rows.push({ ...c, stats: await statsFor(c.slug), page: `${site}/c/${c.slug}/`, dashboard: `${site}/c/${c.slug}/dashboard?key=${c.key}` });
      return json({ rows });
    }
    if (route === 'client' && m === 'GET') {
      const c = await getClient(url.searchParams.get('slug'));
      if (!c) return json({ error: 'Not found' }, 404);
      const site = (process.env.SITE_URL || url.origin).replace(/\/$/, '');
      return json({ client: c, stats: await statsFor(c.slug), leads: await clientLeads(c.slug, 50), page: `${site}/c/${c.slug}/`, dashboard: `${site}/c/${c.slug}/dashboard?key=${c.key}`, site, twilio: twilioOn(), ringSeconds: ringSeconds() });
    }
    if (route === 'client' && m === 'POST') {
      try { return json({ client: await saveClient(await body(req)) }); } catch (e) { return json({ error: e.message }, 400); }
    }
    if (route === 'client' && m === 'DELETE') {
      try {
        const cl = await getClient(url.searchParams.get('slug'));
        const r = await deleteClient(url.searchParams.get('slug'));
        if (cl?.customerEmail && await store.get(`cust:${cl.customerEmail}`)) await upsertCustomer(cl.customerEmail, { clientSlug: null, event: 'Lead page deleted' });
        return json(r);
      } catch (e) { return json({ error: e.message }, 404); }
    }
    if (route === 'client-test' && m === 'POST') {
      const c = await getClient((await body(req)).slug);
      if (!c) return json({ error: 'Not found' }, 404);
      if (!c.webhook) return json({ error: 'Add the CRM webhook first' }, 400);
      const lead = await captureLead(c, { name: 'Test Lead (Revantage KC)', phone: '816-555-0100', email: 'test@example.com', service: c.services[0] || c.niche, message: 'This is a test lead from Revantage KC. You can delete it.', source: 'admin-test' }, { test: true });
      return json({ crm: lead.crm });
    }
    if (route === 'client-resend' && m === 'POST') {
      const c = await getClient((await body(req)).slug);
      if (!c?.webhook) return json({ error: 'Add the CRM webhook first' }, 400);
      return json(await resendFailed(c));
    }
    /* ---- visitor counts ---- */
    if (route === 'stats' && m === 'GET') {
      const days = Math.min(Number(url.searchParams.get('days')) || 30, 90);
      const out = [];
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400e3).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
        out.push((await store.get(`stats:${d}`)) || { day: d, views: 0, visits: 0, pages: {}, sources: {}, refs: 0 });
      }
      const sum = (key) => { const t = {}; for (const d of out) for (const [k, v] of Object.entries(d[key] || {})) t[k] = (t[k] || 0) + v; return Object.entries(t).sort((a, b) => b[1] - a[1]).slice(0, 15); };
      const subs = (await getAll('sub:')).filter((r) => Date.now() - new Date(r.created) < days * 86400e3 && r.kind.startsWith('free-search')).length;
      return json({ days: out.map(({ day, views, visits }) => ({ day, views, visits })), pages: sum('pages'), sources: sum('sources'), freeSearches: subs, refs: out.reduce((n, d) => n + (d.refs || 0), 0) });
    }
    /* ---- referral rewards ---- */
    if (route === 'ref-reward' && m === 'POST') {
      const c = await store.get(`cust:${normEmail((await body(req)).email)}`);
      if (!c?.referredBy) return json({ error: 'Not found' }, 404);
      const at = new Date().toISOString();
      await upsertCustomer(c.email, { refRewardedAt: at, event: 'Referral reward: free month given' });
      await upsertCustomer(c.referredBy, { event: `Referral reward: free month given for referring ${c.profile?.business_name || c.email}` });
      return json({ ok: true });
    }
    if (route === 'match' && m === 'GET') {
      const c = await store.get(`cust:${normEmail(url.searchParams.get('email'))}`);
      if (!c) return json({ error: 'Not found' }, 404);
      const sent = new Set((await getAll(`report:${c.email}:`)).flatMap((r) => r.oppIds || []));
      // Contracts missing the buyer's name, phone or email are marked; fill them in under Contact enrichment.
      const rows = rank(c.profile, await allOpps()).slice(0, 60).map((r) => ({ ...r, sentBefore: sent.has(r.opp.id), noContact: !contractPublishable(r.opp) }));
      return json({ rows });
    }
    if (route === 'report' && m === 'POST') {
      const b = await body(req);
      const c = await store.get(`cust:${normEmail(b.email)}`);
      if (!c) return json({ error: 'Not found' }, 404);
      const order = [].concat(b.ids || []).map(String).slice(0, 40);
      const ids = new Set(order);
      const opps = await allOpps();
      const picked = rank(c.profile, opps, Date.now() - 2 * 86400e3).filter((r) => ids.has(r.opp.id) && contractPublishable(r.opp));
      picked.sort((a, z) => order.indexOf(a.opp.id) - order.indexOf(z.opp.id));

      // "What they want" summaries are saved per listing, so one written for
      // one customer is reused for everyone else who gets that contract.
      const notes = {};
      for (const oid of order) {
        if (b.notes && oid in b.notes) {
          const v = String(b.notes[oid] || '').trim().slice(0, 1500);
          if (v) await store.set(`oppnote:${oid}`, v); else await store.del(`oppnote:${oid}`);
        }
        const v = await store.get(`oppnote:${oid}`);
        if (v) notes[oid] = v;
      }

      // Contracts sent in earlier reports that are still open.
      const sentAt = new Map();
      for (const r of (await getAll(`report:${c.email}:`)).sort((a, z) => a.at.localeCompare(z.at))) for (const oid of r.oppIds || []) sentAt.set(oid, r.at);
      const byId = new Map(opps.map((o) => [o.id, o]));
      const now = Date.now();
      const earlier = [...sentAt].filter(([oid]) => !ids.has(oid) && byId.get(oid)?.deadline).map(([oid, at]) => { const o = byId.get(oid); return { id: oid, title: o.title, deadline: o.deadline, sentAt: at, days: (new Date(o.deadline).getTime() - now) / 86400e3 }; })
        .filter((r) => r.days >= -0.5).sort((a, z) => a.deadline.localeCompare(z.deadline));
      const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');

      const shareToken = /^[A-Za-z0-9_-]{32}$/.test(b.shareToken || '') ? b.shareToken : token();
      const leadSent = (await store.get(`leadsent:${c.email}`)) || { ids: [] };
      const reportLeads = pendingFor(c, await publishableLeads((await store.get('leads:public'))?.items), new Set(leadSent.ids));
      const subs = PLANS[c.plan] ? subLeadsFor(c.profile, await recentAwards()).slice(0, 3) : [];
      const rep = buildReport(c, picked, {
        subs,
        intro: b.intro, now: new Date(), siteUrl: site, notes, leads: reportLeads, leadsFirst: b.leadsFirst !== false,
        reminders: earlier.filter((r) => r.days <= 7).map((r) => ({ ...r, url: `${site}/contract.html?id=${encodeURIComponent(r.id)}` })),
        upcoming: earlier.filter((r) => r.days <= 45),
        shareUrl: `${site}/r/${shareToken}`,
        portalUrl: process.env.STRIPE_PORTAL_LINK || '',
        refUrl: `${site}/?ref=${refCode(c.email)}`,
        sender: { name: process.env.SENDER_NAME || 'Adam', phone: process.env.CONTACT_PHONE || '', email: process.env.CONTACT_EMAIL || 'revantagekc@gmail.com' },
      });
      const team = String(c.profile?.team || '').split(/[\s,;]+/).filter((e) => validEmail(normEmail(e))).map(normEmail).slice(0, 10);
      const recipients = c.plan === 'enterprise' ? [c.email, ...team.filter((e) => e !== c.email)] : [c.email];
      if (b.send) {
        await sendGmail({ to: recipients[0], cc: recipients.slice(1), subject: rep.subject, html: rep.html, text: rep.text });
        b.save = true;
        // Paying customers: leads in the report count as sent, so lead alerts don't repeat them.
        if (PLANS[c.plan] && reportLeads.length) await store.set(`leadsent:${c.email}`, { at: new Date().toISOString(), ids: [...leadSent.ids, ...reportLeads.slice(0, 6).map((l) => l.id)].slice(-1500) });
      }
      if (b.draft) await saveGmailDraft({ to: recipients[0], cc: recipients.slice(1), subject: rep.subject, html: rep.html, text: rep.text });
      if (b.save) {
        const at = new Date().toISOString();
        await store.set(`report:${c.email}:${at}`, { at, oppIds: picked.map((r) => r.opp.id), count: picked.length, subject: rep.subject, html: rep.html, share: shareToken });
        await store.set(`share:${shareToken}`, { at, email: c.email, subject: rep.subject, html: rep.html });
        await recordSent(picked.map((r) => r.opp), c.email);
        await upsertCustomer(c.email, { lastReportAt: at, event: `Report ${b.send ? 'emailed' : 'sent'} with ${picked.length} match${picked.length === 1 ? '' : 'es'}${b.send ? ` to ${recipients.join(', ')}` : ''}` });
      }
      const summaries = Object.fromEntries(picked.map((r) => [r.opp.id, notes[r.opp.id] || '']));
      return json({ ...rep, shareToken, summaries, recipients, canSend: canSendGmail(), sent: !!b.send });
    }

    /* ---- free-search follow-ups ---- */
    /* ---- who won: bids we sent that have closed ---- */
    if (route === 'awards' && m === 'GET') {
      await backfill(await allOpps());
      const customers = Object.fromEntries((await getAll('cust:')).map((c) => [c.email, c]));
      const recent = await recentAwards();
      const sender = process.env.SENDER_NAME || 'Adam';
      return json({
        toCheck: (await toCheck()).slice(0, 40).map((s) => ({ ...s, customers: (s.customers || []).map((e) => ({ email: e, business: customers[e]?.profile?.business_name || e })) })),
        recent: recent.slice(0, 40).map((a) => ({ ...a,
          intros: Object.values(customers).filter((c) => PLANS[c.plan] && ['active', 'trialing', 'past_due'].includes(c.status) && subLeadsFor(c.profile, [a]).length)
            .map((c) => ({ email: c.email, business: c.profile?.business_name || c.email, ...introToWinner(a, c, sender) })) })),
        sam: !!process.env.SAM_API_KEY,
      });
    }
    if (route === 'award' && m === 'POST') {
      const b = await body(req);
      return json({ award: await saveAward(String(b.oppId || ''), b) });
    }
    if (route === 'award-lookup' && m === 'POST') {
      const b = await body(req);
      const opp = await store.get(`sentopp:${String(b.oppId || '')}`);
      if (!opp) return json({ error: 'Not found' }, 404);
      const found = await lookupSamAward(opp);
      if (!found) return json({ found: null, message: 'No award notice on SAM.gov yet. Federal awards can take a few weeks to post.' });
      return json({ found, award: await saveAward(opp.id, found) });
    }
    /* ---- prospects: KC contractors to invite as customers ---- */
    if (route === 'prospects' && m === 'GET') {
      const trade = url.searchParams.get('trade') || '';
      if (!PROSPECT_TYPES[trade]) {
        const marks = await getAll('prospect:');
        return json({ trades: Object.keys(PROSPECT_TYPES), marked: marks.length, byStatus: marks.reduce((o, x) => ({ ...o, [x.status]: (o[x.status] || 0) + 1 }), {}) });
      }
      const key = `prospects-cache:${trade}`;
      let cache = await store.get(key);
      if (!cache || Date.now() - new Date(cache.at) > 3 * 86400e3 || url.searchParams.get('fresh')) { cache = { at: new Date().toISOString(), rows: await fetchProspects(trade) }; await store.set(key, cache); }
      return json({ at: cache.at, rows: await withStatus(cache.rows) });
    }
    if (route === 'prospect' && m === 'POST') {
      const b = await body(req);
      if (!/^\d{1,12}$/.test(String(b.id || ''))) return json({ error: 'Bad id' }, 400);
      return json({ mark: await markProspect(b, b.status || '', b.note || '') });
    }
    if (route === 'autofollow' && m === 'GET') {
      const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
      return json({ on: await autoFollowOn(), gmail: canSendGmail(), log: await store.get('log:followups'), upcoming: (await runFollowUps({ site, dry: true })).rows });
    }
    if (route === 'autofollow' && m === 'POST') {
      const b = await body(req);
      if (b.runNow) { const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, ''); const r = await runFollowUps({ site }); await store.set('log:followups', { ok: true, ...r }); return json(r); }
      await store.set('settings:autofollow', { on: !!b.on });
      return json({ on: !!b.on });
    }
    if (route === 'followup' && m === 'POST') {
      const b = await body(req);
      const c = await store.get(`cust:${normEmail(b.email)}`);
      if (!c) return json({ error: 'Not found' }, 404);
      if (b.send) {
        const subject = String(b.subject || '').slice(0, 200), text = String(b.text || '').slice(0, 5000);
        if (!subject || !text) return json({ error: 'The follow-up email is empty.' }, 400);
        await sendGmail({ to: c.email, subject, text, html: `<div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1e293b;white-space:pre-wrap">${text.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))}</div>` });
      }
      return json({ customer: await upsertCustomer(c.email, { followedUpAt: b.undo ? null : new Date().toISOString(), event: b.undo ? 'Follow-up unmarked' : b.send ? 'Follow-up emailed after free sample' : 'Followed up after free sample' }) });
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
};
export const config = { path: '/api/admin/*' };
