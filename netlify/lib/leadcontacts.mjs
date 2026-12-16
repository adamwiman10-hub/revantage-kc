// Researched contacts saved for one lead, and the part of them customers may see.
//
//   leadcontacts:{leadId}  contacts researched for this record that customers may see once
//                          checked (contactimport.mjs writes it). Customers get only links and
//                          channels whose status is confirmed (found on a source page) or
//                          approved (by the admin). Held and rejected ones stay in Admin.
//   leadresearch:{leadId}  record-specific research suggestions. ADMIN ONLY: nothing here reads it,
//                          so it can never reach a customer page, alert, email or export.
//
// This file has no imports so enrich.mjs can use it without a loop.

export const shownStatus = (s) => s === 'confirmed' || s === 'approved';
export const linkShown = (k) => !!k && (k.linkStatus === 'ok' || k.linkStatus === 'approved');
const digits = (v) => { let d = String(v || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d.length === 10 ? d : ''; };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const http = (u) => /^https?:\/\//i.test(String(u || ''));

// What a customer sees of one researched contact. Never the batch id, the researcher's notes or the check details.
export function publicContact(k) {
  if (!linkShown(k)) return null;
  const phone = shownStatus(k.phoneStatus) ? k.phone || '' : '';
  const email = shownStatus(k.emailStatus) ? k.email || '' : '';
  if (!phone && !email) return null;
  return {
    key: k.key, name: k.name || '', about: k.about || '', role: k.roleType || 'General office', kind: k.kind || 'office',
    phone, phoneLabel: phone ? k.phoneLabel || 'Office line' : '', email, emailLabel: email ? k.emailLabel || '' : '',
    rating: Number(k.rating) || 0, ask: k.ask || '',
    sources: (k.sourceUrls || []).filter(http).slice(0, 3).map((url) => ({ url, host: hostOf(url) })),
    researchedAt: k.researchedAt || '', checkedAt: k.checkedAt || '',
    // Published in a public source but not yet called or emailed by us.
    tested: !!((phone && k.tested?.phone) || (email && k.tested?.email)),
  };
}

// The contacts customers may see for one lead, in the research's preference order,
// with no phone number or email shown twice on the lead.
export function publicContacts(rec, taken = { phones: new Set(), emails: new Set() }) {
  const out = [];
  for (const k of rec?.links || []) {
    const c = publicContact(k);
    if (!c) continue;
    const d = digits(c.phone), e = c.email.toLowerCase();
    if (d && taken.phones.has(d)) { c.phone = ''; c.phoneLabel = ''; }
    if (e && taken.emails.has(e)) { c.email = ''; c.emailLabel = ''; }
    if (!c.phone && !c.email) continue;
    if (d && c.phone) taken.phones.add(d);
    if (e && c.email) taken.emails.add(e);
    out.push(c);
  }
  return out;
}

// Adds lead.contacts (researched contacts customers may see). The lead's own contact stays first
// when it already has a phone or email (an admin-entered or verified contact always wins);
// otherwise the strongest researched contact becomes the one to call.
export function withResearched(l, rec) {
  if (!rec) return l;
  const c = l.contact;
  const taken = { phones: new Set(), emails: new Set() };
  const has = !!(c && (c.phone || c.email));
  if (has) { if (digits(c.phone)) taken.phones.add(digits(c.phone)); if (c.email) taken.emails.add(String(c.email).toLowerCase()); }
  const list = publicContacts(rec, taken);
  if (!list.length) return l;
  if (has) return { ...l, contacts: list };
  const [top, ...rest] = list;
  return { ...l, contact: primaryOf(top), contacts: rest };
}

// A researched contact in the shape lead.contact has everywhere else (cards, alerts, Call buttons).
export function primaryOf(t) {
  return {
    company: t.about || t.name, name: '', title: t.about ? t.name : '', phone: t.phone, email: t.email, website: '',
    verified: 'Found in published sources', verifiedAt: t.checkedAt, source: 'research-import', imported: true,
    role: t.role, kind: t.kind, phoneLabel: t.phoneLabel, emailLabel: t.emailLabel, rating: t.rating, ask: t.ask, sources: t.sources,
    researchedAt: t.researchedAt, tested: t.tested,
    relationship: t.role, confidence: '', decision: !['General office', 'Leasing representative'].includes(t.role), sourceUrl: t.sources[0]?.url || '', sourceLabel: t.sources[0]?.host || '', method: 'research-import', checkedAt: t.checkedAt,
  };
}
