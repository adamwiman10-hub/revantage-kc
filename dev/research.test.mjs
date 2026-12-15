// Contact research: permit contacts, planning agendas, business licenses,
// Outscraper (gated), attaching "Who to contact" to leads, admin review and
// analytics. Every outside service is a stub here; nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rkc-research-'));
process.env.RKC_LOCAL_STORE = dir;
process.env.ADMIN_PASSWORD = 'correct horse';
process.env.SESSION_SECRET = 'test-secret';

const { db } = await import('../netlify/lib/core.mjs');
const P = await import('../netlify/lib/permits.mjs');
const R = await import('../netlify/lib/research.mjs');
const O = await import('../netlify/lib/outscraper.mjs');
const en = await import('../netlify/lib/enrich.mjs');
const { contactAnalytics } = await import('../netlify/lib/contactstats.mjs');
const admin = (await import('../netlify/functions/admin.mjs')).default;

// A stand-in for CompassKC, the KCMO license data, the Overland Park agendas and Outscraper.
const calls = [];
const PERMITS = {
  'CPBC-2026-00001': { id: 'case-1', type: 'Commercial Building', contacts: [
    { ContactTypeName: 'Applicant', GlobalEntityName: '', FirstName: 'Pat', LastName: 'PAT HOMEOWNER' },
    { ContactTypeName: 'Business (Licensed Contractor)', GlobalEntityName: 'ACME BUILDERS LLC', FirstName: '', LastName: '' },
    { ContactTypeName: 'Applicant', GlobalEntityName: 'ACME BUILDERS LLC', FirstName: 'Jo', LastName: 'JO ESTIMATOR' },
    { ContactTypeName: 'Architect', GlobalEntityName: 'BLUEPRINT ARCHITECTS INC', FirstName: '', LastName: '' } ] },
  'CPZ-2026-00002': { id: 'case-2', type: 'Zoning Clearance for Business License', contacts: [
    { ContactTypeName: 'Applicant', GlobalEntityName: 'NEW TACO SHOP LLC', FirstName: 'Sam', LastName: 'SAM OWNER' } ] },
  'CPBC-2026-00003': { id: 'case-3', type: 'Commercial Building', contacts: [
    { ContactTypeName: 'Applicant', GlobalEntityName: '', FirstName: 'Lee', LastName: 'LEE PRIVATE' } ] },
  'CPBC-2026-00004': { id: 'case-4', type: 'Commercial Building', contacts: [] },
};
const LICENSES = {
  '10 MAIN ST': [{ business_name: 'CORNER CAFE LLC' }],
  '20 OAK ST': [{ business_name: 'ALPHA DENTAL PC' }, { dba_name: 'BETA SALON' }, { business_name: 'JOHN SMITH', dba_name: 'SMITH JOHN' }],
};
const AGENDA = `<p><span>Final Plat - PLT2026-00053</span><span> - CityPlace Eighth Plat - Vicinity of 113th Street and Switzer Road. Application made by TGC Group. (Related Case No. PLT2019-00015). </span><span>Chris Clinton</span></p>
<p><span>Final Development Plan - DEV2026-00080 - 11940 Metcalf Avenue - 11940 Metcalf Avenue. Application made by Polsinelli PC. (Related Case No. REZ1994-00030).</span></p>
<p><span>Rezoning - REZ2026-00010</span></p><p><span> - Oak Park Mall - Vicinity of 95th Street and Quivira Road. Application made by Oak Park Mall, LLC. </span></p>`;
let osc = { pending: 1, result: [{ query: 'acme.test', emails: [{ value: 'bids@acme.test', sources: [{ ref: 'https://acme.test/contact' }] }, { value: 'noreply@acme.test' }], phones: [{ value: '+1 816-204-7700' }] }] };
async function fetchFn(u, o = {}) {
  u = String(u); calls.push(u);
  if (u.includes('/energov/search/criteria')) return Response.json({ Result: { Keyword: '', PermitCriteria: {}, PlanCriteria: {} } });
  if (u.includes('/energov/search/search')) {
    const b = JSON.parse(o.body); const p = PERMITS[b.Keyword];
    assert.equal(o.headers.tenantId, '7');
    return Response.json({ Result: { EntityResults: p ? [{ CaseId: p.id, CaseNumber: b.Keyword, CaseType: p.type, CaseStatus: 'Issued', AddressDisplay: '1 A St' }] : [] } });
  }
  if (u.includes('/entity/contacts/search')) { const p = Object.values(PERMITS).find((x) => x.id === JSON.parse(o.body).EntityId); return Response.json({ Result: p.contacts }); }
  if (u.includes('data.kcmo.org/resource/pnm4-68wg')) { const w = new URL(u).searchParams.get('$where'); const k = (w.match(/= '([^']+)'/) || [])[1]; return Response.json(LICENSES[k] || []); }
  if (u.includes('MeetingTypeList.aspx')) return new Response('<a href="/Portal/MeetingInformation.aspx?Id=1">Planning Commission - December 14, 2026</a>');
  if (u.includes('MeetingInformation.aspx?Id=1')) return new Response('<script>var x = "/document/77/Planning%20Commission.docx?handle=AB";</script>');
  if (u.includes('/document/77/')) return new Response(AGENDA);
  if (u.includes('outscraper')) {
    assert.equal(o.headers['X-API-KEY'], 'osc-test-key', 'the key goes in a header, never in the URL');
    if (u.includes('/emails-and-contacts')) return Response.json({ id: 'req-1', status: 'Pending' });
    if (u.includes('/requests/req-1')) { if (osc.pending-- > 0) return Response.json({ id: 'req-1', status: 'Pending' }); return Response.json({ id: 'req-1', status: 'Success', data: [osc.result] }); }
  }
  return new Response('not found', { status: 404 });
}

test('permit and agenda readers: names, roles, business filter, agenda parsing', () => {
  assert.equal(P.personName('Aaron', 'AARON MORRIS'), 'Aaron Morris');
  assert.equal(P.personName('ric', 'ginn'), 'Ric Ginn');
  assert.equal(P.permitRole('Business (Licensed Contractor)').decision, true);
  assert.equal(P.permitRole('Applicant').decision, false);
  assert.ok(P.looksLikeBusiness('ONE LIFE CHIROPRACTIC PC')); assert.ok(!P.looksLikeBusiness('SMITH JOHN'));
  const m = P.parseAgenda(P.htmlText(AGENDA));
  assert.deepEqual(m.get('PLT2026-00053'), { applicant: 'TGC Group', project: 'CityPlace Eighth Plat', related: ['PLT2019-00015'] });
  assert.equal(m.get('DEV2026-00080').applicant, 'Polsinelli PC');
  assert.equal(m.get('REZ2026-00010').applicant, 'Oak Park Mall, LLC', 'the case heading on its own line above the description');
  assert.equal(m.has('PLT2019-00015'), false, 'an old related case is not given the new applicant');
  assert.equal(R.titleCase('ACME BUILDERS LLC'), 'Acme Builders LLC');
  // an email typed into the name box is kept as the permit's email; a "person" that repeats the company is dropped
  assert.deepEqual(P.contactOf({ ContactTypeName: 'Applicant', GlobalEntityName: 'Jackson Dean Construction', FirstName: 'kylep@jacksondean.test', LastName: 'Pettersen' }),
    { type: 'Applicant', company: 'Jackson Dean Construction', person: 'Pettersen', email: 'kylep@jacksondean.test' });
  assert.equal(P.contactOf({ ContactTypeName: 'Contractor', GlobalEntityName: 'Apex Engineers, Inc', FirstName: 'Apex', LastName: 'Engineers' }).person, '');
  assert.equal(P.contactOf({ ContactTypeName: 'Contractor', GlobalEntityName: 'Pool Co', FirstName: 'Recreation', LastName: 'Wholesale LLC' }).person, '');
});

test('research: permit contacts become high-confidence links; private persons are never named; licenses fill gaps', async () => {
  const s = db();
  const leads = [
    { id: 'kcp-CPBC-2026-00001', source: 'KCMO permits', type: 'Commercial remodel', ref: 'CPBC-2026-00001', address: '1 A St, Kansas City, MO 64108', trades: ['electrical'], date: '2026-12-10' },
    { id: 'kcp-CPZ-2026-00002', source: 'KCMO permits', type: 'New business opening', ref: 'CPZ-2026-00002', address: '2 B St, Kansas City, MO 64108', trades: ['construction'], date: '2026-12-09' },
    { id: 'kcp-CPBC-2026-00003', source: 'KCMO permits', type: 'Commercial remodel', ref: 'CPBC-2026-00003', address: '10 Main St, Kansas City, MO 64108', date: '2026-12-08' },
    { id: 'kcp-CPBC-2026-00004', source: 'KCMO permits', type: 'Commercial remodel', ref: 'CPBC-2026-00004', address: '20 Oak St, Kansas City, MO 64108', date: '2026-12-07' },
    { id: 'opdev-PLT2026-00053', source: 'Overland Park development plans', type: 'New subdivision planned', ref: 'PLT2026-00053', address: 'Overland Park, KS', date: '2026-12-06' },
    { id: 'opdev-DEV2026-00080', source: 'Overland Park development plans', type: 'New project planned', ref: 'DEV2026-00080', address: 'Overland Park, KS', date: '2026-12-05' },
    { id: 'kcdb-2026-1', source: 'KCMO dangerous buildings', type: 'Dangerous building', address: '5 C St, Kansas City, MO', date: '2026-12-05' },
  ];
  await s.set('leads:public', { items: leads });
  const r = await R.runResearch({ fetchFn, concurrency: 2 });
  assert.equal(r.due, 6, 'the dangerous-building complaint is not researched'); assert.equal(r.errors, 0);

  const a = await s.get('research:kcp-CPBC-2026-00001');
  assert.equal(a.status, 'found');
  assert.equal(a.links[0].company, 'Acme Builders LLC'); assert.equal(a.links[0].relationship, 'Licensed contractor on the permit');
  assert.equal(a.links[0].confidence, 'high'); assert.equal(a.links[0].decision, true);
  assert.equal(a.links[0].person, 'Jo Estimator', 'the person listed for the same business is kept');
  assert.match(a.links[0].sourceUrl, /compasskc\.kcmo\.org\/EnerGov_Prod\/SelfService#\/permit\/case-1$/);
  assert.equal(a.links.length, 2, 'contractor and architect; the homeowner applicant is left out');
  assert.ok(!JSON.stringify(a).includes('Homeowner'), 'no private person is saved');

  const b = await s.get('research:kcp-CPZ-2026-00002');
  assert.equal(b.links[0].relationship, 'Business opening here (applied for the permit)'); assert.equal(b.links[0].decision, true);

  const c = await s.get('research:kcp-CPBC-2026-00003');
  assert.equal(c.links[0].company, 'Corner Cafe LLC'); assert.equal(c.links[0].confidence, 'medium'); assert.equal(c.links[0].method, 'license');
  assert.match(c.notes[0], /only private persons/);

  const d = await s.get('research:kcp-CPBC-2026-00004');
  assert.equal(d.status, 'review', 'two businesses at one address: possible matches only');
  assert.deepEqual(d.links.map((x) => [x.company, x.confidence, x.review]), [['Alpha Dental PC', 'low', 'pending'], ['Beta Salon', 'low', 'pending']]);

  const e = await s.get('research:opdev-PLT2026-00053');
  assert.equal(e.links[0].company, 'TGC Group'); assert.equal(e.links[0].relationship, 'Developer (applied for this case)'); assert.equal(e.links[0].method, 'planning');
  const f = await s.get('research:opdev-DEV2026-00080');
  assert.equal(f.links[0].decision, false, 'a law firm that applied is an agent, not the developer');

  // Nothing is researched twice in a row; the agenda is read once and cached.
  const before = calls.length;
  assert.equal((await R.runResearch({ fetchFn })).due, 0);
  assert.equal(calls.length, before);
  assert.ok((await s.get('planning:op')).cases['PLT2026-00053']);

  // Who to contact on the lead card.
  const book = await en.loadContacts();
  const out = en.attachContacts(leads, book);
  const ca = out[0].contact;
  assert.equal(ca.company, 'Acme Builders LLC'); assert.equal(ca.name, 'Jo Estimator'); assert.equal(ca.relationship, 'Licensed contractor on the permit');
  assert.equal(ca.confidence, 'high'); assert.equal(ca.decision, true); assert.match(ca.sourceUrl, /permit\/case-1/); assert.equal(ca.phone, '');
  assert.equal(out[3].contact, undefined, 'possible matches are hidden until approved');
  assert.equal(en.hasContact(out[0]), false, 'a business with no phone yet is not counted as reachable');
  // Research companies are queued for the phone and email lookup.
  const { companiesToCheck } = await import('../netlify/lib/enrichjob.mjs');
  const names = (await companiesToCheck()).map((x) => x.name);
  for (const n of ['Acme Builders LLC', 'New Taco Shop LLC', 'Corner Cafe LLC', 'TGC Group']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('Alpha Dental PC'));

  // Admin reviews the possible matches.
  const ac = (await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }))).headers.get('set-cookie').split(';')[0];
  const post = (route, body) => admin(new Request(`https://x.test/api/admin/${route}`, { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json', cookie: ac }, body: JSON.stringify(body) }));
  const an = await (await admin(new Request('https://x.test/api/admin/enrichment', { headers: { cookie: ac } }))).json();
  assert.equal(an.analytics.reviewQueue.length, 2);
  assert.equal((await post('research/review', { leadId: 'kcp-CPBC-2026-00004', i: 0, decision: 'approved' })).status, 200);
  assert.equal((await post('research/review', { leadId: 'kcp-CPBC-2026-00004', i: 1, decision: 'rejected' })).status, 200);
  const [approved] = en.attachContacts([leads[3]], await en.loadContacts());
  assert.equal(approved.contact.company, 'Alpha Dental PC'); assert.equal(approved.contact.confidence, 'medium');
  // An admin decision survives the next research pass.
  await R.researchLead(leads[3], { fetchFn, prev: await s.get('research:kcp-CPBC-2026-00004') });
  assert.deepEqual((await s.get('research:kcp-CPBC-2026-00004')).links.map((x) => x.review), ['approved', 'rejected']);
  // An admin-entered contact always wins over research.
  await s.set('leadcontact:kcp-CPBC-2026-00001', { leadId: 'kcp-CPBC-2026-00001', company: 'Acme Builders LLC', name: 'Jo', phone: '(816) 204-1111', at: new Date().toISOString() });
  assert.equal(en.attachContacts([leads[0]], await en.loadContacts())[0].contact.phone, '(816) 204-1111');
  await s.del('leadcontact:kcp-CPBC-2026-00001');

  // Backup download: admin only, holds the research records.
  assert.equal((await admin(new Request('https://x.test/api/admin/backup'))).status, 401);
  const bk = await admin(new Request('https://x.test/api/admin/backup', { headers: { cookie: ac } }));
  assert.match(bk.headers.get('content-disposition'), /attachment; filename="revantage-backup-/);
  assert.equal((await bk.json()).data['research:'].length, 6);
});

test('Outscraper: off without key, license and approval; free domains, then paid only when allowed; never past the limit; one lookup per domain', async () => {
  const s = db();
  const helpers = { normPhone: en.normPhone, validBizEmail: en.validBizEmail };
  const u0 = await O.oscUsage();
  assert.equal(O.oscGate(u0).ok, false); assert.match(O.oscGate(u0).why, /OUTSCRAPER_API_KEY/);
  process.env.OUTSCRAPER_API_KEY = 'osc-test-key';
  assert.match(O.oscGate(u0).why, /license/);
  assert.equal((await O.oscLookup('https://acme.test', { fetchFn, ...helpers })).skipped, true);
  assert.ok(!calls.some((x) => x.includes('outscraper')), 'no call before the license is confirmed');
  process.env.OUTSCRAPER_TERMS_OK = 'yes';
  assert.equal(O.oscGate(u0).ok, true, 'free domains need no paid approval');
  assert.equal(O.oscGate({ ...u0, found: 500 }).ok, false, 'past the free domains: paid use must be switched on');
  process.env.OUTSCRAPER_PAID_OK = 'yes';
  assert.equal(O.oscGate({ ...u0, found: 500 }).ok, true);
  assert.equal(O.oscGate({ ...u0, found: 900, spent: 19.999 }).ok, false, 'the $20 limit holds');
  assert.equal(O.domainOf('https://www.Acme.test/contact'), 'acme.test');
  assert.equal((await O.oscLookup('https://somebody.gmail.com', { fetchFn, ...helpers })).skipped, true, 'shared email domains are never looked up');

  // Request, wait (polls), parse; then the domain is cached and never paid for twice.
  const r = await O.oscLookup('https://www.acme.test/', { fetchFn, pollMs: 1, waitMs: 2000, ...helpers });
  assert.deepEqual(r.emails.map((e) => e.email), ['bids@acme.test'], 'no-reply addresses are dropped');
  assert.deepEqual(r.phones.map((p) => p.phone), ['(816) 204-7700']);
  const u1 = await O.oscUsage();
  assert.equal(u1.requests, 1); assert.equal(u1.found, 1); assert.equal(u1.spent, 0, 'inside the free domains');
  const n = calls.filter((x) => x.includes('emails-and-contacts')).length;
  const again = await O.oscLookup('https://acme.test', { fetchFn, ...helpers });
  assert.equal(again.cached, true); assert.equal(calls.filter((x) => x.includes('emails-and-contacts')).length, n);

  // In the enrichment chain: a company with a known website and no email yet gets Outscraper's email.
  const key = en.companyKey('Acme Builders LLC');
  await s.set(`contact:${key}`, { key, name: 'Acme Builders LLC', website: 'https://acme.test/', status: 'missing', tries: 1 });
  const rec = await en.enrichCompany({ name: 'Acme Builders LLC', area: 'Kansas City, MO' }, { fetchFn: async (u, o) => (String(u).includes('acme.test') && !String(u).includes('outscraper') ? new Response('', { status: 404 }) : fetchFn(u, o)), oscWaitMs: 100 });
  assert.equal(rec.email, 'bids@acme.test'); assert.equal(rec.emailSrc, 'outscraper'); assert.equal(rec.phone, '(816) 204-7700');
  assert.match(rec.verified, /Outscraper/);
  assert.ok(en.providers().find((p) => p.id === 'outscraper').configured);
  // The key never appears in what admin pages receive.
  const ac = (await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }))).headers.get('set-cookie').split(';')[0];
  const page = await (await admin(new Request('https://x.test/api/admin/enrichment', { headers: { cookie: ac } }))).text();
  assert.ok(!page.includes('osc-test-key'));
  assert.ok(JSON.parse(page).analytics.outscraper.keySet);
  for (const k of ['OUTSCRAPER_API_KEY', 'OUTSCRAPER_TERMS_OK', 'OUTSCRAPER_PAID_OK']) delete process.env[k];
});

