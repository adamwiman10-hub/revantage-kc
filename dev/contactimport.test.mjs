// Researched contact import: matching, source checks, holds, customer visibility, re-import,
// rollback and the admin routes. All data here is made up: (999) numbers and .test domains.
// Source pages are a stub; nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rkc-cimport-'));
process.env.RKC_LOCAL_STORE = dir;
process.env.ADMIN_PASSWORD = 'correct horse';
process.env.SESSION_SECRET = 'test-secret';

const { db } = await import('../netlify/lib/core.mjs');
const C = await import('../netlify/lib/contactimport.mjs');
const en = await import('../netlify/lib/enrich.mjs');
const admin = (await import('../netlify/functions/admin.mjs')).default;
const my = (await import('../netlify/functions/my.mjs')).default;

const reset = async () => { for (const f of await fs.readdir(dir)) await fs.rm(path.join(dir, f), { force: true }); };
const lead = (id, address, extra = {}) => ({ id, source: 'KCMO permits', type: 'Commercial remodel', trades: ['construction', 'electrical'], title: `Commercial remodel ${id}`, address, date: '2026-12-14T15:00:00', url: 'https://records.test/', ...extra });
const LEADS = [
  lead('kcp-CPBC-2026-00001', '100 E 10th St, Kansas City, MO 64106', { ref: 'CPBC-2026-00001' }),
  lead('kcp-CPBC-2026-00002', '100 E 10th St, Kansas City, MO 64106', { ref: 'CPBC-2026-00002' }), // same address, different record
  lead('kcp-CPBC-2026-00003', '4150 N Mulberry Dr STE 100, Kansas City, MO 64116', { ref: 'CPBC-2026-00003' }),
  lead('opdev-PDP2026-00001', 'Vicinity of the northwest corner of 115th Street and Nall Avenue, Overland Park, KS', { source: 'Overland Park development plans', ref: 'PDP2026-00001' }),
  lead('kc311-3500001', '3004 Benton Blvd, Kansas City, MO 64128', { source: 'KCMO 311', ref: '311 #3500001' }),
  lead('olathe-BR26-0001', '12476 S Hastings St, Olathe, KS', { source: 'Olathe permits', ref: 'Permit BR26-0001' }),
];
const contact = (id, label, phone, email, extra = {}) => ({ id, priority: 8, context: 'Project • Test', contact: label, phone, email, notes: 'Ask for the project manager.', source_urls: [`https://src${id}.test/contact`], phone_tested: false, email_tested: false, records_office: false, ...extra });
const FILE = () => ({
  batch: 'test-batch-1', research_date: '2026-12-15', instructions: 'Test brief.',
  contacts: [
    contact(1, 'Alpha Builders • Estimating', '+19992010001', 'bids@alpha.test', { priority: 7 }),
    contact(2, 'Beta Development • Office', '+19992010002', 'info@beta.test', { priority: 10 }),
    contact(3, 'Gamma Co • Owner', '+19992010003', null),
    contact(4, 'Secret Research Desk', '+19992010004', 'hidden@secret.test', { priority: 5 }),
    contact(5, 'City records', '+19992010005', 'records@city.test', { priority: 2, records_office: true }),
    contact(6, 'Old Email Co • Office', '+19992010006', 'old@oldco.test', { notes: 'Email from an older filing. Confirm by phone.' }),
    contact(7, 'Delta Partners • Office', '+19992010007', 'office@delta.test', { notes: 'Contact appears on prior project filings.' }),
    contact(8, 'Empty Co', null, null),
    contact(9, 'Echo Leasing • Leasing', '+19992010009', null),
  ],
  matches: [
    { jurisdiction: 'Kansas City, MO', record_id: 'CPBC-2026-00001', record_type: 'permit_or_planning', label: 'x', address: '100 E 10th Street', candidate_contact_ids: [1, 2], internal_only_ids: [4] },
    { jurisdiction: 'Kansas City, MO', record_id: 'cpbc-2026-00002 ', record_type: 'permit_or_planning', label: 'x', address: '100 E 10th St', candidate_contact_ids: [2, 8], internal_only_ids: [] },
    { jurisdiction: 'Kansas City, MO', record_id: 'CPBC-2026-00003', record_type: 'permit_or_planning', label: 'x', address: '4150 N Mulberry Dr Ste 100', candidate_contact_ids: [3, 6], internal_only_ids: [4] },
    { jurisdiction: 'Overland Park, KS', record_id: 'PDP2026-00001', record_type: 'permit_or_planning', label: 'x', address: 'NW 115th and Nall', candidate_contact_ids: [7], internal_only_ids: [] },
    { jurisdiction: 'Kansas City, MO', record_id: '311-3500001', record_type: '311', label: 'x', address: '3004 Benton Blvd', candidate_contact_ids: [], internal_only_ids: [9] },
    { jurisdiction: 'Olathe, KS', record_id: 'BR26-0001', record_type: 'permit_or_planning', label: 'x', address: '99 W Other St', candidate_contact_ids: [9], internal_only_ids: [] },
    { jurisdiction: 'Kansas City, MO', record_id: 'CPBC-2026-09999', record_type: 'permit_or_planning', label: 'x', address: '1 Main St', candidate_contact_ids: [1], internal_only_ids: [] },
  ],
});
// Source pages: each lists its contact's phone and email in a different format.
const PAGES = {
  'https://src1.test/contact': '<p>Call (999) 201-0001 or email <a href="mailto:bids@alpha.test">us</a></p>',
  'https://src2.test/contact': '<p>999.201.0002</p><a href="/cdn-cgi/l/email-protection#CF">x</a><span data-cfemail="HEX"></span>',
  'https://src3.test/contact': '<p>+1 999-201-0003</p>',
  'https://src6.test/contact': '<p>999-201-0006 old@oldco.test</p>',
  'https://src7.test/contact': '<p>999 201 0007 office@delta.test</p>',
};
// Cloudflare hides emails as hex: key byte, then each byte XOR the key.
const cf = (s, k = 0x5a) => k.toString(16).padStart(2, '0') + [...Buffer.from(s)].map((b) => (b ^ k).toString(16).padStart(2, '0')).join('');
PAGES['https://src2.test/contact'] = PAGES['https://src2.test/contact'].replace('HEX', cf('info@beta.test'));
const fetchFn = async (url) => {
  if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /private', { status: 200 });
  const body = PAGES[url];
  return body ? new Response(body, { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('nope', { status: 404 });
};
async function setup({ check = true } = {}) {
  await reset();
  await db().set('leads:public', { items: LEADS, fetchedAt: new Date().toISOString() });
  const up = await C.upload(JSON.stringify(FILE()));
  if (check) { const file = C.parseFile(JSON.stringify(FILE())); for (const c of C.toCheck(file)) await C.runChecks(up.batch, [c.id], { fetchFn }); }
  return up;
}
const ALL_SECRET = ['999) 201-0004', '9992010004', 'hidden@secret.test', 'Secret Research Desk', '201-0005', 'records@city.test'];
const noSecrets = (json, where) => { for (const s of ALL_SECRET) assert.ok(!json.includes(s), `${where} must not include ${s}`); };

test('records match by jurisdiction and exact ID (formatting only), addresses and units are confirmed, the rest is reported', async () => {
  const up = await setup();
  assert.equal(up.counts.matches, 7); assert.equal(up.counts.offices, 1);
  const rep = await C.dryRun(up.batch);
  const by = Object.fromEntries(rep.records.map((r) => [r.recordId, r]));
  assert.equal(by['CPBC-2026-00001'].status, 'matched');
  assert.equal(by['cpbc-2026-00002'].status, 'matched', 'case and spaces are formatting only');
  assert.equal(by['CPBC-2026-00003'].status, 'matched', 'suite matches STE');
  assert.equal(by['PDP2026-00001'].status, 'matched', 'intersection: same corner and streets');
  assert.equal(by['311-3500001'].status, 'matched', '311 prefix is formatting');
  assert.equal(by['BR26-0001'].status, 'conflict'); assert.match(by['BR26-0001'].why, /Address differs/);
  assert.equal(by['CPBC-2026-09999'].status, 'missing');
  assert.equal(rep.totals.matched, 5); assert.equal(rep.totals.unmatched, 2);
  // a dry run writes nothing but the report
  assert.equal(await db().get('leadcontacts:kcp-CPBC-2026-00001'), null);
  assert.deepEqual(C.sameAddress('100 E 10th St Ste 2', '100 E 10th St, Kansas City, MO').ok, false, 'a unit on one side only is a conflict');
  assert.equal(C.sameAddress('100 W 10th St', '100 E 10th St, Kansas City, MO').ok, false, 'direction must agree');
  assert.equal(C.sameAddress('SE 115th and Nall', 'Vicinity of the northwest corner of 115th Street and Nall Avenue, Overland Park, KS').ok, false, 'corner must agree');
  assert.equal(C.sameAddress('8008–8016 Antioch Rd', '8008-8016 Antioch Road, Overland Park, KS').ok, true);
  assert.equal(C.sameAddress('Park 169, Third Plat', 'Park 169, Third Plat, Olathe, KS').ok, true, 'a place name with the same words matches');
  assert.equal(C.sameAddress('Park 169', 'Park 169, Third Plat, Olathe, KS').ok, false, 'a different plat is not the same place');
});

test('source checks find phones and emails in any format, and hold what they cannot confirm', async () => {
  const up = await setup();
  const r = await C.importReport(up.batch);
  const ck = Object.fromEntries(r.toCheck.map((c) => [c.id, c.check]));
  assert.equal(ck[1].phone, 'found'); assert.equal(ck[1].email, 'found');
  assert.equal(ck[2].phone, 'found'); assert.equal(ck[2].email, 'found', 'Cloudflare-hidden email is read');
  assert.equal(ck[3].phone, 'found'); assert.equal(ck[3].email, 'none');
  assert.equal(ck[9].phone, 'unreachable', 'a source page that answers 404 is never "found"'); assert.match(ck[9].pages[0].why, /404/);
  assert.ok(!r.toCheck.some((c) => ['4', '5'].includes(c.id)), 'internal-only and records-office contacts are not checked for customers');
  // a page that does not have the number
  PAGES['https://src3.test/contact'] = '<p>Nothing here</p>';
  const [again] = await C.runChecks(up.batch, ['3'], { fetchFn });
  assert.equal(again.phone, 'not found');
  PAGES['https://src3.test/contact'] = '<p>+1 999-201-0003</p>';
  // robots.txt is respected; a compressed PDF never counts as "not found"
  const bot = await C.checkSources({ id: 'x', phone: '+19992010001', email: '', sourceUrls: ['https://src1.test/private/page'] }, { fetchFn });
  assert.equal(bot.phone, 'unreachable'); assert.match(bot.pages[0].why, /robots/);
  const pdf = await C.checkSources({ id: 'y', phone: '+19992010001', email: '', sourceUrls: ['https://pdf.test/a.pdf'] }, { fetchFn: async (u) => (u.endsWith('robots.txt') ? new Response('', { status: 404 }) : new Response('%PDF-1.7 \x00\x01 compressed', { status: 200, headers: { 'content-type': 'application/pdf' } })) });
  assert.equal(pdf.phone, 'unreachable');
});

test('apply: listed order, separate records at one address, holds, internal-only kept out, empty fields skipped', async () => {
  const up = await setup();
  await assert.rejects(C.apply(up.batch), /dry run first/);
  await C.dryRun(up.batch);
  const a = await C.apply(up.batch);
  assert.ok(a.written >= 5);
  const one = await db().get('leadcontacts:kcp-CPBC-2026-00001');
  assert.deepEqual(one.links.map((k) => k.name), ['Alpha Builders • Estimating', 'Beta Development • Office'], 'listed preference order, not score order');
  assert.equal(one.links[0].phoneStatus, 'confirmed'); assert.equal(one.links[0].emailStatus, 'confirmed');
  assert.equal(one.links[0].roleType, 'Builder'); assert.equal(one.links[1].roleType, 'Developer');
  assert.equal(one.links[0].emailLabel, 'Shared inbox', 'bids@ is a shared inbox, never a person');
  // same address, different record ID: its own record, sharing contact 2 under the same stable key
  const two = await db().get('leadcontacts:kcp-CPBC-2026-00002');
  assert.equal(two.links.length, 1, 'the contact with no phone and no email is skipped');
  assert.equal(two.links[0].key, one.links[1].key);
  // holds from the notes
  const three = await db().get('leadcontacts:kcp-CPBC-2026-00003');
  const old = three.links.find((k) => k.name.startsWith('Old Email'));
  assert.equal(old.phoneStatus, 'confirmed'); assert.equal(old.emailStatus, 'held'); assert.match(old.emailWhy, /old|confirmed first/);
  const delta = (await db().get('leadcontacts:opdev-PDP2026-00001')).links[0];
  assert.equal(delta.linkStatus, 'held', '"prior filings": the link to this project is held');
  // internal-only and records offices: Admin-only records
  assert.equal((await db().get('leadresearch:kcp-CPBC-2026-00001')).items[0].name, 'Secret Research Desk');
  assert.equal(await db().get('leadcontacts:kc311-3500001'), null, 'a record with only internal suggestions gets no customer contacts');
  assert.equal((await db().get('cimport:resources')).items[0].name, 'City records');
  // nothing about the leads themselves changed
  assert.deepEqual((await db().get('leads:public')).items, LEADS);
});

test('customers see only confirmed or approved contacts, never internal ones, on the lead and in /api/my', async () => {
  const up = await setup();
  await C.dryRun(up.batch); await C.apply(up.batch);
  const book = await en.loadContacts();
  const out = en.attachContacts(LEADS, book);
  const json = JSON.stringify(out);
  noSecrets(json, 'attached leads');
  assert.ok(!json.includes('office@delta.test'), 'a held link is not shown');
  assert.ok(!json.includes('old@oldco.test'), 'a held email is not shown');
  const l1 = out.find((l) => l.id === 'kcp-CPBC-2026-00001');
  assert.equal(l1.contact.company, 'Alpha Builders • Estimating', 'no other contact: the strongest researched one becomes the one to call');
  assert.equal(l1.contact.source, 'research-import'); assert.equal(l1.phone, '(999) 201-0001');
  assert.equal(l1.contacts.length, 1); assert.equal(l1.contacts[0].name, 'Beta Development • Office');
  assert.equal(l1.contacts[0].tested, false, 'published but untested');
  assert.ok(!('notes' in l1.contacts[0]) && !('ref' in l1.contacts[0]), 'no research notes or batch ids reach customers');
  const l3 = out.find((l) => l.id === 'kcp-CPBC-2026-00003');
  assert.equal(l3.contacts[0].phone, '(999) 201-0006'); assert.equal(l3.contacts[0].email, '', 'held email left out');
  // an admin-entered contact stays first; a researched one with the same number is not shown twice
  await db().set('leadcontact:kcp-CPBC-2026-00001', { leadId: 'kcp-CPBC-2026-00001', company: 'Hand Checked LLC', phone: '(999) 201-0002', at: new Date().toISOString() });
  const again = en.attachContacts(LEADS, await en.loadContacts()).find((l) => l.id === 'kcp-CPBC-2026-00001');
  assert.equal(again.contact.company, 'Hand Checked LLC');
  assert.deepEqual(again.contacts.map((c) => c.name), ['Alpha Builders • Estimating', 'Beta Development • Office']);
  assert.equal(again.contacts[1].phone, '', 'same number as the admin contact: shown once');
  await db().del('leadcontact:kcp-CPBC-2026-00001');
  // the customer API
  await db().set('cust:builder@x.test', { email: 'builder@x.test', plan: 'starter', status: 'active', onboardedAt: new Date().toISOString(), profile: { business_name: 'Builder Co', industry: 'construction', city: 'Kansas City', state: 'MO', services: 'Remodels' }, history: [] });
  const t = crypto.randomBytes(24).toString('base64url');
  await db().set(`mylogin:${t}`, { email: 'builder@x.test', exp: Date.now() + 60e3 });
  const cookie = (await my(new Request(`https://x.test/api/my/verify?t=${t}`))).headers.get('set-cookie').split(';')[0];
  const res = await my(new Request('https://x.test/api/my', { headers: { cookie } }));
  const body = await res.text();
  assert.equal(res.status, 200);
  noSecrets(body, '/api/my');
  const d = JSON.parse(body);
  const card = d.leads.find((l) => l.id === 'kcp-CPBC-2026-00001');
  assert.equal(card.contact.phone, '(999) 201-0001'); assert.equal(card.contacts[0].name, 'Beta Development • Office');
  // matched-lead snapshots (alerts and the portal feed) never carry internal contacts either
  for (const k of await db().keys('assigned:')) noSecrets(JSON.stringify(await db().get(k)), k);
});

test('review: approve shows a held channel on every lead it is saved for, reject hides it for good', async () => {
  const up = await setup();
  await C.dryRun(up.batch); await C.apply(up.batch);
  const held = await C.held();
  const email = held.find((g) => g.channel === 'email' && g.value === 'old@oldco.test');
  const link = held.find((g) => g.channel === 'link' && g.name.startsWith('Delta'));
  assert.ok(email && link);
  assert.equal((await C.review({ key: link.key, channel: 'link', decision: 'approved' })).changed, 1);
  assert.equal((await C.review({ key: email.key, channel: 'email', decision: 'rejected' })).changed, 1);
  const out = en.attachContacts(LEADS, await en.loadContacts());
  assert.equal(out.find((l) => l.id === 'opdev-PDP2026-00001').contact.email, 'office@delta.test');
  assert.ok(!JSON.stringify(out).includes('old@oldco.test'));
  // a second import keeps the admin's decisions
  await C.dryRun(up.batch); await C.apply(up.batch);
  const old = (await db().get('leadcontacts:kcp-CPBC-2026-00003')).links.find((k) => k.name.startsWith('Old Email'));
  assert.equal(old.emailStatus, 'rejected');
  assert.equal((await db().get('leadcontacts:opdev-PDP2026-00001')).links[0].linkStatus, 'approved');
});

test('a second import adds nothing twice, and null never clears a saved phone', async () => {
  const up = await setup();
  await C.dryRun(up.batch); const first = await C.apply(up.batch);
  const before = JSON.stringify(await Promise.all(LEADS.map((l) => db().get(`leadcontacts:${l.id}`))));
  await C.dryRun(up.batch); const second = await C.apply(up.batch);
  assert.ok(first.totals.contactsAdded > 0);
  assert.equal(second.totals.contactsAdded, 0); assert.equal(second.totals.merged, first.totals.contactsAdded);
  assert.equal(JSON.stringify(await Promise.all(LEADS.map((l) => db().get(`leadcontacts:${l.id}`)))), before, 'nothing rewritten');
  // the same research again with the phone left out, as a new batch
  const f = FILE(); f.batch = 'test-batch-2'; f.contacts[0].phone = null;
  const up2 = await C.upload(JSON.stringify(f));
  await C.dryRun(up2.batch); const third = await C.apply(up2.batch);
  assert.equal(third.totals.contactsAdded, 0, 'same name and email: the same contact');
  const alpha = (await db().get('leadcontacts:kcp-CPBC-2026-00001')).links.find((k) => k.name.startsWith('Alpha'));
  assert.equal(alpha.phone, '(999) 201-0001'); assert.equal(alpha.phoneStatus, 'confirmed');
  assert.equal((await db().get('leadcontacts:kcp-CPBC-2026-00001')).links.length, 2);
  // two different people sharing one office number stay two contacts, the number shown once
  const g = FILE(); g.batch = 'test-batch-3';
  g.contacts.push(contact(10, 'Zed Person • Alpha Builders', '+19992010001', 'zed@alpha.test'));
  g.matches[0].candidate_contact_ids = [1, 10];
  const up3 = await C.upload(JSON.stringify(g)); await C.dryRun(up3.batch); const fourth = await C.apply(up3.batch);
  const links = (await db().get('leadcontacts:kcp-CPBC-2026-00001')).links;
  const zed = links.find((k) => k.name.startsWith('Zed'));
  assert.ok(zed, 'kept as its own contact'); assert.equal(zed.phone, '', 'the shared number is not added twice to one lead');
  assert.ok(fourth.totals.dupesPrevented >= 1);
});

test('undo puts every record back as it was before the import', async () => {
  const up = await setup();
  await db().set('leadcontacts:kcp-CPBC-2026-00002', { leadId: 'kcp-CPBC-2026-00002', ref: 'CPBC-2026-00002', links: [{ key: 'rc_existing', name: 'Existing • Office', phone: '(999) 201-0099', phoneStatus: 'approved', linkStatus: 'ok' }] });
  await C.dryRun(up.batch); await C.apply(up.batch);
  assert.equal((await db().get('leadcontacts:kcp-CPBC-2026-00002')).links.length, 2);
  const r = await C.rollback(up.batch);
  assert.ok(r.restored >= 5);
  assert.equal(await db().get('leadcontacts:kcp-CPBC-2026-00001'), null, 'created by the import: removed');
  assert.deepEqual((await db().get('leadcontacts:kcp-CPBC-2026-00002')).links.map((k) => k.key), ['rc_existing'], 'existing record restored');
  assert.equal(await db().get('leadresearch:kcp-CPBC-2026-00001'), null);
  assert.equal(await db().get('cimport:resources'), null);
  await assert.rejects(C.rollback(up.batch), /nothing to undo/);
  assert.equal((await C.importReport(up.batch)).status, 'rolled-back');
});

test('bad files are refused with a plain reason, and phones saved for another business are held', async () => {
  assert.throws(() => C.parseFile('not json'), /not a JSON file/);
  assert.throws(() => C.parseFile('{"contacts":[],"matches":[]}'), /batch/);
  assert.throws(() => C.parseFile('{"batch":"x","contacts":[{"id":1},{"id":1}],"matches":[]}'), /listed twice/);
  await reset();
  await db().set('leads:public', { items: LEADS, fetchedAt: new Date().toISOString() });
  await db().set('contact:other-plumbing', { key: 'other-plumbing', name: 'Other Plumbing', phone: '(999) 201-0003' });
  const up = await C.upload(JSON.stringify(FILE()));
  for (const id of ['1', '2', '3', '6', '7']) await C.runChecks(up.batch, [id], { fetchFn });
  await C.dryRun(up.batch); await C.apply(up.batch);
  const gamma = (await db().get('leadcontacts:kcp-CPBC-2026-00003')).links.find((k) => k.name.startsWith('Gamma'));
  assert.equal(gamma.phoneStatus, 'held'); assert.match(gamma.phoneWhy, /saved for Other Plumbing/);
});

test('admin routes: upload, check, dry run, apply, review, undo and the research request; customers cannot reach them', async () => {
  await reset();
  await db().set('leads:public', { items: LEADS, fetchedAt: new Date().toISOString() });
  const call = (p, { method = 'GET', body, cookie } = {}) => admin(new Request(`https://x.test/api/admin/${p}`, { method, headers: { 'x-rkc': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }));
  assert.equal((await call('cimport')).status, 401, 'signed out: refused');
  const cookie = (await call('login', { method: 'POST', body: { password: 'correct horse' } })).headers.get('set-cookie').split(';')[0];
  const up = await (await call('cimport/upload', { method: 'POST', cookie, body: { file: JSON.stringify(FILE()) } })).json();
  assert.equal(up.import.batch, 'test-batch-1');
  const bad = await call('cimport/upload', { method: 'POST', cookie, body: { file: '{' } });
  assert.equal(bad.status, 400); assert.match((await bad.json()).error, /JSON/);
  const list = await (await call('cimport', { cookie })).json();
  assert.equal(list.imports[0].batch, 'test-batch-1');
  const dry = await (await call('cimport/dryrun', { method: 'POST', cookie, body: { batch: 'test-batch-1' } })).json();
  assert.equal(dry.report.totals.matched, 5);
  assert.equal(dry.report.totals.phonesAdded, 0, 'no source checks yet: everything held');
  const ap = await (await call('cimport/apply', { method: 'POST', cookie, body: { batch: 'test-batch-1' } })).json();
  assert.ok(ap.applied.written > 0);
  const held = await (await call('cimport/held', { cookie })).json();
  assert.ok(held.held.length > 0);
  const view = await (await call('cimport/lead?id=kcp-CPBC-2026-00001', { cookie })).json();
  assert.equal(view.research[0].name, 'Secret Research Desk', 'Admin sees internal suggestions');
  const reqFile = await call('cimport/request', { cookie });
  assert.match(reqFile.headers.get('content-disposition'), /attachment/);
  const rq = await reqFile.json();
  assert.ok(rq.matches.every((m) => m.candidate_contact_ids.length === 0));
  assert.ok(!rq.matches.some((m) => /^3500001$/.test(m.record_id)), 'homeowner complaints are not in the research request');
  const undo = await (await call('cimport/rollback', { method: 'POST', cookie, body: { batch: 'test-batch-1' } })).json();
  assert.ok(undo.restored > 0);
  assert.equal((await call('cimport/apply', { method: 'POST', body: { batch: 'test-batch-1' } })).status, 401);
});

test('a pasted table becomes an import: rows match by record ID, Hold waits for review, Research stays in Admin, unknown rows are listed', async () => {
  const T = (rows) => ['Score\tRecord\tLead\tConnection\tContact\tPhone\tEmail\tCaution or purpose\tSource 1\tSource 2', ...rows.map((r) => r.join('\t'))].join('\n');
  const { file, rows, skipped } = C.fromTable(T([
    ['9', 'CPBC-2026-00001', '100 E 10th St', 'Builder', 'Alpha Builders • Estimating', '999-201-0001', 'bids@alpha.test', 'Ask for estimating.', 'https://src1.test/contact', ''],
    ['9', 'CPBC-2026-00001', '100 E 10th St', 'Hold', 'Old Email Co • Office', '999-201-0006', '', 'Older filing.', 'https://src6.test/contact', ''],
    ['2', '311 #3500001', '3004 Benton Blvd', 'Research', 'Some LLC', '', '', 'Applicant only.', 'https://src9.test/', ''],
    ['8', 'CPBC-2026-00003', '4150 N Mulberry Dr', 'Referral', 'Alpha Builders • Estimating', '999-201-0001', 'bids@alpha.test', '', 'https://src1b.test/', ''],
    ['8', 'CPBR-2026-07777', '77 W Future St', 'Builder', 'Future Homes', '999-201-0077', '', '', 'https://src77.test/', ''],
    ['8', 'ZZZ-1', 'Nowhere', 'Builder', 'Lost Co', '999-201-0078', '', '', '', ''],
  ]), LEADS, { date: '2026-12-16' });
  assert.equal(rows, 6);
  assert.deepEqual(skipped.map((s) => s.record), ['ZZZ-1'], 'only the row with no city or lead is skipped');
  assert.equal(file.contacts.length, 4, 'the same contact on two records is one contact');
  const alpha = file.contacts.find((c) => c.contact.startsWith('Alpha'));
  assert.equal(alpha.source_urls.length, 2, 'sources from both rows are kept');
  const m1 = file.matches.find((m) => m.record_id === 'CPBC-2026-00001');
  assert.equal(m1.address, '100 E 10th St');
  assert.equal(file.contacts.find((c) => c.id === m1.candidate_contact_ids[1]).priority, 4, 'Hold rows are rated 4, so they wait for review');
  const m311 = file.matches.find((m) => m.record_type === '311');
  assert.equal(m311.internal_only_ids.length, 1, 'Research rows stay in Admin');
  const later = file.matches.find((m) => m.record_id === 'CPBR-2026-07777');
  assert.equal(later.jurisdiction, 'Kansas City, MO', 'a newer permit is kept for the dry run to confirm');
  const p = C.plan({ file: C.parseFile(file), items: LEADS });
  assert.equal(p.totals.matched, 3); assert.equal(p.totals.missing, 1);
  assert.throws(() => C.fromTable('Contact,Phone\nA,1', LEADS), /tab-separated/);
  assert.throws(() => C.fromTable('Contact\tPhone\nA\t1', LEADS), /Record column/);
});

test('a contact merged from a later file never brings a phone another contact on the lead already shows', async () => {
  const mk = (batch, contacts) => C.parseFile({ batch, research_date: '2026-12-16', contacts, matches: [{ jurisdiction: 'Kansas City, MO', record_id: 'CPBC-2026-00001', record_type: 'permit_or_planning', address: '100 E 10th St', candidate_contact_ids: contacts.map((c) => c.id), internal_only_ids: [] }] });
  const found = (f) => new Map([...f.contacts.values()].map((c) => [c.id, { id: c.id, hash: C.contactHash(c), checkedAt: 'x', phone: c.phone ? 'found' : 'none', email: c.email ? 'found' : 'none' }]));
  const f1 = mk('m1', [contact(1, 'Zeta Hospital • Supplier desk', '+19992010050', 'supply@zeta.test'), contact(2, 'Zeta Hospital • Vendor desk', null, 'vendor@zeta.test')]);
  const p1 = C.plan({ file: f1, items: LEADS, checks: found(f1) });
  const f2 = mk('m2', [contact(1, 'Zeta Hospital • Vendor desk', '+19992010050', 'vendor@zeta.test')]);
  const p2 = C.plan({ file: f2, items: LEADS, checks: found(f2), existing: new Map(p1.writes) });
  const links = new Map([...p1.writes, ...p2.writes]).get('leadcontacts:kcp-CPBC-2026-00001').links;
  assert.equal(links.filter((l) => l.phone === '(999) 201-0050').length, 1);
});
