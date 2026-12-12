// Business phone numbers for leads that name a company (builders, developers).
// Looks the business up on Google Places by name and city. Only businesses:
// homeowners and other private people are never looked up.
// Needs GOOGLE_PLACES_API_KEY in Netlify; without it nothing happens.
// Answers are kept 30 days (bizphone:{name|area}) so each business costs one lookup a month.
import { db } from './core.mjs';

const KEEP = 30 * 86400e3;
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
  .filter((w) => w.length > 2 && !['inc', 'llc', 'the', 'and', 'company', 'group', 'corp', 'co'].includes(w));

// The place Google returns must share the business's main name word, or we don't trust it.
export const sameBusiness = (want, got) => { const g = new Set(words(got)); const w = words(want); return w.length > 0 && g.has(w[0]); };

export async function lookupBusiness(name, area, { key = process.env.GOOGLE_PLACES_API_KEY, fetchFn = fetch } = {}) {
  if (!key || !name) return null;
  const store = db();
  const k = `bizphone:${`${name}|${area}`.toLowerCase().slice(0, 200)}`;
  const hit = await store.get(k);
  if (hit && Date.now() - new Date(hit.at).getTime() < KEEP) return hit.found || null;
  let found = null;
  try {
    const r = await fetchFn('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'x-goog-fieldmask': 'places.displayName,places.nationalPhoneNumber,places.websiteUri,places.formattedAddress' },
      body: JSON.stringify({ textQuery: `${name} ${area || 'Kansas City'}`, pageSize: 3, regionCode: 'US' }),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return null; // try again next refresh
    const p = ((await r.json()).places || []).find((x) => x.nationalPhoneNumber && sameBusiness(name, x.displayName?.text));
    if (p) found = { phone: p.nationalPhoneNumber, website: /^https?:\/\//i.test(p.websiteUri || '') ? p.websiteUri : '', listed: p.displayName?.text || '' };
  } catch { return null; }
  await store.set(k, { at: new Date().toISOString(), found });
  return found;
}

// Adds phone and website to leads with a company. At most `max` new lookups a run.
export async function addBusinessPhones(items, { max = 40, ...o } = {}) {
  if (!(o.key ?? process.env.GOOGLE_PLACES_API_KEY)) return 0;
  let n = 0; const done = new Map();
  for (const i of items) {
    const c = i.company; if (!c?.name) continue;
    const id = `${c.name}|${c.area || ''}`;
    if (!done.has(id)) { if (n >= max) break; n++; done.set(id, await lookupBusiness(c.name, c.area, o)); }
    const f = done.get(id);
    if (f) i.company = { ...c, phone: f.phone, website: f.website };
  }
  return n;
}