test('analytics: totals, unique and duplicate phones, coverage, methods, cost per verified contact', () => {
  const items = [
    { id: 'kcp-A-2026-1', ref: 'CPBC-2026-1', contact: { company: 'Acme', phone: '(816) 204-7700', email: 'bids@acme.test', confidence: 'high', decision: true, method: 'permit', source: 'website' } },
    { id: 'kcp-A-2026-2', ref: 'CPBC-2026-2', contact: { company: 'Acme Builders', phone: '(816) 204-7700', confidence: 'high', decision: true, method: 'permit', source: 'google' } },
    { id: 'kcp-A-2026-3', ref: 'CPBC-2026-3', contact: { company: 'Zed Co', email: 'hi@zed.test', confidence: 'medium', decision: true, method: 'license', source: 'outscraper' } },
    { id: 'kcp-A-2026-4', ref: 'CPBC-2026-4', contact: { company: 'Nope LLC', phone: '', confidence: 'high', method: 'permit' } },
    { id: 'kcdb-1' },
  ];
  const a = contactAnalytics(items, { research: new Map([['kcp-A-2026-1', { status: 'found' }]]), spend: 1.5 });
  const t = a.totals;
  assert.equal(t.leads, 5); assert.equal(t.withPhone, 2); assert.equal(t.withEmail, 2); assert.equal(t.withBoth, 1); assert.equal(t.missing, 2);
  assert.equal(t.uniqueBusinessPhones, 1); assert.equal(t.leadsSharingPhone, 1); assert.equal(t.duplicateContacts, 1, 'one number under two names');
  assert.equal(t.coverage, 60); assert.equal(t.inScope, 4); assert.equal(t.verified, 3); assert.equal(t.costPerVerified, 0.5);
  assert.equal(a.byMethod[0].id, 'permit'); assert.equal(a.byMethod[0].n, 3);
  assert.equal(a.research.status.found, 1); assert.equal(a.research.status.notYet, 3);
  assert.ok(a.research.skipped[0].why.startsWith('Property complaint'));
});

test('Raymore permits: the contractor phone on the city record is kept, only for a company', async () => {
  const { raymoreLeads } = await import('../netlify/lib/leads.mjs');
  const [a, b] = raymoreLeads([
    { attributes: { Project_ID: '1', Description: 'NEW RESIDENTIAL CONSTRUCTION', Property: '1 OAK DR', Contractor_Name: 'TRI-COUNTY PLUMBING LLC', Contractor_Phone: '816-850-6003' } },
    { attributes: { Project_ID: '2', Description: 'NEW RESIDENTIAL CONSTRUCTION', Property: '2 OAK DR', Contractor_Name: 'JANE PRIVATE', Contractor_Phone: '816-850-6004' } },
  ]);
  assert.equal(a.company.phone, '(816) 850-6003');
  assert.equal(b.company, undefined); assert.ok(!JSON.stringify(b).includes('6004'), 'a private owner-builder phone is never kept');
  const [l] = en.attachContacts([a], await en.loadContacts());
  assert.equal(l.phone, '(816) 850-6003'); assert.equal(l.contact.verified, 'From the project documents');
});
