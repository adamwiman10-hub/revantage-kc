// "Who won": after a bid we sent a customer closes, record the winning
// company. Winners of government jobs often hire smaller companies for parts
// of the work (and many public jobs set goals for hiring small, minority- or
// woman-owned businesses), so each winner is a lead for subcontracting work.
//   sentopp:{id}  a copy of every listing sent in a report (listings drop off
//                 the open list once they close, so we keep our own copy)
//   award:{id}    who won it: { winner, contact, amount, source, at }
import { db, getAll, esc } from './core.mjs';
import { score, INDUSTRY_LABELS } from './match.mjs';

const DAY = 86400e3;
const KEEP = ['id', 'title', 'agency', 'level', 'source', 'solNumber', 'deadline', 'naics', 'naicsGuessed', 'setAside', 'setAsideCode', 'city', 'state', 'url', 'summary', 'valueMin', 'valueMax', 'contact'];
export const snapshot = (o) => Object.fromEntries(KEEP.filter((k) => o[k] != null).map((k) => [k, k === 'summary' ? String(o[k]).slice(0, 600) : o[k]]));

// Called when a report is saved or sent.
export async function recordSent(opps, email) {
  const store = db();
  for (const o of opps) {
    const k = `sentopp:${o.id}`;
    const cur = await store.get(k);
    const customers = [...new Set([...(cur?.customers || []), email])].slice(-50);
    await store.set(k, { ...snapshot(o), customers, firstSent: cur?.firstSent || new Date().toISOString() });
  }
}

// Listings from older reports that we never copied: copy them now if they are still in the open list.
export async function backfill(allOpps) {
  const store = db();
  const have = new Set((await getAll('sentopp:')).map((s) => s.id));
  const byId = new Map(allOpps.map((o) => [o.id, o]));
  const byOpp = new Map();
  for (const k of await store.keys('report:')) {
    const email = k.split(':')[1]; // report:{email}:{time}
    const r = await store.get(k);
    for (const oid of r?.oppIds || []) if (!have.has(oid) && byId.has(oid)) byOpp.set(oid, [...(byOpp.get(oid) || []), email]);
  }
  for (const [oid, emails] of byOpp) await store.set(`sentopp:${oid}`, { ...snapshot(byId.get(oid)), customers: [...new Set(emails)], firstSent: new Date().toISOString() });
  return byOpp.size;
}

// Closed in the last 90 days, at least half a day ago, winner not recorded yet.
export async function toCheck(now = Date.now()) {
  const awards = new Set((await getAll('award:')).map((a) => a.oppId));
  return (await getAll('sentopp:'))
    .filter((s) => s.deadline && !awards.has(s.id))
    .map((s) => ({ ...s, closedDays: (now - new Date(s.deadline).getTime()) / DAY }))
    .filter((s) => s.closedDays >= 0.5 && s.closedDays <= 90)
    .sort((a, b) => a.closedDays - b.closedDays);
}

const clean = (v, n) => String(v ?? '').trim().slice(0, n);
export async function saveAward(oppId, f) {
  const store = db();
  const opp = await store.get(`sentopp:${oppId}`);
  if (!opp) throw new Error('That listing was not found');
  if (f.skip) { const a = { oppId, skipped: true, at: new Date().toISOString() }; await store.set(`award:${oppId}`, a); return a; }
  const winner = clean(f.winner, 200);
  if (!winner) throw new Error('Enter the company that won');
  const a = { oppId, winner, contact: clean(f.contact, 300), amount: clean(f.amount, 40).replace(/[^\d.,$kKmM ]/g, ''), source: f.source === 'sam' ? 'sam' : 'manual', at: new Date().toISOString() };
  await store.set(`award:${oppId}`, a);
  return a;
}

// Recent winners, with the listing they won.
export async function recentAwards(now = Date.now(), days = 90) {
  const opps = new Map((await getAll('sentopp:')).map((s) => [s.id, s]));
  return (await getAll('award:'))
    .filter((a) => !a.skipped && opps.has(a.oppId) && now - new Date(a.at).getTime() <= days * DAY)
    .map((a) => ({ ...a, opp: opps.get(a.oppId) }))
    .sort((x, y) => y.at.localeCompare(x.at));
}

