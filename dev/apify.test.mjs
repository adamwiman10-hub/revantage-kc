// Apify any-search import: starting a run with a spending cap, waiting for it,
// importing open KC businesses with phones once, and the admin routes. Apify is a stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rkc-apify-'));
process.env.RKC_LOCAL_STORE = dir;
process.env.ADMIN_PASSWORD = 'correct horse';
process.env.SESSION_SECRET = 'test-secret';

const { db } = await import('../netlify/lib/core.mjs');
const A = await import('../netlify/lib/apify.mjs');
const en = await import('../netlify/lib/enrich.mjs');
const admin = (await import('../netlify/functions/admin.mjs')).default;

const reset = async () => { for (const f of await fs.readdir(dir)) await fs.rm(path.join(dir, f), { force: true }); };
// Places as the Google Maps Scraper returns them. 999 is not a real area code.
const ITEMS = [
  { title: 'Summit Property Management', placeId: 'ChIJ-a1', phone: '(999) 201-0142', address: "100 Main St, Lee's Summit, MO 64063", website: 'https://example.com/summit', categoryName: 'Property management company' },
  { title: 'Closed Body Shop', placeId: 'ChIJ-a2', phone: '(999) 201-0143', address: "5 Oak St, Lee's Summit, MO 64063", permanentlyClosed: true },
  { title: 'Wichita Rentals', placeId: 'ChIJ-a3', phone: '(999) 201-0144', address: '1 Elm St, Wichita, KS 67202' },
  { title: 'No Phone Plaza', placeId: 'ChIJ-a4', address: "9 Pine St, Lee's Summit, MO 64063" },
  { title: 'Parts Built From Fields', placeId: 'ChIJ-a5', phoneUnformatted: '+19992010145', street: '7 Cedar Rd', city: 'Blue Springs', state: 'Missouri', postalCode: '64014', categoryName: 'Auto body shop' },
];
function apify({ statuses = ['RUNNING', 'SUCCEEDED'], items = ITEMS, usage = 0.4 } = {}) {
  const calls = []; let i = 0;
  const fetchFn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', auth: init.headers?.authorization, body: init.body ? JSON.parse(init.body) : null });
    const u = new URL(url);
    if (u.pathname === '/v2/acts/compass~crawler-google-places/runs') return Response.json({ data: { id: 'run1', status: 'READY', defaultDatasetId: 'ds1' } }, { status: 201 });
    if (u.pathname === '/v2/actor-runs/run1') { const s = statuses[Math.min(i++, statuses.length - 1)]; return Response.json({ data: { id: 'run1', status: s, defaultDatasetId: 'ds1', usageTotalUsd: usage } }); }
    if (u.pathname === '/v2/datasets/ds1/items') return Response.json(items);
    return Response.json({ error: { message: 'not found' } }, { status: 404 });
  };
  return { calls, fetchFn };
}

test('nothing starts without APIFY_API_TOKEN', async () => {
  await reset(); delete process.env.APIFY_API_TOKEN;
  await assert.rejects(A.startRun({ query: 'property management', area: 'lees-summit' }), /APIFY_API_TOKEN/);
});

test('a run starts with the search, the city and a spending cap, then imports open KC businesses with phones once', async () => {
  await reset(); process.env.APIFY_API_TOKEN = 'test-token';
  const s = apify();
  const run = await A.startRun({ query: '  property   management ', area: 'lees-summit', max: 100, cat: 'property-management', fetchFn: s.fetchFn });
  const start = s.calls[0];
  assert.equal(start.method, 'POST'); assert.equal(start.auth, 'Bearer test-token');
  const u = new URL(start.url);
  assert.equal(u.searchParams.get('maxItems'), '100');
  assert.equal(u.searchParams.get('maxTotalChargeUsd'), '0.41'); // 100 places at $4 per 1,000, plus the start
  assert.deepEqual(start.body, { searchStringsArray: ['property management'], locationQuery: "Lee's Summit, MO, USA", maxCrawledPlacesPerSearch: 100, language: 'en', skipClosedPlaces: true });
  assert.equal(run.id, 'run1'); assert.equal(run.imported, false);
  let usage = await A.apifyUsage();
  assert.equal(usage.runs, 1); assert.equal(usage.pending, 0.41); assert.equal(usage.left, 4.59);

  // Still running: nothing imported yet.
  const r1 = await A.checkRun('run1', { fetchFn: s.fetchFn });
  assert.equal(r1.status, 'RUNNING'); assert.equal(r1.imported, false);
  // Finished: imported.
  const r2 = await A.checkRun('run1', { fetchFn: s.fetchFn });
  assert.equal(r2.imported, true);
  assert.deepEqual(r2.businesses.map((b) => b.name), ['Summit Property Management', 'Parts Built From Fields']);
  assert.equal(r2.found, 5); assert.equal(r2.closed, 1); assert.equal(r2.outside, 1); assert.equal(r2.noPhone, 1);
  assert.equal(r2.spent, 0.4);
  usage = await A.apifyUsage();
  assert.equal(usage.spent, 0.4); assert.equal(usage.pending, 0); assert.equal(usage.added, 2); assert.equal(usage.places, 5);

  const store = db();
  const c = await store.get(`contact:${en.companyKey('Summit Property Management')}`);
  assert.equal(c.phoneSrc, 'apify'); assert.equal(c.phone, '(999) 201-0142');
  assert.equal(en.usable(c, Date.now() + 30 * 86400e3).phone, '(999) 201-0142'); // kept, not a 24-hour Google phone
  const pool = await store.get('leads:public');
  const lead = pool.items.find((l) => l.id === 'gp-ChIJ-a1');
  assert.equal(lead.type, 'Property management company'); assert.equal(lead.pulled, true); assert.equal(lead.tag, 'Local Prospect');
  const built = pool.items.find((l) => l.id === 'gp-ChIJ-a5');
  assert.match(built.address, /^7 Cedar Rd, Blue Springs, MO 64014$/); // built from its parts
  assert.equal(built.company.area, 'Blue Springs, MO');

  // Checking again changes nothing and calls nobody.
  const n = s.calls.length;
  const r3 = await A.checkRun('run1', { fetchFn: s.fetchFn });
  assert.equal(r3.imported, true); assert.equal(s.calls.length, n);
});

