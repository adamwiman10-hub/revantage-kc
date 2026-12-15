// Bulk Pull KC Leads: Google Places Text Search with a monthly cap, no duplicates,
// the morning rotation, and the admin routes. Google is a stub; nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rkc-bulk-'));
process.env.RKC_LOCAL_STORE = dir;
process.env.ADMIN_PASSWORD = 'correct horse';
process.env.SESSION_SECRET = 'test-secret';
process.env.GOOGLE_PLACES_API_KEY = 'test-key';

const { db } = await import('../netlify/lib/core.mjs');
const B = await import('../netlify/lib/bulkpull.mjs');
const en = await import('../netlify/lib/enrich.mjs');
const job = await import('../netlify/lib/enrichjob.mjs');
const admin = (await import('../netlify/functions/admin.mjs')).default;

const reset = async () => { for (const f of await fs.readdir(dir)) await fs.rm(path.join(dir, f), { force: true }); };
const place = (id, name, extra = {}) => ({ id, displayName: { text: name }, formattedAddress: `${100 + id.length} Main St, Lee's Summit, MO 64063, USA`, nationalPhoneNumber: '(999) 201-0142', businessStatus: 'OPERATIONAL', types: ['real_estate_agency'], ...extra });
// A stand-in for Google: answers by page token, records every request body.
function google(pages) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body); calls.push({ url, body, mask: init.headers['x-goog-fieldmask'] });
    const p = pages[body.pageToken || 'first'] || { places: [] };
    if (p.status) return new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: p.status });
    return new Response(JSON.stringify({ places: p.places, ...(p.next ? { nextPageToken: p.next } : {}) }), { status: 200 });
  };
  return { calls, fetchFn };
}

test('a pull keeps open KC businesses with phones, saves them once and counts the search', async () => {
  await reset();
  const g = google({ first: { places: [
    place('p1', 'Summit Property Management'),
    place('p2', 'No Phone Realty', { nationalPhoneNumber: undefined }),
    place('p3', 'Closed Mgmt', { businessStatus: 'CLOSED_PERMANENTLY' }),
    place('p4', 'Far Away Mgmt', { formattedAddress: '1 Elm St, Wichita, KS 67202, USA' }),
    place('p5', 'Blue River Apartments Management'),
  ], next: 'tok2' } });
  const r = await B.pullPage({ cat: 'property-management', area: 'lees-summit', fetchFn: g.fetchFn });
  assert.equal(g.calls.length, 1);
  assert.equal(g.calls[0].body.textQuery, "property management company in Lee's Summit, MO");
  assert.equal(g.calls[0].body.pageSize, 20);
  assert.match(g.calls[0].mask, /places\.nationalPhoneNumber/);
  assert.match(g.calls[0].mask, /nextPageToken/);
  assert.deepEqual(r.added.map((x) => x.name), ['Summit Property Management', 'Blue River Apartments Management']);
  assert.equal(r.noPhone, 1); assert.equal(r.closed, 1); assert.equal(r.outside, 1);
  assert.equal(r.next, 'tok2');
  assert.equal(r.usage.bulkText, 1); assert.equal(r.usage.text, 1); assert.equal(r.usage.added, 2);

  const store = db();
  const gp = await store.get('gplace:p1');
  assert.equal(gp.phone, '(999) 201-0142'); assert.equal(gp.cat, 'property-management');
  // The phone is a Google phone in the contact book, so it is hidden after GOOGLE_KEEP_HOURS like every other.
  const c = await store.get(`contact:${en.companyKey('Summit Property Management')}`);
  assert.equal(c.phoneSrc, 'google'); assert.equal(c.placeId, 'p1'); assert.equal(c.bulk, true);
  assert.equal(en.usable(c).phone, '(999) 201-0142');
  assert.equal(en.usable(c, Date.now() + 25 * 3600e3), null);
  // A Local Prospect lead in the pool, linked to the Google listing.
  const pool = await store.get('leads:public');
  const lead = pool.items.find((l) => l.id === 'gp-p1');
  assert.equal(lead.tag, 'Local Prospect'); assert.equal(lead.pulled, true);
  assert.equal(lead.company.name, 'Summit Property Management');
  assert.match(lead.url, /^https:\/\/www\.google\.com\/maps\/place\/\?q=place_id:p1$/);
  assert.ok(lead.trades.includes('roofing'));
  assert.equal(pool.sources.gplaces.count, 2);
  // The lead shows the phone through the normal contact attachment.
  const [att] = en.attachContacts([lead], await en.loadContacts());
  assert.equal(att.contact.phone, '(999) 201-0142');

  // Page 2 repeats the same search with Google's page token.
  const g2 = google({ tok2: { places: [place('p6', 'Lakeview Property Group')] } });
  const r2 = await B.pullPage({ cat: 'property-management', area: 'lees-summit', pageToken: 'tok2', fetchFn: g2.fetchFn });
  assert.equal(g2.calls[0].body.pageToken, 'tok2');
  assert.equal(g2.calls[0].body.textQuery, "property management company in Lee's Summit, MO");
  assert.equal(r2.added.length, 1); assert.equal(r2.next, '');
  assert.equal((await store.get('gpull:combo:property-management|lees-summit|0')).added, 3);
});

