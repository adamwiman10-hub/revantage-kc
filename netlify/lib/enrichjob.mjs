// Runs contact enrichment over many companies at once. Used by the admin
// buttons (through the enrich-background function) and the daily schedule.
// Progress is saved in enrich:job so the admin page can show it.
import { db, getAll, PLANS } from './core.mjs';
import { companyOf } from './reach.mjs';
import { enrichCompany, googleCap, companyKey, loadStats, getCfg, costOf, usable, month, budget, providers, checkAddress, googleDue, refreshListing } from './enrich.mjs';
import { skipOn, skipDailyMax, ownerAuto, lookupOwner, addrKey, parseAddress, saveOwner } from './skiptrace.mjs';
import { leadsFor } from './emails.mjs';
import { applySettings } from './settings.mjs';
import { runResearch, researchCompanies } from './research.mjs';

export const TASKS = {
  daily: 'Daily run: research new leads, new companies, missing contacts, refresh listings',
  missing: 'Find missing contacts (research new leads, then phones and emails)',
  research: 'Research all existing leads (permit records, planning agendas, business licenses), then find phones and emails',
  'missing-phones': 'Find missing phone numbers',
  'missing-emails': 'Find missing emails',
  all: 'Enrich all existing leads',
  verify: 'Verify contact information',
  retry: 'Retry failed searches',
  search: 'Search for new private leads, then enrich them',
  addresses: 'Check street-address leads for a business listed there',
  owners: 'Look up property owners for street-address leads',
};

// Leads with no company name but a full street address, in a paying customer's trade and under 30 days old.
// Each address is searched on Google once; a business found there is refreshed by place ID before its phone
// would be hidden (marked refresh: true, listed first). Homes and empty lots are not searched again for 30 days.
const DAY = 864e5;
const REFRESH_MAX = 300; // Google phones renewed per run, on top of max
export async function addressesToCheck(task = 'daily', now = Date.now()) {
  const items = (await db().get('leads:public'))?.items || [];
  const paying = (await getAll('cust:')).filter((c) => (!!PLANS[c.plan] || /^custom-\d+$/.test(c.plan || '')) && ['active', 'trialing', 'past_due'].includes(c.status) && !c.inactive);
  const wanted = new Set(paying.flatMap((c) => leadsFor(c.profile || {}, items).map((l) => l.id)));
  const known = new Map((await getAll('addrbiz:')).map((r) => [r.key, r]));
  const seen = new Set();
  const age = (r) => (r?.lastTry ? now - new Date(r.lastTry).getTime() : Infinity);
  return items
    .filter((l) => wanted.has(l.id) && !companyOf(l) && parseAddress(l.address) && (!l.date || now - new Date(l.date).getTime() < 30 * DAY))
    .filter((l) => {
      const k = addrKey(l.address); if (seen.has(k)) return false; seen.add(k);
      const r = known.get(k);
      if (!r || (task === 'retry' && r.status === 'error')) return true;
      if (r.status === 'found') return googleDue(r, now);
      if (r.status === 'error') return age(r) > DAY;
      return age(r) > 30 * DAY;
    })
    .map((l) => (known.get(addrKey(l.address))?.status === 'found' ? { ...l, refresh: true } : l))
    .sort((a, b) => (a.refresh ? 0 : known.has(addrKey(a.address)) ? 2 : 1) - (b.refresh ? 0 : known.has(addrKey(b.address)) ? 2 : 1) || String(b.date || '').localeCompare(String(a.date || '')));

}