test('the same businesses from a later search are not added twice', async () => {
  // run1 already imported in the last test; a new run returns the same places.
  const s = apify({ statuses: ['SUCCEEDED'] });
  await db().del('apify:run:run1');
  await A.startRun({ query: 'property management', area: 'lees-summit', fetchFn: s.fetchFn });
  const r = await A.checkRun('run1', { fetchFn: s.fetchFn });
  assert.equal(r.added, 0); assert.equal(r.dupes, 2);
});

test('the monthly limit stops new runs and caps a run at what is left', async () => {
  await reset(); process.env.APIFY_API_TOKEN = 'test-token';
  process.env.APIFY_MONTHLY_LIMIT = '1';
  await db().set(`apify:usage:${en.month()}`, { spent: 0.9 });
  const s = apify();
  await A.startRun({ query: 'church', area: 'zip-64081', max: 500, fetchFn: s.fetchFn });
  const u = new URL(s.calls[0].url);
  assert.equal(u.searchParams.get('maxTotalChargeUsd'), '0.10'); // $2.01 estimated, only $0.10 left
  assert.equal(s.calls[0].body.locationQuery, '64081, USA');
  await assert.rejects(A.startRun({ query: 'church', area: 'zip-64081', fetchFn: s.fetchFn }), /limit of \$1\.00 is used up/);
  await assert.rejects(A.startRun({ query: 'x', area: 'lees-summit', fetchFn: s.fetchFn }), /Type what to search for/);
  await assert.rejects(A.startRun({ query: 'church', area: 'zip-90210', fetchFn: s.fetchFn }), /KC metro ZIP/);
  delete process.env.APIFY_MONTHLY_LIMIT;
});

test('a run that failed part way imports what it found; runs nobody waited for are picked up later', async () => {
  await reset(); process.env.APIFY_API_TOKEN = 'test-token';
  const s = apify({ statuses: ['FAILED'], items: ITEMS.slice(0, 1) });
  await A.startRun({ query: 'property management', area: 'lees-summit', fetchFn: s.fetchFn });
  const done = await A.importPending({ fetchFn: s.fetchFn });
  assert.equal(done.length, 1); assert.equal(done[0].status, 'FAILED'); assert.equal(done[0].added, 1);
  assert.equal((await A.importPending({ fetchFn: s.fetchFn })).length, 0);
});

test('admin: Apify routes need sign-in, start a run and import it', async () => {
  await reset(); process.env.APIFY_API_TOKEN = 'test-token';
  assert.equal((await admin(new Request('https://x.test/api/admin/apify'))).status, 401);
  const ac = (await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }))).headers.get('set-cookie').split(';')[0];
  const real = globalThis.fetch; globalThis.fetch = apify().fetchFn;
  try {
    const d = await (await admin(new Request('https://x.test/api/admin/apify', { headers: { cookie: ac } }))).json();
    assert.equal(d.keySet, true); assert.equal(d.usage.limit, 5); assert.ok(d.leadTypes.some((t) => t.id === 'other'));
    const post = (route, b) => admin(new Request(`https://x.test/api/admin/${route}`, { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json', cookie: ac }, body: JSON.stringify(b) }));
    const st = await (await post('apify/start', { query: 'auto body shop', area: 'blue-springs', max: 100, cat: 'auto-shops' })).json();
    assert.equal(st.run.id, 'run1');
    const get = async () => (await (await admin(new Request('https://x.test/api/admin/apify/run?id=run1', { headers: { cookie: ac } }))).json()).run;
    assert.equal((await get()).imported, false);
    const r = await get();
    assert.equal(r.imported, true); assert.equal(r.added, 2);
    assert.equal((await post('apify/start', { query: '', area: 'blue-springs' })).status, 400);
  } finally { globalThis.fetch = real; }
});