test('a search already run is skipped without asking Google; forcing it adds no duplicates', async () => {
  const g = google({ first: { places: [place('p1', 'Summit Property Management'), place('p5', 'Blue River Apartments Management')] } });
  const r = await B.pullPage({ cat: 'property-management', area: 'lees-summit', fetchFn: g.fetchFn });
  assert.equal(r.skipped, 'recent'); assert.equal(g.calls.length, 0);
  const f = await B.pullPage({ cat: 'property-management', area: 'lees-summit', force: true, fetchFn: g.fetchFn });
  assert.equal(g.calls.length, 1); assert.equal(f.added.length, 0); assert.equal(f.dupes, 2);
  // A business already in the contact book (from a permit, say) is not added again.
  await db().set(`contact:${en.companyKey('Acme Builders')}`, { key: en.companyKey('Acme Builders'), name: 'Acme Builders', phone: '(999) 201-0100' });
  const g2 = google({ first: { places: [place('p9', 'Acme Builders')] } });
  const r2 = await B.pullPage({ cat: 'commercial-buildings', area: 'lees-summit', fetchFn: g2.fetchFn });
  assert.equal(r2.added.length, 0);
});

test('two businesses with the same name in different cities are both kept', async () => {
  await reset();
  const g = google({ first: { places: [
    place('c1', 'First Baptist Church'),
    place('c2', 'First Baptist Church', { formattedAddress: '9 Oak St, Blue Springs, MO 64014, USA', nationalPhoneNumber: '(999) 201-0177' }),
  ] } });
  const r = await B.pullPage({ cat: 'churches', area: 'zip-64063', fetchFn: g.fetchFn });
  assert.equal(g.calls[0].body.textQuery, 'church in 64063');
  assert.equal(r.added.length, 2);
  const pool = await db().get('leads:public');
  assert.deepEqual(pool.items.map((l) => l.company.name).sort(), ['First Baptist Church', 'First Baptist Church (Blue Springs)']);
  await assert.rejects(B.pullPage({ cat: 'churches', area: 'zip-90210', fetchFn: g.fetchFn }), /KC metro ZIP/);
});

test('the monthly cap stops every Google search, bulk pulls and the contact finder alike', async () => {
  await reset();
  process.env.GOOGLE_MONTHLY_CAP = '3';
  // The contact finder already used 2 Text Searches this month; one bulk search is left.
  await db().set(`enrich:stats:${en.month()}`, { google: { calls: 2 }, googleDetails: { calls: 3 } });
  const g = google({ first: { places: [place('x1', 'Metro Retail Plaza')], next: 't2' }, t2: { places: [place('x2', 'Second Plaza')] } });
  const r1 = await B.pullPage({ cat: 'retail-plazas', area: 'independence', fetchFn: g.fetchFn });
  assert.equal(r1.added.length, 1); assert.equal(r1.usage.textLeft, 0);
  const r2 = await B.pullPage({ cat: 'retail-plazas', area: 'independence', pageToken: 't2', fetchFn: g.fetchFn });
  assert.equal(r2.capped, true); assert.equal(g.calls.length, 1);
  const u = await B.googleUsage();
  assert.equal(u.text, 3); assert.equal(u.details, 3); assert.equal(u.detailsLeft, 0);
});