// Street-address leads (no company) worth an owner lookup: fresh, matched to
// at least one paying customer's trade, and not looked up in the last 90 days.
export async function ownersToCheck(now = Date.now()) {
  const items = (await db().get('leads:public'))?.items || [];
  const paying = (await getAll('cust:')).filter((c) => (!!PLANS[c.plan] || /^custom-\d+$/.test(c.plan || '')) && ['active', 'trialing', 'past_due'].includes(c.status) && !c.inactive);
  const wanted = new Set(paying.flatMap((c) => leadsFor(c.profile || {}, items).map((l) => l.id)));
  const known = new Map((await getAll('owner:')).map((o) => [o.key, o]));
  const biz = new Set((await getAll('addrbiz:')).filter((r) => r.status === 'found').map((r) => r.key)); // a business is listed there: no owner lookup needed
  const seen = new Set();
  const day = 864e5;
  return items
    .filter((l) => wanted.has(l.id) && !companyOf(l) && parseAddress(l.address) && (!l.date || now - new Date(l.date).getTime() < 30 * day))
    .filter((l) => { const k = addrKey(l.address); if (!k || seen.has(k) || biz.has(k)) return false; seen.add(k); const o = known.get(k); return !o || (!o.removed && now - new Date(o.at).getTime() > 90 * day); })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

// Every company named on a lead, found by contact research, or a contract winner.
export async function companiesToCheck() {
  const items = (await db().get('leads:public'))?.items || [];
  const out = new Map();
  for (const l of items) {
    if (l.pulled) continue; // bulk-pulled Google businesses already have their phone; renewing them daily would use up the free tier
    const co = companyOf(l); if (!co) continue;
    const k = companyKey(co.name); if (!k) continue;
    const e = out.get(k) || { ...co, leads: 0 };
    e.leads++; out.set(k, e);
  }
  const recs = new Map((await getAll('research:').catch(() => [])).map((r) => [r.leadId, r]));
  for (const c of researchCompanies(items, recs)) {
    const k = companyKey(c.name); const e = out.get(k);
    if (e) { e.leads += c.leads; if (!e.phone && c.phone) e.phone = c.phone; } else out.set(k, c);
  }
  for (const a of await getAll('award:').catch(() => [])) {
    if (!a.winner || a.skipped) continue;
    const k = companyKey(a.winner); if (!k || out.has(k)) continue;
    out.set(k, { name: a.winner, role: 'contract winner', area: 'Kansas City', leads: 0 });
  }
  return [...out.values()];
}

export function pick(task, companies, recs, now = Date.now()) {
  const rec = (c) => recs.get(companyKey(c.name));
  const age = (r, f) => (r?.[f] ? now - new Date(r[f]).getTime() : Infinity);
  const hasPhone = (c) => !!usable(rec(c), now)?.phone;
  const hasEmail = (c) => !!usable(rec(c), now)?.email;
  let list;
  if (task === 'missing-phones') list = companies.filter((c) => !hasPhone(c) && !rec(c)?.adminAt);
  else if (task === 'missing' || task === 'research') list = companies.filter((c) => !rec(c)?.adminAt && (!rec(c) || ((!hasPhone(c) || !hasEmail(c)) && age(rec(c), 'lastTry') > DAY)));
  else if (task === 'missing-emails') list = companies.filter((c) => !hasEmail(c) && !rec(c)?.adminAt);
  else if (task === 'all') list = companies.filter((c) => !rec(c)?.adminAt);
  else if (task === 'verify') list = companies.filter((c) => rec(c)?.status === 'found' && !rec(c)?.adminAt);
  else if (task === 'retry') list = companies.filter((c) => rec(c)?.status === 'missing' || (rec(c) && !rec(c).sourcesTried?.length));
  else { // daily and search: never tried, Google-only phones due a refresh (before they are hidden), missing ones not tried for 3 days, anything older than 30 days
    list = companies.filter((c) => !rec(c)?.adminAt && (!rec(c)
      || (rec(c).phoneSrc === 'google' && googleDue(rec(c), now))
      || (rec(c).status === 'missing' && (rec(c).tries || 0) < 8 && age(rec(c), 'lastTry') > 3 * DAY)
      || age(rec(c), 'lastTry') > 30 * DAY));
  }
  // companies on the most leads, and never-tried ones, go first
  return list.sort((a, b) => (rec(a) ? 1 : 0) - (rec(b) ? 1 : 0) || b.leads - a.leads);
}

// Research mode per task: new = never-researched leads (newest first) and errors after a day;
// retry = also records that found nothing; verify = re-read every record older than a day.
const RESEARCH_MODE = { daily: 'new', search: 'new', missing: 'new', research: 'new', 'missing-phones': 'new', 'missing-emails': 'new', all: 'new', retry: 'retry', verify: 'verify' };

export async function runEnrichment(task = 'daily', { max = 60, timeMs = 6 * 60e3, fetchFn = fetch, onBefore } = {}) {
  await applySettings({ force: true });
  const store = db();
  const started = Date.now();
  const job = { task, label: TASKS[task] || task, running: true, startedAt: new Date().toISOString(), done: 0, found: 0, total: 0, log: [] };
  const save = () => store.set('enrich:job', job);
  await save();
  try {
    if (onBefore) { job.log.push('Looking for new leads…'); await save(); job.log.push(await onBefore()); }
    // Contact research first: who to contact, from the permit and planning records.
    const mode = RESEARCH_MODE[task];
    if (mode) {
      job.log.push('Contact research: reading permit records, planning agendas and business licenses…'); await save();
      const share = task === 'research' ? timeMs * 0.65 : timeMs * 0.45;
      const r = await runResearch({ mode, timeMs: share, max: task === 'research' ? 3000 : 600, fetchFn,
        log: (line) => { if (job.log.length < 120) job.log.push(line); } });
      job.research = { due: r.due, done: r.done, found: r.found, review: r.review, none: r.none, errors: r.errors, companies: r.companies?.size || 0, stopped: !!r.stopped };
      job.log.push(r.due ? `Research: ${r.done} of ${r.due} leads checked; ${r.found} with a business to contact${r.review ? `, ${r.review} possible matches for your review` : ''}${r.stopped ? '. The rest continue on the next run.' : '.'}` : 'Research: every lead is up to date.');
      await save();
    }
    const [companies, recs, cfg] = await Promise.all([companiesToCheck(), getAll('contact:').then((r) => new Map(r.map((x) => [x.key, x]))), getCfg()]);
    const google = providers().find((p) => p.id === 'google');
    const googleOn = !!google?.configured && !cfg.off?.google;
    const picked = ['addresses', 'owners'].includes(task) ? [] : pick(task, companies, recs);
    // Google phones due a refresh are renewed first, by place ID alone (fast, no website visits), and do not count against max.
    const now = Date.now();
    const quick = (c) => { const r = recs.get(companyKey(c.name)); return googleOn && ['daily', 'search', 'missing-phones'].includes(task) && !!r && !r.adminAt && r.phoneSrc === 'google' && !!r.placeId && googleDue(r, now); };
    const refresh = picked.filter(quick).slice(0, REFRESH_MAX);
    const list = picked.filter((c) => !quick(c)).slice(0, max);
    job.total = refresh.length + list.length; await save();
    const m = month();
    const stats = await loadStats(m);
    // The Google monthly cap: this job's Text Searches plus the bulk pulls (bulkpull.mjs), and Place Details, each under the cap.
    const bulkText = (await store.get(`gplaces:usage:${m}`).catch(() => null))?.text || 0;
    const cap = googleCap();
    const googleRoom = (kind) => (kind === 'details' ? (stats.googleDetails?.calls || 0) : (stats.google?.calls || 0) + bulkText) < cap;
    let capNoted = false;
    const capped = (kind) => { if (googleRoom(kind)) return false; if (!capNoted) { job.log.push(`Google monthly limit of ${cap} lookups reached; Google lookups paused until next month.`); capNoted = true; } return true; };
    const want = task === 'missing-phones' ? 'phone' : task === 'missing-emails' ? 'email' : 'both';
    let stopped = false;
    const late = () => { if (Date.now() - started <= timeMs) return false; if (!stopped) job.log.push('Stopped for time; the rest run next time.'); return (stopped = true); };
    if (refresh.length) job.log.push(`Google numbers: ${refresh.length} to renew before they expire`);
    for (const c of refresh) {
      if (late()) break;
      if (costOf(stats).total >= budget()) { job.log.push(`Monthly budget of $${budget()} reached; Google number renewals paused.`); break; }
      if (capped('details')) break;
      const r = await refreshListing(recs.get(companyKey(c.name)), { stats, fetchFn }).catch((e) => { job.log.push(`${c.name}: ${e.message || e}`); return null; });
      job.done++;
      if (usable(r)?.phone) { job.found++; if (job.log.length < 200) job.log.push(`${r.name}: ${r.phone} (Google listing renewed)`); }
      else if (r && job.log.length < 200) job.log.push(`${c.name}: ${r.googleFailedAt && r.phone ? 'Google did not answer; number kept for now' : 'the Google listing has no phone now'}`);
      if (job.done % 5 === 0) { await store.set(`enrich:stats:${m}`, stats); await save(); }
    }
    for (const c of list) {
      if (late()) break;
      const r = await enrichCompany(c, { stats, cfg, fetchFn, want, force: task === 'verify', googleRoom }).catch((e) => { job.log.push(`${c.name}: ${e.message || e}`); return null; });
      job.done++;
      if (r && usable(r)) { job.found++; if (job.log.length < 200) job.log.push(`${r.name}: ${[usable(r).phone, usable(r).email].filter(Boolean).join(', ')}`); }
      else if (job.log.length < 200) job.log.push(`${c.name}: nothing found yet`);
      if (job.done % 5 === 0) { await store.set(`enrich:stats:${m}`, stats); await save(); }
    }
    // Street-address leads with no company: is a business listed at that address?
    if (['daily', 'search', 'missing', 'missing-phones', 'all', 'retry', 'addresses'].includes(task) && googleOn) {
      const due = await addressesToCheck(task);
      const addrs = [...due.filter((l) => l.refresh).slice(0, REFRESH_MAX), ...due.filter((l) => !l.refresh).slice(0, task === 'addresses' ? 200 : max)];
      if (addrs.length) job.log.push(`Street addresses: ${addrs.length} to check for a business listing`);
      job.total += addrs.length; await save();
      for (const l of addrs) {
        if (late()) break;
        if (costOf(stats).total >= budget()) { job.log.push(`Monthly budget of $${budget()} reached; address checks paused.`); break; }
        if (capped('text') || capped('details')) break;
        const r = await checkAddress(l.address, { stats, fetchFn });
        job.done++;
        if (r?.status === 'found') { job.found++; if (job.log.length < 200) job.log.push(`${l.address}: ${r.name}, ${r.phone}`); }
        else if (job.log.length < 200) job.log.push(`${l.address}: ${r?.status === 'error' ? r.lastError : 'no business listed (likely a home)'}`);
        if (job.done % 5 === 0) { await store.set(`enrich:stats:${m}`, stats); await save(); }
      }
    }
    // Then homeowners: street-address leads with no company.
    if (skipOn() && !(cfg.off || {}).skiptrace && (task === 'owners' || (ownerAuto() && ['daily', 'all', 'missing-phones'].includes(task)))) {
      const today = new Date().toISOString().slice(0, 10);
      const dayKey = `enrich:skipday:${today}`;
      const usedToday = (await store.get(dayKey))?.n || 0;
      const room = Math.max(0, skipDailyMax() - usedToday);
      const owners = (await ownersToCheck()).slice(0, room);
      if (owners.length) job.log.push(`Property owners: ${owners.length} address${owners.length === 1 ? '' : 'es'} to look up`);
      else if (!room) job.log.push(`Property owners: daily limit of ${skipDailyMax()} reached`);
      job.total += owners.length; await save();
      let n = usedToday;
      for (const l of owners) {
        if (late()) break;
        if (costOf(stats).total >= budget()) { job.log.push(`Monthly budget of $${budget()} reached; owner lookups paused.`); break; }
        const s = (stats.skiptrace ||= { calls: 0, ok: 0, miss: 0, fail: 0, lastError: '', lastAt: '' });
        s.calls++; s.lastAt = new Date().toISOString(); n++;
        try {
          const r = await lookupOwner(l.address, { fetchFn });
          await saveOwner(l.address, { ...r, at: new Date().toISOString() });
          if (r.found) { s.ok++; job.found++; if (job.log.length < 200) job.log.push(`${l.address}: ${r.people[0].name || 'owner'} (${r.people.reduce((k, p) => k + p.phones.length, 0)} phone numbers)`); }
          else { s.miss++; if (job.log.length < 200) job.log.push(`${l.address}: no owner found`); }
        } catch (e) { s.fail++; s.lastError = String(e.message || e).slice(0, 300); s.lastErrorAt = s.lastAt; if (job.log.length < 200) job.log.push(`${l.address}: ${s.lastError}`); }
        job.done++;
        await store.set(dayKey, { n });
        if (job.done % 5 === 0) { await store.set(`enrich:stats:${m}`, stats); await save(); }
      }
    }
    await store.set(`enrich:stats:${m}`, stats);
    job.cost = costOf(stats).total;
  } catch (e) {
    job.error = String(e.message || e);
  }
  job.running = false; job.finishedAt = new Date().toISOString();
  await save();
  await store.set('log:enrich', { at: job.finishedAt, ok: !job.error, task, done: job.done, found: job.found, error: job.error || '' });
  return job;
}