const norm = (s) => String(s || '').toLowerCase().replace(/\b(llc|inc|co|corp|company|the)\b|[^a-z0-9]/g, '');
// Winners whose job fits this customer's trade: a chance to be their sub.
export function subLeadsFor(profile, awards) {
  const mine = norm(profile?.business_name);
  return awards
    .filter((a) => !mine || norm(a.winner) !== mine)
    .map((a) => ({ ...a, fit: score(profile || {}, a.opp, new Date(a.opp.deadline || Date.now()).getTime() - 7 * DAY).score }))
    .filter((a) => a.fit >= 55)
    .sort((x, y) => y.fit - x.fit || y.at.localeCompare(x.at));
}

// Email to the winning company introducing a customer as a possible sub.
export function introToWinner(a, c, sender = 'Adam') {
  const p = c.profile || {};
  const trade = (INDUSTRY_LABELS[p.industry] || 'trade').toLowerCase();
  const certs = [].concat(p.certifications || []).map((x) => ({ mbe: 'minority-owned (MBE)', wbe: 'woman-owned (WBE)', dbe: 'disadvantaged business (DBE)', vosb: 'veteran-owned', sdvosb: 'service-disabled veteran-owned', hubzone: 'HUBZone', '8a': 'SBA 8(a)', wosb: 'woman-owned small business', small: 'small business' }[x])).filter(Boolean);
  return {
    subject: `Subcontractor for ${a.opp.title}`.slice(0, 150),
    text: `Hello,\n\nCongratulations on being selected for ${a.opp.title} (${a.opp.agency}).\n\nI work with ${p.business_name || 'a local company'}, a ${trade} company based in ${[p.city, p.state].filter(Boolean).join(', ') || 'the Kansas City area'}${certs.length ? `. They are a ${certs.join(', ')}` : ''}. If you are still lining up subcontractors or suppliers for the ${trade} part of this job, they would like to send you a quote.\n\nWould it help if I connected you? Happy to send their details.\n\nThanks,\n${sender}\nRevantage KC`,
  };
}

/* ---- federal: look up the award notice on SAM.gov ---- */
const ymd = (t) => { const d = new Date(t); return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`; };
export async function lookupSamAward(opp, { key = process.env.SAM_API_KEY, fetchFn = fetch, now = Date.now() } = {}) {
  if (!key) throw new Error('Add SAM_API_KEY in Netlify to look up federal winners automatically.');
  if (opp.source !== 'SAM.gov' || !opp.solNumber) throw new Error('Only federal listings with a solicitation number can be looked up.');
  const from = Math.max(new Date(opp.deadline || now).getTime() - 30 * DAY, now - 360 * DAY);
  const u = new URL('https://api.sam.gov/opportunities/v2/search');
  u.search = new URLSearchParams({ api_key: key, ptype: 'a', solnum: opp.solNumber, postedFrom: ymd(from), postedTo: ymd(now), limit: '10' });
  const r = await fetchFn(u, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(r.status === 429 ? 'SAM.gov daily request limit reached. Try again tomorrow.' : `SAM.gov answered ${r.status}`);
  const hit = ((await r.json()).opportunitiesData || []).find((x) => x.award?.awardee?.name);
  if (!hit) return null;
  return { winner: hit.award.awardee.name, amount: hit.award.amount ? `$${Number(hit.award.amount).toLocaleString('en-US')}` : '', source: 'sam', contact: '' };
}

export const subLeadsHtml = (list, C) => list.length ? `<p style="margin:26px 0 4px;font-size:17px;font-weight:800;color:${C.navy}">Winners who may need a subcontractor</p>
<p style="margin:0 0 10px;font-size:14px;color:${C.mute}">These companies just won government jobs that include your kind of work. Winners often hire smaller local companies for part of the job. Reply and I'll introduce you.</p>
${list.map((a) => `<div style="border:1px solid ${C.line};border-radius:10px;padding:12px 14px;margin:0 0 10px"><p style="margin:0;font-weight:700;color:${C.navy}">${esc(a.winner)}</p><p style="margin:2px 0 0;font-size:14px">Won: ${esc(a.opp.title)}${a.amount ? ` (${esc(a.amount)})` : ''}</p><p style="margin:2px 0 0;font-size:13px;color:${C.mute}">${esc(a.opp.agency)}${a.opp.city ? ` · ${esc(a.opp.city)}${a.opp.state ? `, ${esc(a.opp.state)}` : ''}` : ''}</p></div>`).join('')}` : '';
