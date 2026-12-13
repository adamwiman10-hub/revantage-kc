// Opportunities: federal ones pulled from SAM.gov, plus local ones entered by hand.
import fs from 'node:fs/promises';
import { db, getAll } from './core.mjs';

const SAM_URL = 'https://api.sam.gov/opportunities/v2/search';
// Notice types that are not open work to bid on.
const SKIP_TYPES = /award|justification|sale of surplus|intent to bundle|consolidat/i;

const mdY = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
const ACRONYMS = new Set(['MICC', 'PBS', 'IRS', 'GSA', 'USDA', 'NAVFAC', 'USACE', 'DLA', 'NASA', 'DHS', 'FEMA', 'HUD', 'EPA', 'DOD', 'VA', 'FAA', 'NIH', 'CDC', 'NPS', 'BLM', 'USPS', 'ARS', 'NRCS', 'AFRL', 'NAVSUP', 'USCG', 'ICE', 'CBP', 'TSA', 'FBI', 'DOE', 'NOAA', 'NIST']);
const title = (s) => {
  let t = String(s || '').trim();
  const m = t.match(/^(.+?),\s*(DEPARTMENT OF( THE)?)$/i); // "TREASURY, DEPARTMENT OF THE" -> "DEPARTMENT OF THE TREASURY"
  if (m) t = `${m[2]} ${m[1]}`;
  return t.split(/\s+/).map((w) => ACRONYMS.has(w.toUpperCase().replace(/[^A-Z]/g, '')) ? w.toUpperCase() : w.toLowerCase().replace(/^([a-z])/, (c) => c.toUpperCase()))
    .join(' ').replace(/\b(Of|And|The|For|In)\b/g, (w) => w.toLowerCase()).replace(/^./, (c) => c.toUpperCase());
};

export function fromSam(r) {
  const path = String(r.fullParentPathName || '').split('.').filter(Boolean);
  const pop = r.placeOfPerformance || {};
  return {
    id: `sam-${r.noticeId}`,
    source: 'SAM.gov',
    level: 'Federal',
    agency: !path.length ? 'Federal agency' : path.length === 1 ? title(path[0]) : `${title(path.at(-1))}, ${title(path[0])}`,
    title: r.title || 'Untitled notice',
    solNumber: r.solicitationNumber || '',
    type: r.type || '',
    posted: r.postedDate || null,
    deadline: r.responseDeadLine || null,
    naics: r.naicsCode || '',
    setAside: r.typeOfSetAsideDescription || '',
    setAsideCode: r.typeOfSetAside || '',
    city: pop.city?.name || '',
    state: pop.state?.code || '',
    url: r.uiLink || `https://sam.gov/opp/${r.noticeId}/view`,
    valueMin: null, valueMax: null, meetingDate: null, insuranceMin: null, bonding: null,
    contact: samContact(r.pointOfContact),
  };
}
// The contracting officer SAM.gov lists on the notice (a public government contact).
export function samContact(list) {
  const all = [].concat(list || []).filter((c) => c && (c.email || c.phone));
  const c = all.find((x) => x.type === 'primary') || all[0];
  if (!c) return null;
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.email || '').trim()) ? String(c.email).trim().toLowerCase() : '';
  const phone = String(c.phone || '').replace(/[^\d+()\-. x]/gi, '').trim().slice(0, 30);
  return { name: String(c.fullName || '').trim().slice(0, 80), title: String(c.title || '').trim().slice(0, 80), email, phone };
}

async function samPage(params) {
  if (process.env.RKC_SAM_FIXTURE) return JSON.parse(await fs.readFile(process.env.RKC_SAM_FIXTURE, 'utf8'));
  const u = new URL(SAM_URL);
  u.search = new URLSearchParams(params);
  const r = await fetch(u, { headers: { accept: 'application/json' } });
  if (!r.ok) {
    const body = (await r.text()).slice(0, 300).replace(/api_key=[^&\s]+/g, 'api_key=…');
    throw new Error(r.status === 429 ? 'SAM.gov daily request limit reached. Try again tomorrow.' : `SAM.gov answered ${r.status}: ${body}`);
  }
  return r.json();
}

/* Pull recent notices for each state (place of performance) and merge them
   into the saved list. Uses as few requests as possible: personal SAM.gov
   keys allow only a small number of requests a day. */
