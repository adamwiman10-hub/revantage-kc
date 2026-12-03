import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rkc-'));
process.env.RKC_LOCAL_STORE = dir;
process.env.ADMIN_PASSWORD = 'correct horse';
process.env.SESSION_SECRET = 'test-secret';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
process.env.RKC_SAM_FIXTURE = new URL('./sam-fixture.json', import.meta.url).pathname;

const { score } = await import('../netlify/lib/match.mjs');
const { fromSam } = await import('../netlify/lib/opps.mjs');
const submit = (await import('../netlify/functions/submit.mjs')).default;
const webhook = (await import('../netlify/functions/stripe-webhook.mjs')).default;
const admin = (await import('../netlify/functions/admin.mjs')).default;
const oppApi = (await import('../netlify/functions/opp.mjs')).default;
const share = (await import('../netlify/functions/share.mjs')).default;
const { buildReport } = await import('../netlify/lib/report.mjs');
const { rank } = await import('../netlify/lib/match.mjs');
const { db } = await import('../netlify/lib/core.mjs');

const NOW = new Date('2026-12-03T12:00:00-06:00').getTime();
const fixture = JSON.parse(await fs.readFile(process.env.RKC_SAM_FIXTURE, 'utf8')).opportunitiesData.map(fromSam);
const profile = { industry: 'cleaning', services: 'commercial janitorial cleaning, floor care, carpet cleaning', city: 'Kansas City', state: 'MO', service_states: 'KS', certifications: ['small', 'sam'], experience: 'some', naics: '561720' };

test('scores a close janitorial match high, and explains why', () => {
  const r = score(profile, fixture[0], NOW);
  assert.ok(r.score >= 85, `score ${r.score}`);
  assert.equal(r.barriers.length, 0);
  assert.ok(r.parts.find((p) => p.factor === 'Industry').note.includes('561720'));
});
test('a set-aside the customer does not hold is a barrier capped at 40', () => {
  const r = score({ ...profile, industry: 'landscaping', naics: '561730' }, fixture[1], NOW);
  assert.ok(r.score <= 40);
  assert.match(r.barriers[0], /Service-Disabled/);
});
test('outside industry and area scores low', () => {
  const r = score({ ...profile, state: 'TX', service_states: '' }, fixture[2], NOW);
  assert.ok(r.score < 45, `score ${r.score}`);
});
test('unknown information gets half credit, not zero', () => {
  const r = score({}, { title: 'Something', level: 'Local' }, NOW);
  const ind = r.parts.find((p) => p.factor === 'Industry');
  assert.equal(ind.status, 'unknown'); assert.equal(ind.points, 15);
});

const form = (fields) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) [].concat(v).forEach((x) => fd.append(k, x)); return new Request('https://x.test/api/submit', { method: 'POST', body: fd }); };
const FS = { 'form-name': 'free-search', contact_name: 'Dana Lee', business_name: 'Bright Floors LLC', email: 'Dana@Example.com', industry: 'cleaning', services: profile.services, city: 'Kansas City', state: 'MO', certifications: ['small', 'sam'], naics: '561720', experience: 'some' };

test('free search is saved and creates a lead', async () => {
  const r = await submit(form(FS));
  assert.equal(r.status, 303); assert.equal(r.headers.get('location'), '/free-search-thanks.html');
  const c = await db().get('cust:dana@example.com');
  assert.equal(c.status, 'lead'); assert.equal(c.profile.business_name, 'Bright Floors LLC'); assert.deepEqual(c.profile.certifications, ['small', 'sam']);
});
test('missing fields are explained, spam is dropped silently', async () => {
  const bad = await submit(form({ 'form-name': 'contact', email: 'nope' }));
  assert.equal(bad.status, 422); assert.match(await bad.text(), /Your name/);
  const before = (await db().keys('sub:')).length;
  const spam = await submit(form({ ...FS, company_fax: 'buy pills' }));
  assert.equal(spam.status, 303); assert.equal((await db().keys('sub:')).length, before);
});