test('the morning pull rotates property types and cities, stops at its target and skips searches already run', async () => {
  await reset();
  delete process.env.GOOGLE_MONTHLY_CAP;
  let n = 0;
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body); n++;
    const places = Array.from({ length: 9 }, (_, i) => place(`d${n}-${i}`, `Biz ${n} ${i} LLC`, { formattedAddress: `${i + 1} Main St, Overland Park, KS 66210, USA` }));
    return new Response(JSON.stringify({ places, nextPageToken: body.pageToken ? undefined : `next${n}` }), { status: 200 });
  };
  const lines = [];
  const r = await B.dailyPull({ target: 25, maxRequests: 4, fetchFn, log: (l) => lines.push(l) });
  assert.equal(r.requests, 3); // 9 + 9 + 9 = 27 businesses, past the target of 25
  assert.equal(r.added, 27);
  const cats = new Set(r.searches.map((s) => s.query));
  assert.ok(cats.size >= 2, 'more than one search');
  const cur = await db().get('gpull:cursor');
  assert.equal(cur.i, 2); // two searches used (the first had 2 pages)
  // The next morning starts where it stopped, with a different property type and city.
  const r2 = await B.dailyPull({ target: 5, maxRequests: 4, fetchFn });
  assert.notEqual(r2.searches[0].query, r.searches[0].query);
  const list = B.rotation();
  assert.notEqual(list[0].cat, list[1].cat); assert.notEqual(list[0].area, list[1].area);
  assert.equal(new Set(list.map((x) => `${x.cat}|${x.area}|${x.v}`)).size, list.length);
  // After a full turn every search has run: nothing is sent to Google again for 90 days.
  for (const s of list) await db().set(`gpull:combo:${s.cat}|${s.area}|${s.v}`, { at: new Date().toISOString() });
  const before = n;
  const r3 = await B.dailyPull({ target: 25, maxRequests: 4, fetchFn });
  assert.equal(n, before); assert.equal(r3.requests, 0);
});

test('a Google error stops the morning pull and leaves the search to run again', async () => {
  await reset();
  const g = google({ first: { status: 403 } });
  const r = await B.dailyPull({ target: 25, maxRequests: 4, fetchFn: g.fetchFn });
  assert.equal(g.calls.length, 1); assert.match(r.error, /API key not valid/);
  const s = B.rotation()[0];
  const combo = await db().get(`gpull:combo:${s.cat}|${s.area}|${s.v}`);
  assert.equal(combo.at, undefined); assert.match(combo.lastError, /403/);
  assert.equal((await db().get('log:gplaces-daily')).ok, false);
});

test('the contact finder leaves pulled businesses alone, so their phones are not renewed every day', async () => {
  await reset();
  await db().set('leads:public', { items: [
    { id: 'gp-1', pulled: true, title: 'Summit PM', company: { name: 'Summit PM', area: "Lee's Summit, MO" } },
    { id: 'ray-1', title: 'New home', company: { name: 'Acme Homes', area: 'Raymore, MO' } },
  ] });
  const list = await job.companiesToCheck();
  assert.deepEqual(list.map((c) => c.name), ['Acme Homes']);
});

test('admin: Bulk Pull routes need sign-in, show the counter and pull a page', async () => {
  await reset();
  delete process.env.GOOGLE_MONTHLY_CAP;
  assert.equal((await admin(new Request('https://x.test/api/admin/bulk'))).status, 401);
  const ac = (await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }))).headers.get('set-cookie').split(';')[0];
  const d = await (await admin(new Request('https://x.test/api/admin/bulk?cat=hoa&area=blue-springs', { headers: { cookie: ac } }))).json();
  assert.equal(d.usage.free, 1000); assert.equal(d.usage.cap, 950); assert.equal(d.usage.text, 0);
  assert.ok(d.categories.some((c) => c.label === 'Auto Shops'));
  assert.ok(d.areas.some((a) => a.label === "Lee's Summit, MO"));
  assert.equal(d.combos.length, 2); assert.equal(d.combos[0].query, 'homeowners association in Blue Springs, MO');
  assert.equal(d.daily.target, 25); assert.equal(d.daily.requests, 4);
  const real = globalThis.fetch;
  globalThis.fetch = google({ first: { places: [place('h1', 'Prairie Lakes HOA', { formattedAddress: '5 Lake Dr, Blue Springs, MO 64014, USA' })] } }).fetchFn;
  try {
    const r = await (await admin(new Request('https://x.test/api/admin/bulk/pull', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json', cookie: ac }, body: JSON.stringify({ cat: 'hoa', area: 'blue-springs', v: 0 }) }))).json();
    assert.equal(r.added.length, 1); assert.equal(r.usage.text, 1);
    const bad = await admin(new Request('https://x.test/api/admin/bulk/pull', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json', cookie: ac }, body: JSON.stringify({ cat: 'nope', area: 'blue-springs' }) }));
    assert.equal(bad.status, 400);
  } finally { globalThis.fetch = real; }
});
