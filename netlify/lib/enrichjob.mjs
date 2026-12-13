// Runs contact enrichment over many companies at once. Used by the admin
// buttons (through the enrich-background function) and the daily schedule.
// Progress is saved in enrich:job so the admin page can show it.
import { db, getAll } from './core.mjs';
import { companyOf } from './reach.mjs';
import { enrichCompany, companyKey, loadStats, getCfg, costOf, usable, month } from './enrich.mjs';

export const TASKS = {
  daily: 'Daily run: new companies, missing contacts, refresh listings',
  'missing-phones': 'Find missing phone numbers',
  'missing-emails': 'Find missing emails',
  all: 'Enrich all existing leads',
  verify: 'Verify contact information',
  retry: 'Retry failed searches',
  search: 'Search for new private leads, then enrich them',
};

// Every company named on a lead or as a contract winner, newest first.
export async function companiesToCheck() {
  const items = (await db().get('leads:public'))?.items || [];
  const out = new Map();
  for (const l of items) {
    const co = companyOf(l); if (!co) continue;
    const k = companyKey(co.name); if (!k) continue;
    const e = out.get(k) || { ...co, leads: 0 };
    e.leads++; out.set(k, e);
  }
  for (const a of await getAll('award:').catch(() => [])) {
    if (!a.winner || a.skipped) continue;
    const k = companyKey(a.winner); if (!k || out.has(k)) continue;
    out.set(k, { name: a.winner, role: 'contract winner', area: 'Kansas City', leads: 0 });
  }
  return [...out.values()];
}

const DAY = 864e5;
export function pick(task, companies, recs, now = Date.now()) {
  const rec = (c) => recs.get(companyKey(c.name));
  const age = (r, f) => (r?.[f] ? now - new Date(r[f]).getTime() : Infinity);
  const hasPhone = (c) => !!usable(rec(c), now)?.phone;
  const hasEmail = (c) => !!usable(rec(c), now)?.email;
  let list;
  if (task === 'missing-phones') list = companies.filter((c) => !hasPhone(c) && !rec(c)?.adminAt);
  else if (task === 'missing-emails') list = companies.filter((c) => !hasEmail(c) && !rec(c)?.adminAt);
  else if (task === 'all') list = companies.filter((c) => !rec(c)?.adminAt);
  else if (task === 'verify') list = companies.filter((c) => rec(c)?.status === 'found' && !rec(c)?.adminAt);
  else if (task === 'retry') list = companies.filter((c) => rec(c)?.status === 'missing' || (rec(c) && !rec(c).sourcesTried?.length));
  else { // daily and search: never tried, then Google-only phones due a refresh, then missing ones not tried for 3 days, then anything older than 30 days
    list = companies.filter((c) => !rec(c)?.adminAt && (!rec(c)
      || (rec(c).phoneSrc === 'google' && !usable(rec(c), now)?.phone)
      || (rec(c).status === 'missing' && (rec(c).tries || 0) < 8 && age(rec(c), 'lastTry') > 3 * DAY)
      || age(rec(c), 'lastTry') > 30 * DAY));
  }
  // companies on the most leads, and never-tried ones, go first
  return list.sort((a, b) => (rec(a) ? 1 : 0) - (rec(b) ? 1 : 0) || b.leads - a.leads);
}

export async function runEnrichment(task = 'daily', { max = 60, timeMs = 12 * 60e3, fetchFn = fetch, onBefore } = {}) {
  const store = db();
  const started = Date.now();
  const job = { task, label: TASKS[task] || task, running: true, startedAt: new Date().toISOString(), done: 0, found: 0, total: 0, log: [] };
  const save = () => store.set('enrich:job', job);
  await save();
  try {
    if (onBefore) { job.log.push('Looking for new leads…'); await save(); job.log.push(await onBefore()); }
    const [companies, recs, cfg] = await Promise.all([companiesToCheck(), getAll('contact:').then((r) => new Map(r.map((x) => [x.key, x]))), getCfg()]);
    const list = pick(task, companies, recs).slice(0, max);
    job.total = list.length; await save();
    const m = month();
    const stats = await loadStats(m);
    const want = task === 'missing-phones' ? 'phone' : task === 'missing-emails' ? 'email' : 'both';
    for (const c of list) {
      if (Date.now() - started > timeMs) { job.log.push('Stopped for time; the rest run next time.'); break; }
      const r = await enrichCompany(c, { stats, cfg, fetchFn, want, force: task === 'verify' }).catch((e) => { job.log.push(`${c.name}: ${e.message || e}`); return null; });
      job.done++;
      if (r && usable(r)) { job.found++; if (job.log.length < 200) job.log.push(`${r.name}: ${[usable(r).phone, usable(r).email].filter(Boolean).join(', ')}`); }
      else if (job.log.length < 200) job.log.push(`${c.name}: nothing found yet`);
      if (job.done % 5 === 0) { await store.set(`enrich:stats:${m}`, stats); await save(); }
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
