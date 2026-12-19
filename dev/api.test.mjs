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
process.env.CONTACT_RULES = 'strict'; // most tests check the strict mode; the last test checks rules off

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
  assert.equal(r.status, 303); assert.match(r.headers.get('location'), /^\/free-search-thanks\.html\?trade=cleaning&city=Kansas\+City&state=MO$/);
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
  // Government contracts reach customers only with the buyer's name, phone and email.
  for (const id of ['sam-a1b2c3', 'sam-m4n5o6']) await db().set(`oppcontact:${id}`, { id, name: 'Pat Buyer', phone: '(816) 926-7000', email: 'pat.buyer@gsa.gov', at: new Date().toISOString() });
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

/* ---- local bid site importers (small copies of the real pages) ---- */
const local = await import('../netlify/lib/local.mjs');
const SRC = (key, extra = {}) => ({ key, name: `Test ${key}`, level: 'City', city: 'Kansas City', state: 'MO', ...extra });

test('central time handles winter and summer', () => {
  assert.equal(local.central(2026, 11, 7, 11, 0), '2026-12-07T17:00:00.000Z');
  assert.equal(local.central(2026, 6, 1, 11, 0), '2026-07-01T16:00:00.000Z');
});

test('reads a Bonfire RSS feed (Kansas City, MO)', () => {
  const xml = `<rss><channel><item>
    <title>Reference #: EV4729. Name: EV4729 - Asset Management Implementation Support Services</title>
    <description>Description: KC Water seeks professional consulting services to support its asset management program across water, wastewater, and stormwater operations. Project closes Dec 07, 2026 11:00 AM CST.</description>
    <pubDate> Thu, 05 Nov 2026 09:30:00 -0600</pubDate>
    <link>https://kcmo.bonfirehub.com/opportunities/255550</link></item></channel></rss>`;
  const [o] = local.parseBonfire(xml, SRC('kcmo'));
  assert.equal(o.id, 'loc-kcmo-ev4729');
  assert.equal(o.title, 'Asset Management Implementation Support Services');
  assert.equal(o.solNumber, 'EV4729');
  assert.equal(o.deadline, '2026-12-07T17:00:00.000Z');
  assert.equal(o.naics, '541611', 'consulting, not sewer work, even though the summary says stormwater');
  assert.equal(o.naicsGuessed, true);
  assert.doesNotMatch(o.summary, /Project closes/);
});

test("reads Lee's Summit solicitations", () => {
  const html = `<article class="edn_article cols-article cols-solicitation edn_clearFix">
  <h2 class="edn_articleTitle"><a href="https://cityofls.net/x/rfq-2027-039" target="_self">RFQ 2027-039 Facility Master Space Plan for Lees Summit City Hall</a></h2>
  <div class="edn_metaDetails"><strong>Posted:</strong>&nbsp;Tuesday, December 1, 2026 1:49 PM<span> | </span><strong>Closes:</strong>&nbsp;Tuesday, January 5, 2027 5:00 PM<br /></div></article>`;
  const [o] = local.parseLeesSummit(html, SRC('leessummit'));
  assert.equal(o.solNumber, 'RFQ 2027-039');
  assert.equal(o.title, 'Facility Master Space Plan for Lees Summit City Hall');
  assert.equal(o.deadline, '2027-01-05T23:00:00.000Z');
  assert.equal(o.url, 'https://cityofls.net/x/rfq-2027-039');
});

test('reads the Wyandotte County bid table with exact due times', () => {
  const html = `<table><tr>
    <td align="left">R42991</td><td><a href="Bid_Display.aspx?id=R42991"><font size="-1">Parking Lot Resurfacing</font></a>
    <div id='absR42991'><div>Abstract:<br>Mill and overlay of two parking lots.</div></div></td><td align="left">Public Works</td><td align="left"><div align="left">1/14/2027</div></td></tr></table>
    <script>BidArray[0][0] = "R42991";
      BidArray[0][1] = "1/14/2027 10:00:00 AM";</script>`;
  const [o] = local.parseWyco(html, SRC('wyco', { state: 'KS' }));
  assert.equal(o.title, 'Parking Lot Resurfacing');
  assert.equal(o.agency, 'Test wyco (Public Works)');
  assert.equal(o.deadline, '2027-01-14T16:00:00.000Z');
  assert.equal(o.naics, '237310');
  assert.equal(o.summary, 'Mill and overlay of two parking lots.');
  assert.match(o.url, /Bid_Display\.aspx\?id=R42991$/);
});

test('keeps only Kansas City area MoDOT jobs', () => {
  const row = (call, jobs) => `<tr><td> ${call} <input type="checkbox"></td><td class="text-left"><span>${jobs}</span></td></tr>`;
  const html = `<h2>Call for 261218 Letting</h2><table>
    ${row('A01', '(1): Job J4P3456 Route 7 BATES County. Pavement resurfacing, the total length of improvement being 5.2 miles. (2): Job J4P3457 Route 52 BATES County. Bridge rehabilitation.')}
    ${row('B02', '(1): Job J9P1111 Route 60 GREENE County. Guardrail upgrades.')}</table>`;
  const out = local.parseModot(html, SRC('modot', { level: 'State', city: '' }));
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'loc-modot-261218-a01');
  assert.equal(out[0].title, 'Pavement resurfacing (Route 7, Bates County) and 1 more job');
  assert.equal(out[0].deadline, '2026-12-18T17:00:00.000Z');
});

test('local listings are matched, with a soft industry penalty for guessed codes', async () => {
  const items = local.parseWyco(`<tr>
<td align="left">R10001</td><td><font face="Verdana"><a href="Bid_Display.aspx?id=R10001"><font size="-1">Janitorial Services for City Hall</font></a></font></td><td align="left">Facilities</td><td align="left">2/1/2027</td></tr>`, SRC('wyco', { state: 'KS' }));
  assert.equal(items[0].naics, '561720');
  const good = score({ ...items[0] }, profile, NOW);
  const off = score({ ...items[0], naics: '237310' }, profile, NOW);
  assert.ok(good.score > off.score);
  assert.ok(off.score > 0, 'a wrong guess does not zero out the listing');
});

test('reads an IonWave open-bids table (Johnson County, KS)', () => {
  const html = `<table class="rgMasterTable"><tbody><tr class="rgRow" valign="top" id="x0"><td align="center"><span title="View Bid"></span></td><td>2026-057 Addendum 2</td><td>On-Call Airfield Paving Repairs</td><td>IFB</td><td>Purchasing</td><td>11/20/2026</td><td class="rgSorted">12/15/2026 02:00:00 PM (CT)</td></tr>
  <tr class="rgAltRow" valign="top" id="x1"><td></td><td>27-014</td><td>VMWare Subscription Renewal</td><td>RFB</td><td>Technology</td><td>12/1/2026</td><td>12/16/2026 02:30:00 PM (CT)</td></tr></tbody></table>`;
  const out = local.parseIonwave(html, SRC('jocogov', { org: 'jocogov', state: 'KS', level: 'County' }));
  assert.equal(out.length, 2);
  assert.equal(out[0].solNumber, '2026-057');
  assert.equal(out[0].title, 'On-Call Airfield Paving Repairs');
  assert.equal(out[0].deadline, '2026-12-15T20:00:00.000Z');
  assert.equal(out[0].naics, '237310');
  assert.equal(out[1].naics, '541512');
  assert.equal(out[1].summary, 'RFB, Technology');
  assert.match(out[0].url, /^https:\/\/jocogov\.ionwave\.net\//);
});

test('reads KCATA bids and skips closed ones', () => {
  const item = (slug, title, opened, text) => `<a href="/kcata/business-procurement/open-bids/${slug}/">
    <div class="info "><p class="heading  base-heading">${title}</p><p class="secondary-heading  base-secondary-heading">Opening Date: ${opened}</p>
    <div class="text base-text"><p>${text}</p></div></div></a>`;
  const html = [
    item('laptops', 'KCATA Purchase of New Laptop Computers', 'November 17, 2026', '<strong>Bid#</strong> F26-5017-34B<br><strong>Closing Date and Time:</strong> December 18, 2026 at 2:00 p.m. Central Standard Time<br><strong>Opportunity Type:</strong> Request for Proposal'),
    item('minivans', 'Purchase of Five (5) White Minivans', 'November 9, 2026', '<strong>Bid#</strong> F26-5015-25A<br><strong>Closing Date and Time:</strong> Dec 8, 2025 2:00 pm<br><strong>Opportunity Type:</strong> Invitation For Bid'),
    item('concrete', 'Service Bay 44 Concrete Upgrade', 'August 28, 2026', '<strong>Bid#</strong> F26-5008-39C<br><strong>Closing Date and Time:</strong> Oct 1, 2026 2:00 pm'),
  ].join('');
  const out = local.parseKcata(html, SRC('kcata'), NOW);
  assert.deepEqual(out.map((o) => o.solNumber), ['F26-5017-34B', 'F26-5015-25A']);
  assert.equal(out[0].deadline, '2026-12-18T20:00:00.000Z');
  assert.equal(out[1].deadline, '2026-12-08T20:00:00.000Z', 'a closing year typed before the opening year is corrected');
  assert.equal(out[0].type, 'Request for Proposal');
  assert.equal(out[0].url, 'https://ridekc.org/kcata/business-procurement/open-bids/laptops/');
});

test('reads CivicPlus Bid Postings pages and skips stale ones', () => {
  const row = (id, title, extra, closes, alt = '') => `<div class="listItemsRow bid${alt}"><div class="bidTitle"><span><a href="bids.aspx?bidID=${id}">${title}</a></span><br>${extra}</div>
    <div class="bidStatus"><div><span>Status:</span><br><span>Closes:</span></div><div><span>Open</span><br><span>${closes}</span></div></div></div>`;
  const html = `<div class="bidItems listItems"><div class="bidsHeader listHeader"><span>Road &amp; Bridge</span><span>3 Bids</span></div>
    ${row(114, 'Products and Supplies 2027 Calendar Year', '<span>Bids on structural steel, bridge components,... [<a href="bids.aspx?bidID=114">Read on</a>]</span>', '12/18/2026 9:00 AM')}
    ${row(41, '2025 Tree Clearing Addendum No. 1', '<span style="font-size:0.75em;"><strong>Bid No.</strong> EDV-2024-02</span><br><span></span>', 'Upon Contract', ' alt')}
    ${row(42, 'Fire Station Addition', '<span>plans online</span>', 'Upon Contract', ' alt')}</div>`;
  const out = local.parseCivic(html, SRC('cass', { url: 'https://www.casscounty.com/Bids.aspx' }), NOW);
  assert.deepEqual(out.map((o) => o.id), ['loc-cass-114', 'loc-cass-42']);
  assert.equal(out[0].deadline, '2026-12-18T15:00:00.000Z');
  assert.equal(out[0].url, 'https://www.casscounty.com/bids.aspx?bidID=114');
  assert.match(out[0].summary, /^Category: Road & Bridge\. Bids on structural steel/);
  assert.equal(out[1].deadline, null);
});

/* ---- pasting a bid alert email ---- */
const { parseBidText, findDate } = await import('../netlify/lib/parsebid.mjs');
const EMAILS = await import('./fixtures/bid-emails.mjs');

test('reads a labeled bid alert email (Public Purchase style)', () => {
  const r = parseBidText(EMAILS.PUBLIC_PURCHASE);
  assert.equal(r.title, 'Pavement Marking Services 2027');
  assert.equal(r.solNumber, '27-0042');
  assert.equal(r.agency, 'City of Independence, Missouri');
  assert.equal(r.level, 'City');
  assert.equal(r.city, 'Independence');
  assert.equal(r.state, 'MO');
  assert.equal(r.deadline, '2026-12-22T20:00:00.000Z');
  assert.equal(r.meetingDate, null, 'a non-mandatory meeting is not recorded as mandatory');
  assert.equal(r.bonding, 'yes');
  assert.equal(r.naics, '237310');
  assert.match(r.url, /publicpurchase\.com\/gems\//);
  assert.doesNotMatch(r.url, /unsubscribe/);
});

test('reads a written city notice with no labels', () => {
  const r = parseBidText(EMAILS.CITY_NOTICE);
  assert.equal(r.title, 'Fire Station 3 Roof Replacement');
  assert.equal(r.agency, 'City of Overland Park, Kansas');
  assert.equal(r.city, 'Overland Park');
  assert.equal(r.state, 'KS');
  assert.equal(r.deadline, '2027-01-07T20:00:00.000Z', '"until 2:00 p.m. on Thursday, January 7, 2027"');
  assert.equal(r.meetingDate, '2026-12-15T16:00:00.000Z');
  assert.equal(r.valueMin, '450000');
  assert.equal(r.insuranceMin, '2000000');
  assert.equal(r.naics, '238160');
  assert.equal(r.solNumber, '');
});

test('reads an HTML alert table with a set-aside', () => {
  const r = parseBidText(EMAILS.HTML_ALERT);
  assert.equal(r.title, 'Janitorial Services for Municipal Buildings');
  assert.equal(r.solNumber, 'RFQ 2027-011');
  assert.equal(r.agency, 'Jackson County, Missouri');
  assert.equal(r.state, 'MO');
  assert.equal(r.deadline, '2027-01-12T21:00:00.000Z');
  assert.equal(r.setAsideCode, 'SBA');
  assert.equal(r.naics, '561720');
  assert.equal(r.url, 'https://jacksongov.bonfirehub.com/opportunities/99999');
});

test('understands common date formats', () => {
  assert.equal(findDate('Due 12/22/2026 2:00 PM'), '2026-12-22T20:00:00.000Z');
  assert.equal(findDate('by 2:00 p.m. on December 18, 2026'), '2026-12-18T20:00:00.000Z');
  assert.equal(findDate('Dec. 18th, 2026 at 14:30'), '2026-12-18T20:30:00.000Z');
  assert.equal(findDate('2026-12-18'), '2026-12-18T23:00:00.000Z');
  assert.equal(findDate('no date here'), null);
});

test('the admin paste route fills fields and warns about duplicates', async () => {
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('parse-bid', { method: 'POST', cookie, body: { text: 'hi' } })).status, 400);
  const first = await (await call('parse-bid', { method: 'POST', cookie, body: { text: EMAILS.CITY_NOTICE } })).json();
  assert.equal(first.fields.title, 'Fire Station 3 Roof Replacement');
  assert.equal(first.duplicate, null);
  await call('opps', { method: 'POST', cookie, body: { title: 'Fire Station 3 Roof Replacement', agency: 'City of Overland Park, Kansas' } });
  const again = await (await call('parse-bid', { method: 'POST', cookie, body: { text: EMAILS.CITY_NOTICE } })).json();
  assert.equal(again.duplicate.title, 'Fire Station 3 Roof Replacement');
});

const { permitLeads, issueLeads } = await import('../netlify/lib/leads.mjs');
test('turns KCMO permits and 311 reports into trade leads', () => {
  const p = permitLeads([
    { permit_number: 'CPZ-1', issue_date: '2026-11-30T09:13:49.000', permit_type: 'CPPU - Zoning Approval', work_class: 'Zoning Clearance (for Business License)', main_address_line1: '905 Westport Rd', main_address_line2: 'Kansas City, MO 64111' },
    { permit_number: 'CPBC-2', issue_date: '2026-11-29T09:00:00.000', permit_type: 'CPPU - Building (Commercial)', work_class: 'Renovation', project: 'Loft Remodel', main_address_line1: '1603 Summit St' },
    { permit_number: 'CPMR-3', permit_type: 'CPPU - Mechanical (Residential)', work_class: 'Mechanical General', main_address_line1: '1 Home St' },
  ]);
  assert.equal(p.length, 2);
  assert.equal(p[0].type, 'New business opening'); assert.ok(p[0].trades.includes('it'));
  assert.equal(p[1].title, 'Commercial remodel: Loft Remodel');
  const i = issueLeads([
    { reported_issue: '1', issue_type: 'Sewer and Stormwater', issue_sub_type: 'Sewer Backup', incident_address: '3240 Broadway Blvd Kansas City 64111', current_status: 'new', open_date_time: '2026-11-30T09:46:00.000' },
    { reported_issue: '2', issue_type: 'Property Violations', issue_sub_type: 'Weeds', incident_address: '1 Elm St Kansas City 64110', current_status: 'resolved' },
    { reported_issue: '3', issue_type: 'Animal Services', issue_sub_type: 'Stray At Large', incident_address: '2 Oak St Kansas City 64110', current_status: 'new' },
  ]);
  assert.equal(i.length, 1);
  assert.equal(i[0].address, '3240 Broadway Blvd, Kansas City, MO 64111'); assert.deepEqual(i[0].trades, ['hvac']);
});
test('quote requests are saved without creating a customer, and leads can be marked sent', async () => {
  const QR = { 'form-name': 'quote-request', trade: 'concrete', details: 'Replace cracked driveway', who: 'home', timeline: 'month', address: 'Raytown, MO', name: 'Pat Lee', phone: '816-204-0100', email: 'pat@example.com', consent: '1' };
  const missing = await submit(form({ ...QR, consent: '' }));
  assert.equal(missing.status, 422); assert.match(await missing.text(), /Permission to share/);
  const r = await submit(form(QR));
  assert.equal(r.headers.get('location'), '/quote-thanks.html');
  assert.equal(await db().get('cust:pat@example.com'), null);
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const d = await (await call('leads', { cookie })).json();
  const q = d.quotes.find((x) => x.fields.name === 'Pat Lee');
  assert.ok(q);
  await call('lead-mark', { method: 'POST', cookie, body: { id: q.id, sentTo: 'Bright Floors LLC' } });
  const d2 = await (await call('leads', { cookie })).json();
  assert.equal(d2.marks[q.id].sentTo, 'Bright Floors LLC');
  await call('lead-mark', { method: 'POST', cookie, body: { id: q.id } });
  assert.equal((await (await call('leads', { cookie })).json()).marks[q.id], undefined);
});
const { tradeOf } = await import('../netlify/functions/jobs.mjs');
test('public jobs page groups listings by trade', () => {
  assert.equal(tradeOf('238110'), 'concrete'); assert.equal(tradeOf('237310'), 'concrete');
  assert.equal(tradeOf('541512'), 'it'); assert.equal(tradeOf(''), 'other'); assert.equal(tradeOf('999999'), 'other');
});
const { opLeads } = await import('../netlify/lib/leads.mjs');
test('reads Overland Park permits: pools, new homes, commercial; skips tests and small jobs', () => {
  const f = (a) => ({ attributes: { MainAddressLine2: 'Overland Park, KS 66223', ...a } });
  const l = opLeads([
    f({ CaseNumber: 'BLD-R-1', PermitType: 'Building (Residential)', WorkClass: 'Pool/Spa', MainAddressLine1: '8675 W 135TH ST', Valuation: 65000, IssueDate: 1796335509000 }),
    f({ CaseNumber: 'BLD-C-2', PermitType: 'Building (Commercial)', WorkClass: 'Tenant Finish/Remodel', Project: 'Dental Office', MainAddressLine1: '1 MAIN ST' }),
    f({ CaseNumber: 'BLD-R-3', PermitType: 'Building (Residential)', WorkClass: 'Deck', Description: 'TEST - residential deck', MainAddressLine1: '2 ELM ST' }),
    f({ CaseNumber: 'BLD-R-4', PermitType: 'Building (Residential)', WorkClass: 'Addition', Valuation: 9000, MainAddressLine1: '3 OAK ST' }),
  ]);
  assert.equal(l.length, 2);
  assert.equal(l[0].type, 'Pool going in'); assert.equal(l[0].address, '8675 W 135th St, Overland Park, KS 66223'); assert.match(l[0].detail, /\$65,000/);
  assert.equal(l[1].title, 'Commercial remodel: Dental Office'); assert.ok(l[1].trades.includes('it'));
});
const { dangerousLeads } = await import('../netlify/lib/leads.mjs');
test('dangerous buildings: keeps owner-stage cases, skips ones the city is demolishing', () => {
  const l = dangerousLeads([
    { casenumber: '2025-00344', address: '3808 Central St', zip_code: '64111', location: '3808 Central St, Kansas City, MO, 64111', statusofcase: 'Ongoing Case', neighborhood: 'HANOVER PLACE', case_opened: '2025-12-16T00:00:00.000' },
    { casenumber: '2025-00001', address: '1 Elm St', statusofcase: 'Notice to Proceed Issued (Demolition)' },
    { casenumber: '2025-00002', address: '2 Oak St', zip_code: '64127', statusofcase: 'Rehab By Owner In Progress' },
  ]);
  assert.equal(l.length, 2);
  assert.match(l[0].detail, /Hanover Place/); assert.equal(l[1].address, '2 Oak St, Kansas City, MO 64127');
  const old = dangerousLeads([
    { casenumber: '2019-00001', address: '9 Old St', statusofcase: 'Ongoing Case', case_opened: '2019-03-01T00:00:00.000' },
    { casenumber: '2026-00001', address: '8 New St', statusofcase: 'Ongoing Case', case_opened: '2026-06-01T00:00:00.000' },
  ], Date.parse('2026-12-19'));
  assert.deepEqual(old.map((x) => x.address.split(',')[0]), ['8 New St'], 'cases open over two years are left out');
});
test('311: trash, weeds, rats, leaks and rental inspections are not leads', async () => {
  const { issueLeads } = await import('../netlify/lib/leads.mjs');
  const subs = ['Litter and Trash', 'Weeds', 'Rats', 'Street/Yard Leak or Repair Issue', 'Rental Property', 'Sewer Odor', 'Other Property Maintenance Issues'];
  const l = issueLeads(subs.map((s, i) => ({ reported_issue: String(i), incident_address: `${i} Main St Kansas City 64106`, issue_sub_type: s, current_status: 'new' })));
  assert.deepEqual(l.map((x) => x.type), ['Property maintenance violation']);
});

const unsubscribe = (await import('../netlify/functions/unsubscribe.mjs')).default;
const { unsubUrl, buildWeekly, buildLeadAlert, openJobs } = await import('../netlify/lib/emails.mjs');
const { pendingFor, alertDue } = await import('../netlify/lib/alerts.mjs');
test('weekly list: signup, admin preview, signed unsubscribe', async () => {
  const r = await submit(form({ 'form-name': 'weekly-signup', email: 'Sam@Example.com', trade: 'concrete' }));
  assert.equal(r.headers.get('location'), '/weekly-thanks.html');
  assert.equal((await db().get('wsub:sam@example.com')).trade, 'concrete');
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const w = await (await call('weekly', { cookie })).json();
  assert.ok(w.subs.some((x) => x.email === 'sam@example.com'));
  assert.match(w.preview.html, /Unsubscribe/);
  const bad = await unsubscribe(new Request('https://x.test/api/unsubscribe?l=weekly&e=sam%40example.com&s=nope'));
  assert.equal(bad.status, 400);
  const good = await unsubscribe(new Request(unsubUrl('https://x.test', 'weekly', 'sam@example.com')));
  assert.equal(good.status, 200);
  assert.equal(await db().get('wsub:sam@example.com'), null);
});
test('weekly email lists jobs closing soon and the trade first', () => {
  const now = new Date('2026-12-04T12:00:00Z');
  const jobs = openJobs([
    { id: 'loc-1', title: 'Paving repairs', agency: 'Olathe', deadline: '2026-12-10T17:00:00Z', naics: '237310' },
    { id: 'loc-2', title: 'Network switches', agency: 'Olathe Schools', deadline: '2026-12-08T17:00:00Z', naics: '541512' },
    { id: 'sam-3', title: 'Far away', state: 'CA', deadline: '2026-12-08T17:00:00Z' },
    { id: 'loc-4', title: 'Closed', deadline: '2026-11-01T17:00:00Z' },
  ], now.getTime());
  assert.deepEqual(jobs.map((j) => j.id), ['loc-2', 'loc-1']);
  const m = buildWeekly({ jobs, site: 'https://s', unsub: 'https://s/u', trade: 'concrete', now, tradeOf, leadCount: 5 });
  assert.ok(m.html.indexOf('Paving repairs') < m.html.indexOf('Network switches'));
  assert.match(m.text, /5 early leads for private work/);
});
test('lead alerts: right trade, each lead once, on the plan schedule', () => {
  const now = new Date('2026-12-04T12:00:00Z').getTime();
  const items = [
    { id: 'a', trades: ['concrete'], date: '2026-12-03', type: 'x', title: 'A', contact: { phone: '(816) 204-1000', source: 'admin' } },
    { id: 'b', trades: ['roofing'], date: '2026-12-03', type: 'x', title: 'B', contact: { phone: '(816) 204-1000', source: 'admin' } },
    { id: 'c', trades: ['concrete'], date: '2026-10-01', type: 'x', title: 'old', contact: { phone: '(816) 204-1000', source: 'admin' } },
    { id: 'd', trades: ['concrete'], date: '2026-12-02', type: 'x', title: 'D', contact: { phone: '(816) 204-1000', source: 'admin' } },
    { id: 'e', trades: ['concrete'], date: '2026-12-03', type: 'x', title: 'No contact' },
  ];
  const c = { email: 'x@y.z', plan: 'leads', status: 'active', profile: { industry: 'concrete', business_name: 'Top Paving' } };
  assert.deepEqual(pendingFor(c, items, new Set(['d']), now).map((l) => l.id), ['a']);
  assert.equal(alertDue(c, now), true);
  assert.equal(alertDue({ ...c, lastLeadAlertAt: '2026-12-01T12:00:00Z' }, now), false);
  assert.equal(alertDue({ ...c, plan: 'professional', lastLeadAlertAt: '2026-12-03T12:00:00Z' }, now), true);
  assert.equal(alertDue({ ...c, status: 'lead' }, now), false);
  assert.equal(alertDue({ ...c, leadAlerts: false }, now), false);
  const m = buildLeadAlert({ customer: c, leads: [items[0]], site: 'https://s', unsub: 'https://s/u' });
  assert.match(m.subject, /1 new early job lead for Top Paving/);
});