const signed = (payload, secret = 'whsec_test') => {
  const raw = JSON.stringify(payload), t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return new Request('https://x.test/api/stripe-webhook', { method: 'POST', body: raw, headers: { 'stripe-signature': `t=${t},v1=${sig}` } });
};
test('Stripe payment activates the customer; bad signatures are refused', async () => {
  const ev = { id: 'evt_1', type: 'checkout.session.completed', data: { object: { mode: 'subscription', amount_total: 9900, customer: 'cus_1', subscription: 'sub_1', customer_details: { email: 'dana@example.com', name: 'Dana Lee' } } } };
  assert.equal((await webhook(signed(ev, 'wrong'))).status, 400);
  assert.equal((await webhook(signed(ev))).status, 200);
  let c = await db().get('cust:dana@example.com');
  assert.equal(c.plan, 'professional'); assert.equal(c.status, 'active'); assert.equal(c.profile.business_name, 'Bright Floors LLC');
  await webhook(signed({ id: 'evt_2', type: 'customer.subscription.updated', data: { object: { id: 'sub_1', status: 'active', cancel_at_period_end: true, items: { data: [{ price: { unit_amount: 9900 }, current_period_end: 1798761600 }] } } } }));
  c = await db().get('cust:dana@example.com');
  assert.equal(c.cancelAtPeriodEnd, true); assert.equal(c.plan, 'professional');
  await webhook(signed({ id: 'evt_3', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', status: 'canceled', items: { data: [] } } } }));
  assert.equal((await db().get('cust:dana@example.com')).status, 'canceled');
});

const call = (p, { method = 'GET', body, cookie } = {}) => admin(new Request('https://x.test/api/admin/' + p, { method, headers: { 'content-type': 'application/json', 'x-rkc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }));
test('admin: password, matching and report', async () => {
  assert.equal((await call('me')).status, 401);
  assert.equal((await call('login', { method: 'POST', body: { password: 'wrong' } })).status, 401);
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('me', { cookie })).status, 200);
  const nohdr = await admin(new Request('https://x.test/api/admin/refresh', { method: 'POST', headers: { cookie } }));
  assert.equal(nohdr.status, 403);
  const ref = await (await call('refresh', { method: 'POST', body: {}, cookie })).json();
  assert.equal(ref.count, 4, JSON.stringify(ref)); // award notice skipped
  const m = await (await call('match?email=dana%40example.com', { cookie })).json();
  assert.deepEqual(m.rows.slice(0, 2).map((r) => r.opp.id).sort(), ['sam-a1b2c3', 'sam-m4n5o6']);
  assert.ok(m.rows.at(-1).score <= 40); // SDVOSB set-aside they do not hold
  const rep = await (await call('report', { method: 'POST', cookie, body: { email: 'dana@example.com', ids: ['sam-a1b2c3', 'sam-m4n5o6'], notes: { 'sam-a1b2c3': 'Nightly cleaning of a 6-story federal building.' }, save: true } })).json();
  assert.match(rep.html, /Janitorial Services for Federal Building/); assert.match(rep.subject, /^2 new contracts for Bright Floors LLC/);
  assert.match(rep.html, /Nightly cleaning of a 6-story federal building/); // summary used
  assert.match(rep.html, /Can you bid\?/); assert.match(rep.html, /Score breakdown/); // Professional extras
  assert.equal(await db().get('oppnote:sam-a1b2c3'), 'Nightly cleaning of a 6-story federal building.'); // saved for reuse
  const page = await share(new Request('https://x.test/r/' + rep.shareToken));
  assert.equal(page.status, 200); assert.match(await page.text(), /Download as PDF/); // share link works once sent
  assert.equal((await share(new Request('https://x.test/r/' + 'x'.repeat(32)))).status, 404);
  assert.ok(!/<script/i.test(rep.html));
  assert.match(rep.html, /https:\/\/x\.test\/contract\.html\?id=sam-a1b2c3/); // details page link
  assert.match(rep.html, /sam\.gov\/opp\/a1b2c3\/view/); // official notice link
  const one = await oppApi(new Request('https://x.test/api/opp?id=sam-a1b2c3'));
  assert.equal((await one.json()).solNumber, '47PF0026Q0011');
  assert.equal((await oppApi(new Request('https://x.test/api/opp?id=../etc'))).status, 404);
  const c = await (await call('customer?email=dana%40example.com', { cookie })).json();
  assert.equal(c.reports.length, 1); assert.ok(c.customer.lastReportAt);
});

test('report content follows the plan', () => {
  const now = new Date(NOW);
  const picked = rank(profile, fixture, NOW).slice(0, 2);
  const cust = (plan) => ({ email: 'a@b.co', plan, profile: { ...profile, contact_name: 'Dana Lee', business_name: 'Bright Floors', team: 'jen@b.co, tom@b.co' } });
  const st = buildReport(cust('starter'), picked, { now, siteUrl: 'https://x.test', upcoming: [{ title: 'Older contract', deadline: '2026-12-20T12:00:00Z' }] });
  assert.match(st.html, /Deadline list/); assert.match(st.html, /Older contract/); assert.ok(!/Score breakdown/.test(st.html));
  assert.match(st.subject, /^Your weekly contracts: 2 for Bright Floors/);
  const pro = buildReport(cust('professional'), picked, { now, siteUrl: 'https://x.test', reminders: [{ title: 'Roof job', deadline: '2026-12-05T12:00:00Z' }] });
  assert.match(pro.html, /Deadline reminders/); assert.match(pro.html, /Roof job/); assert.ok(!/jen@b\.co/.test(pro.html));
  const ent = buildReport(cust('enterprise'), picked, { now, siteUrl: 'https://x.test', shareUrl: 'https://x.test/r/abc' });
  assert.match(ent.html, /jen@b\.co/); assert.match(ent.html, /https:\/\/x\.test\/r\/abc/); assert.match(ent.html, /Priority support/);
  const free = buildReport(cust(null), picked, { now, siteUrl: 'https://x.test' });
  assert.match(free.subject, /^Your free contract matches/); assert.match(free.html, /See the plans/);
  assert.ok(!/NAICS/.test(st.html + pro.html), 'customer-facing text avoids NAICS jargon');
});