export async function refreshFederal({ days } = {}) {
  const key = process.env.SAM_API_KEY;
  if (!key && !process.env.RKC_SAM_FIXTURE) throw new Error('SAM_API_KEY is not set. Add it in Netlify under Site configuration, Environment variables.');
  const store = db();
  const cache = (await store.get('opps:federal')) || { items: [], fetchedAt: null, requests: {} };
  const fresh = cache.fetchedAt && Date.now() - new Date(cache.fetchedAt).getTime() < 3 * 86400e3;
  days = days || (fresh ? 3 : 30);
  const states = (process.env.SAM_STATES || 'MO,KS').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const to = new Date(), from = new Date(Date.now() - days * 86400e3);
  const today = to.toISOString().slice(0, 10);
  const used = cache.requests?.[today] || 0;

  const byId = new Map(cache.items.map((o) => [o.id, o]));
  let requests = 0, received = 0;
  for (const state of states) {
    for (let offset = 0, page = 0; page < 3; page++) {
      const j = await samPage({ api_key: key, postedFrom: mdY(from), postedTo: mdY(to), state, limit: '1000', offset: String(offset) });
      requests++;
      const rows = j.opportunitiesData || [];
      received += rows.length;
      for (const r of rows) {
        if (SKIP_TYPES.test(r.type || '') || r.active === 'No') continue;
        byId.set(`sam-${r.noticeId}`, fromSam(r));
      }
      offset += rows.length;
      if (!rows.length || offset >= (j.totalRecords || 0)) break;
    }
  }
  const now = Date.now();
  const items = [...byId.values()].filter((o) => !o.deadline || new Date(o.deadline).getTime() >= now - 86400e3);
  const next = { items, fetchedAt: new Date().toISOString(), states, days, received, requests: { [today]: used + requests } };
  await store.set('opps:federal', next);
  return { count: items.length, received, requestsToday: used + requests, states, days };
}

export async function allOpps() {
  const [fed, local, manual, fixes] = await Promise.all([db().get('opps:federal'), db().get('opps:local'), getAll('opp:'), getAll('oppcontact:')]);
  const fix = new Map(fixes.map((f) => [f.id, f]));
  // The admin can fill in the buyer's name, phone and email by hand (oppcontact:{id}).
  const withFix = (o) => { const f = fix.get(o.id); return f ? { ...o, contact: { ...(o.contact || {}), ...Object.fromEntries(Object.entries({ name: f.name, phone: f.phone, email: f.email }).filter(([, v]) => v)) } } : o; };
  return [...manual, ...(local?.items || []), ...(fed?.items || [])].map(withFix);
}

const clean = (v, n = 300) => String(v ?? '').trim().slice(0, n);
const num = (v) => { const s = String(v ?? '').replace(/[$,\s]/g, ''); return s && Number.isFinite(+s) ? +s : null; };
export function manualOpp(f, id) {
  return {
    id: `man-${id}`, source: 'Entered by hand', level: clean(f.level, 40) || 'Local',
    agency: clean(f.agency, 200), title: clean(f.title, 300), solNumber: clean(f.solNumber, 100),
    summary: clean(f.summary, 2000), type: 'Solicitation', posted: new Date().toISOString(),
    deadline: f.deadline ? new Date(f.deadline).toISOString() : null,
    meetingDate: f.meetingDate ? new Date(f.meetingDate).toISOString() : null,
    naics: clean(f.naics, 6).replace(/\D/g, ''), setAside: clean(f.setAside, 120), setAsideCode: clean(f.setAsideCode, 20).toUpperCase(),
    city: clean(f.city, 80), state: clean(f.state, 2).toUpperCase(), url: /^https?:\/\//.test(f.url || '') ? clean(f.url, 1000) : '',
    valueMin: num(f.valueMin), valueMax: num(f.valueMax), insuranceMin: num(f.insuranceMin),
    bonding: f.bonding === 'yes' ? true : f.bonding === 'no' ? false : null,
    contact: manualContact(f),
  };
}
function manualContact(f) {
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(f.contactEmail, 254)) ? clean(f.contactEmail, 254).toLowerCase() : '';
  const phone = clean(f.contactPhone, 30).replace(/[^\d+()\-. x]/gi, '').trim();
  const name = clean(f.contactName, 80);
  return email || phone ? { name, title: '', email, phone } : null;
}