const my = (await import('../netlify/functions/my.mjs')).default;
test('customer dashboard: emailed link signs in once, shows contracts, leads and wins', async () => {
  const req = (p, { method = 'GET', body, cookie } = {}) => my(new Request('https://x.test/api/my' + p, { method, headers: { 'content-type': 'application/json', 'x-rkc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }));
  assert.equal((await req('')).status, 401);
  await db().set('cust:win@example.com', { email: 'win@example.com', plan: 'leads', status: 'active', profile: { business_name: 'Win Paving', industry: 'concrete' }, history: [] });
  await db().set('leads:public', { items: [{ id: 'l1', trades: ['concrete'], date: '2026-12-03', type: 'Damaged sidewalk', title: 'Sidewalk', address: '1 Main St' }, { id: 'l2', trades: ['roofing'], title: 'Roof' }] });
  const t = 'a'.repeat(32);
  await db().set(`mylogin:${t}`, { email: 'win@example.com', exp: Date.now() + 60e3 });
  const v = await req(`/verify?t=${t}`);
  assert.equal(v.status, 303);
  const cookie = v.headers.get('set-cookie').split(';')[0];
  assert.equal((await req(`/verify?t=${t}`)).status, 400, 'link works only once');
  const d = await (await req('', { cookie })).json();
  assert.equal(d.business, 'Win Paving'); assert.deepEqual(d.leads, []); assert.equal(d.areaLeads, undefined, 'address-only leads are never shown');
  assert.equal((await req('', { cookie: cookie.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) })).status, 401, 'tampered cookie');
  assert.equal((await req('/win', { method: 'POST', cookie, body: {} })).status, 400);
  await req('/win', { method: 'POST', cookie, body: { title: 'Olathe sidewalks', amount: '$12,000', share: true } });
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const ac = ok.headers.get('set-cookie').split(';')[0];
  const w = await (await call('wins', { cookie: ac })).json();
  assert.equal(w.rows[0].title, 'Olathe sidewalks'); assert.equal(w.rows[0].share, true);
});

const tradeJobs = (await import('../netlify/functions/trade-jobs.mjs')).default;
test('government jobs by trade pages render, unknown trades 404', async () => {
  const r = await tradeJobs(new Request('https://x.test/government-jobs/concrete'));
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<h1>Concrete, asphalt and paving government bids/);
  assert.match(html, /rel="canonical" href="https:\/\/x.test\/government-jobs\/concrete"/);
  assert.equal((await tradeJobs(new Request('https://x.test/government-jobs/<script>'))).status, 404);
  assert.equal((await tradeJobs(new Request('https://x.test/government-jobs/'))).status, 200);
});

test('trade words lift real matches; one stray word on an uncoded listing stays low', () => {
  const now = new Date('2026-12-04T12:00:00Z').getTime();
  const p = { industry: 'concrete', services: 'driveways', city: 'Kansas City', state: 'MO', experience: 'some' };
  const paving = { id: 'x', title: 'Street resurfacing and curb replacement', naics: '237310', state: 'MO', city: 'Kansas City', deadline: '2026-12-20T00:00:00Z' };
  assert.ok(score(p, paving, now).score >= 85);
  const lease = { id: 'y', title: 'Garage lease', summary: 'vacant office space on the ground floor', state: 'MO', city: 'Kansas City', deadline: '2026-12-20T00:00:00Z' };
  assert.ok(score({ ...p, industry: 'cleaning', services: 'floor care' }, lease, now).score <= 60);
});

const { triage } = await import('../netlify/lib/alertmail.mjs');
test('bid alert emails: complete ones are added, duplicates and old ones skipped, unclear ones reviewed', async () => {
  const now = new Date('2026-12-05T12:00:00Z').getTime();
  const existing = [{ title: 'Snow Removal Services 2027', agency: 'City of Raytown', solNumber: 'B-12' }];
  assert.equal(triage({ title: 'Parking Lot Resurfacing', agency: 'City of Gladstone', deadline: '2026-12-20T20:00:00Z' }, existing, now).action, 'add');
  assert.equal(triage({ title: 'Snow removal services 2027', agency: 'City of Raytown', deadline: '2026-12-20T20:00:00Z' }, existing, now).action, 'duplicate');
  assert.equal(triage({ title: 'Old bid here', agency: 'X County', deadline: '2026-11-01T20:00:00Z' }, existing, now).action, 'expired');
  assert.equal(triage({ title: 'Several new bids posted', agency: '', deadline: null }, existing, now).action, 'review');
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const r = await (await call('alert-mail', { cookie })).json();
  assert.equal(r.label, 'Bid alerts'); assert.deepEqual(r.queue, []);
  assert.equal((await call('alert-mail', { method: 'POST', cookie })).status, 400, 'no app password in tests');
});

test('reports include private jobs: samples hide house numbers, paid plans show full addresses', () => {
  const lead = { id: 'l9', type: 'New home being built', title: 'New home being built', address: '16704 Garnett St, Overland Park, KS 66221', tip: 'Builders hire out flatwork.', trades: ['concrete'] };
  const sample = buildReport({ email: 'a@b.c', profile: { business_name: 'Test Co' } }, [], { leads: [lead], siteUrl: 'https://s' });
  assert.match(sample.html, /Early private job leads near you/); assert.match(sample.html, /16700 block of Garnett St/); assert.doesNotMatch(sample.html, /16704/);
  const paid = buildReport({ email: 'a@b.c', plan: 'professional', profile: { business_name: 'Test Co' } }, [], { leads: [lead], siteUrl: 'https://s' });
  assert.match(paid.html, /16704 Garnett St/);
  const { score: sc } = { score };
  const r = sc({ industry: 'concrete', services: 'driveways', city: 'Olathe', state: 'KS' }, { title: 'Sidewalk repair', naics: '238110', city: "Lee's Summit", state: 'MO', deadline: '2030-01-01' });
  assert.equal(r.parts.find((x) => x.factor === 'Location').points, 18);
});

const { opDevLeads, opCodeLeads, raymoreLeads, permitLeads: pl2 } = await import('../netlify/lib/leads.mjs');
test('new private lead sources: OP plans and code cases, Raymore, KCMO homes and rentals', () => {
  const now = Date.parse('2026-12-01');
  const dev = opDevLeads([
    { attributes: { Case_Number: 'DEV1', Project_Name: 'NEW OFFICE', Application_Type: 'Final Development Plan', Hearing_Status: 'Approved', Hearing_Type: 'Planning Commission Meeting', Key_Date: now - 864e5, Location: '1 MAIN ST' } },
    { attributes: { Case_Number: 'DEV1', Application_Type: 'Final Development Plan', Key_Date: now, Location: '1 MAIN ST' } },
    { attributes: { Case_Number: 'OLD', Application_Type: 'Rezoning', Key_Date: now - 200 * 864e5, Location: '2 MAIN ST' } },
    { attributes: { Case_Number: 'NO', Application_Type: 'Rezoning', Hearing_Status: 'Denied', Key_Date: now, Location: '3 MAIN ST' } },
  ], now);
  assert.equal(dev.length, 1);
  assert.equal(dev[0].title, 'New project: New Office');
  const code = opCodeLeads([
    { attributes: { Case_Number: 'C1', Status: 'In Progress', Location: '5 ELM ST', Type_: 'Property Maintenance', Violation: 'Sidewalks and Driveways' } },
    { attributes: { Case_Number: 'C2', Status: 'In Progress', Location: '6 ELM ST', Type_: 'Vehicle', Violation: 'Vehicle - Inoperable' } },
  ]);
  assert.deepEqual(code.map((l) => l.trades), [['concrete']]);
  const ray = raymoreLeads([{ attributes: { Project_ID: '9', Description: 'NEW RESIDENTIAL CONSTRUCTION', Property: '7 OAK DR', Contractor_Name: 'JANE PRIVATE' } }]);
  assert.equal(ray[0].title, 'New home being built');
  assert.ok(!/Jane/i.test(JSON.stringify(ray)), 'owner-builder names stay out');
  const kc = pl2([
    { permit_number: 'A', permit_type: 'NSD - Short Term Rental Registration', work_class: 'Resident', main_address_line1: '1 A St' },
    { permit_number: 'B', permit_type: 'CPPU - Certificate of Occupancy', work_class: 'Certificate of Occupancy (Commercial)', main_address_line1: '2 B St' },
    { permit_number: 'C', permit_type: 'CPPU - Building (Residential)', work_class: 'Single Family - New', main_address_line1: '3 C St' },
  ]);
  assert.deepEqual(kc.map((l) => l.type), ['Commercial space about to open', 'New home being built'], 'short-term rentals are homeowners, not jobs');
});

const { scoreLead, rankLeads, leadCity } = await import('../netlify/lib/match.mjs');
test('private lead matching scores trade, services, location and freshness', () => {
  const now = Date.parse('2026-12-05T12:00:00Z');
  const p = { industry: 'concrete', city: 'Overland Park', services: 'driveways, sidewalks, flatwork, patios' };
  const fit = { id: 'a', type: 'Driveway or sidewalk repair order', title: 'Driveway or sidewalk repair order', trades: ['concrete'], tip: 'Fix a driveway or sidewalk.', detail: '', address: '1 Elm St, Overland Park, KS', date: '2026-12-04' };
  const far = { ...fit, id: 'b', address: '1 Main St, Topeka, KS', date: '2026-11-10' };
  const other = { ...fit, id: 'c', trades: ['pest'], type: 'Rats reported', title: 'Rats reported', tip: 'Rats.' };
  assert.equal(leadCity('3240 Broadway Blvd, Kansas City, MO 64111'), 'Kansas City');
  const s = scoreLead(p, fit, now);
  assert.ok(s.score >= 90, `good fit scores 90+ (got ${s.score})`);
  assert.ok(scoreLead(p, far, now).score < s.score - 20);
  assert.ok(scoreLead(p, other, now).score <= 30);
  assert.deepEqual(rankLeads(p, [other, far, fit], now).map((r) => r.lead.id), ['a', 'b', 'c']);
});

const { stormLeads } = await import('../netlify/lib/leads.mjs');
test('storm reports: grouped by town and day, near KC only, flooded roads skipped', () => {
  const f = (p) => ({ properties: { st: 'KS', county: 'Johnson', valid: '2026-05-08T22:00:00Z', lat: 38.88, lon: -94.82, ...p } });
  const l = stormLeads([
    f({ typetext: 'HAIL', magnitude: '1.75', city: '2 N Olathe' }),
    f({ typetext: 'HAIL', magnitude: '1.00', city: 'Olathe' }),
    f({ typetext: 'HAIL', magnitude: '0.50', city: 'Lenexa' }),
    f({ typetext: 'TSTM WND DMG', city: 'Wichita', lat: 37.69, lon: -97.33 }),
    f({ typetext: 'FLASH FLOOD', city: 'Lenexa', remark: 'Road closed by high water.' }),
    f({ typetext: 'FLASH FLOOD', city: 'Shawnee', remark: 'Water entered several basements.' }),
  ]);
  assert.deepEqual(l.map((x) => x.title), ['Hail damage likely near Olathe', 'Flooding reported near Shawnee']);
  assert.equal(l[0].ref, '2 reports'); assert.match(l[0].tip, /1.75 inches/);
});

test('visitor counts: daily totals by page and source, bots and admin pages skipped', async () => {
  const hit = (await import('../netlify/functions/hit.mjs')).default;
  const send = (b, ua = 'Mozilla/5.0') => hit(new Request('https://revantagekc.netlify.app/api/hit', { method: 'POST', headers: { 'user-agent': ua, 'content-type': 'application/json' }, body: JSON.stringify(b) }));
  await send({ p: '/', r: 'www.google.com', v: 1 });
  await send({ p: '/pricing.html', v: 0 });
  await send({ p: '/free-search.html', s: 'Facebook', v: 1 });
  await send({ p: '/', r: '', v: 1, ref: 1, s: 'referral' });
  await send({ p: '/', v: 1 }, 'Googlebot/2.1');
  await send({ p: '/admin/', v: 1 });
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const s = await db().get(`stats:${day}`);
  assert.equal(s.views, 4); assert.equal(s.visits, 3); assert.equal(s.refs, 1);
  assert.deepEqual(s.pages, { '/': 2, '/pricing': 1, '/free-search': 1 });
  assert.deepEqual(s.sources, { google: 1, facebook: 1, referral: 1 });
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const st = await (await call('stats?days=7', { cookie })).json();
  assert.equal(st.days.length, 7); assert.equal(st.days.at(-1).visits, 3);
  assert.equal(st.pages[0][0], '/');
});

test('referrals: link code saved on the new customer, self-referral ignored, reward recorded', async () => {
  const { refCode, upsertCustomer } = await import('../netlify/lib/core.mjs');
  await upsertCustomer('owner@ref.test', { profile: { business_name: 'Ref Owner Co' }, plan: 'starter', status: 'active' });
  const code = refCode('owner@ref.test');
  assert.match(code, /^[0-9a-f]{8}$/);
  await submit(form({ ...FS, email: 'new@ref.test', business_name: 'New Biz', ref: code }));
  const c = await db().get('cust:new@ref.test');
  assert.equal(c.referredBy, 'owner@ref.test');
  assert.equal(c.profile.ref, undefined);
  await submit(form({ ...FS, email: 'owner@ref.test', ref: code }));
  assert.equal((await db().get('cust:owner@ref.test')).referredBy, undefined, 'no self-referral');
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('ref-reward', { method: 'POST', cookie, body: { email: 'new@ref.test' } })).status, 200);
  assert.ok((await db().get('cust:new@ref.test')).refRewardedAt);
  assert.ok((await db().get('cust:owner@ref.test')).history.some((h) => /free month given for referring New Biz/.test(h.text)));
  const rep = buildReport({ email: 'x@y.z', plan: 'starter', profile: { business_name: 'X' } }, [], { now: new Date(NOW), refUrl: 'https://s.test/?ref=abc12345' });
  assert.match(rep.html, /you both get a month free/); assert.match(rep.text, /\?ref=abc12345/);
  const sample = buildReport({ email: 'x@y.z', plan: null, profile: { business_name: 'X' } }, [], { now: new Date(NOW), refUrl: 'https://s.test/?ref=abc12345' });
  assert.doesNotMatch(sample.html, /month free/);
});

test('reports that build themselves: due customers get the best new matches picked', async () => {
  const { upsertCustomer } = await import('../netlify/lib/core.mjs');
  await upsertCustomer('due@draft.test', { profile, plan: 'professional', status: 'active', lastReportAt: null });
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const d = await (await call('drafts', { cookie })).json();
  const row = d.rows.find((r) => r.email === 'due@draft.test');
  assert.ok(row, 'due customer listed');
  assert.ok(row.picks <= 8);
  if (row.picks) assert.ok(row.top >= 60);
});

test('free-search preview: counts and examples with city only, no street address', async () => {
  const { previewFor } = await import('../netlify/lib/followups.mjs');
  const now = Date.now();
  const items = [
    { id: 'a', type: 'Sidewalk repair ordered', title: 'Sidewalk repair ordered', address: '1234 Main St, Kansas City, MO', trades: ['concrete'], date: new Date(now - DAY1).toISOString(), strength: 'likely' },
    { id: 'b', type: 'New project planned', title: 'New project: Corner Plaza', address: '9161 Metcalf Avenue, Overland Park, KS', trades: ['concrete', 'construction'], date: new Date(now - DAY1).toISOString() },
    { id: 'c', type: 'Tree down', title: 'Tree down', address: '1 Elm, Kansas City, MO', trades: ['landscaping'], date: new Date(now).toISOString() },
  ];
  const p = previewFor({ industry: 'concrete', city: 'Kansas City', state: 'MO' }, items, [], now);
  assert.equal(p.leadCount, 2); assert.equal(p.likely, 1); assert.equal(p.govCount, 0);
  assert.equal(p.examples[0].city, 'Kansas City, MO');
  assert.ok(!JSON.stringify(p).includes('1234 Main'), 'no street address');
  const preview = (await import('../netlify/functions/preview.mjs')).default;
  assert.equal((await preview(new Request('https://x.test/api/preview?trade=nope'))).status, 400);
  assert.equal((await preview(new Request('https://x.test/api/preview?trade=concrete&city=Olathe&state=KS'))).status, 200);
});
const DAY1 = 86400e3;

test('automatic follow-ups: day 3, then day 7, then stop; never for paying or unsubscribed', async () => {
  const { followUpStage, buildFollowUp, runFollowUps } = await import('../netlify/lib/followups.mjs');
  const now = Date.now();
  const base = { email: 'f@u.test', status: 'lead', plan: null, profile: { contact_name: 'Pat Jones', business_name: 'Pat Paving', industry: 'concrete' } };
  assert.equal(followUpStage({ ...base, lastReportAt: new Date(now - 2 * DAY1).toISOString() }, now), 0);
  assert.equal(followUpStage({ ...base, lastReportAt: new Date(now - 3 * DAY1).toISOString() }, now), 1);
  assert.equal(followUpStage({ ...base, lastReportAt: new Date(now - 7 * DAY1).toISOString(), followedUpAt: new Date(now - 4 * DAY1).toISOString() }, now), 2);
  assert.equal(followUpStage({ ...base, lastReportAt: new Date(now - 7 * DAY1).toISOString(), followedUpAt: new Date(now - 1 * DAY1).toISOString() }, now), 0, 'needs 3 days between emails');
  assert.equal(followUpStage({ ...base, lastReportAt: new Date(now - 9 * DAY1).toISOString(), followedUpAt: new Date(now - 5 * DAY1).toISOString(), followup2At: new Date(now - DAY1).toISOString() }, now), 0);
  assert.equal(followUpStage({ ...base, plan: 'leads', status: 'active', lastReportAt: new Date(now - 5 * DAY1).toISOString() }, now), 0);
  assert.equal(followUpStage({ ...base, followUpsOff: true, lastReportAt: new Date(now - 5 * DAY1).toISOString() }, now), 0);
  const m1 = buildFollowUp(1, base, { site: 'https://s.test', unsub: 'https://s.test/u' });
  assert.match(m1.text, /^Hi Pat,/); assert.match(m1.html, /Stop these emails/);
  const m2 = buildFollowUp(2, base, { site: 'https://s.test', unsub: 'https://s.test/u', preview: { trade: 'Concrete', leadCount: 12, likely: 4, govCount: 2, examples: [{ type: 'Sidewalk repair ordered', title: 'Sidewalk repair ordered', city: 'Kansas City, MO', strength: 'likely' }] } });
  assert.match(m2.subject, /12 early job leads for concrete/); assert.match(m2.text, /2 open government contracts/);
  const { upsertCustomer } = await import('../netlify/lib/core.mjs');
  await upsertCustomer('due3@fu.test', { ...base, email: 'due3@fu.test', lastReportAt: new Date(now - 4 * DAY1).toISOString() });
  const dry = await runFollowUps({ site: 'https://s.test', dry: true, now });
  assert.ok(dry.rows.some((r) => r.email === 'due3@fu.test' && r.stage === 1));
  const unsubscribe = (await import('../netlify/functions/unsubscribe.mjs')).default;
  const { unsubUrl } = await import('../netlify/lib/emails.mjs');
  assert.equal((await unsubscribe(new Request(unsubUrl('https://x.test', 'followups', 'due3@fu.test')))).status, 200);
  assert.equal((await db().get('cust:due3@fu.test')).followUpsOff, true);
});

test('prospects: city license records become a clean list; personal names left out; marks saved', async () => {
  const { toProspect, withStatus, markProspect } = await import('../netlify/lib/prospects.mjs');
  const a = toProspect({ id: '1', business_type: 'Roofing Contractors', address: '1701 US-40 W', city: 'BLUE SPRINGS', state: 'MO', zipcode: '64015', business_name: 'ALL OR NOTHING ROOFING AND CONSTRUCTION', dba_name: 'CAMPBELL WILLIAM', valid_license_for: '20261231' });
  assert.equal(a.name, 'All Or Nothing Roofing And Construction'); assert.equal(a.legal, ''); assert.equal(a.trade, 'roofing'); assert.equal(a.kcArea, true); assert.equal(a.licensedThrough, '2026-12-31');
  const b = toProspect({ id: '2', business_type: 'Janitorial Services', city: 'TOPEKA', state: 'KS', zipcode: '66614', dba_name: 'CLEAN SITES KC LLC' });
  assert.equal(b.name, 'Clean Sites KC LLC'); assert.equal(b.kcArea, false);
  await markProspect(a, 'contacted');
  const [s] = await withStatus([a]);
  assert.equal(s.mark.status, 'contacted');
  await assert.rejects(markProspect(a, 'bogus'));
});

test('prospects: Northland zip codes are grouped together', async () => {
  const { areaOf } = await import('../netlify/lib/prospects.mjs');
  assert.equal(areaOf('64068'), 'northland'); assert.equal(areaOf('64118'), 'northland'); assert.equal(areaOf('64152'), 'northland');
  assert.equal(areaOf('64130'), 'missouri'); assert.equal(areaOf('66062'), 'kansas'); assert.equal(areaOf('66614'), 'other');
});

