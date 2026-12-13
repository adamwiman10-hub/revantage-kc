// Residential owner lookup ("skip trace") for leads with only a street address.
// Off until SKIPTRACE_API_KEY is set in Netlify.
//
//   SKIPTRACE_API_KEY     your provider key (BatchData by default)
//   SKIPTRACE_PROVIDER    batchdata (default) or custom
//   SKIPTRACE_URL         optional: a different endpoint (custom providers get POST {street, city, state, zip})
//   SKIPTRACE_COST        dollars per lookup, for the monthly budget (default 0.15)
//   SKIPTRACE_DAILY_MAX   most lookups per day (default 25)
//   SKIPTRACE_SHOW_DNC    yes = also show numbers on the Do Not Call list (hidden by default)
//
// Each address is looked up once and saved as owner:{address key}; misses are
// remembered too, so the same address is never paid for twice in 90 days.
import { db } from './core.mjs';

const env = (k) => process.env[k] || '';
export const skipOn = () => !!env('SKIPTRACE_API_KEY');
export const skipProvider = () => (env('SKIPTRACE_PROVIDER') || 'batchdata').toLowerCase();
export const skipCost = () => Number(env('SKIPTRACE_COST')) || 0.15;
export const skipDailyMax = () => Number(env('SKIPTRACE_DAILY_MAX')) || 25;
// Owner lookups run when a contractor clicks "Get owner's phone" (pay per click). OWNER_AUTO=yes also runs them in the daily job.
export const ownerAuto = () => /^(yes|true|1|on)$/i.test(env('OWNER_AUTO'));
export const ownerPerCustomer = () => { const v = env('OWNER_LOOKUPS_PER_CUSTOMER'); return v === '' ? 30 : Math.max(0, Number(v) || 0); };
export const showDnc = () => /^(yes|true|1)$/i.test(env('SKIPTRACE_SHOW_DNC'));
const URLS = { batchdata: 'https://api.batchdata.com/api/v1/property/skip-trace' };

// "1013 Camelback Trl, Raymore, MO 64083" -> parts. Needs a house number.
export function parseAddress(a) {
  const parts = String(a || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2 || !/^\d+[a-z]?\s+\S/i.test(parts[0])) return null;
  const last = parts[parts.length - 1];
  const m = last.match(/^([A-Za-z]{2})(?:\s+(\d{5}))?(?:-\d{4})?$/);
  const state = m ? m[1].toUpperCase() : '';
  const zip = m?.[2] || (String(a).match(/\b(\d{5})\b(?!.*\d{5})/) || [])[1] || '';
  const city = m ? parts[parts.length - 2] : parts[1];
  if (!state || !city || parts[0] === city) return null;
  return { street: parts[0].replace(/\s+/g, ' '), city, state, zip };
}
export const addrKey = (a) => { const p = typeof a === 'string' ? parseAddress(a) : a; return p ? `${p.street} ${p.city} ${p.state}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) : ''; };

const digits = (v) => { let d = String(v || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d.length === 10 && !/^[01]/.test(d) ? d : ''; };
const pretty = (d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
const yes = (v) => v === true || /^(true|yes|y|1)$/i.test(String(v ?? ''));

// Providers name things differently; read the common shapes.
export function parsePersons(body) {
  const persons = body?.results?.persons || body?.results?.[0]?.persons || body?.persons || body?.data?.persons || body?.result?.persons || (Array.isArray(body?.results) ? body.results : null) || (body?.owner ? [body.owner] : []) || [];
  return persons.map((p) => {
    const n = p.name || {};
    const name = (typeof n === 'string' ? n : n.full || [n.first, n.middle, n.last].filter(Boolean).join(' ')) || p.fullName || [p.firstName, p.lastName].filter(Boolean).join(' ');
    const phones = (p.phoneNumbers || p.phones || p.phone_numbers || []).map((x) => (typeof x === 'string' ? { number: x } : x)).map((x) => {
      const d = digits(x.number || x.phoneNumber || x.phone);
      if (!d) return null;
      const type = String(x.type || x.phoneType || x.lineType || '').toLowerCase();
      return { number: pretty(d), type: /mobile|cell|wireless/.test(type) ? 'mobile' : /land/.test(type) ? 'landline' : type || 'unknown',
        dnc: yes(x.dnc ?? x.doNotCall ?? x.isDnc ?? x.do_not_call), litigator: yes(x.tcpa ?? x.litigator ?? x.tcpaLitigator ?? x.isLitigator),
        score: Number(x.score ?? x.rank ?? 0) || 0 };
    }).filter(Boolean);
    const emails = (p.emails || []).map((e) => (typeof e === 'string' ? e : e.email)).filter((e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e || ''));
    return { name: String(name || '').replace(/\s+/g, ' ').trim().slice(0, 100), phones, emails };
  }).filter((p) => p.name || p.phones.length);
}

export async function lookupOwner(address, { fetchFn = fetch } = {}) {
  const a = typeof address === 'string' ? parseAddress(address) : address;
  if (!a) throw new Error('Not a full street address');
  const prov = skipProvider();
  const url = env('SKIPTRACE_URL') || URLS[prov];
  if (!url) throw new Error(`No endpoint for ${prov}. Set SKIPTRACE_URL.`);
  const body = prov === 'batchdata' ? { requests: [{ propertyAddress: a }] } : a;
  const r = await fetchFn(url, { method: 'POST', headers: { authorization: `Bearer ${env('SKIPTRACE_API_KEY')}`, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b?.status?.message || b?.message || b?.error?.message || b?.error || `${prov} answered ${r.status}`);
  const people = parsePersons(b);
  return { found: people.length > 0, people, provider: prov };
}

// Best number to show: callable mobiles, then landlines. DNC and litigator numbers are hidden unless SKIPTRACE_SHOW_DNC=yes.
export function bestPhone(rec, { allowDnc = showDnc() } = {}) {
  const all = (rec?.people || []).flatMap((p) => p.phones.map((ph) => ({ ...ph, name: p.name })));
  const ok = all.filter((p) => !p.litigator && (allowDnc || !p.dnc));
  const rank = (p) => (p.dnc ? 0 : 10) + (p.type === 'mobile' ? 3 : p.type === 'landline' ? 2 : 1) + Math.min(p.score, 100) / 1000;
  return { pick: ok.sort((x, y) => rank(y) - rank(x))[0] || null, hidden: all.length - ok.length };
}

export async function ownerRecord(address) { const k = addrKey(address); return k ? db().get(`owner:${k}`) : null; }
export async function saveOwner(address, rec) {
  const k = addrKey(address);
  if (!k) return;
  // Numbers a homeowner asked us to remove stay removed, whatever address they show up at.
  const blocked = new Set((await db().keys('ownerblock:')).map((x) => x.split(':')[1]));
  const people = (rec.people || []).map((p) => ({ ...p, phones: p.phones.filter((ph) => !blocked.has(ph.number.replace(/\D/g, ''))) }));
  await db().set(`owner:${k}`, { key: k, address, ...rec, people });
}
