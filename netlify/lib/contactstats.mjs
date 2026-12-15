// Contact coverage numbers for the admin dashboard. Pure functions over leads
// that already have contacts attached (attachContacts), so they can be tested
// and reused by the 200-lead test script.
import { normPhone, validBizEmail, companyKey, researchShown } from './enrich.mjs';
import { researchScope } from './research.mjs';

const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);
const METHOD_LABEL = {
  permit: 'Permit record (contractor, applicant, business)', planning: 'Planning agenda (developer / applicant)', license: 'Business license at the address',
  record: 'Named on the lead record', address: 'Business at the address (Google Maps)', owner: 'Property owner lookup', admin: 'Added by you', 'research-import': 'Imported research file',
};
const SOURCE_LABEL = { docs: 'Project documents', website: 'Company website', google: 'Google listing', outscraper: 'Outscraper', hunter: 'Hunter.io', skiptrace: 'Owner lookup', admin: 'Added by you', 'research-import': 'Imported research (checked on its source)' };

export function contactAnalytics(items, { research = new Map(), spend = 0, osc = null } = {}) {
  const t = { leads: items.length, withPhone: 0, withEmail: 0, withBoth: 0, missing: 0, businessIdentified: 0, decisionMakers: 0, verified: 0,
    uniquePhones: 0, uniqueBusinessPhones: 0, uniqueEmails: 0, leadsSharingPhone: 0, duplicateContacts: 0, coverage: 0,
    inScope: 0, inScopeWithPhone: 0, inScopeCoverage: 0, homeownerPhones: 0 };
  const phones = new Map(); const bizPhones = new Set(); const emails = new Set();
  const byMethod = {}; const phoneFrom = {}; const conf = { high: 0, medium: 0, low: 0 };
  const status = { found: 0, review: 0, none: 0, error: 0, notYet: 0 }; const skipped = {};
  for (const l of items) {
    const c = l.contact || {};
    const p = normPhone(c.phone)?.pretty || ''; const e = validBizEmail(c.email) ? c.email.toLowerCase() : '';
    if (p) t.withPhone++; if (e) t.withEmail++; if (p && e) t.withBoth++; if (!p && !e) t.missing++;
    if (c.company) { t.businessIdentified++; byMethod[c.method || 'record'] = (byMethod[c.method || 'record'] || 0) + 1; }
    if (c.confidence) conf[c.confidence] = (conf[c.confidence] || 0) + 1;
    if ((p || e) && c.decision) t.decisionMakers++;
    if ((p || e) && ['high', 'medium'].includes(c.confidence)) t.verified++;
    if (p) {
      const who = companyKey(c.company || c.name || l.id);
      phones.set(p, (phones.get(p) || new Set()).add(who));
      if (!c.residential) bizPhones.add(p); else t.homeownerPhones++;
      const src = c.source || 'other'; phoneFrom[src] = (phoneFrom[src] || 0) + 1;
    }
    if (e) emails.add(e);
    const scope = researchScope(l);
    if (scope.skip) skipped[scope.skip] = (skipped[scope.skip] || 0) + 1;
    else {
      t.inScope++; if (p || e) t.inScopeWithPhone++;
      const r = research.get(l.id);
      if (!r) status.notYet++; else status[r.status] = (status[r.status] || 0) + 1;
    }
  }
  t.uniquePhones = phones.size; t.uniqueBusinessPhones = bizPhones.size; t.uniqueEmails = emails.size;
  t.leadsSharingPhone = t.withPhone - phones.size;
  t.duplicateContacts = [...phones.values()].filter((s) => s.size > 1).length; // one number under two or more business names
  t.coverage = pct(items.length - t.missing, items.length);
  t.inScopeCoverage = pct(t.inScopeWithPhone, t.inScope);
  const reviewQueue = [];
  const byId = new Map(items.map((l) => [l.id, l]));
  for (const [leadId, r] of research) {
    const l = byId.get(leadId); if (!l) continue; // the lead has left the pool
    for (const [i, k] of (r.links || []).entries()) if (k.confidence === 'low' && k.review === 'pending') reviewQueue.push({ leadId, i, ...k, at: r.at, lead: { title: l.title || l.type || '', address: l.address || '', url: l.caseUrl || l.url || '' } });
  }
  const per1000 = (n) => (items.length ? Math.round((1000 * n) / items.length) : 0);
  return {
    totals: { ...t, per1000: { uniqueBusinessPhones: per1000(t.uniqueBusinessPhones), uniqueEmails: per1000(t.uniqueEmails) },
      spend: Math.round(spend * 100) / 100, costPerVerified: t.verified ? Math.round((100 * spend) / t.verified) / 100 : 0 },
    confidence: conf,
    byMethod: Object.entries(byMethod).map(([k, n]) => ({ id: k, label: METHOD_LABEL[k] || k, n })).sort((a, b) => b.n - a.n),
    phoneFrom: Object.entries(phoneFrom).map(([k, n]) => ({ id: k, label: SOURCE_LABEL[k] || k, n })).sort((a, b) => b.n - a.n),
    research: { status, skipped: Object.entries(skipped).map(([why, n]) => ({ why, n })).sort((a, b) => b.n - a.n) },
    reviewQueue: reviewQueue.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 200),
    outscraper: osc,
  };
}
export { researchShown };