test('who won: closed bids listed, winner saved, matching customers get sub leads and an intro email', async () => {
  const A = await import('../netlify/lib/awards.mjs');
  const now = Date.now();
  const opp = { id: 'loc-olathe-sidewalks', title: 'Sidewalk and curb replacement', agency: 'City of Olathe', level: 'City', source: 'City of Olathe', naics: '238110', city: 'Olathe', state: 'KS', deadline: new Date(now - 3 * DAY1).toISOString(), url: 'https://x.test/bid' };
  await A.recordSent([opp], 'conc@ret.test');
  await A.recordSent([opp], 'other@ret.test');
  const list = await A.toCheck(now);
  const row = list.find((o) => o.id === opp.id);
  assert.ok(row); assert.deepEqual(row.customers, ['conc@ret.test', 'other@ret.test']);
  await assert.rejects(A.saveAward(opp.id, { winner: '' }));
  await A.saveAward(opp.id, { winner: 'Big Builder Co', amount: '$412,000', contact: 'bids@bigbuilder.test' });
  assert.ok(!(await A.toCheck(now)).some((o) => o.id === opp.id), 'no longer to check');
  const recent = await A.recentAwards(now);
  const concrete = { business_name: 'Pat Paving', industry: 'concrete', services: 'sidewalks, curb and gutter, driveways', city: 'Olathe', state: 'KS', certifications: ['wbe'] };
  const subs = A.subLeadsFor(concrete, recent);
  assert.equal(subs[0].winner, 'Big Builder Co');
  assert.equal(A.subLeadsFor({ ...concrete, business_name: 'Big Builder Co' }, recent).length, 0, 'not their own win');
  assert.equal(A.subLeadsFor({ industry: 'it', services: 'network cabling, software' }, recent).length, 0, 'wrong trade');
  const intro = A.introToWinner(subs[0], { profile: concrete });
  assert.match(intro.text, /Pat Paving, a concrete and asphalt company based in Olathe, KS\. They are a woman-owned \(WBE\)/);
  const rep = buildReport({ email: 'p@p.test', plan: 'professional', profile: concrete }, [], { now: new Date(NOW), subs });
  assert.match(rep.html, /Winners who may need a subcontractor/); assert.match(rep.text, /Big Builder Co won Sidewalk and curb replacement/);
  const sample = buildReport({ email: 'p@p.test', plan: null, profile: concrete }, [], { now: new Date(NOW), subs });
  assert.doesNotMatch(sample.html, /Winners who may need/);
  // federal: award notice looked up by solicitation number
  const fed = { id: 'sam-1', source: 'SAM.gov', solNumber: 'W912DQ26B0001', deadline: new Date(now - 20 * DAY1).toISOString() };
  let asked;
  const found = await A.lookupSamAward(fed, { key: 'k', now, fetchFn: async (u) => { asked = String(u); return new Response(JSON.stringify({ opportunitiesData: [{ award: { amount: '250000', awardee: { name: 'Prime Corp' } } }] })); } });
  assert.match(asked, /ptype=a&solnum=W912DQ26B0001/); assert.equal(found.winner, 'Prime Corp'); assert.equal(found.amount, '$250,000');
  assert.equal(await A.lookupSamAward(fed, { key: 'k', now, fetchFn: async () => new Response('{"opportunitiesData":[]}') }), null);
  await assert.rejects(A.lookupSamAward(fed, { key: '' }));
});

test('Olathe permits and planning cases become leads', async () => {
  const L = await import('../netlify/lib/leads.mjs');
  const now = Date.now();
  const p = L.olatheLeads([
    { attributes: { PERMITNUMBER: 'BC26-0262', PermitType: 'Building - Commercial', PermitWorkclass: 'Tenant Finish', DESCRIPTION: 'TENANT FINISH - CHICKEN SALAD CHICK', ISSUEDATE: now - DAY1, ADDRESS: '14991 W 119TH ST', VALUE: 550000 } },
    { attributes: { PERMITNUMBER: 'BR26-1', PermitType: 'Building - Residential', PermitWorkclass: 'Single Family', DESCRIPTION: 'SFR', ISSUEDATE: now, ADDRESS: '10849 S GREEN RD', VALUE: 809079.6 } },
    { attributes: { PERMITNUMBER: 'BD26-1', PermitType: 'Building - Demolition', PermitWorkclass: 'Residential', ISSUEDATE: now, ADDRESS: '1 MAIN ST' } },
    { attributes: { PERMITNUMBER: 'BC26-9', PermitType: 'Building - Commercial', PermitWorkclass: 'Accessory Structure (Commercial)', DESCRIPTION: 'PICNIC SHELTER', ISSUEDATE: now, ADDRESS: '2 MAIN ST' } },
  ]);
  assert.equal(p.length, 3, 'picnic shelter skipped');
  assert.equal(p[0].title, 'Commercial remodel: Chicken Salad Chick'); assert.equal(p[0].address, '14991 W 119th St, Olathe, KS'); assert.match(p[0].detail, /\$550,000/);
  assert.equal(p[1].title, 'New home being built'); assert.equal(p[2].type, 'House being torn down');
  const c = L.olathePlanLeads([
    { attributes: { CASE_NUM: 'PR26-1', E_CASE_NAME: 'Foxfield Village Townhomes', E_PLANTYPE: 'Preliminary Site Development Plan', E_STATUS: 'In Review', E_DESC: 'For a 64-unit townhome development', E_APP_DATE: now - 5 * DAY1 } },
    { attributes: { CASE_NUM: 'PR26-2', E_CASE_NAME: 'Revised PDP', E_PLANTYPE: 'Preliminary Site Development Plan', E_STATUS: 'In Review', E_APP_DATE: now } },
    { attributes: { CASE_NUM: 'FP26-3', E_CASE_NAME: '175 Commerce Centre East', E_PLANTYPE: 'Final Plat', E_STATUS: 'Denied', E_APP_DATE: now } },
    { attributes: { CASE_NUM: 'LS26-4', E_CASE_NAME: 'Huntington Heights', E_PLANTYPE: 'Lot Split', E_STATUS: 'In Review', E_APP_DATE: now } },
    { attributes: { CASE_NUM: 'RZ25-5', E_CASE_NAME: 'Old Project', E_PLANTYPE: 'Rezoning', E_STATUS: 'Approved CC', E_APP_DATE: now - 300 * DAY1 } },
  ], now);
  assert.equal(c.length, 1); assert.equal(c[0].title, 'New project: Foxfield Village Townhomes'); assert.equal(c[0].type, 'New project planned');
});

test('client funnels: page, leads to the CRM, numbers and private dashboard', async () => {
  const cl = await import('../netlify/lib/clients.mjs');
  const leadFn = (await import('../netlify/functions/client-lead.mjs')).default;
  const pageFn = (await import('../netlify/functions/client-page.mjs')).default;
  assert.equal(cl.slugify('Smith & Sons Roofing, LLC'), 'smith-and-sons-roofing');
  for (const bad of ['http://x.com/h', 'https://localhost/h', 'https://10.0.0.1/h', 'https://crm.internal/h', 'nope']) assert.ok(cl.checkWebhook(bad), bad);
  assert.equal(cl.checkWebhook('https://hooks.example.com/abc'), '');
  await assert.rejects(cl.saveClient({ name: 'X Co', city: 'Olathe', niche: 'Roofing', webhook: 'https://127.0.0.1/x' }));
  const c = await cl.saveClient({ name: 'Test <Roof> Pros', city: "Lee's Summit", niche: 'Roofing', phone: '816-555-0100', webhook: 'https://hooks.example.com/abc', services: 'Roof replacement\nGutters', badges: 'Licensed and insured', isNew: true });
  assert.equal(c.slug, 'test-roof-pros');
  await assert.rejects(cl.saveClient({ name: 'Test Roof Pros', city: 'X', niche: 'Y', isNew: true }), /already/);

  const html = cl.renderClientPage(c);
  assert.match(html, /Test &lt;Roof&gt; Pros/);
  assert.ok(!html.includes('<Roof>'));
  assert.ok(!html.includes('hooks.example.com'), 'webhook stays private');
  for (const f of ['client_id', 'source', 'timestamp']) assert.match(html, new RegExp(`name="${f}"`));
  assert.match(html, /href="tel:8165550100"/);

  // CRM answers 500 once, then 200: one retry.
  const sent = [];
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (u, o) => { calls++; sent.push({ u: String(u), body: JSON.parse(o.body) }); return new Response('', { status: calls === 1 ? 500 : 200 }); };
  try {
    const r = await leadFn(new Request('http://x/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: c.slug, name: 'Pat', phone: '816-555-0199', message: 'Hail damage', source: 'curl-test', tcpa_consent: true }) }));
    const out = await r.json();
    assert.equal(r.status, 200);
    assert.equal(out.crm.ok, true);
    assert.equal(calls, 2);
    assert.equal(sent[1].u, 'https://hooks.example.com/abc');
    assert.equal(sent[1].body.event, 'lead_captured');
    assert.equal(sent[1].body.client_id, c.slug);
    assert.equal(sent[1].body.name, 'Pat');

    // Form post from the page: redirect to thanks. Too-fast or honeypot posts are dropped quietly.
    const form = (extra) => { const f = new FormData(); for (const [k, v] of Object.entries({ client_id: c.slug, name: 'Sam', phone: '816-555-0111', timestamp: String(Date.now() - 10000), tcpa_consent: '1', ...extra })) f.append(k, v); return f; };
    let res = await leadFn(new Request('http://x/api/client-lead', { method: 'POST', body: form({}) }));
    assert.equal(res.status, 303); assert.equal(res.headers.get('location'), `/c/${c.slug}/thanks`);
    const before = calls;
    await leadFn(new Request('http://x/api/client-lead', { method: 'POST', body: form({ company_fax: 'spam' }) }));
    await leadFn(new Request('http://x/api/client-lead', { method: 'POST', body: form({ timestamp: String(Date.now()) }) }));
    assert.equal(calls, before);

    // CRM down: lead is still saved and counted as failed; resend fixes it.
    globalThis.fetch = async () => new Response('', { status: 503 });
    res = await leadFn(new Request('http://x/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: c.slug, name: 'Lee', phone: '1 (913) 555-0177', email: 'lee@example.com', tcpa_consent: true }) }));
    assert.equal((await res.json()).crm.ok, false);
    // A phone number is required, and it must be a real 10-digit number.
    for (const bad of [{ name: 'No Phone', email: 'np@example.com', tcpa_consent: true }, { name: 'Short', phone: '555-0100', tcpa_consent: true }]) {
      const rr = await leadFn(new Request('http://x/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: c.slug, ...bad }) }));
      assert.equal(rr.status, 422); assert.match((await rr.json()).error, /phone/i);
    }
    await leadFn(new Request('http://x/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: c.slug, event: 'call' }) }));
    res = await leadFn(new Request('http://x/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: c.slug }) }));
    assert.equal(res.status, 422);
    let s = await cl.statsFor(c.slug);
    assert.equal(s.leads, 3); assert.equal(s.calls, 1); assert.equal(s.crmOk, 2); assert.equal(s.crmFail, 2);
    globalThis.fetch = async () => new Response('', { status: 200 });
    const rs = await cl.resendFailed(c);
    assert.equal(rs.ok, 2);
    s = await cl.statsFor(c.slug);
    assert.equal(s.crmOk, 4); assert.equal(s.crmFail, 0);
  } finally { globalThis.fetch = realFetch; }

  // Pages: the landing page counts a visit; the dashboard needs the private key.
  let p = await pageFn(new Request(`http://x/c/${c.slug}/`, { headers: { 'user-agent': 'Mozilla/5.0' } }));
  assert.equal(p.status, 200);
  assert.equal((await cl.statsFor(c.slug)).views, 1);
  p = await pageFn(new Request(`http://x/c/${c.slug}`));
  assert.equal(p.status, 301);
  assert.equal((await pageFn(new Request(`http://x/c/${c.slug}/dashboard?key=wrong`))).status, 404);
  p = await pageFn(new Request(`http://x/c/${c.slug}/dashboard?key=${c.key}`));
  assert.equal(p.status, 200);
  assert.match(await p.text(), /Quote requests/);
  assert.equal((await pageFn(new Request('http://x/c/nobody/'))).status, 404);
});

test('client lead emails: content, and saved with the lead', async () => {
  const cl = await import('../netlify/lib/clients.mjs');
  const leadFn = (await import('../netlify/functions/client-lead.mjs')).default;
  await assert.rejects(cl.saveClient({ name: 'Mail Test Co', city: 'Olathe', niche: 'Fencing', email: 'not-an-email', isNew: true }), /email/);
  const c = await cl.saveClient({ name: 'Mail Test Fencing', city: 'Olathe', state: 'KS', niche: 'Fencing', email: 'Owner@Example.com', isNew: true });
  assert.equal(c.email, 'owner@example.com');
  const m = cl.leadEmail(c, { fields: { name: 'Jo <b>Smith</b>', phone: '913-555-0100', email: 'jo@example.com', service: 'New fence' }, source: 'google' }, { dashboard: 'https://x/c/a/dashboard?key=k' });
  assert.match(m.subject, /New quote request: Jo <b>Smith<\/b>, 913-555-0100, New fence/);
  // The phone number is the first thing in the email, and it can be tapped.
  assert.ok(m.html.indexOf('tel:+19135550100') < m.html.indexOf('Call them back fast'));
  assert.match(m.text.split('\n')[1], /^CALL: 913-555-0100/);
  assert.ok(!m.html.includes('<b>Smith'), 'lead text is escaped in the email');
  assert.match(m.html, /href="tel:\+19135550100"/);
  assert.match(m.text, /All your leads: https:\/\/x\/c\/a\/dashboard/);
  assert.deepEqual(await cl.emailClient({ ...c, email: '' }, { fields: {} }), { ok: false, skipped: true, error: 'No client email set' });
  // No webhook and no Gmail in tests: the lead is still saved, with why it was not emailed.
  const r = await leadFn(new Request('http://x/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: c.slug, name: 'Jo', phone: '913-555-0100', tcpa_consent: true }) }));
  const out = await r.json();
  assert.equal(r.status, 200);
  assert.equal(out.client_email.ok, false);
  assert.match(out.client_email.error, /GMAIL_APP_PASSWORD/);
  const [saved] = await cl.leadsFor(c.slug);
  assert.equal(saved.fields.name, 'Jo');
  assert.match(saved.clientEmail.error, /GMAIL_APP_PASSWORD/);
  const s = await cl.statsFor(c.slug);
  assert.equal(s.leads, 1); assert.equal(s.crmFail, 0);
});

test('hidden test clients stay out of Google, and deleting removes everything', async () => {
  const cl = await import('../netlify/lib/clients.mjs');
  const pageFn = (await import('../netlify/functions/client-page.mjs')).default;
  const leadFn = (await import('../netlify/functions/client-lead.mjs')).default;
  const c = await cl.saveClient({ name: 'Hidden Test Roofing', city: 'Olathe', niche: 'Roofing', hidden: true, isNew: true });
  const p = await pageFn(new Request(`http://x/c/${c.slug}/`, { headers: { 'user-agent': 'Mozilla/5.0' } }));
  assert.equal(p.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(await p.text(), /<meta name="robots" content="noindex">/);
  await leadFn(new Request('http://x/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: c.slug, name: 'Del Me', phone: '816-555-0123', tcpa_consent: true }) }));
  const r = await cl.deleteClient(c.slug);
  assert.ok(r.records >= 3); // client, lead, numbers, spam counter
  assert.equal(await cl.getClient(c.slug), null);
  assert.equal((await cl.leadsFor(c.slug)).length, 0);
  assert.equal((await cl.statsFor(c.slug)).leads, 0);
  assert.equal((await pageFn(new Request(`http://x/c/${c.slug}/`))).status, 404);
  await assert.rejects(cl.deleteClient(c.slug), /not found/);
});

test('how to reach each lead, fixed company names, and quote requests sent to a customer', async () => {
  const { reachFor, reachHtml, reachText } = await import('../netlify/lib/reach.mjs');
  const L = await import('../netlify/lib/leads.mjs');
  const { buildQuoteLead, buildLeadAlert } = await import('../netlify/lib/emails.mjs');
  assert.equal(L.companyName('COBALT CONSTRUCTION COMPANY LL'), 'Cobalt Construction Company LLC');
  assert.equal(L.companyName('KL ELECTRICAL, LLC'), 'KL Electrical, LLC');
  assert.equal(L.companyName('CLAYTON PROPERTIES GROUP INC'), 'Clayton Properties Group Inc');

  // Raymore: builder company. Owner-builders (private people) are never named.
  const [ray, owner] = L.raymoreLeads([
    { attributes: { Project_ID: '1', Description: 'NEW COMMERCIAL', Property: '351 N SUNSET LN', Contractor_Name: 'COBALT CONSTRUCTION COMPANY LL' } },
    { attributes: { Project_ID: '2', Description: 'NEW RESIDENTIAL', Property: '9 ELM ST', Contractor_Name: 'JOHN SMITH' } }]);
  assert.equal(ray.company.name, 'Cobalt Construction Company LLC');
  assert.match(ray.title, /Company LLC$/);
  let r = reachFor(ray);
  assert.match(r.buttons[0].url, /google\.com\/search\?q=.*Cobalt/);
  assert.equal(owner.company, undefined);
  assert.ok(!JSON.stringify(owner).includes('Smith'));
  r = reachFor(owner);
  assert.match(r.parts.map((p) => p[0]).join(''), /aren't public\. Mail a postcard/);

  // Olathe plans: the city planner's work email.
  const [plan] = L.olathePlanLeads([{ attributes: { CASE_NUM: 'FP26-0026', E_CASE_NAME: '175 Commerce Centre East', E_PLANTYPE: 'Final Plat', E_STATUS: 'In Review', E_APP_DATE: Date.now() - 864e5, E_PLANNER: 'Nathan Jurey', E_JOB_TITLE: 'Planner II', E_EMAIL: 'nwjurey@olatheks.org' } }]);
  assert.equal(plan.planner.email, 'nwjurey@olatheks.org');
  r = reachFor(plan);
  assert.equal(r.buttons[0].url, 'mailto:nwjurey@olatheks.org?subject=Developer%20for%20case%20FP26-0026');
  assert.match(reachText(plan), /Nathan Jurey/);
  const [noMail] = L.olathePlanLeads([{ attributes: { CASE_NUM: 'X1', E_CASE_NAME: 'Big Project Name', E_PLANTYPE: 'Rezoning', E_APP_DATE: Date.now(), E_PLANNER: 'Someone', E_EMAIL: 'someone@gmail.com' } }]);
  assert.equal(noMail.planner.email, '', 'only city addresses are shown');

  // Storms, teardowns, and a city case page that is not a web link.
  assert.match(reachText({ source: 'Weather Service storm reports', address: 'Olathe, KS', type: 'Hail' }), /Drive the area/);
  assert.match(reachText({ source: 'KCMO permits', address: '1 Main St, Kansas City, MO', type: 'House being torn down' }), /stop by when the crew is there/);
  const bad = reachFor({ source: 'Overland Park development plans', title: 'New project: Test', address: 'X, Overland Park, KS', caseUrl: 'javascript:alert(1)' });
  assert.ok(bad.buttons.every((b) => b.url.startsWith('https://')));
  assert.ok(!reachHtml({ source: 'x', address: '<b>1 Main</b>', type: 't' }).includes('<b>1 Main'));

  // Lead alerts include it.
  const alert = buildLeadAlert({ customer: { profile: { business_name: 'Acme' } }, leads: [ray], site: 'https://s', unsub: 'https://s/u' });
  assert.match(alert.html, /How to reach them/);
  assert.match(alert.text, /Find their phone and website/);

  // A quote request passed to a customer, with the person's contact details.
  const q = buildQuoteLead({ customer: { profile: { business_name: 'Acme Concrete' } }, quote: { fields: { name: 'Pat Example', phone: '(913) 555-0142', email: 'pat@example.com', trade: 'concrete', details: 'New driveway', address: 'Olathe' } }, tradeLabel: 'Concrete, asphalt or paving' });
  assert.match(q.subject, /New customer for Acme Concrete/);
  assert.match(q.html, /href="tel:9135550142"/);
  assert.match(q.text, /Email: pat@example.com/);
});

test('one Add customer form: lead page made with the customer, linked, paused and deleted with them', async () => {
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const profile = { business_name: 'Merge Test Roofing LLC', city: 'Olathe', state: 'KS', industry: 'construction', services: 'roof repair, gutters' };
  const r = await call('customer', { method: 'POST', cookie, body: { email: 'merge@example.com', isNew: true, profile, leadPage: { on: true, niche: 'roofing', city: '', email: '', webhook: '', badges: 'Licensed and insured', hidden: true } } });
  assert.equal(r.status, 200);
  const { customer: c } = await r.json();
  assert.equal(c.clientSlug, 'merge-test-roofing');
  const d = await (await call('customer?email=merge%40example.com', { cookie })).json();
  assert.equal(d.leadPage.client.city, 'Olathe');
  assert.equal(d.leadPage.client.email, 'merge@example.com');
  assert.equal(d.leadPage.client.hidden, true);
  assert.equal(d.leadPage.client.customerEmail, 'merge@example.com');
  assert.deepEqual(d.leadPage.client.services, ['Roof repair', 'Gutters']);
  assert.match(d.leadPage.dashboard, /\/c\/merge-test-roofing\/dashboard\?key=/);
  // Adding the same email again is refused.
  assert.equal((await call('customer', { method: 'POST', cookie, body: { email: 'merge@example.com', isNew: true, profile } })).status, 400);
  const list = await (await call('customers', { cookie })).json();
  assert.equal(list.rows.find((x) => x.email === 'merge@example.com').leadPage.hidden, true);
  assert.ok(!list.unlinked.some((u) => u.slug === 'merge-test-roofing'));
  // Unticking pauses the page; ticking again brings back the same page.
  await call('customer', { method: 'POST', cookie, body: { email: 'merge@example.com', profile, leadPage: { on: false } } });
  assert.equal((await (await call('customer?email=merge%40example.com', { cookie })).json()).leadPage.client.active, false);
  await call('customer', { method: 'POST', cookie, body: { email: 'merge@example.com', profile, leadPage: { on: true, niche: 'roofing', hidden: true } } });
  const again = (await (await call('customer?email=merge%40example.com', { cookie })).json()).leadPage.client;
  assert.equal(again.slug, 'merge-test-roofing'); assert.equal(again.active, true);
  // A lead page with no niche or industry is refused with a clear message.
  const bad = await call('customer', { method: 'POST', cookie, body: { email: 'noniche@example.com', isNew: true, profile: { business_name: 'No Niche Co' }, leadPage: { on: true } } });
  assert.equal(bad.status, 400); assert.match((await bad.json()).error, /niche|city/i);
  // Deleting the customer deletes the page.
  await call('customer?email=merge%40example.com', { method: 'DELETE', cookie });
  assert.equal(await db().get('client:merge-test-roofing'), null);
});

test('contact enrichment: listing, then the company website; two sources agree; nothing made up', async () => {
  const en = await import('../netlify/lib/enrich.mjs');
  const { reachFor } = await import('../netlify/lib/reach.mjs');
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
  assert.equal(en.sameBusiness('Clayton Properties Group Inc', 'Clayton Homes of Raymore'), true);
  assert.equal(en.sameBusiness('Cobalt Construction Company LLC', "Joe's Pizza"), false);
  assert.equal(en.normPhone('(816) 555-0100'), null, 'fictional 555 numbers are never accepted');
  const hits = [];
  const fetchFn = async (u, o = {}) => {
    u = String(u); hits.push(u);
    if (u.includes('places:searchText')) {
      assert.equal(o.headers['x-goog-api-key'], 'test-key');
      assert.match(o.headers['x-goog-fieldmask'], /nationalPhoneNumber/);
      const q = JSON.parse(o.body).textQuery;
      return new Response(JSON.stringify({ places: q.startsWith('Clayton') ? [{ id: 'place-1', displayName: { text: 'Clayton Properties Group' }, nationalPhoneNumber: '(816) 204-3300', websiteUri: 'https://clayton.test/' }]
        : q.startsWith('Blocked') ? [{ id: 'place-2', displayName: { text: 'Blocked Builders' }, websiteUri: 'https://blocked.test/' }] : [{ id: 'x', displayName: { text: 'Somebody Else' }, nationalPhoneNumber: '(816) 204-9999' }] }));
    }
    if (u === 'https://clayton.test/robots.txt') return new Response('User-agent: *\nDisallow: /private');
    if (u === 'https://clayton.test/') return new Response('<a href="tel:+18162043300">Call</a> <a href="/contact-us">Contact</a> <a href="/private/team">Team</a>');
    if (u === 'https://clayton.test/contact-us') return new Response('<p>Fax: 816-204-1111</p><p>Jane Smith, Estimator: <a href="mailto:jane.smith@clayton.test">jane.smith@clayton.test</a></p><p>info@clayton.test</p>');
    if (u === 'https://blocked.test/robots.txt') return new Response('User-agent: *\nDisallow: /');
    return new Response('not found', { status: 404 });
  };
  const stats = {};
  const rec = await en.enrichCompany({ name: 'Clayton Properties Group Inc', area: 'Raymore, MO' }, { stats, fetchFn });
  assert.equal(rec.phone, '(816) 204-3300');
  assert.equal(rec.verified, 'Verified by 2 sources');
  assert.equal(rec.email, 'jane.smith@clayton.test');
  assert.equal(rec.person, 'Jane Smith'); assert.equal(rec.title, 'Estimator');
  assert.equal(rec.placeId, 'place-1'); assert.equal(rec.website, 'https://clayton.test/');
  assert.ok(!hits.includes('https://clayton.test/private/team'), 'robots.txt is obeyed');
  assert.equal(stats.google.ok, 1); assert.equal(stats.website.ok, 1);
  // A wrong business on Google and no website: nothing saved, waits for research.
  const miss = await en.enrichCompany({ name: 'Cobalt Construction Company LLC', area: 'Raymore, MO' }, { stats, fetchFn });
  assert.equal(miss.status, 'missing'); assert.equal(miss.phone, undefined); assert.equal(stats.google.miss, 1);
  // A site that blocks robots is not read.
  const bl = await en.enrichCompany({ name: 'Blocked Builders LLC', area: 'Olathe, KS' }, { stats, fetchFn });
  assert.equal(bl.siteBlocked, true); assert.equal(bl.status, 'missing');
  // Google errors are recorded with Google's own message.
  const err = await en.enrichCompany({ name: 'Err Homes', area: 'KC' }, { stats: {}, fetchFn: async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 }) });
  assert.equal(err.status, 'missing');
  const st2 = {}; await en.enrichCompany({ name: 'Err Two Homes', area: 'KC' }, { stats: st2, fetchFn: async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 }) });
  assert.match(st2.google.lastError, /400: API key not valid/);
  // Attach to leads: same company on two projects shares the contact.
  const items = [
    { id: 'a', type: 'New home being built', title: 'New home being built: Clayton Properties Group Inc', company: { name: 'Clayton Properties Group Inc', role: 'builder', area: 'Raymore, MO' }, address: '1 Main St, Raymore, MO' },
    { id: 'b', type: 'New home being built', title: 'New home being built: Clayton Properties Group Inc', address: '2 Main St, Raymore, MO' },
    { id: 'c', type: 'New home being built', title: 'New home being built: Cobalt Construction Company LLC', address: '3 Main St, Raymore, MO' },
    { id: 'd', type: 'New home being built', title: 'New home being built', address: '4 Oak St, Raymore, MO' },
  ];
  const out = en.attachContacts(items, await en.loadContacts());
  assert.equal(out[0].contact.phone, '(816) 204-3300'); assert.equal(out[1].contact.phone, '(816) 204-3300');
  assert.deepEqual(out.filter(en.leadPublishable).map((l) => l.id), ['a', 'b'], 'no contact, no published lead');
  assert.deepEqual(out.filter(en.researchable).map((l) => l.id), ['c'], 'named company with no contact goes to research; address-only does not');
  const r = reachFor(out[0]);
  assert.equal(r.buttons[0].url, 'tel:+18162043300'); assert.match(r.buttons[1].url, /^mailto:jane\.smith@clayton\.test/);
  // Google-only phones are not kept past the allowed time.
  assert.equal(en.usable({ phone: '(816) 204-9999', phoneSrc: 'google', googleAt: new Date(Date.now() - 48 * 3600e3).toISOString() }), null);
  assert.equal(en.usable({ phone: '(816) 204-9999', phoneSrc: 'website', verifiedAt: '2020-01-01' }).phone, '(816) 204-9999');
  // Strict rules
  assert.equal(en.leadPublishable({ type: 'New home being built', contact: { email: 'a@b.test' } }), false, 'builders need a phone');
  assert.equal(en.leadPublishable({ type: 'Commercial construction', contact: { email: 'bids@b.test' } }), true, 'commercial: phone or email');
  assert.equal(en.contractPublishable({ contact: { name: 'Pat Buyer', phone: '816-513-1000', email: 'pat@kcmo.gov' } }), true);
  assert.equal(en.contractPublishable({ contact: { name: 'Pat Buyer', email: 'pat@kcmo.gov' } }), false, 'government needs name, phone and email');
  delete process.env.GOOGLE_PLACES_API_KEY;
});

test('contact enrichment admin: totals, research queue, hand-entered contacts, provider switches, background job', async () => {
  const en = await import('../netlify/lib/enrich.mjs');
  const { runEnrichment, pick } = await import('../netlify/lib/enrichjob.mjs');
  const bg = (await import('../netlify/functions/enrich-background.mjs')).default;
  const login = await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }));
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = (p, o = {}) => admin(new Request(`https://x.test/api/admin/${p}`, { method: o.method || 'GET', headers: { cookie, 'x-rkc': '1', 'content-type': 'application/json' }, body: o.body ? JSON.stringify(o.body) : undefined }));
  const prev = await db().get('leads:public');
  await db().set('leads:public', { fetchedAt: new Date().toISOString(), sources: {}, items: [
    { id: 'q1', type: 'Commercial construction', title: 'Commercial construction: Quill Building Co', address: '9 Elm St, Kansas City, MO', trades: ['concrete'], date: new Date().toISOString() },
    { id: 'q2', type: 'New subdivision', title: 'New subdivision: Elm Ridge', address: 'Olathe, KS', source: 'Olathe development plans', trades: ['concrete'], date: new Date().toISOString() },
    { id: 'q3', type: 'Pool going in', title: 'Pool going in', address: '7 Oak, Overland Park, KS', trades: ['concrete'], date: new Date().toISOString() },
  ] });
  let d = await (await call('enrichment')).json();
  assert.ok(d.queue.some((x) => x.id === 'q1') && d.queue.some((x) => x.id === 'q2') && !d.queue.some((x) => x.id === 'q3'));
  assert.ok(d.providers.find((p) => p.id === 'google').configured === false);
  assert.match((await (await call('enrichment/test', { method: 'POST', body: { id: 'google' } })).json()).message, /GOOGLE_PLACES_API_KEY/);
  // Bad phone refused; good one saved for the company and used on its leads.
  assert.equal((await call('enrichment/contact', { method: 'POST', body: { key: 'quill-building', company: 'Quill Building Co', phone: '12' } })).status, 400);
  assert.equal((await call('enrichment/contact', { method: 'POST', body: { key: 'quill-building', company: 'Quill Building Co', phone: '816-204-7700', name: 'Sam Lee', title: 'Estimator' } })).status, 200);
  assert.equal((await call('enrichment/contact', { method: 'POST', body: { id: 'q2', company: 'Elm Ridge Partners', email: 'dev@elmridge.test' } })).status, 200);
  d = await (await call('enrichment')).json();
  assert.ok(!d.queue.some((x) => x.id === 'q1' || x.id === 'q2'));
  assert.equal(d.totals.publishable, 2); assert.equal(d.totals.withPhone, 1); assert.equal(d.totals.withEmail, 1);
  const pub = await en.publishableLeads((await db().get('leads:public')).items);
  assert.equal(pub.find((l) => l.id === 'q1').contact.verified, 'Checked by Revantage KC');
  // Switch a provider off and back on.
  await call('enrichment/enable', { method: 'POST', body: { id: 'website', on: false } });
  assert.equal((await en.getCfg()).off.website, true);
  await call('enrichment/enable', { method: 'POST', body: { id: 'website', on: true } });
  // Job picking: never-tried first; admin-checked companies are left alone.
  const recs = new Map([['quill-building', { key: 'quill-building', adminAt: 'x', status: 'found', phone: '(816) 204-7700' }]]);
  assert.deepEqual(pick('daily', [{ name: 'Quill Building Co', leads: 3 }, { name: 'New Homes LLC', leads: 1 }], recs).map((c) => c.name), ['New Homes LLC']);
  const job = await runEnrichment('all', { fetchFn: async () => new Response('', { status: 404 }) });
  assert.equal(job.running, false); assert.ok(job.done >= 0);
  // The background job: only the admin (with the header) or the daily schedule may start it.
  assert.equal((await bg(new Request('https://x.test/.netlify/functions/enrich-background?task=retry', { method: 'POST' }))).status, 401);
  assert.equal((await bg(new Request('https://x.test/.netlify/functions/enrich-background?task=retry', { method: 'POST', headers: { cookie, 'x-rkc': '1' } }))).status, 202);
  const { jobToken } = await import('../netlify/functions/enrich-background.mjs');
  assert.equal((await bg(new Request('https://x.test/.netlify/functions/enrich-background?task=daily', { method: 'POST', headers: { 'x-rkc-job': jobToken() } }))).status, 202);
  assert.equal((await db().get('enrich:job')).task, 'daily');
  await db().set('leads:public', prev || { items: [], sources: {} });
});

test('client lead webhook: phone number first, in both forms', async () => {
  const cl = await import('../netlify/lib/clients.mjs');
  const c = await cl.saveClient({ name: 'Hook Phone Plumbing', city: 'Olathe', state: 'KS', niche: 'Plumbing', webhook: 'https://hooks.example.com/x', isNew: true });
  let sent;
  const fetchFn = async (u, o) => { sent = JSON.parse(o.body); return new Response('ok', { status: 200 }); };
  const lead = await cl.captureLead(c, { name: 'Ann', phone: '913.555.0142', message: 'Leak' }, { fetchFn, test: true });
  assert.equal(lead.fields.phone, '(913) 555-0142');
  assert.equal(sent.phone, '(913) 555-0142');
  assert.equal(sent.phone_e164, '+19135550142');
  assert.equal(Object.keys(sent).filter((k) => !['event', 'lead_id', 'client_id', 'client_name', 'source', 'timestamp', 'page', 'test'].includes(k))[0], 'phone');
  await cl.deleteClient(c.slug);
});

test('dashboard: locked until they pay; quote requests with status; contracts carry the buyer contact', async () => {
  const req = (p, { method = 'GET', body, cookie } = {}) => my(new Request('https://x.test/api/my' + p, { method, headers: { 'content-type': 'application/json', 'x-rkc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }));
  const signIn = async (email) => { const t = crypto.randomBytes(24).toString('base64url'); await db().set(`mylogin:${t}`, { email, exp: Date.now() + 60e3 }); return (await req(`/verify?t=${t}`)).headers.get('set-cookie').split(';')[0]; };
  process.env.STRIPE_LINK_STARTER = 'https://buy.stripe.com/test_abc';
  await db().set('cust:free@example.com', { email: 'free@example.com', plan: null, status: 'lead', profile: { business_name: 'Free Co', industry: 'roofing' }, history: [] });
  const locked = await (await req('', { cookie: await signIn('free@example.com') })).json();
  assert.equal(locked.locked, true);
  assert.equal(locked.leads, undefined, 'no data before they pay');
  assert.equal(locked.links.starter, 'https://buy.stripe.com/test_abc?prefilled_email=free%40example.com');
  delete process.env.STRIPE_LINK_STARTER;

  const cl = await import('../netlify/lib/clients.mjs');
  const c = await cl.saveClient({ name: 'Dash Roofing', city: 'Olathe', state: 'KS', niche: 'Roofing', isNew: true });
  await db().set('cust:dash@example.com', { email: 'dash@example.com', plan: 'professional', status: 'active', clientSlug: c.slug, profile: { business_name: 'Dash Roofing', industry: 'roofing' }, history: [] });
  const lead = await cl.captureLead(c, { name: 'Jordan', phone: '913-555-0142', service: 'Roof', tcpa_consent: true });
  const cookie = await signIn('dash@example.com');
  const d = await (await req('', { cookie })).json();
  assert.equal(d.locked, undefined);
  assert.equal(d.page.requests[0].phone, '(913) 555-0142');
  assert.equal(d.page.requests[0].status, 'new');
  assert.equal(d.page.series.length, 14);
  assert.equal((await req('/quote-status', { method: 'POST', cookie, body: { id: 'nope-123456', status: 'called' } })).status, 404);
  await req('/quote-status', { method: 'POST', cookie, body: { id: lead.id, status: 'won', amount: '$4,800' } });
  const d2 = await (await req('', { cookie })).json();
  assert.equal(d2.page.requests[0].status, 'won');
  assert.equal(d2.wins[0].amount, '$4,800');
  // Another customer can't change this customer's requests.
  await db().set('cust:other@example.com', { email: 'other@example.com', plan: 'starter', status: 'active', profile: {}, history: [] });
  assert.equal((await req('/quote-status', { method: 'POST', cookie: await signIn('other@example.com'), body: { id: lead.id, status: 'lost' } })).status, 404);
  await cl.deleteClient(c.slug);

  const { samContact, manualOpp } = await import('../netlify/lib/opps.mjs');
  assert.deepEqual(samContact([{ type: 'secondary', fullName: 'B', email: 'b@x.gov' }, { type: 'primary', fullName: 'Pat Buyer', title: 'Contracting Officer', email: 'Pat.Buyer@Army.mil', phone: '913-555-0150' }]),
    { name: 'Pat Buyer', title: 'Contracting Officer', email: 'pat.buyer@army.mil', phone: '913-555-0150' });
  assert.equal(samContact([]), null);
  assert.equal(manualOpp({ title: 't', contactPhone: '(816) 555-0101' }, 'x').contact.phone, '(816) 555-0101');
  const { parseBidText } = await import('../netlify/lib/parsebid.mjs');
  const pb = parseBidText('Subject: Bid notice\nFrom: alerts@questcdn.com\nCity of Olathe sidewalk repairs\nQuestions should be directed to Jane Smith, jsmith@olatheks.org, phone 913-555-0188.\nBids due December 30, 2026 2:00 PM');
  assert.equal(pb.contactEmail, 'jsmith@olatheks.org'); assert.equal(pb.contactPhone, '913-555-0188'); assert.equal(pb.contactName, 'Jane Smith');
  const { buildReport } = await import('../netlify/lib/report.mjs');
  const rep = buildReport({ email: 'a@b.c', plan: 'starter', profile: {} }, [{ score: 80, parts: [], barriers: [], opp: { id: 'sam-1', title: 'Roof', agency: 'Army', deadline: '2026-12-30T00:00:00Z', contact: { name: 'Pat Buyer', phone: '913-555-0150', email: 'pat@army.mil' } } }], { siteUrl: 'https://x' });
  assert.match(rep.html, /href="tel:\+19135550150"/); assert.match(rep.text, /Contact: Pat Buyer, 913-555-0150, pat@army.mil/);
});

test('lead page visits: you (signed in to Admin) and the customer are not counted', async () => {
  const cl = await import('../netlify/lib/clients.mjs');
  const page = (await import('../netlify/functions/client-page.mjs')).default;
  const c = await cl.saveClient({ name: 'Count Roofing', city: 'Olathe', niche: 'Roofing', isNew: true });
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const admin = ok.headers.get('set-cookie').split(';')[0];
  const ua = { 'user-agent': 'Mozilla/5.0' };
  await page(new Request(`https://x.test/c/${c.slug}/`, { headers: ua }));
  await page(new Request(`https://x.test/c/${c.slug}/`, { headers: { ...ua, cookie: admin } }));
  await page(new Request(`https://x.test/c/${c.slug}/`, { headers: { ...ua, cookie: 'rkc_my=abc' } }));
  assert.equal((await cl.statsFor(c.slug)).views, 1);
  await cl.deleteClient(c.slug);
});

test('admin can view any customer dashboard read-only; nobody else can', async () => {
  const req = (p, { method = 'GET', body, cookie } = {}) => my(new Request('https://x.test/api/my' + p, { method, headers: { 'content-type': 'application/json', 'x-rkc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }));
  await db().set('cust:view@example.com', { email: 'view@example.com', plan: 'starter', status: 'active', profile: { business_name: 'View Co' }, history: [] });
  assert.equal((await req('?as=view%40example.com')).status, 401, 'not signed in to Admin');
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const d = await (await req('?as=view%40example.com', { cookie })).json();
  assert.equal(d.business, 'View Co');
  assert.equal((await req('/win?as=view%40example.com', { method: 'POST', cookie, body: { title: 'x' } })).status, 403, 'read-only');
  assert.equal((await req('?as=nobody%40example.com', { cookie })).status, 404);
});

test('homeowner quote requests go to up to 3 paying customers in that trade, nearby first, and show on their dashboard', async () => {
  const { pickCustomers, routeQuote } = await import('../netlify/lib/quotes.mjs');
  const cust = (email, industry, city, plan = 'starter', status = 'active') => ({ email, plan, status, profile: { business_name: email.split('@')[0], industry, city, state: 'KS' } });
  const list = [cust('far@x.com', 'roofing', 'Lawrence'), cust('near@x.com', 'roofing', 'Olathe'), cust('free@x.com', 'roofing', 'Olathe', null, 'lead'), cust('plumb@x.com', 'hvac', 'Olathe'), cust('b@x.com', 'roofing', 'Topeka'), cust('c@x.com', 'roofing', 'Salina')];
  const q = { id: 'q-1', fields: { trade: 'roofing', address: 'Olathe, KS', name: 'Pat', phone: '913-555-0142', email: 'pat@example.com', details: 'Leak', consent: '1' } };
  const picked = pickCustomers(list, q);
  assert.equal(picked.length, 3);
  assert.equal(picked[0].email, 'near@x.com', 'nearby first');
  assert.ok(!picked.some((c) => c.email === 'free@x.com' || c.email === 'plumb@x.com'), 'only paying customers in that trade');
  // Fair share: someone who already got many this month goes last.
  assert.ok(!pickCustomers(list, { fields: { trade: 'roofing', address: 'Shawnee, KS' } }, new Map([['b@x.com', 9]])).slice(0, 1).some((c) => c.email === 'b@x.com'));

  for (const c of list) await db().set(`cust:${c.email}`, { ...c, history: [] });
  const mails = [];
  const sent = await routeQuote({ ...q, id: 'q-route-1' }, { tradeLabel: 'Roofing', canSend: () => true, send: async (m) => { mails.push(m); } });
  assert.equal(sent.length, 3);
  assert.equal(mails[0].replyTo, 'pat@example.com');
  assert.match(mails[0].text, /^Someone wants a quote\nCALL: 913-555-0142\nEMAIL: pat@example\.com/);
  const t = crypto.randomBytes(24).toString('base64url');
  await db().set(`mylogin:${t}`, { email: 'near@x.com', exp: Date.now() + 60e3 });
  const cookie = (await my(new Request(`https://x.test/api/my/verify?t=${t}`))).headers.get('set-cookie').split(';')[0];
  const d = await (await my(new Request('https://x.test/api/my', { headers: { cookie } }))).json();
  assert.equal(d.requests[0].phone, '913-555-0142'); assert.equal(d.requests[0].source, 'Revantage KC');
  const r = await my(new Request('https://x.test/api/my/quote-status', { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-rkc': '1' }, body: JSON.stringify({ id: 'q-route-1', status: 'called' }) }));
  assert.equal(r.status, 200);
  assert.equal((await db().get('quotelead:near@x.com:q-route-1')).status, 'called');
  for (const c of list) await db().del(`cust:${c.email}`);
});

test('quote intake: phone required, duplicates stopped, consent recorded, photos private; partner API keys', async () => {
  const intake = await import('../netlify/lib/intake.mjs');
  const partner = (await import('../netlify/functions/partner.mjs')).default;
  const photo = (await import('../netlify/functions/photo.mjs')).default;
  const base = { 'form-name': 'quote-request', name: 'Robin Field', phone: '(913) 204-8800', email: 'robin@example.com', city: 'Lenexa', zip: '66215', trade: 'fence', details: 'Replace 60 ft of wood fence', budget: '1to5k', start_date: '2027-03-01', contact_method: 'text', consent: '1' };
  const bad = await submit(form({ ...base, phone: '12345' }));
  assert.equal(bad.status, 422); assert.match(await bad.text(), /10-digit phone/);
  const fd = new FormData(); for (const [k, v] of Object.entries(base)) fd.append(k, v);
  fd.append('photos', new File([new Uint8Array([255, 216, 255, 0, 1, 2])], 'fence.jpg', { type: 'image/jpeg' }));
  const r = await submit(new Request('https://x.test/api/submit', { method: 'POST', body: fd, headers: { 'x-nf-client-connection-ip': '203.0.113.9', 'user-agent': 'TestBrowser' } }));
  assert.equal(r.headers.get('location'), '/quote-thanks.html');
  const sub = (await (await import('../netlify/lib/core.mjs')).getAll('sub:')).find((s) => s.fields?.name === 'Robin Field');
  assert.equal(sub.fields.phone, '(913) 204-8800'); assert.equal(sub.fields.address, 'Lenexa 66215');
  assert.equal(sub.consent.ip, '203.0.113.9'); assert.match(sub.consent.text, /up to 3 local contractors/);
  assert.equal(sub.photos.length, 1);
  // photo link only works when signed
  const url = new URL(intake.photoUrl('https://x.test', sub.photos[0]));
  assert.equal((await photo(new Request(url))).status, 200);
  assert.equal((await photo(new Request(`https://x.test/api/photo?k=${sub.photos[0]}&s=wrong`))).status, 404);
  // same phone, same work, same week: not sent again
  const again = await submit(form(base));
  assert.equal(again.headers.get('location'), '/quote-thanks.html?again=1');
  // bots that submit instantly are dropped quietly
  const fast = await submit(form({ ...base, phone: '913-204-8801', ts: String(Date.now()) }));
  assert.equal(fast.headers.get('location'), '/quote-thanks.html');
  // partner API
  const { key } = await intake.createPartner('Test Lead Co');
  const send = (body, k = key) => partner(new Request('https://x.test/api/partner/leads', { method: 'POST', headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const lead = { lead_id: 'tl-1', name: 'Casey Home', phone: '816-204-3311', city: 'Independence', zip: '64055', category: 'Roofing', description: 'Hail damage, need a roof inspection', consent: { given: true, text: 'I agree to be contacted by up to 3 roofers about my project.', at: '2026-12-10T15:00:00Z', ip: '198.51.100.4' } };
  assert.equal((await send(lead, 'rkcp_wrongwrongwrongwrongwrong')).status, 401);
  assert.equal((await send({ ...lead, consent: { given: false } })).status, 422);
  const ok = await send(lead);
  assert.equal(ok.status, 201);
  const dup = await send(lead);
  assert.equal(dup.status, 200); assert.equal((await dup.json()).duplicate, true);
  const saved = (await (await import('../netlify/lib/core.mjs')).getAll('sub:')).find((s) => s.partnerLeadId === 'tl-1');
  assert.equal(saved.fields.trade, 'roofing'); assert.equal(saved.source, 'Partner: Test Lead Co'); assert.equal(saved.consent.ip, '198.51.100.4');
});

test('private invitations to bid: builder is the buyer, sender is the contact, paying customers only', async () => {
  const { asPrivate } = await import('../netlify/lib/alertmail.mjs');
  const { contractPublishable } = await import('../netlify/lib/enrich.mjs');
  const { openJobs } = await import('../netlify/lib/emails.mjs');
  const { parseBidText } = await import('../netlify/lib/parsebid.mjs');
  const f = asPrivate(parseBidText('Subject: Invitation to Bid - Lenexa Medical Office\nBids due: 01/15/2027 2:00 PM\nScope: concrete flatwork and site concrete.'), { name: 'Jordan Reyes', address: 'jreyes@examplebuilders.com' });
  assert.equal(f.level, 'Private'); assert.equal(f.contactEmail, 'jreyes@examplebuilders.com'); assert.equal(f.contactName, 'Jordan Reyes');
  assert.ok(f.agency);
  assert.equal(asPrivate({}, { name: 'BuildingConnected', address: 'noreply@buildingconnected.com' }).contactEmail, undefined, 'no-reply senders are not contacts');
  assert.equal(contractPublishable({ private: true, contact: { email: 'bids@examplebuilders.com' } }), true);
  assert.equal(contractPublishable({ private: true, contact: {} }), false);
  const now = Date.now();
  assert.deepEqual(openJobs([{ id: 'man-1', private: true, deadline: new Date(now + 864e5).toISOString() }, { id: 'man-2', deadline: new Date(now + 864e5).toISOString() }], now).map((o) => o.id), ['man-2'], 'never on public pages');
  await db().set('opp:man-mail-test', { id: 'man-mail-test', private: true, level: 'Private', title: 'ITB', agency: 'Example Builders', deadline: new Date(now + 864e5).toISOString(), contact: { email: 'bids@examplebuilders.com' } });
  assert.equal((await oppApi(new Request('https://x.test/api/opp?id=man-mail-test'))).status, 404, 'hidden from the public');
  await db().del('opp:man-mail-test');
});

test('permit leads keep the project value on record', async () => {
  const { permitLeads, opLeads } = await import('../netlify/lib/leads.mjs');
  const op = opLeads([{ attributes: { CaseNumber: 'C1', PermitType: 'Commercial Building', WorkClass: 'New', MainAddressLine1: '1 Main', MainAddressLine2: 'Overland Park, KS', Valuation: 1250000, IssueDate: Date.now() } }]);
  assert.equal(op[0].value, 1250000);
});

test('Stripe: canceled, paused or unpaid pauses the lead page and flags the customer inactive; paying again restores it', async () => {
  const cl = await import('../netlify/lib/clients.mjs');
  const page = (await import('../netlify/functions/client-page.mjs')).default;
  const capture = (await import('../netlify/functions/client-lead.mjs')).default;
  const email = 'hold@example.com';
  const c = await cl.saveClient({ name: 'Hold Roofing', city: 'Olathe', state: 'KS', niche: 'Roofing', isNew: true, customerEmail: email });
  await db().set(`cust:${email}`, { email, plan: 'professional', status: 'active', stripeCustomer: 'cus_hold', clientSlug: c.slug, profile: { business_name: 'Hold Roofing' }, history: [] });
  await db().set('stripe-sub:sub_hold', { email });
  const sub = (n, type, status) => webhook(signed({ id: `evt_hold_${n}`, type, data: { object: { id: 'sub_hold', customer: 'cus_hold', status, items: { data: [{ price: { unit_amount: 9900 } }] } } } }));
  const lead = () => capture(new Request('https://x.test/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: c.slug, name: 'Test Person', phone: '913-204-5511', message: 'Need a roof' }) }));
  const leadsSaved = async () => (await db().keys(`clientlead:${c.slug}:`)).length;

  for (const [n, type, status] of [[1, 'customer.subscription.deleted', 'canceled'], [3, 'customer.subscription.paused', 'paused'], [5, 'customer.subscription.updated', 'unpaid']]) {
    await sub(n, type, status);
    const cust = await db().get(`cust:${email}`);
    assert.equal(cust.inactive, true, type); assert.equal(cust.inactiveReason, status);
    assert.equal((await cl.getClient(c.slug)).billingHold.reason, status);
    const r = await page(new Request(`https://x.test/c/${c.slug}/`));
    assert.equal(r.status, 503); assert.match(await r.text(), /currently unavailable/);
    const before = await leadsSaved();
    assert.equal((await lead()).status, 503);
    assert.equal(await leadsSaved(), before, 'no lead saved or delivered');
    // admin edits do not lift the hold
    await cl.saveClient({ slug: c.slug, name: 'Hold Roofing', city: 'Olathe', state: 'KS', niche: 'Roofing', active: true });
    assert.ok((await cl.getClient(c.slug)).billingHold);
    // paying again restores it
    await sub(n + 1, 'customer.subscription.updated', 'active');
    assert.equal((await db().get(`cust:${email}`)).inactive, false);
    assert.equal((await cl.getClient(c.slug)).billingHold, undefined);
    assert.equal((await page(new Request(`https://x.test/c/${c.slug}/`))).status, 200);
  }
  // past_due (Stripe still retrying) leaves the page on
  await sub(9, 'customer.subscription.updated', 'past_due');
  assert.equal((await cl.getClient(c.slug)).billingHold, undefined);
  // found by Stripe customer id when the subscription link is missing
  await db().del('stripe-sub:sub_hold');
  await sub(10, 'customer.subscription.deleted', 'canceled');
  assert.equal((await db().get(`cust:${email}`)).inactive, true);
});

test('client lead forms: required TCPA box naming the business; consent wording, exact time and IP saved and sent to the CRM', async () => {
  const cl = await import('../netlify/lib/clients.mjs');
  const leadFn = (await import('../netlify/functions/client-lead.mjs')).default;
  const c = await cl.saveClient({ name: 'Consent Roofing', city: 'Olathe', state: 'KS', niche: 'Roofing', isNew: true, webhook: 'https://hooks.example.com/c' });
  const html = cl.renderClientPage(c);
  const box = html.match(/<input type="checkbox" name="tcpa_consent"[^>]*>/)[0];
  assert.match(box, /required/); assert.doesNotMatch(box, /checked/);
  assert.match(html, /calls and text messages about my request from Consent Roofing and its partner contractors/);
  const post = (body) => leadFn(new Request('https://x.test/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nf-client-connection-ip': '198.51.100.23', 'user-agent': 'TestPhone' }, body: JSON.stringify({ client_id: c.slug, name: 'Kim', phone: '913-204-7788', ...body }) }));
  const no = await post({});
  assert.equal(no.status, 422); assert.match((await no.json()).error, /check the box/);
  const before = Date.now();
  const ok = await post({ tcpa_consent: true });
  assert.equal(ok.status, 200);
  const saved = await db().get(`clientlead:${c.slug}:${(await ok.json()).lead_id}`);
  assert.equal(saved.consent.given, true); assert.equal(saved.consent.ip, '198.51.100.23'); assert.equal(saved.consent.userAgent, 'TestPhone');
  assert.equal(saved.consent.at, saved.at); assert.ok(new Date(saved.consent.at).getTime() >= before - 5);
  assert.match(saved.consent.at, /\.\d{3}Z$/, 'exact time, to the millisecond');
  assert.equal(saved.consent.text, cl.tcpaText(c));
});

test('client lead form: 3 steps with a progress bar, two project questions, then name and phone', async () => {
  const cl = await import('../netlify/lib/clients.mjs');
  const leadFn = (await import('../netlify/functions/client-lead.mjs')).default;
  const c = await cl.saveClient({ name: 'Step Gutters', city: 'Olathe', niche: 'Gutters', isNew: true, services: 'New gutters\nGutter cleaning' });
  const html = cl.renderClientPage(c);
  assert.match(html, /role="progressbar"[^>]*aria-valuemax="3"/);
  const steps = [...html.matchAll(/data-step="(\d)"/g)].map((m) => m[1]);
  assert.deepEqual(steps, ['1', '2', '3']);
  const at = (s) => html.indexOf(s);
  assert.ok(at('name="service" value="New gutters"') < at('name="timeline"') && at('name="timeline"') < at('name="name"') && at('name="name"') < at('name="phone"'), 'questions come before name and phone');
  assert.match(html, /value="Something else"/);
  for (const t of cl.TIMELINES) assert.ok(html.includes(`value="${t}"`));
  const plain = cl.renderClientPage(await cl.saveClient({ name: 'Plain Fence', city: 'Olathe', niche: 'Fencing', isNew: true }));
  assert.match(plain, /value="Repair"/, 'default choices when no services are set');
  const r = await leadFn(new Request('http://x/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: c.slug, service: 'New gutters', timeline: 'Within 2 weeks', name: 'Lee', phone: '913-204-7700', tcpa_consent: true }) }));
  assert.equal(r.status, 200);
  const saved = await db().get(`clientlead:${c.slug}:${(await r.json()).lead_id}`);
  assert.equal(saved.fields.service, 'New gutters'); assert.equal(saved.fields.timeline, 'Within 2 weeks');
});

test('missed-call text-back: Twilio rings the client, texts unanswered callers and saves them as leads', async () => {
  process.env.TWILIO_ACCOUNT_SID = 'AC123'; process.env.TWILIO_AUTH_TOKEN = 'tok';
  const cl = await import('../netlify/lib/clients.mjs');
  const tw = await import('../netlify/lib/twilio.mjs');
  const fn = (await import('../netlify/functions/twilio.mjs')).default;
  await assert.rejects(cl.saveClient({ name: 'Bad Track', city: 'Olathe', niche: 'Roofing', trackingNumber: '123', isNew: true }), /tracking number/);
  const c = await cl.saveClient({ name: 'Ring Roofing', city: 'Olathe', niche: 'Roofing', phone: '913-204-1100', email: 'owner@ringroof.example', webhook: 'https://hooks.example.com/ring', trackingNumber: '816-204-3300', isNew: true });
  await assert.rejects(cl.saveClient({ name: 'Other Roofing', city: 'Olathe', niche: 'Roofing', trackingNumber: '(816) 204-3300', isNew: true }), /already used by Ring Roofing/);
  const call = (path, p, sign = true) => { const u = `https://revantagekc.netlify.app${path}`; return fn(new Request(u, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sign ? tw.signatureFor(u, p) : 'nope' }, body: new URLSearchParams(p) })); };
  const base = { CallSid: 'CA1', From: '+19132047788', To: '+18162043300', FromCity: 'OLATHE', FromState: 'KS' };
  assert.equal((await call('/api/twilio/voice', base, false)).status, 403, 'unsigned requests are refused');
  const first = await (await call('/api/twilio/voice', base)).text();
  assert.match(first, /<Dial timeout="20" action="https:\/\/revantagekc.netlify.app\/api\/twilio\/voice\?step=done" method="POST"><Number>\+19132041100<\/Number><\/Dial>/);
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => { sent.push({ u: String(u), body: o.body instanceof URLSearchParams ? Object.fromEntries(o.body) : JSON.parse(o.body) }); return String(u).includes('twilio') ? Response.json({ sid: 'SM1' }, { status: 201 }) : new Response('', { status: 200 }); };
  try {
    assert.equal(await (await call('/api/twilio/voice?step=done', { ...base, DialCallStatus: 'completed' })).text(), '<?xml version="1.0" encoding="UTF-8"?><Response></Response>', 'answered calls: no text');
    assert.equal(sent.length, 0);
    const out = await (await call('/api/twilio/voice?step=done', { ...base, DialCallStatus: 'no-answer' })).text();
    assert.match(out, /We just sent you a text/);
    const sms = sent.find((s) => s.u.includes('api.twilio.com'));
    assert.match(sms.u, /Accounts\/AC123\/Messages.json/);
    assert.deepEqual(sms.body, { From: '+18162043300', To: '+19132047788', Body: 'Hey, sorry we missed your call! How can we help with your project?' });
    const crm = sent.find((s) => s.u === 'https://hooks.example.com/ring');
    assert.equal(crm.body.event, 'missed_call'); assert.equal(crm.body.phone, '(913) 204-7788'); assert.equal(crm.body.missed_call.text_sent, true);
    // Calling again the same day adds to the same lead, with no second text.
    await call('/api/twilio/voice?step=done', { ...base, CallSid: 'CA2', DialCallStatus: 'busy' });
    assert.equal(sent.filter((s) => s.u.includes('api.twilio.com')).length, 1);
    const leads = (await cl.leadsFor(c.slug)).filter((l) => l.event === 'missed_call');
    assert.equal(leads.length, 1); assert.equal(leads[0].missed.calls, 2); assert.equal(leads[0].fields.service, 'Missed call, texted back');
    assert.equal((await cl.statsFor(c.slug)).missed, 1);
    // Their text reply is saved on the lead.
    await call('/api/twilio/sms', { From: '+19132047788', To: '+18162043300', Body: 'Need a roof inspection after hail' });
    assert.equal((await cl.leadsFor(c.slug))[0].fields.message, 'Need a roof inspection after hail');
    // Hidden caller ID: saved, but no text.
    await call('/api/twilio/voice?step=done', { ...base, From: 'anonymous', DialCallStatus: 'no-answer' });
    assert.equal(sent.filter((s) => s.u.includes('api.twilio.com')).length, 1);
    // Billing hold: the call still rings through, but no text and no lead.
    await db().set(`client:${c.slug}`, { ...(await cl.getClient(c.slug)), billingHold: { reason: 'canceled' } });
    assert.doesNotMatch(await (await call('/api/twilio/voice', { ...base, From: '+19135550000' })).text(), /action=/);
  } finally { globalThis.fetch = realFetch; delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; }
});

test('admin summary: MRR, leads in the last 7 and 30 days, and Low Lead Alert for paying customers', async () => {
  const mt = await import('../netlify/lib/metrics.mjs');
  const now = Date.now(), ago = (d) => new Date(now - d * 86400e3).toISOString();
  const s = db();
  for (const k of [...await s.keys('cust:'), ...await s.keys('clientlead:'), ...await s.keys('quotelead:'), ...await s.keys('sub:')]) await s.del(k);
  await s.set('cust:a@x.com', { email: 'a@x.com', plan: 'professional', status: 'active', paidSince: ago(60), profile: { business_name: 'Quiet Co' }, history: [{ at: ago(20), text: 'Lead alert sent (4 leads)' }] });
  await s.set('cust:b@x.com', { email: 'b@x.com', plan: 'starter', status: 'active', monthlyCents: 2450, paidSince: ago(60), clientSlug: 'busy', profile: { business_name: 'Busy Co' } });
  await s.set('cust:c@x.com', { email: 'c@x.com', plan: 'leads', status: 'past_due', paidSince: ago(30), history: [{ at: ago(2), text: 'Lead alert sent (3 leads)' }] });
  await s.set('cust:d@x.com', { email: 'd@x.com', plan: 'professional', status: 'canceled', paidSince: ago(90) });
  await s.set('cust:e@x.com', { email: 'e@x.com', plan: 'starter', status: 'active', paidSince: ago(3) });
  await s.set('cust:f@x.com', { email: 'f@x.com', plan: 'leads', status: 'lead' });
  await s.set('clientlead:busy:1', { id: '1', at: ago(1), event: 'lead', fields: {} });
  await s.set('clientlead:busy:2', { id: '2', at: ago(10), event: 'missed_call', fields: {} });
  await s.set('clientlead:busy:3', { id: '3', at: ago(1), event: 'call', fields: {} });
  await s.set('clientlead:busy:4', { id: '4', at: ago(1), event: 'lead', test: true, fields: {} });
  await s.set('sub:q1', { id: 'q1', kind: 'quote-request', created: ago(5), status: 'new' });
  await s.set('sub:q2', { id: 'q2', kind: 'quote-request', created: ago(40), status: 'new' });
  await s.set('sub:q3', { id: 'q3', kind: 'quote-request', created: ago(1), status: 'unverified' });
  await s.set('sub:f1', { id: 'f1', kind: 'free-search', created: ago(1) });
  const r = await mt.summary(now);
  assert.equal(r.mrrCents, 9900 + 2450 + 1900 + 4900, 'active + past_due; Stripe amount wins over list price; canceled and non-paying left out');
  assert.equal(r.paying, 4); assert.equal(r.pastDue, 1);
  assert.deepEqual(r.leads7, { total: 2, quotes: 1, page: 1, missed: 0 });
  assert.deepEqual(r.leads30, { total: 3, quotes: 1, page: 1, missed: 1 });
  assert.deepEqual(r.lowLeads.map((c) => c.name), ['Quiet Co'], 'only paying 14+ days with zero leads in 14 days');
  assert.equal(r.lowLeads[0].lastLeadAt, ago(20));
  for (const k of [...await s.keys('cust:'), ...await s.keys('clientlead:busy'), ...await s.keys('sub:')]) await s.del(k);
});

test('contact rules off (the default): every lead and contract shows, with whatever contact we have', async () => {
  const en = await import('../netlify/lib/enrich.mjs');
  const bare = { id: 'z1', type: 'New home being built', title: 'New home', address: '1 Elm St, Olathe, KS' };
  const opp = { id: 'o1', title: 'Sidewalks', contact: { email: 'buyer@city.gov' } };
  assert.equal(en.leadPublishable(bare), false); assert.equal(en.contractPublishable(opp), false);
  delete process.env.CONTACT_RULES;
  try {
    assert.equal(en.leadPublishable(bare), true); assert.equal(en.contractPublishable(opp), true);
    assert.equal(en.hasContact(bare), false, 'the research queue still knows it has no contact');
  } finally { process.env.CONTACT_RULES = 'strict'; }
});

test('self-serve sign-up: checkout goes to /portal, webhook makes the customer and lead page, code sign-in, billing portal', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  const SESSION = { id: 'cs_test_abcdefghijklmnop', object: 'checkout.session', mode: 'subscription', status: 'complete', created: Math.floor(Date.now() / 1000) - 60,
    customer: 'cus_123', subscription: 'sub_123', amount_total: 4900, metadata: { plan: 'starter' },
    customer_details: { email: 'Pat@Example.com', name: 'Pat Lee', phone: '+18162040111' },
    custom_fields: [{ key: 'businessname', text: { value: 'Lee Concrete' } }, { key: 'trade', dropdown: { value: 'concrete' } }, { key: 'city', text: { value: 'Olathe' } }] };
  globalThis.fetch = async (u, o = {}) => {
    const url = String(u); calls.push({ url, method: o.method || 'GET', body: o.body ? String(o.body) : '' });
    if (url.includes('/checkout/sessions/cs_')) return Response.json(SESSION);
    if (url.includes('/checkout/sessions')) return Response.json({ id: 'cs_new', url: 'https://checkout.stripe.com/c/pay/cs_new' });
    if (url.includes('/billing_portal/sessions')) return Response.json({ url: 'https://billing.stripe.com/p/session/abc' });
    return new Response('{}', { status: 404 });
  };
  process.env.STRIPE_SECRET_KEY = 'sk_test_x'; process.env.STRIPE_PRICE_STARTER = 'price_starter';
  try {
    // 1. Pricing button: Stripe Checkout that comes back to /portal.
    const co = (await import('../netlify/functions/checkout.mjs')).default;
    const r = await co(new Request('https://revantagekc.netlify.app/api/checkout?plan=starter&ref=0123abcd'));
    assert.equal(r.status, 303); assert.equal(r.headers.get('location'), 'https://checkout.stripe.com/c/pay/cs_new');
    const body = decodeURIComponent(calls.at(-1).body);
    assert.match(body, /success_url=https:\/\/revantagekc.netlify.app\/portal\?session_id=\{CHECKOUT_SESSION_ID\}/);
    assert.match(body, /line_items\[0\]\[price\]=price_starter/); assert.match(body, /managed_payments\[enabled\]=false/); assert.match(body, /custom_fields\[0\]\[key\]=businessname/); assert.match(body, /metadata\[ref\]=0123abcd/);
    assert.equal((await co(new Request('https://x.test/api/checkout?plan=nope'))).headers.get('location'), '/pricing.html');

    // 2. Webhook: active customer and a live lead page, no manual step. Running twice makes one page.
    const ev = (id) => ({ id, type: 'checkout.session.completed', data: { object: SESSION } });
    assert.equal((await webhook(signed(ev('evt_ss1')))).status, 200);
    const c = await db().get('cust:pat@example.com');
    assert.equal(c.status, 'active'); assert.equal(c.plan, 'starter'); assert.equal(c.profile.business_name, 'Lee Concrete'); assert.equal(c.profile.industry, 'concrete'); assert.equal(c.profile.state, 'KS');
    const cl = await (await import('../netlify/lib/clients.mjs')).getClient(c.clientSlug);
    assert.equal(cl.name, 'Lee Concrete'); assert.equal(cl.city, 'Olathe'); assert.equal(cl.niche, 'Concrete and asphalt'); assert.equal(cl.active, true); assert.equal(cl.customerEmail, 'pat@example.com');
    await webhook(signed(ev('evt_ss2')));
    assert.equal((await db().get('cust:pat@example.com')).clientSlug, c.clientSlug);
    assert.equal((await db().keys('client:lee-concrete')).length, 1, 'one page only');

    // 3. Back from Stripe: /portal?session_id signs them in once.
    const req = (p, { method = 'GET', body, cookie } = {}) => my(new Request('https://x.test/api/my' + p, { method, headers: { 'content-type': 'application/json', 'x-rkc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }));
    const back = await req(`/checkout?session_id=${SESSION.id}`);
    assert.equal(back.status, 303); assert.equal(back.headers.get('location'), '/portal?welcome=1');
    const cookie = back.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await req('', { cookie })).json()).business, 'Lee Concrete');
    const again = await req(`/checkout?session_id=${SESSION.id}`);
    assert.equal(again.headers.get('location'), '/portal?paid=1'); assert.equal(again.headers.get('set-cookie'), null, 'session link works once');

    // 4. 6-digit code sign-in: right code works once; wrong codes run out.
    const { codeHash } = await import('../netlify/functions/my.mjs');
    await db().set('mycode:pat@example.com', { h: codeHash('pat@example.com', '123456'), exp: Date.now() + 60e3, tries: 0 });
    assert.equal((await req('/code', { method: 'POST', body: { email: 'pat@example.com', code: '000000' } })).status, 400);
    const ok = await req('/code', { method: 'POST', body: { email: 'Pat@example.com', code: '123 456' } });
    assert.equal(ok.status, 200); assert.match(ok.headers.get('set-cookie'), /^rkc_my=/);
    assert.equal((await req('/code', { method: 'POST', body: { email: 'pat@example.com', code: '123456' } })).status, 400, 'code works once');
    await db().set('mycode:pat@example.com', { h: codeHash('pat@example.com', '654321'), exp: Date.now() + 60e3, tries: 5 });
    assert.equal((await req('/code', { method: 'POST', body: { email: 'pat@example.com', code: '654321' } })).status, 400, 'locked after 5 tries');

    // 5. Manage Subscription & Billing: Stripe's portal for their own Stripe customer.
    const portal = (await import('../netlify/functions/create-portal-session.mjs')).default;
    const pr = (ck) => portal(new Request('https://revantagekc.netlify.app/api/create-portal-session', { method: 'POST', headers: { 'x-rkc': '1', ...(ck ? { cookie: ck } : {}) } }));
    assert.equal((await pr()).status, 401);
    const p = await pr(cookie);
    assert.deepEqual(await p.json(), { url: 'https://billing.stripe.com/p/session/abc' });
    assert.match(decodeURIComponent(calls.at(-1).body), /customer=cus_123&return_url=https:\/\/revantagekc.netlify.app\/portal/);
  } finally {
    globalThis.fetch = realFetch; delete process.env.STRIPE_SECRET_KEY; delete process.env.STRIPE_PRICE_STARTER;
  }
});

test('street-address leads: Google Places finds a business listed at the exact address; plain homes get nothing', async () => {
  const en = await import('../netlify/lib/enrich.mjs');
  const job = await import('../netlify/lib/enrichjob.mjs');
  const { reachFor } = await import('../netlify/lib/reach.mjs');
  assert.deepEqual(en.parseAddress('16704 Garnett St, Overland Park, KS 66221'), { street: '16704 Garnett St', city: 'Overland Park', state: 'KS', zip: '66221' });
  assert.equal(en.parseAddress('Corner Plaza, Olathe, KS'), null, 'needs a house number');
  const s = db();
  for (const k of [...await s.keys('cust:'), ...await s.keys('addrbiz:'), ...await s.keys('enrich:stats:')]) await s.del(k);
  const today = new Date().toISOString().slice(0, 10);
  await s.set('cust:roof@x.com', { email: 'roof@x.com', plan: 'professional', status: 'active', profile: { industry: 'construction', city: 'Raymore', state: 'MO' } });
  const items = [
    { id: 'p1', type: 'Commercial remodel', title: 'Commercial remodel', address: '200 S Madison St, Raymore, MO 64083', trades: ['construction'], date: today },
    { id: 'p2', type: 'New home being built', title: 'New home being built', address: '1013 Camelback Trl, Raymore, MO', trades: ['construction'], date: today },
    { id: 'p3', type: 'Home addition or remodel', title: 'Home addition or remodel', address: '50 Oak St, Raymore, MO', trades: ['construction'], date: today },
    { id: 'p4', type: 'New home being built', title: 'New home being built: Clayton Properties Group Inc', address: '1 A St, Raymore, MO', trades: ['construction'], date: today },
  ];
  await s.set('leads:public', { items });
  const due = await job.addressesToCheck();
  assert.deepEqual(due.map((l) => l.id).sort(), ['p1', 'p2', 'p3'], 'only leads with no company name');

  const queries = [];
  const fetchFn = async (u, o = {}) => {
    u = String(u);
    if (u.includes('places:searchText')) {
      const q = JSON.parse(o.body).textQuery; queries.push(q);
      assert.match(o.headers['x-goog-fieldmask'], /places\.types/);
      if (q.startsWith('200 S Madison')) return Response.json({ places: [
        { id: 'pl-home', displayName: { text: '200 S Madison St' }, types: ['premise'], formattedAddress: '200 S Madison St, Raymore, MO 64083, USA' },
        { id: 'pl-biz', displayName: { text: 'Madison Street Bakery' }, types: ['bakery', 'store', 'establishment'], businessStatus: 'OPERATIONAL', nationalPhoneNumber: '(816) 322-4410', websiteUri: 'https://bakery.test/', formattedAddress: '200 S Madison St, Raymore, MO 64083, USA' }] });
      if (q.startsWith('1013 Camelback')) return Response.json({ places: [{ id: 'pl-h2', displayName: { text: '1013 Camelback Trail' }, types: ['premise', 'street_address'], formattedAddress: '1013 Camelback Trail, Raymore, MO 64083, USA' }] });
      // a business a few doors down is not this lead
      return Response.json({ places: [{ id: 'pl-nb', displayName: { text: 'Oak Street Dental' }, types: ['dentist', 'establishment'], nationalPhoneNumber: '(816) 322-9900', formattedAddress: '58 Oak St, Raymore, MO 64083, USA' }] });
    }
    return new Response('{}', { status: 404 });
  };
  const realFetch = globalThis.fetch; globalThis.fetch = fetchFn;
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
  try {
    const r = await job.runEnrichment('addresses', { fetchFn });
    assert.equal(r.done, 3); assert.equal(r.found, 1);
    assert.ok(queries.includes('200 S Madison St, Raymore, MO 64083'), 'searches the exact street address');
    const biz = await s.get(`addrbiz:${en.addrKey('200 S Madison St, Raymore, MO')}`);
    assert.equal(biz.name, 'Madison Street Bakery'); assert.equal(biz.phone, '(816) 322-4410');
    assert.equal((await s.get(`addrbiz:${en.addrKey('1013 Camelback Trl, Raymore, MO')}`)).status, 'none', 'a home has no business listing');
    assert.equal((await s.get(`addrbiz:${en.addrKey('50 Oak St, Raymore, MO')}`)).status, 'none', 'a neighbour is not used');
    const out = en.attachContacts(items, await en.loadContacts());
    assert.equal(out[0].contact.company, 'Madison Street Bakery'); assert.equal(out[0].contact.phone, '(816) 322-4410'); assert.equal(out[0].contact.listing, true);
    assert.equal(out[1].contact, undefined); assert.equal(out[2].contact, undefined);
    assert.equal(reachFor(out[0]).buttons[0].label, 'Call (816) 322-4410');
    // nothing is searched twice: homes wait 30 days, the business is shown until its listing data expires
    assert.equal((await job.addressesToCheck()).length, 0);
    // after GOOGLE_KEEP_HOURS the phone is hidden and refreshed by place ID
    const later = Date.now() + 25 * 3600e3;
    assert.equal(en.attachContacts(items, await en.loadContacts(), later)[0].contact, undefined);
    assert.deepEqual((await job.addressesToCheck('daily', later)).map((l) => l.id), ['p1']);
  } finally { globalThis.fetch = realFetch; for (const k of await s.keys('cust:')) await s.del(k); }
});

test('a failed Google search (bad key) keeps a saved number; fake planner numbers are hidden', async () => {
  const en = await import('../netlify/lib/enrich.mjs');
  const { reachFor, plannerPhone } = await import('../netlify/lib/reach.mjs');
  const s = db();
  await s.set(`contact:${en.companyKey('Keepme Homes LLC')}`, { key: en.companyKey('Keepme Homes LLC'), name: 'Keepme Homes LLC', phone: '(816) 204-7777', phoneSrc: 'google', placeId: 'pl-k', googleAt: new Date().toISOString(), status: 'found', tries: 1 });
  process.env.GOOGLE_PLACES_API_KEY = 'bad-key';
  const bad = async () => new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 });
  const r = await en.enrichCompany({ name: 'Keepme Homes LLC', area: 'Olathe, KS' }, { stats: {}, fetchFn: bad, force: true });
  assert.equal(r.phone, '(816) 204-7777', 'the saved number survives a Google error'); assert.equal(r.status, 'found'); assert.ok(r.googleFailedAt);
  // Google answers and the listing has no phone any more: then it is removed.
  const none = async () => Response.json({ places: [{ id: 'pl-k', displayName: { text: 'Keepme Homes' } }] });
  const r2 = await en.enrichCompany({ name: 'Keepme Homes LLC', area: 'Olathe, KS' }, { stats: {}, fetchFn: none, force: true });
  assert.equal(r2.phone, '');
  assert.equal(plannerPhone('999-9999'), ''); assert.equal(plannerPhone('000-0000'), '');
  assert.equal(plannerPhone('971-9060'), '(913) 971-9060'); assert.equal(plannerPhone('913-971-9060'), '(913) 971-9060');
  const lead = (phone) => ({ id: 'pp', title: 'New subdivision: Test Plat', source: 'Olathe development plans', ref: 'FP26-1', address: '1 A St, Olathe, KS', planner: { name: 'Pat Planner', email: 'pat@olatheks.org', phone, office: 'Olathe Planning' } });
  assert.ok(!reachFor(lead('999-9999')).buttons.some((b) => /^Call/.test(b.label)), 'no Call button for 999-9999');
  assert.equal(reachFor(lead('971-9060')).buttons.find((b) => /^Call/.test(b.label)).url, 'tel:+19139719060');
});

test('property owner lookup: street-address leads only, DNC and litigator numbers hidden, daily cap, opt-out', async () => {
  const st = await import('../netlify/lib/skiptrace.mjs');
  const en = await import('../netlify/lib/enrich.mjs');
  const job = await import('../netlify/lib/enrichjob.mjs');
  assert.deepEqual(st.parseAddress('1013 Camelback Trl, Raymore, MO'), { street: '1013 Camelback Trl', city: 'Raymore', state: 'MO', zip: '' });
  assert.deepEqual(st.parseAddress('16704 Garnett St, Overland Park, KS 66221'), { street: '16704 Garnett St', city: 'Overland Park', state: 'KS', zip: '66221' });
  assert.equal(st.parseAddress('Corner Plaza, Olathe, KS'), null, 'needs a house number');
  // BatchData-style answer
  const answer = { status: { code: 200 }, results: { persons: [{ name: { first: 'Jordan', last: 'Smith', full: 'Jordan Smith' },
    phoneNumbers: [{ number: '8162041111', type: 'Mobile', dnc: true, tcpa: false, score: 90 }, { number: '8162042222', type: 'Land Line', dnc: false, tcpa: false, score: 60 }, { number: '8162043333', type: 'Mobile', dnc: false, tcpa: true, score: 99 }] }] } };
  const people = st.parsePersons(answer);
  assert.equal(people[0].name, 'Jordan Smith'); assert.equal(people[0].phones.length, 3);
  const best = st.bestPhone({ people });
  assert.equal(best.pick.number, '(816) 204-2222', 'DNC and litigator numbers are skipped'); assert.equal(best.hidden, 2);

  const s = db();
  for (const k of [...await s.keys('cust:'), ...await s.keys('owner:'), ...await s.keys('enrich:skipday:')]) await s.del(k);
  const today = new Date().toISOString().slice(0, 10);
  await s.set('cust:roof@x.com', { email: 'roof@x.com', plan: 'professional', status: 'active', profile: { industry: 'construction', city: 'Raymore', state: 'MO' } });
  const items = [
    { id: 'h1', type: 'New home being built', title: 'New home being built', address: '1013 Camelback Trl, Raymore, MO', trades: ['construction'], date: today },
    { id: 'h2', type: 'New home being built', title: 'New home being built', address: '1330 Sendera Trl, Raymore, MO', trades: ['construction'], date: today },
    { id: 'b1', type: 'New home being built', title: 'New home being built: Clayton Properties Group Inc', detail: 'builder Clayton Properties Group Inc', address: '1 A St, Raymore, MO', trades: ['construction'], date: today },
  ];
  await s.set('leads:public', { items });
  const due = await job.ownersToCheck();
  assert.deepEqual(due.map((l) => l.id).sort(), ['h1', 'h2'], 'only street-address leads with no company');

  const realFetch = globalThis.fetch; const calls = [];
  globalThis.fetch = async (u, o = {}) => { calls.push({ url: String(u), body: o.body, auth: o.headers?.authorization }); return String(u).includes('batchdata') ? Response.json(answer) : new Response('{}', { status: 404 }); };
  process.env.SKIPTRACE_API_KEY = 'bd_test'; process.env.SKIPTRACE_DAILY_MAX = '1';
  try {
    const r = await job.runEnrichment('owners');
    const bd = calls.filter((c) => c.url.includes('batchdata'));
    assert.equal(bd.length, 1, 'daily cap of 1');
    assert.equal(bd[0].auth, 'Bearer bd_test');
    const sent = JSON.parse(bd[0].body).requests[0].propertyAddress;
    assert.ok(['1013 Camelback Trl', '1330 Sendera Trl'].includes(sent.street)); assert.deepEqual({ ...sent, street: '' }, { street: '', city: 'Raymore', state: 'MO', zip: '' });
    assert.equal(r.found, 1);
    const shown = en.attachContacts(items, await en.loadContacts());
    const h = shown.find((l) => l.contact?.residential);
    assert.equal(h.contact.name, 'Jordan Smith'); assert.equal(h.contact.phone, '(816) 204-2222'); assert.equal(h.contact.title, 'Property owner');
    await job.runEnrichment('owners');
    assert.equal(calls.filter((c) => c.url.includes('batchdata')).length, 1, 'cap holds for the day');
    // Opt-out by phone: removed from the lead and never shown again.
    const admin = (await import('../netlify/functions/admin.mjs')).default;
    const login = await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-rkc': '1' }, body: JSON.stringify({ password: 'correct horse' }) }));
    const ck = login.headers.get('set-cookie').split(';')[0];
    const rm = await admin(new Request('https://x.test/api/admin/enrichment/owner-remove', { method: 'POST', headers: { 'content-type': 'application/json', 'x-rkc': '1', cookie: ck }, body: JSON.stringify({ phone: '816-204-2222' }) }));
    assert.equal((await rm.json()).removed, 1);
    assert.equal(en.attachContacts(items, await en.loadContacts()).some((l) => l.contact?.residential), false);
  } finally { globalThis.fetch = realFetch; delete process.env.SKIPTRACE_API_KEY; delete process.env.SKIPTRACE_DAILY_MAX; }
});

test('settings in Admin change limits without a deploy; customers click "Get owner\'s phone" (paid per click, monthly limit)', async () => {
  const s = db();
  for (const k of [...await s.keys('cust:'), ...await s.keys('owner:'), ...await s.keys('ownerclicks:'), ...await s.keys('addrbiz:'), ...await s.keys('enrich:stats:'), ...await s.keys('settings:'), ...await s.keys('mycode:')]) await s.del(k);
  const ok = await call('login', { method: 'POST', body: { password: 'correct horse' } });
  const ac = ok.headers.get('set-cookie').split(';')[0];
  // settings: saved values win over Netlify's; empty goes back
  let r = await call('settings', { method: 'POST', cookie: ac, body: { OWNER_LOOKUPS_PER_CUSTOMER: '1', ENRICH_MONTHLY_BUDGET: '50' } });
  assert.equal(r.status, 200);
  const view = (await r.json()).settings;
  assert.equal(view.find((x) => x.key === 'OWNER_LOOKUPS_PER_CUSTOMER').value, 1);
  assert.equal((await import('../netlify/lib/enrich.mjs')).budget(), 50);
  assert.equal((await call('settings', { method: 'POST', cookie: ac, body: { ENRICH_MONTHLY_BUDGET: 'lots' } })).status, 400);
  assert.equal((await call('settings', { cookie: 'rkc_admin=nope' })).status, 401);

  const today = new Date().toISOString().slice(0, 10);
  await s.set('cust:click@x.com', { email: 'click@x.com', plan: 'professional', status: 'active', profile: { industry: 'construction', city: 'Raymore', state: 'MO' } });
  await s.set('leads:public', { items: [
    { id: 'o1', type: 'New home being built', title: 'New home being built', address: '1013 Camelback Trl, Raymore, MO', trades: ['construction'], date: today },
    { id: 'o2', type: 'New home being built', title: 'New home being built', address: '1330 Sendera Trl, Raymore, MO', trades: ['construction'], date: today }] });
  const { codeHash } = await import('../netlify/functions/my.mjs');
  await s.set('mycode:click@x.com', { h: codeHash('click@x.com', '111222'), exp: Date.now() + 60e3, tries: 0 });
  const req = (p, { method = 'GET', body, cookie } = {}) => my(new Request('https://x.test/api/my' + p, { method, headers: { 'content-type': 'application/json', 'x-rkc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }));
  const cookie = (await req('/code', { method: 'POST', body: { email: 'click@x.com', code: '111222' } })).headers.get('set-cookie').split(';')[0];

  // off until the key is set
  let d = await (await req('', { cookie })).json();
  assert.equal(d.owner, null); assert.equal((await req('/owner', { method: 'POST', cookie, body: { id: 'o1' } })).status, 503);

  process.env.SKIPTRACE_API_KEY = 'bd_test';
  const realFetch = globalThis.fetch; let calls = 0;
  globalThis.fetch = async (u) => { calls++; assert.match(String(u), /batchdata/); return Response.json({ results: { persons: [{ name: { full: 'Jordan Smith' }, phoneNumbers: [{ number: '8162043434', type: 'Mobile', dnc: false, tcpa: false }] }] } }); };
  try {
    d = await (await req('', { cookie })).json();
    assert.deepEqual(d.owner, { left: 1, perMonth: 1 });
    assert.equal(d.leads.filter((l) => l.canOwner).length, 2);
    r = await req('/owner', { method: 'POST', cookie, body: { id: 'o1' } });
    const b = await r.json();
    assert.equal(r.status, 200); assert.equal(b.found, true); assert.equal(b.left, 0);
    assert.equal(b.lead.contact.phone, '(816) 204-3434'); assert.equal(b.lead.contact.residential, true); assert.equal(b.lead.canOwner, false);
    // monthly limit reached; looking up the same address again is free
    assert.equal((await req('/owner', { method: 'POST', cookie, body: { id: 'o2' } })).status, 429);
    assert.equal((await req('/owner', { method: 'POST', cookie, body: { id: 'o1' } })).status, 200);
    assert.equal(calls, 1, 'one paid lookup');
    const st = await s.get(`enrich:stats:${new Date().toISOString().slice(0, 7)}`);
    assert.equal(st.skiptrace.calls, 1);
    // the dashboard now shows the owner's number on that lead
    d = await (await req('', { cookie })).json();
    assert.equal(d.leads.find((l) => l.id === 'o1').contact.phone, '(816) 204-3434');
  } finally {
    globalThis.fetch = realFetch; delete process.env.SKIPTRACE_API_KEY;
    await call('settings', { method: 'POST', cookie: ac, body: { OWNER_LOOKUPS_PER_CUSTOMER: '', ENRICH_MONTHLY_BUDGET: '' } });
    assert.equal((await import('../netlify/lib/enrich.mjs')).budget(), 10, 'back to the default');
  }
});

test('payment link checkout signs in at /portal; command center counts every lead; alerts by email and/or text', async () => {
  const realFetch = globalThis.fetch; const calls = [];
  const SID = 'cs_test_linkpaidabcdefghij';
  const SESSION = { id: SID, object: 'checkout.session', mode: 'subscription', status: 'complete', created: Math.floor(Date.now() / 1000) - 30,
    customer: 'cus_link', subscription: 'sub_link', amount_total: 9900, metadata: {}, payment_link: 'plink_pro', custom_fields: [],
    customer_details: { email: 'Link@Example.com', name: 'Robin Diaz', phone: '+18162040150' } };
  globalThis.fetch = async (u, o = {}) => {
    const url = String(u); calls.push({ url, method: o.method || 'GET', body: o.body ? String(o.body) : '' });
    if (url.includes('/payment_links/plink_pro/line_items')) return Response.json({ data: [{ price: { id: 'price_pro_from_link' } }] });
    if (url.includes('/payment_links/plink_pro')) return Response.json({ id: 'plink_pro', metadata: { plan: 'professional' } });
    if (url.includes('/payment_links')) return Response.json({ data: [{ id: 'plink_other', url: 'https://buy.stripe.com/test_other', metadata: { plan: 'starter' } }, { id: 'plink_pro', url: 'https://buy.stripe.com/test_pro', metadata: { plan: 'professional' } }] });
    if (url.includes(`/checkout/sessions/${SID}`)) return Response.json(SESSION);
    if (url.includes('/checkout/sessions')) return Response.json({ id: 'cs_new2', url: 'https://checkout.stripe.com/c/pay/cs_new2' });
    if (url.includes('api.twilio.com')) return Response.json({ sid: 'SM_alert_1' });
    return new Response('{}', { status: 404 });
  };
  process.env.STRIPE_SECRET_KEY = 'sk_test_x'; process.env.STRIPE_LINK_PROFESSIONAL = 'https://buy.stripe.com/test_pro';
  delete process.env.STRIPE_PRICE_PROFESSIONAL;
  try {
    // Only the secret key is needed: the price comes from the plan's payment link.
    const cfg = await (await (await import('../netlify/functions/config.mjs')).default()).json();
    assert.equal(cfg.checkout.professional, true); assert.equal(cfg.checkout.enterprise, false);
    const co = (await import('../netlify/functions/checkout.mjs')).default;
    const r = await co(new Request('https://revantagekc.netlify.app/api/checkout?plan=professional'));
    assert.equal(r.headers.get('location'), 'https://checkout.stripe.com/c/pay/cs_new2');
    assert.match(decodeURIComponent(calls.at(-1).body), /line_items\[0\]\[price\]=price_pro_from_link/);
    assert.match(decodeURIComponent(calls.at(-1).body), /success_url=https:\/\/revantagekc.netlify.app\/portal\?session_id=\{CHECKOUT_SESSION_ID\}/);

    // Back from a payment link: signed in, account and lead page made, no webhook needed.
    const req = (p, { method = 'GET', body, cookie } = {}) => my(new Request('https://revantagekc.netlify.app/api/my' + p, { method, headers: { 'content-type': 'application/json', 'x-rkc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }));
    const back = await req(`/checkout?session_id=${SID}`);
    assert.equal(back.status, 303); assert.equal(back.headers.get('location'), '/portal?welcome=1');
    const cookie = back.headers.get('set-cookie').split(';')[0];
    const cust = await db().get('cust:link@example.com');
    assert.equal(cust.plan, 'professional'); assert.equal(cust.status, 'active'); assert.ok(cust.clientSlug, 'lead page made');
    assert.equal((await req(`/checkout?session_id=${SID}`)).headers.get('location'), '/portal?paid=1', 'the session signs in once');

    // Alerts: email off, texts on.
    assert.equal((await req('/notify', { method: 'POST', cookie, body: { email: true, sms: true, smsTo: '12' } })).status, 400);
    process.env.TWILIO_ACCOUNT_SID = 'AC_test'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_NOTIFY_FROM = '+18162049999';
    const n = await (await req('/notify', { method: 'POST', cookie, body: { email: false, sms: true, smsTo: '816-204-7000' } })).json();
    assert.deepEqual(n.notify, { email: false, sms: true, smsTo: '(816) 204-7000' });

    // Three leads arrive: a quote request on their page, a missed call, and one sent by Revantage KC.
    const leadFn = (await import('../netlify/functions/client-lead.mjs')).default;
    const lr = await leadFn(new Request('https://revantagekc.netlify.app/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: cust.clientSlug, name: 'Sam Ortiz', phone: '816-204-3131', service: 'Driveway', address: '12 Elm St, Olathe, KS', tcpa_consent: true }) }));
    const lj = await lr.json();
    assert.equal(lj.client_email.ok, false);
    const saved = await db().get(`clientlead:${cust.clientSlug}:${lj.lead_id}`);
    assert.equal(saved.clientEmail.skipped, true, 'email alert turned off');
    assert.equal(saved.clientText.ok, true, 'texted the contractor');
    const sms = calls.find((x) => x.url.includes('api.twilio.com'));
    assert.match(decodeURIComponent(sms.body.replace(/\+/g, ' ')), /To=\+18162047000/); assert.match(decodeURIComponent(sms.body.replace(/\+/g, ' ')), /New lead: Sam Ortiz, \(816\) 204-3131, Driveway/);
    const { logMissedCall, getClient } = await import('../netlify/lib/clients.mjs');
    await logMissedCall(await getClient(cust.clientSlug), { from: '+18162045151', city: 'Lenexa', state: 'KS' });
    await db().set(`quotelead:link@example.com:q1`, { id: 'q1', to: 'link@example.com', at: new Date().toISOString(), fields: { name: 'Lee Park', phone: '(913) 204-7777', address: 'Overland Park' }, trade: 'Concrete', status: 'new' });

    let d = await (await req('', { cookie })).json();
    const auto = d.requests.filter((q) => q.kind === 'match').length; // leads matched automatically (test 77)
    assert.deepEqual({ total: d.stats.total, thisMonth: d.stats.thisMonth, newCount: d.stats.newCount }, { total: 3 + auto, thisMonth: 3 + auto, newCount: 3 + auto });
    assert.ok(d.requests.some((q) => q.source === 'Missed call' && q.phone === '(816) 204-5151' && q.address === 'Lenexa, KS'));
    assert.ok(d.requests.some((q) => q.source === 'Revantage KC' && q.name === 'Lee Park'));
    assert.equal(d.notify.textingReady, true); assert.equal(d.notify.email, false); assert.equal(d.page.url.endsWith(`/c/${cust.clientSlug}/`), true);
    assert.equal(d.plan, 'Professional');
    // Track ROI: quoted with an amount.
    assert.equal((await req('/quote-status', { method: 'POST', cookie, body: { id: lj.lead_id, status: 'quoted', amount: '$4,800' } })).status, 200);
    d = await (await req('', { cookie })).json();
    assert.equal(d.stats.newCount, 2 + auto); assert.equal(d.stats.quoted, 4800);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ['STRIPE_SECRET_KEY', 'STRIPE_LINK_PROFESSIONAL', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_NOTIFY_FROM']) delete process.env[k];
  }
});

test('old thank-you page forwards a checkout session to /portal; /portal?session_id signs in on the server', async () => {
  const w = await fs.readFile(new URL('../public/welcome.html', import.meta.url), 'utf8');
  assert.match(w, /location\.replace\('\/portal\?session_id='/);
  const toml = await fs.readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
  assert.match(toml, /from = "\/portal"\s+to = "\/api\/my\/checkout\?session_id=:sid"\s+query = \{ session_id = ":sid" \}/);
});

test('every plan gets matching leads in /portal right after checkout; new leads from the daily pull are added as they come in', async () => {
  const store = db();
  const { assignNewLeads } = await import('../netlify/lib/assign.mjs');
  const { codeHash } = await import('../netlify/functions/my.mjs');
  const oldPool = await store.get('leads:public');
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
  const L = (id, trades, address, type = 'New home being built') => ({ id, title: type, type, address, date: day(1), source: 'KCMO permits', trades, tip: '', url: `https://example.com/${id}` });
  await store.set('leads:public', { fetchedAt: day(0), sources: {}, items: [
    L('t77-roof-1', ['roofing', 'concrete'], '100 Elm St, Olathe, KS'),
    L('t77-roof-2', ['roofing'], '200 Oak St, Kansas City, MO', 'Hail reported'),
    L('t77-clean-1', ['cleaning'], '5 Pine St, Kansas City, MO', 'New short-term rental'),
    L('t77-far-1', ['cleaning'], '1 Main St, Wichita, KS', 'New short-term rental'),
  ] });
  // Strict contact rules are on in these tests: give every test lead a builder phone.
  let n = 0;
  for (const id of ['t77-roof-1', 't77-roof-2', 't77-clean-1', 't77-far-1', 't77-roof-3', 't77-clean-2', 't77-roof-4']) await store.set(`leadcontact:${id}`, { leadId: id, company: `Builder ${id}`, phone: `(913) 204-${String(2100 + n++)}`, at: day(0) });
  // A homeowner asked for roofing 2 days ago and it went to 1 contractor: 2 spots left.
  await store.set('sub:t77quote1', { id: 't77quote1', kind: 'quote-request', created: day(2), status: 'new', consent: { text: 'x', at: day(2) },
    fields: { name: 'Ann Roof', phone: '(913) 204-6161', trade: 'roofing', address: '9 Maple St, Olathe, KS' }, sentTo: [{ email: 'other@example.com', name: 'Other Co', ok: true }] });
  process.env.AUTO_LEADS_CAP_LEADS = '2';
  const sess = (email, plan, fields, amount) => ({ id: `cs_test_${plan}t77xxxxxxxx`, object: 'checkout.session', mode: 'subscription', status: 'complete', customer: `cus_t77${plan}`, subscription: `sub_t77${plan}`,
    amount_total: amount, metadata: { plan }, customer_details: { email, name: 'Pat Owner' }, custom_fields: fields });
  const ev = (id, s) => ({ id, type: 'checkout.session.completed', data: { object: s } });
  const signIn = async (email) => {
    await store.set(`mycode:${email}`, { h: codeHash(email, '111222'), exp: Date.now() + 600e3, tries: 0 });
    const r = await my(new Request('https://x.test/api/my/code', { method: 'POST', headers: { 'content-type': 'application/json', 'x-rkc': '1' }, body: JSON.stringify({ email, code: '111222' }) }));
    return r.headers.get('set-cookie').split(';')[0];
  };
  const get = async (cookie) => (await my(new Request('https://x.test/api/my', { headers: { cookie, 'x-rkc': '1' } }))).json();
  try {
    // 1. Starter, trade and city filled in at checkout: the webhook fills their dashboard.
    assert.equal((await webhook(signed(ev('evt_t77a', sess('roofer@example.com', 'starter', [{ key: 'businessname', text: { value: 'Top Roofing' } }, { key: 'trade', dropdown: { value: 'roofing' } }, { key: 'city', text: { value: 'Olathe' } }], 4900))))).status, 200);
    const idx = await store.get('assignidx:roofer@example.com');
    assert.deepEqual([...idx.ids].sort(), ['t77-roof-1', 't77-roof-2'], 'roofing leads only');
    assert.equal(idx.seed.quotes, 1, 'the homeowner request with room left was added');
    assert.ok(await store.get('quotelead:roofer@example.com:t77quote1'));
    assert.equal((await store.get('sub:t77quote1')).sentTo.length, 2);
    // First dashboard load: all of them, each with a status.
    let cookie = await signIn('roofer@example.com');
    let d = await get(cookie);
    const m = d.requests.filter((q) => q.kind === 'match');
    assert.equal(m.length, 2); assert.equal(d.stats.total, 3); assert.equal(d.stats.newCount, 3); assert.equal(d.tradeKnown, true);
    assert.ok(m.every((q) => q.source === 'KCMO permits' && q.status === 'new' && q.address && q.url && /^\(913\) 204-21/.test(q.phone) && q.name.startsWith('Builder')));
    assert.ok(d.requests.some((q) => q.name === 'Ann Roof' && q.source === 'Revantage KC'));
    // Mark one quoted: saved, and the "new" count drops.
    const st = await my(new Request('https://x.test/api/my/quote-status', { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-rkc': '1' }, body: JSON.stringify({ id: m[0].id, status: 'quoted', amount: '$9,000' }) }));
    assert.equal(st.status, 200);
    d = await get(cookie);
    assert.equal(d.stats.newCount, 2); assert.equal(d.stats.quoted, 9000);
    assert.equal(d.requests.find((q) => q.id === m[0].id).status, 'quoted');
    assert.equal(d.requests.filter((q) => q.kind === 'match').length, 2, 'reloading adds nothing twice');

    // 2. Leads only plan through a payment link, no trade given: Kansas City area leads, capped at 2 a month.
    assert.equal((await webhook(signed(ev('evt_t77b', sess('newbie@example.com', 'leads', [], 1900))))).status, 200);
    const ni = await store.get('assignidx:newbie@example.com');
    assert.equal(ni.ids.length, 2, 'cap of 2 for the Leads only plan');
    assert.ok(!ni.ids.includes('t77-far-1'), 'nothing outside the Kansas City area');
    d = await get(await signIn('newbie@example.com'));
    assert.equal(d.tradeKnown, false); assert.equal(d.requests.filter((q) => q.kind === 'match').length, 2);

    // 3. The next morning's pull brings new leads: each goes to the paying customers it fits.
    const later = (ms) => new Date(Date.now() + ms).toISOString();
    const pub = await store.get('leads:public');
    const t1 = later(1000);
    const next = { ...pub, fetchedAt: t1, items: [...pub.items, { ...L('t77-roof-3', ['roofing'], '300 Ash St, Overland Park, KS'), seen: t1 }, { ...L('t77-clean-2', ['cleaning'], '7 Elm St, Lenexa, KS', 'New short-term rental'), seen: t1 }] };
    await store.set('leads:public', next);
    const r = await assignNewLeads(next);
    assert.ok(r.added >= 1);
    const ri = await store.get('assignidx:roofer@example.com');
    assert.ok(ri.ids.includes('t77-roof-3')); assert.ok(!ri.ids.includes('t77-clean-2')); assert.equal(ri.ids.length, 3, 'old leads not added again');
    assert.equal((await store.get('assignidx:newbie@example.com')).ids.length, 2, 'still capped this month');
    d = await get(cookie);
    assert.ok(d.requests.some((q) => q.leadId === 't77-roof-3' && q.status === 'new'));
    assert.equal(d.stats.newCount, 3);

    // 4. A pull whose run was cut short before reaching them: just opening the dashboard catches them up.
    const t2 = later(2000);
    await store.set('leads:public', { ...next, fetchedAt: t2, items: [...next.items, { ...L('t77-roof-4', ['roofing'], '400 Birch St, Lenexa, KS'), seen: t2 }] });
    d = await get(cookie);
    assert.ok(d.requests.some((q) => q.leadId === 't77-roof-4'), 'caught up on the next dashboard load');
    assert.equal(d.requests.filter((q) => q.kind === 'match').length, 4);
  } finally {
    delete process.env.AUTO_LEADS_CAP_LEADS;
    await store.set('leads:public', oldPool || { items: [], sources: {} });
    for (const k of await store.keys('leadcontact:t77-')) await store.del(k);
  }
});

test('lead upload helpers: CSV with quotes and odd headers, trade words, tags, $49+ plans first for quote requests, Starter alerts daily', async () => {
  const { parseCsv, normTrade, tagOf, readLead } = await import('../netlify/lib/ingest.mjs');
  const { pickCustomers } = await import('../netlify/lib/quotes.mjs');
  const { alertDue } = await import('../netlify/lib/alerts.mjs');
  const csv = '﻿Tag,Business Name,Phone Number,Category,Description\r\n\r\nLocal Prospect,"Lee, Rentals",913-204-7002,Lawn care,"Says ""call after 5""\nthen email"\r\nInbound Quote,,816-204-7003,Plumber,Leak\r\n';
  const { headers, rows } = parseCsv(csv);
  assert.deepEqual(headers, ['tag', 'company', 'phone', 'trade', 'details']);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].company, 'Lee, Rentals'); assert.equal(rows[0].details, 'Says "call after 5"\nthen email'); assert.equal(rows[1].trade, 'Plumber');
  assert.equal(parseCsv('tag\tname\nInbound Quote\tPat').rows[0].name, 'Pat', 'tab separated works too');
  assert.equal(normTrade('Plumber'), 'hvac'); assert.equal(normTrade('Lawn care'), 'landscaping'); assert.equal(normTrade('kitchen remodel'), 'construction');
  assert.equal(normTrade('Plumbing, heating or cooling'), 'hvac'); assert.equal(normTrade('Commercial cleaning'), 'cleaning'); assert.equal(normTrade('ROOFING'), 'roofing');
  assert.equal(normTrade('underwater basket weaving'), ''); assert.equal(normTrade('Other'), '');
  assert.equal(tagOf('Inbound Quote'), 'quote'); assert.equal(tagOf('local prospect'), 'prospect'); assert.equal(tagOf('', 'prospect'), 'prospect'); assert.equal(tagOf('???'), '');
  assert.match(readLead({ tag: 'Inbound Quote', name: 'Pat', phone: '913-204-7001', city: 'Olathe', trade: 'roofing', details: 'Leak', consent: 'no' }).error, /consent/);
  assert.match(readLead({ tag: 'Inbound Quote', name: 'Pat', phone: '913-204-7001', city: 'Olathe', trade: 'roofing', details: 'Leak', consent: { given: true, text: 'ok', at: '2026-12-01' } }, { strictConsent: true }).error, /exact words/);
  assert.equal(readLead({ tag: 'Inbound Quote', name: 'Pat', phone: '913-204-7001', city: 'Olathe', trade: 'roofing', details: 'Leak', consent: 'Yes' }).error, undefined);
  assert.match(readLead({ tag: 'Local Prospect', company: 'X', city: 'Olathe', trade: 'roofing' }).error, /phone number or email/);
  assert.match(readLead({ company: 'X', phone: '913-204-7001', city: 'Olathe', trade: 'roofing' }).error, /Tag must be/);
  assert.equal(readLead({ company: 'X', phone: '913-204-7001', city: 'Olathe', trade: 'roofing' }, { tag: 'Local Prospect' }).tag, 'prospect', 'the upload default tag fills blanks');
  // Quote requests: Enterprise, then the other $49+ plans, then Leads only (3 at most).
  const cust = (email, plan, city) => ({ email, plan, status: 'active', profile: { industry: 'roofing', city, state: 'KS' } });
  const q = { fields: { trade: 'roofing', address: '1 Main St, Olathe, KS' } };
  const order = pickCustomers([cust('lite@x', 'leads', 'Olathe'), cust('pro@x', 'professional', 'Lenexa'), cust('ent@x', 'enterprise', 'Lenexa'), cust('st@x', 'starter', 'Olathe')], q).map((c) => c.email);
  assert.deepEqual(order, ['ent@x', 'st@x', 'pro@x']);
  assert.deepEqual(pickCustomers([cust('lite@x', 'leads', 'Olathe'), cust('pro@x', 'professional', 'Lenexa')], q).map((c) => c.email), ['pro@x', 'lite@x'], 'Leads only still gets a spot when there is room');
  // Lead alert emails: Starter and up every day, Leads only weekly.
  const now = new Date('2026-12-04T13:00:00Z').getTime();
  const sent = '2026-12-03T12:00:00Z';
  assert.equal(alertDue({ plan: 'starter', status: 'active', lastLeadAlertAt: sent }, now), true);
  assert.equal(alertDue({ plan: 'leads', status: 'active', lastLeadAlertAt: sent }, now), false);
});

test('lead upload and webhook: Inbound Quotes and Local Prospects reach matching /portal subscribers right away, and survive the daily pull', async () => {
  const store = db();
  const { codeHash } = await import('../netlify/functions/my.mjs');
  const { poolStamp } = await import('../netlify/lib/assign.mjs');
  const { refreshLeads } = await import('../netlify/lib/leads.mjs');
  const ingest = (await import('../netlify/functions/leads-ingest.mjs')).default;
  const intake = await import('../netlify/lib/intake.mjs');
  const oldPool = await store.get('leads:public');
  const now = new Date().toISOString();
  const pool0 = { fetchedAt: now, sources: {}, items: [{ id: 't78-permit', title: 'New home being built', type: 'New home being built', address: '1 Permit Rd, Olathe, KS', date: now, source: 'Olathe permits', trades: ['roofing'], seen: now }] };
  await store.set('leads:public', pool0);
  const custs = [['t78-ent@example.com', 'enterprise', 'Ent Roofing', 'roofing', 'Olathe'], ['t78-pro@example.com', 'professional', 'Pro Roofing', 'roofing', 'Overland Park'],
    ['t78-lite@example.com', 'leads', 'Lite Roofing', 'roofing', 'Olathe'], ['t78-land@example.com', 'starter', 'Land Co', 'landscaping', 'Olathe']];
  for (const [email, plan, business_name, industry, city] of custs) {
    await store.set(`cust:${email}`, { email, plan, status: 'active', profile: { business_name, industry, city, state: 'KS' }, history: [] });
    await store.set(`assignidx:${email}`, { ids: [], months: {}, seed: { key: `${industry}|${city.toLowerCase()}`, at: now }, poolAt: poolStamp(pool0) });
  }
  const login = await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }));
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const upload = async (body) => { const r = await admin(new Request('https://x.test/api/admin/leads-upload', { method: 'POST', headers: { cookie, 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })); return { status: r.status, d: await r.json() }; };
  const signIn = async (email) => {
    await store.set(`mycode:${email}`, { h: codeHash(email, '111222'), exp: Date.now() + 600e3, tries: 0 });
    const r = await my(new Request('https://x.test/api/my/code', { method: 'POST', headers: { 'content-type': 'application/json', 'x-rkc': '1' }, body: JSON.stringify({ email, code: '111222' }) }));
    return (await my(new Request('https://x.test/api/my', { headers: { cookie: r.headers.get('set-cookie').split(';')[0], 'x-rkc': '1' } }))).json();
  };
  const csv = [
    'Tag,Name,Business Name,Phone Number,Email,Address,City,State,Zip,Category,Description,Consent,Consent Text,List',
    'Inbound Quote,Ann Quote,,913-204-7001,ann@example.com,12 Hail Ct,Olathe,KS,66061,Roofer,"Hail damage, ""urgent""",yes,I agree that local contractors may contact me about a quote.,Spring flyer',
    'Local Prospect,Jo Lee,Lee Rentals LLC,913-204-7002,,500 Oak Ave,Olathe,KS,66061,Roofing,Manages 12 rentals,,,Olathe landlord list',
    'Local Prospect,Sam Yard,Yard Pros Inc,,sam@yardpros.com,1 Lawn Way,Olathe,KS,66062,lawn care,Needs a mowing contract,,,Olathe landlord list',
    'Inbound Quote,No Consent,,913-204-7003,,,Lenexa,KS,,Roofing,Leak,no,,x',
    'Local Prospect,Bad Trade,Bad Co,913-204-7004,,,Olathe,KS,,underwater basket weaving,,,,x',
    'Local Prospect,Jo Lee again,Lee Rentals LLC,(913) 204-7002,,500 Oak Ave,Olathe,KS,66061,roofing,dup row,,,x',
  ].join('\n');
  const realFetch = globalThis.fetch;
  try {
    assert.equal((await upload({ csv: 'just one line' })).status, 400, 'a header line and at least one row');
    // 1. Check the file: every row explained, nothing saved.
    const { status, d } = await upload({ csv, dry: true });
    assert.equal(status, 200); assert.equal(d.dry, true);
    assert.deepEqual(d.counts.quote, { ok: 1, duplicate: 0, error: 1, waiting: 0 }); assert.deepEqual(d.counts.prospect, { ok: 2, duplicate: 1, error: 1, waiting: 0 });
    const row = (name) => d.results.find((r) => r.name === name);
    assert.equal(row('Ann Quote').row, 2); assert.equal(row('Ann Quote').tag, 'Inbound Quote'); assert.equal(row('Ann Quote').trade, 'Roofing');
    assert.equal(row('Ann Quote').sentTo[0], 'Ent Roofing', 'Enterprise first'); assert.ok(!row('Ann Quote').sentTo.includes('Lite Roofing'), '$49+ plans before Leads only');
    assert.ok(['Ent Roofing', 'Pro Roofing', 'Lite Roofing'].every((n) => row('Lee Rentals LLC').sentTo.includes(n))); assert.ok(!row('Lee Rentals LLC').sentTo.includes('Land Co'));
    assert.ok(row('Yard Pros Inc').sentTo.includes('Land Co')); assert.ok(!row('Yard Pros Inc').sentTo.includes('Ent Roofing'));
    assert.match(row('No Consent').error, /consent/); assert.match(row('Bad Co').error, /trade/);
    assert.equal(d.results.find((r) => r.row === 7).status, 'duplicate');
    assert.equal((await store.get('leads:public')).items.length, 1, 'pool unchanged'); assert.equal(await store.get('quotedupe:9132047001:roofing'), null, 'no request saved');

    // 2. Send: the quote goes out now, prospects land in matching dashboards.
    const sent = (await upload({ csv, dry: false })).d;
    assert.equal(sent.dry, false);
    const ann = sent.results.find((r) => r.name === 'Ann Quote');
    assert.equal(ann.status, 'sent'); assert.equal(ann.sentTo[0], 'Ent Roofing'); assert.ok(!ann.sentTo.includes('Lite Roofing'));
    const sub = await store.get(`sub:${ann.id}`);
    assert.equal(sub.source, 'Uploaded list: Spring flyer'); assert.equal(sub.status, 'new'); assert.match(sub.consent.text, /local contractors may contact me/);
    assert.ok(await store.get(`quotelead:t78-ent@example.com:${ann.id}`)); assert.equal(await store.get(`quotelead:t78-lite@example.com:${ann.id}`), null);
    const lee = sent.results.find((r) => r.name === 'Lee Rentals LLC'), yard = sent.results.find((r) => r.name === 'Yard Pros Inc');
    assert.equal(lee.status, 'added'); assert.ok(lee.sentTo.includes('Lite Roofing')); assert.ok(yard.sentTo.includes('Land Co'));
    assert.ok(sent.assigned.added >= 4);
    const pool = await store.get('leads:public');
    const item = pool.items.find((l) => l.id === lee.id);
    assert.equal(item.tag, 'Local Prospect'); assert.equal(item.uploaded, true); assert.equal(item.source, 'Olathe landlord list'); assert.deepEqual(item.trades, ['roofing']);
    assert.equal((await store.get(`leadcontact:${lee.id}`)).phone, '(913) 204-7002');
    assert.ok(pool.changedAt > pool.fetchedAt); assert.equal(pool.sources.uploads.count, 2);
    assert.ok((await store.get('assignidx:t78-ent@example.com')).ids.includes(lee.id));
    assert.ok(!(await store.get('assignidx:t78-land@example.com')).ids.includes(lee.id));
    // In /portal, tagged.
    let p = await signIn('t78-lite@example.com');
    const leeRow = p.requests.find((q) => q.leadId === lee.id);
    assert.equal(leeRow.tag, 'Local Prospect'); assert.equal(leeRow.phone, '(913) 204-7002'); assert.equal(leeRow.source, 'Olathe landlord list'); assert.equal(leeRow.name, 'Lee Rentals LLC');
    p = await signIn('t78-ent@example.com');
    assert.equal(p.requests.find((q) => q.name === 'Ann Quote').tag, 'Inbound Quote');
    // The same file again: nothing is sent twice.
    const again = (await upload({ csv, dry: false })).d;
    assert.equal(again.results.find((r) => r.name === 'Ann Quote').status, 'duplicate'); assert.equal(again.results.find((r) => r.name === 'Lee Rentals LLC').status, 'duplicate');
    assert.equal((await store.get('assignidx:t78-ent@example.com')).ids.filter((x) => x === lee.id).length, 1);

    // 3. The webhook: lead partner key required; same rules, webhook consent needs the exact words.
    const { key } = await intake.createPartner('Zap Feed');
    const post = (body, k = key) => ingest(new Request('https://x.test/api/leads/ingest', { method: 'POST', headers: { ...(k ? { authorization: `Bearer ${k}` } : {}), 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    assert.equal((await post({ tag: 'Local Prospect' }, '')).status, 401);
    assert.equal((await post({ tag: 'Local Prospect' }, 'rkcp_wrongwrongwrongwrongwrong')).status, 401);
    assert.equal((await post({ tag: 'Local Prospect', company: 'No phone' })).status, 422);
    const hook = await post({ source: 'Zap', leads: [
      { tag: 'Local Prospect', company: 'Hook Roof Supply', phone: '816-204-7010', city: 'Olathe', state: 'KS', trade: 'roofing' },
      { tag: 'Inbound Quote', name: 'Short Consent', phone: '816-204-7011', city: 'Olathe', trade: 'roofing', details: 'Gutters', consent: { given: true, text: 'ok', at: now } },
      { tag: 'Inbound Quote', name: 'Web Quote', phone: '816-204-7012', city: 'Olathe', zip: '66061', trade: 'roofing', details: 'Roof leak over the garage', lead_id: 'z-1', consent: { given: true, text: 'I agree that up to 3 roofers may contact me.', at: now } },
    ] });
    assert.equal(hook.status, 200);
    const h = await hook.json();
    assert.equal(h.accepted, 2); assert.equal(h.errors, 1);
    assert.deepEqual(h.results.map((x) => x.index), [0, 1, 2], 'index = position in the list');
    assert.equal(h.results[0].status, 'added'); assert.match(h.results[1].error, /exact words/); assert.equal(h.results[2].status, 'sent'); assert.ok(h.results[2].sent_to >= 1);
    const hookId = h.results[0].id;
    assert.ok((await store.get('assignidx:t78-ent@example.com')).ids.includes(hookId), 'in their /portal list right away');
    assert.equal((await store.get(`sub:${h.results[2].id}`)).source, 'Lead feed: Zap Feed');
    assert.equal((await post({ leads: [{ tag: 'Inbound Quote', name: 'Web Quote', phone: '816-204-7012', city: 'Olathe', trade: 'roofing', details: 'Roof leak', lead_id: 'z-1', consent: { given: true, text: 'I agree that up to 3 roofers may contact me.', at: now } }] }).then((r) => r.json())).duplicates, 1);
    assert.equal((await intake.partnerFor(new Request('https://x', { headers: { authorization: `Bearer ${key}` } }))).count, 2);

    // 4. Out of time (a web request has about 10 seconds): quotes wait, prospects are done; a second round sends the rest.
    const { ingestLeads } = await import('../netlify/lib/ingest.mjs');
    const rows = [
      { tag: 'Local Prospect', company: 'Budget Roof Co', phone: '913-204-7020', city: 'Olathe', state: 'KS', trade: 'roofing' },
      { tag: 'Inbound Quote', name: 'Late One', phone: '913-204-7021', city: 'Olathe', trade: 'roofing', details: 'Missing shingles', consent: 'yes' },
      { tag: 'Inbound Quote', name: 'Late Two', phone: '913-204-7022', city: 'Olathe', trade: 'roofing', details: 'Leaky skylight', consent: 'yes' },
    ];
    const first = await ingestLeads(rows, { budgetMs: -1 });
    assert.equal(first.more, true); assert.deepEqual(first.results.map((x) => x.status), ['added', 'waiting', 'waiting']);
    assert.equal(await store.get('quotedupe:9132047021:roofing'), null, 'not sent yet');
    const second = await ingestLeads(rows, { quotesOnly: true });
    assert.equal(second.more, false); assert.deepEqual(second.results.map((x) => x.status), ['sent', 'sent'], 'only the quotes, now sent');
    assert.equal((await ingestLeads(rows, { quotesOnly: true })).results.every((x) => x.status === 'duplicate'), true, 'a third round sends nothing twice');

    // 5. The next daily pull keeps uploaded leads (no public source has them).
    globalThis.fetch = async () => { throw new Error('offline in tests'); };
    const r = await refreshLeads();
    const after = await store.get('leads:public');
    assert.ok([lee.id, yard.id, hookId].every((id) => after.items.some((l) => l.id === id)), 'uploaded leads kept');
    assert.equal(after.items.find((l) => l.id === lee.id).seen, item.seen, 'not "new" again');
    assert.equal(after.sources.uploads.count, 4); assert.equal(r.count, after.items.length);
  } finally {
    globalThis.fetch = realFetch;
    await store.set('leads:public', oldPool || { items: [], sources: {} });
    for (const [email] of custs) { await store.del(`cust:${email}`); await store.del(`assignidx:${email}`); }
  }
});

test('after checkout: /portal asks a short setup, prefilled from checkout; answers are saved, used for matching, shown to admin, and fill the $49+ lead page', async () => {
  const store = db();
  const { codeHash, cleanLink } = await import('../netlify/functions/my.mjs');
  const { scoreLead } = await import('../netlify/lib/match.mjs');
  const { pickCustomers } = await import('../netlify/lib/quotes.mjs');
  const sess = (id, email, plan, fields) => ({ id: `cs_test_${id}xxxxxxxxxx`, object: 'checkout.session', mode: 'subscription', status: 'complete', customer: `cus_${id}`, subscription: `sub_${id}`,
    amount_total: 4900, metadata: { plan }, customer_details: { email, name: 'Sky Owner' }, custom_fields: fields });
  const signIn = async (email) => {
    await store.set(`mycode:${email}`, { h: codeHash(email, '111222'), exp: Date.now() + 600e3, tries: 0 });
    const r = await my(new Request('https://x.test/api/my/code', { method: 'POST', headers: { 'content-type': 'application/json', 'x-rkc': '1' }, body: JSON.stringify({ email, code: '111222' }) }));
    return r.headers.get('set-cookie').split(';')[0];
  };
  const get = async (cookie) => (await my(new Request('https://x.test/api/my', { headers: { cookie } }))).json();
  const setup = (cookie, b) => my(new Request('https://x.test/api/my/setup', { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-rkc': '1' }, body: JSON.stringify(b) }));
  const emails = ['sky@example.com', 'lite-setup@example.com', 'done@example.com'];
  try {
    // 1. Starter checkout with business name, trade and city: the setup is waiting, filled in.
    await webhook(signed({ id: 'evt_t80a', type: 'checkout.session.completed', data: { object: sess('t80a', 'sky@example.com', 'starter', [{ key: 'businessname', text: { value: 'Sky Roofing' } }, { key: 'trade', dropdown: { value: 'roofing' } }, { key: 'city', text: { value: 'Olathe' } }]) } }));
    const cookie = await signIn('sky@example.com');
    let d = await get(cookie);
    assert.ok(d.setup, 'shown to a new subscriber');
    assert.deepEqual({ b: d.setup.prefill.business_name, t: d.setup.prefill.industry, c: d.setup.prefill.city }, { b: 'Sky Roofing', t: 'roofing', c: 'Olathe' });
    assert.equal(d.setup.plan49, true); assert.equal(d.setup.hasPage, true);
    assert.ok(d.setup.trades.some(([k]) => k === 'roofing') && !d.setup.trades.some(([k]) => k === 'facilities'), 'current trades only');
    // 2. Checks: phone, area, services required; a link must look like one.
    const ok = { business_name: 'Sky Roofing & Gutters', industry: 'roofing', city: 'Olathe', phone: '913 204 8899', service_area: 'Olathe, Lenexa and Shawnee', services: 'Roof replacement, storm damage repair; gutters', website: 'skyroofing.com', sms: true };
    assert.match((await (await setup(cookie, { ...ok, phone: '12' })).json()).error, /10-digit phone/);
    assert.match((await (await setup(cookie, { ...ok, service_area: '' })).json()).error, /cities you cover/);
    assert.match((await (await setup(cookie, { ...ok, website: 'not a link' })).json()).error, /does not look right/);
    assert.match((await (await setup(cookie, { ...ok, industry: 'facilities' })).json()).error, /trade/);
    assert.equal((await setup(new Request('https://x').headers.get('cookie') || 'rkc_my=bad', ok)).status, 401, 'signed in only');
    // 3. Save.
    const r = await setup(cookie, ok);
    assert.equal(r.status, 200);
    const res = await r.json();
    assert.match(res.page, /\/c\/sky-roofing/);
    const c = await store.get('cust:sky@example.com');
    assert.equal(c.profile.business_name, 'Sky Roofing & Gutters'); assert.equal(c.profile.state, 'KS');
    assert.equal(c.profile.service_area, 'Olathe, Lenexa and Shawnee'); assert.equal(c.profile.website, 'https://skyroofing.com/');
    assert.equal(c.profile.services, 'Roof replacement, storm damage repair; gutters'); assert.equal(c.profile.phone, '(913) 204-8899', 'no phone before, so this one is kept');
    assert.deepEqual({ sms: c.notify.sms, to: c.notify.smsTo, email: c.notify.email }, { sms: true, to: '(913) 204-8899', email: true }); assert.ok(c.notify.smsConsentAt);
    assert.ok(c.onboardedAt); assert.ok(c.history.some((h) => /Finished setup in \/portal/.test(h.text)));
    const pg = await store.get(`client:${c.clientSlug}`);
    assert.deepEqual(pg.services, ['Roof replacement', 'storm damage repair', 'gutters']); assert.deepEqual(pg.areas, ['Olathe', 'Lenexa and Shawnee']);
    assert.equal(pg.name, 'Sky Roofing & Gutters');
    d = await get(cookie);
    assert.equal(d.setup, null, 'not asked again'); assert.equal(d.notify.smsTo, '(913) 204-8899');
    // Admin sees the answers on the customer record.
    const login = await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }));
    const ac = login.headers.get('set-cookie').split(';')[0];
    const view = await (await admin(new Request('https://x.test/api/admin/customer?email=sky%40example.com', { headers: { cookie: ac } }))).json();
    assert.ok(view.customer.onboardedAt); assert.equal(view.customer.profile.service_area, 'Olathe, Lenexa and Shawnee'); assert.equal(view.customer.notify.smsTo, '(913) 204-8899');
    // 4. Leads only ($19): saved the same way, with no lead page; texts stay off without the tick.
    await webhook(signed({ id: 'evt_t80b', type: 'checkout.session.completed', data: { object: sess('t80b', 'lite-setup@example.com', 'leads', [{ key: 'businessname', text: { value: 'Lite Lawn' } }]) } }));
    const lc = await signIn('lite-setup@example.com');
    d = await get(lc);
    assert.equal(d.setup.prefill.industry, '', 'no trade given at checkout'); assert.equal(d.setup.plan49, false);
    const lr = await (await setup(lc, { ...ok, business_name: 'Lite Lawn', industry: 'landscaping', phone: '816-204-5544', sms: false, website: '' })).json();
    assert.equal(lr.page, null);
    const lite = await store.get('cust:lite-setup@example.com');
    assert.equal(lite.notify.sms, false); assert.equal(lite.notify.smsTo, '(816) 204-5544'); assert.equal(lite.profile.industry, 'landscaping');
    assert.equal(lite.clientSlug, undefined, 'the $19 Leads plan gets no lead page');
    // 5. Someone who already filled in the full profile is not asked; nor is the admin's read-only view.
    await store.set('cust:done@example.com', { email: 'done@example.com', plan: 'professional', status: 'active', profile: { business_name: 'Done Co', industry: 'concrete', services: 'driveways', city: 'Lenexa' }, history: [] });
    assert.equal((await get(await signIn('done@example.com'))).setup, null);
    assert.equal((await (await my(new Request('https://x.test/api/my?as=lite-setup%40example.com', { headers: { cookie: ac } }))).json()).setup, null);
    // 6. The service area counts: leads and quote requests in those cities rank like their home city.
    const lead = { id: 'x', type: 'Hail reported', trades: ['roofing'], address: '1 Main St, Shawnee, KS', date: new Date().toISOString() };
    assert.equal(scoreLead({ industry: 'roofing', city: 'Olathe', service_area: 'Lenexa, Shawnee' }, lead).parts.find((x) => x.factor === 'Location').points, 25);
    assert.equal(scoreLead({ industry: 'roofing', city: 'Olathe' }, lead).parts.find((x) => x.factor === 'Location').points, 22);
    const cu = (email, area) => ({ email, plan: 'starter', status: 'active', profile: { industry: 'roofing', city: 'Olathe', service_area: area } });
    assert.equal(pickCustomers([cu('a@x', ''), cu('b@x', 'Shawnee')], { fields: { trade: 'roofing', address: '9 Elm, Shawnee, KS' } })[0].email, 'b@x');
    assert.equal(cleanLink('https://www.google.com/maps/place/Sky+Roofing'), 'https://www.google.com/maps/place/Sky+Roofing');
  } finally {
    for (const e of emails) { const c = await store.get(`cust:${e}`); if (c?.clientSlug) await store.del(`client:${c.clientSlug}`); await store.del(`cust:${e}`); }
  }
});

test('lead pages: none on the $19 Leads plan, one on $49+ with a link to copy; moving down hides it at once, moving up makes one', async () => {
  const store = db();
  const pageFn = (await import('../netlify/functions/client-page.mjs')).default;
  const leadFn = (await import('../netlify/functions/client-lead.mjs')).default;
  const { codeHash } = await import('../netlify/functions/my.mjs');
  const { provisionCustomer } = await import('../netlify/lib/provision.mjs');
  const { deleteClient, planHasPage, pageBlock } = await import('../netlify/lib/clients.mjs');
  const { upsertCustomer } = await import('../netlify/lib/core.mjs');
  const signIn = async (email) => {
    await store.set(`mycode:${email}`, { h: codeHash(email, '111222'), exp: Date.now() + 600e3, tries: 0 });
    const r = await my(new Request('https://x.test/api/my/code', { method: 'POST', headers: { 'content-type': 'application/json', 'x-rkc': '1' }, body: JSON.stringify({ email, code: '111222' }) }));
    return r.headers.get('set-cookie').split(';')[0];
  };
  const get = async (cookie) => (await my(new Request('https://x.test/api/my', { headers: { cookie } }))).json();
  const emails = ['tier19@example.com', 'tier49@example.com'];
  try {
    assert.deepEqual(['leads', 'starter', 'professional', 'enterprise'].map(planHasPage), [false, true, true, true]);
    // $19 checkout: no page, nothing to copy in /portal.
    const p19 = await provisionCustomer('tier19@example.com', { custom_fields: [{ key: 'businessname', text: { value: 'Tier Nineteen Lawn' } }] }, { plan: 'leads', sendWelcome: false });
    assert.equal(p19.page, null); assert.equal(p19.noPage, 'plan');
    assert.equal((await store.get('cust:tier19@example.com')).clientSlug, undefined);
    assert.equal((await get(await signIn('tier19@example.com'))).page, null);
    // Starter checkout: the page is made and /portal has its link.
    const p49 = await provisionCustomer('tier49@example.com', { custom_fields: [{ key: 'businessname', text: { value: 'Tier Fortynine Roofing' } }] }, { plan: 'starter', sendWelcome: false });
    const slug = p49.page.slug;
    const c49 = await signIn('tier49@example.com');
    assert.match((await get(c49)).page.url, /\/c\/tier-fortynine-roofing\/$/);
    assert.equal((await pageFn(new Request(`https://x.test/c/${slug}/`))).status, 200);
    const send = () => leadFn(new Request('https://x.test/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: slug, name: 'Kim', phone: '913-204-7788', tcpa_consent: true }) }));
    assert.equal((await send()).status, 200);
    // Down to $19: the page shows "currently unavailable" and takes no leads; old requests stay in their list.
    await upsertCustomer('tier49@example.com', { plan: 'leads' });
    assert.equal(await pageBlock(await store.get(`client:${slug}`)), 'plan');
    const gone = await pageFn(new Request(`https://x.test/c/${slug}/`));
    assert.equal(gone.status, 404); assert.match(await gone.text(), /currently unavailable/);
    assert.equal((await send()).status, 503);
    const dd = await get(c49);
    assert.equal(dd.page, null); assert.ok(dd.requests.some((q) => q.source === 'Your lead page' && q.name === 'Kim'), 'requests from the page stay');
    // Admin sees why.
    const login = await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }));
    const ac = login.headers.get('set-cookie').split(';')[0];
    const list = await (await admin(new Request('https://x.test/api/admin/customers', { headers: { cookie: ac } }))).json();
    assert.equal(list.rows.find((r) => r.email === 'tier49@example.com').leadPage.planHidden, true);
    assert.equal((await (await admin(new Request('https://x.test/api/admin/customer?email=tier49%40example.com', { headers: { cookie: ac } }))).json()).leadPage.block, 'plan');
    // Back up to Starter: the same page is live again.
    await upsertCustomer('tier49@example.com', { plan: 'starter' });
    assert.equal((await pageFn(new Request(`https://x.test/c/${slug}/`))).status, 200);
    // $19 customer upgrades in Stripe: their page is made then.
    await store.set('stripe-sub:sub_t81up', { email: 'tier19@example.com' });
    const up = await webhook(signed({ id: 'evt_t81up', type: 'customer.subscription.updated', data: { object: { id: 'sub_t81up', customer: 'cus_t81up', status: 'active', items: { data: [{ price: { unit_amount: 4900, recurring: { interval: 'month' } }, quantity: 1 }] } } } }));
    assert.equal(up.status, 200);
    const t19 = await store.get('cust:tier19@example.com');
    assert.equal(t19.plan, 'starter'); assert.ok(t19.clientSlug, 'page made on upgrade');
    assert.equal((await store.get(`client:${t19.clientSlug}`)).name, 'Tier Nineteen Lawn');
    assert.match((await get(await signIn('tier19@example.com'))).page.url, /\/c\/tier-nineteen-lawn\/$/);
  } finally {
    for (const e of emails) { const c = await store.get(`cust:${e}`); if (c?.clientSlug) await deleteClient(c.clientSlug).catch(() => {}); await store.del(`cust:${e}`); }
    for (const k of ['stripe-sub:sub_t81up', 'stripe-event:evt_t81up']) await store.del(k);
  }
});

test('Live Demo: admin only, sample leads made for the prospect, and a /c/ preview that cannot send anything', async () => {
  const store = db();
  const { demoData, demoProspect } = await import('../netlify/lib/demo.mjs');
  const leadFn = (await import('../netlify/functions/client-lead.mjs')).default;
  // Signed out, or signed in only as a customer: nothing.
  for (const p of ['demo?business=Sky', 'demo-page?business=Sky']) {
    assert.equal((await admin(new Request(`https://x.test/api/admin/${p}`))).status, 401);
    assert.equal((await admin(new Request(`https://x.test/api/admin/${p}`, { headers: { cookie: 'rkc_my=someone' } }))).status, 401);
  }
  const login = await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }));
  const ac = login.headers.get('set-cookie').split(';')[0];
  const before = (await store.keys('')).length;
  const x = await (await admin(new Request('https://x.test/api/admin/demo?business=Sky%20Roofing&trade=roofing&city=Olathe&plan=starter', { headers: { cookie: ac } }))).json();
  assert.deepEqual(x.prospect, { business: 'Sky Roofing', trade: 'roofing', city: 'Olathe', plan: 'starter' });
  const d = x.data;
  assert.equal(d.business, 'Sky Roofing'); assert.equal(d.planKey, 'starter'); assert.equal(d.industry, 'Roofing');
  assert.match(d.page.url, /\/c\/sky-roofing\/$/); assert.match(d.page.preview, /^\/api\/admin\/demo-page\?/);
  assert.ok(d.requests.some((q) => q.tag === 'Inbound Quote') && d.requests.some((q) => q.tag === 'Local Prospect'));
  assert.ok(['new', 'called', 'quoted', 'won'].every((s) => d.requests.some((q) => q.status === s)), 'every stage has a lead');
  const phones = [...d.requests, ...x.incoming].map((q) => q.phone);
  assert.ok(phones.every((p) => /^\(\d{3}\) 555-01\d\d$/.test(p)), 'fictional 555-01xx numbers only');
  assert.equal(d.stats.total, d.requests.length); assert.equal(d.stats.newCount, d.requests.filter((q) => q.status === 'new').length);
  assert.ok(x.incoming.length >= 5 && x.incoming.every((q) => q.tag === 'Inbound Quote'));
  assert.ok(x.services.includes('Roof replacement'));
  // The $19 plan in the demo has no lead page and no contracts; bad input is cleaned up; same prospect, same sample.
  const lite = demoData({ business: 'Lite Lawn', trade: 'landscaping', city: 'Lenexa', plan: 'leads' });
  assert.equal(lite.data.page, null); assert.deepEqual(lite.data.contracts, []);
  const odd = demoProspect({ business: '<b>Bad</b>'.repeat(30), trade: 'nope', plan: 'gold' });
  assert.equal(odd.trade, 'roofing'); assert.equal(odd.plan, 'professional'); assert.ok(odd.business.length <= 80 && !/[<>]/.test(odd.business));
  const now = Date.now();
  assert.deepEqual(demoData({ business: 'A', trade: 'hvac', city: 'Liberty' }, { now }).data.requests, demoData({ business: 'A', trade: 'hvac', city: 'Liberty' }, { now }).data.requests);
  // The /c/ preview: their name and services, not indexed, and its form and call button go nowhere.
  const pr = await admin(new Request('https://x.test/api/admin/demo-page?business=Sky%20Roofing&trade=roofing&city=Olathe', { headers: { cookie: ac } }));
  assert.equal(pr.status, 200); assert.match(pr.headers.get('content-type'), /text\/html/); assert.match(pr.headers.get('x-robots-tag'), /noindex/);
  const html = await pr.text();
  assert.match(html, /Preview of Sky Roofing's lead page/); assert.match(html, /Roof replacement/);
  assert.match(html, /action="#"/); assert.match(html, /name="client_id" value=""/); assert.match(html, /sendBeacon=function\(\)\{return true\}/);
  assert.equal((await leadFn(new Request('https://x.test/api/client-lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: '', name: 'Kim', phone: '913-204-7788', tcpa_consent: true }) }))).status, 404);
  assert.equal((await store.keys('')).length, before, 'the demo saves nothing');
});

test('Google Places: phone and website always asked for; the phone is on the lead in /portal; renewed before it expires', async () => {
  const en = await import('../netlify/lib/enrich.mjs');
  const job = await import('../netlify/lib/enrichjob.mjs');
  const s = db();
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
  const realFetch = globalThis.fetch;
  const hits = []; const masks = [];
  let details = { id: 'pl-r', displayName: { text: 'Riverside Builders' }, nationalPhoneNumber: '(816) 204-5511', websiteUri: 'https://riverside.test/' };
  const fetchFn = async (u, o = {}) => {
    u = String(u); hits.push(u);
    if (u.includes('places.googleapis.com')) masks.push(o.headers['x-goog-fieldmask']);
    if (u.includes('places:searchText')) {
      const q = JSON.parse(o.body).textQuery;
      if (q.startsWith('Riverside')) return Response.json({ places: [{ id: 'pl-r', displayName: { text: 'Riverside Builders' }, internationalPhoneNumber: '+1 816-204-5500', websiteUri: 'https://riverside.test/' }] });
      if (q.startsWith('Clayton')) return Response.json({ places: [{ id: 'pl-c', displayName: { text: 'Clayton Properties Group' }, nationalPhoneNumber: '(816) 204-3300', websiteUri: 'https://clayton.test/' }] });
      if (q.startsWith('300 SE Main')) return Response.json({ places: [{ id: 'pl-b', displayName: { text: 'Main Street Dental' }, types: ['dentist', 'establishment'], businessStatus: 'OPERATIONAL', nationalPhoneNumber: '(816) 204-6600', websiteUri: 'https://dental.test/', formattedAddress: "300 SE Main St, Lee's Summit, MO 64063, USA" }] });
      return Response.json({ places: [] });
    }
    if (u.includes('/places/pl-r')) return Response.json(details);
    return new Response('not found', { status: 404 });
  };
  const key = en.companyKey('Riverside Builders LLC');
  const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  try {
    // 1. Every lookup asks Google for nationalPhoneNumber and websiteUri.
    const f = await en.googleFind('Riverside Builders LLC', "Lee's Summit, MO", { fetchFn });
    assert.equal(f.phone, '(816) 204-5500', 'the international number is a fallback'); assert.equal(f.website, 'https://riverside.test/');
    assert.equal((await en.googleDetails('pl-r', { fetchFn })).phone, '(816) 204-5511');
    assert.equal((await en.googleAtAddress("300 SE Main St, Lee's Summit, MO 64063", { fetchFn })).phone, '(816) 204-6600');
    const ac = (await admin(new Request('https://x.test/api/admin/login', { method: 'POST', headers: { 'x-rkc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) }))).headers.get('set-cookie').split(';')[0];
    globalThis.fetch = fetchFn;
    const t = await (await call('places-test', { cookie: ac })).json();
    assert.equal(t.ok, true); assert.equal(t.found[0], 'Clayton Properties Group: (816) 204-3300 · https://clayton.test/');
    globalThis.fetch = realFetch;
    assert.equal(masks.length, 4);
    for (const m of masks) { assert.match(m, /(^|,)(places\.)?nationalPhoneNumber(,|$)/); assert.match(m, /(^|,)(places\.)?websiteUri(,|$)/); }

    // 2. The number is on the lead itself (lead.phone), from the saved listing.
    await s.set(`contact:${key}`, { key, name: 'Riverside Builders LLC', phone: '(816) 204-5500', phoneSrc: 'google', placeId: 'pl-r', googleAt: hoursAgo(20), lastTry: hoursAgo(20), website: 'https://riverside.test/', status: 'found', tries: 1, verified: 'From their Google business listing' });
    const today = new Date().toISOString().slice(0, 10);
    const lead = { id: 'gp1', type: 'Commercial construction', title: 'Commercial construction: Riverside Builders LLC', address: '9 Main St, Raymore, MO', trades: ['construction'], date: today };
    const [l] = en.attachContacts([lead], await en.loadContacts());
    assert.equal(l.phone, '(816) 204-5500'); assert.equal(l.website, 'https://riverside.test/'); assert.equal(l.contact.phone, l.phone);
    assert.equal(en.attachContacts([{ id: 'x', title: 'Pool going in', address: '1 A St, Raymore, MO' }], await en.loadContacts())[0].phone, undefined, 'no number, no phone field');

    // 3. A 20-hour-old Google number is renewed today, before it would be hidden at 24 hours; a fresh one is left alone.
    const rec = await s.get(`contact:${key}`);
    assert.deepEqual(job.pick('daily', [{ name: 'Riverside Builders LLC', leads: 1 }], new Map([[key, rec]])).map((c) => c.name), ['Riverside Builders LLC']);
    assert.equal(job.pick('daily', [{ name: 'Riverside Builders LLC', leads: 1 }], new Map([[key, { ...rec, googleAt: hoursAgo(1) }]])).length, 0);
    const prev = await s.get('leads:public');
    await s.set('leads:public', { fetchedAt: new Date().toISOString(), items: [lead] });
    hits.length = 0;
    const r = await job.runEnrichment('daily', { fetchFn });
    const after = await s.get(`contact:${key}`);
    assert.equal(after.phone, '(816) 204-5511'); assert.ok(Date.now() - new Date(after.googleAt).getTime() < 60e3);
    assert.equal(hits.filter((u) => u.includes('/places/pl-r')).length, 1, 'one Place Details call');
    assert.ok(!hits.some((u) => u.includes('riverside.test')), 'no website visits for a renewal');
    assert.ok(r.log.some((x) => /Google listing renewed/.test(x)), r.log.join('\n'));
    // a day later it is still shown, because it was renewed
    assert.equal(en.attachContacts([lead], await en.loadContacts(), Date.now() + 23 * 3600e3)[0].phone, '(816) 204-5511');

    // 4. /portal: the matched lead row and the lead card both carry the tap-to-call number.
    await s.set('cust:gp@x.com', { email: 'gp@x.com', plan: 'professional', status: 'active', profile: { industry: 'construction', city: 'Raymore', state: 'MO' } });
    const { codeHash } = await import('../netlify/functions/my.mjs');
    await s.set('mycode:gp@x.com', { h: codeHash('gp@x.com', '111222'), exp: Date.now() + 60e3, tries: 0 });
    const req = (p, { method = 'GET', body, cookie } = {}) => my(new Request('https://x.test/api/my' + p, { method, headers: { 'content-type': 'application/json', 'x-rkc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }));
    const cookie = (await req('/code', { method: 'POST', body: { email: 'gp@x.com', code: '111222' } })).headers.get('set-cookie').split(';')[0];
    const d = await (await req('', { cookie })).json();
    assert.equal(d.leads.find((x) => x.id === 'gp1').phone, '(816) 204-5511');
    assert.equal(d.requests.find((x) => x.leadId === 'gp1').phone, '(816) 204-5511');

    // 5. The listing drops its phone: it is removed. A Google error keeps the saved number.
    const keep = { ...after, googleAt: hoursAgo(20) };
    const failed = await en.refreshListing({ ...keep }, { fetchFn: async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 }) });
    assert.equal(failed.phone, '(816) 204-5511'); assert.ok(failed.googleFailedAt); assert.equal(failed.googleAt, keep.googleAt);
    details = { id: 'pl-r', displayName: { text: 'Riverside Builders' } };
    const gone = await en.refreshListing({ ...keep }, { fetchFn });
    assert.equal(gone.phone, ''); assert.equal(gone.phoneSrc, ''); assert.equal(gone.status, 'missing');
    await s.set('leads:public', prev || { items: [], sources: {} });
  } finally {
    globalThis.fetch = realFetch; delete process.env.GOOGLE_PLACES_API_KEY;
    for (const k of ['cust:gp@x.com', `contact:${key}`]) await s.del(k);
  }
});
