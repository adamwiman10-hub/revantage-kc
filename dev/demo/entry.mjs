// Clickable demo: runs the real form, Stripe, admin, matching and report code in
// the browser. Nothing is sent or charged; data stays in this browser.
import submit from '../../netlify/functions/submit.mjs';
import admin from '../../netlify/functions/admin.mjs';
import oppApi from '../../netlify/functions/opp.mjs';
import { db, upsertCustomer, resetDemo, signOut, id } from './core-browser.mjs';
import { refreshFederal, manualOpp } from '../../netlify/lib/opps.mjs';

const inAdmin = /\/admin\//.test(location.pathname);
const root = inAdmin ? '../' : '';
const ago = (d) => new Date(Date.now() - d * 86400e3).toISOString();

async function seed() {
  const s = db();
  if (await s.get('seeded')) return;
  await refreshFederal({ days: 30 });
  const fed = await s.get('opps:federal'); // sample listings have no real notice to link to
  await s.set('opps:federal', { ...fed, items: fed.items.map((o) => ({ ...o, url: '' })) });
  const dueIn = (n, h = 14) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
  await s.set('opp:local1', manualOpp({ title: 'Custodial services for city hall and police headquarters', agency: 'City of Overland Park (sample)', level: 'City', city: 'Overland Park', state: 'KS', naics: '561720', deadline: dueIn(19), valueMin: '60000', valueMax: '90000', summary: 'Nightly janitorial cleaning, restroom care and floor care', url: '' }, 'local1'));
  await s.set('opp:local2', manualOpp({ title: 'Snow removal for school district parking lots', agency: 'Sample School District (sample)', level: 'School district', city: 'Independence', state: 'MO', naics: '561730', deadline: dueIn(6), meetingDate: dueIn(2, 10), bonding: 'yes', insuranceMin: '1000000', summary: 'On-call snow plowing and ice treatment for 14 school parking lots', url: '' }, 'local2'));
  const people = [
    ['dana@brightfloors.example', { contact_name: 'Dana Lee', business_name: 'Bright Floors LLC (sample)', industry: 'facilities', services: 'Commercial janitorial cleaning, floor care, carpet cleaning', city: 'Kansas City', state: 'MO', service_states: 'KS', certifications: ['small', 'sam', 'wosb'], naics: '561720, 561740', experience: 'some', insurance_amount: '2000000' }, { plan: 'professional', status: 'active', lastReportAt: ago(1.4), paidSince: ago(30) }],
    ['marco@prairiegrounds.example', { contact_name: 'Marco Diaz', business_name: 'Prairie Grounds Co (sample)', industry: 'landscaping', services: 'Lawn mowing, landscaping, snow removal and ice treatment', city: 'Olathe', state: 'KS', service_states: 'MO', certifications: ['small', 'sam'], naics: '561730', experience: 'sub', bonding_capacity: '250000', insurance_amount: '1000000' }, { plan: 'starter', status: 'active', lastReportAt: ago(3), paidSince: ago(20) }],
    ['kim@heartlandroof.example', { contact_name: 'Kim Patel', business_name: 'Heartland Roofing (sample)', industry: 'construction', services: 'Commercial roof replacement, roof repair, gutters', city: 'Lee\'s Summit', state: 'MO', certifications: ['small'], experience: 'none' }, { status: 'lead' }],
  ];
  for (const [email, profile, extra] of people) await upsertCustomer(email, { profile, ...extra, event: extra.plan ? `Subscribed to ${extra.plan} through Stripe` : 'Free contract search received' });
  const sub = async (kind, label, email, fields, days) => { const k = id(); await s.set(`sub:${k}`, { id: k, kind, label, created: ago(days), status: 'new', email, fields: { email, ...fields } }); };
  await sub('free-search', 'Free contract search', 'kim@heartlandroof.example', people[2][1], 0.2);
  await sub('contact', 'Contact message', 'owner@sample-hvac.example', { name: 'Jordan Wells', subject: 'Do you cover HVAC work?', message: 'We do commercial HVAC service in Johnson County. Would your service find work for us?' }, 0.6);
  await sub('payment', 'New subscription', 'dana@brightfloors.example', { plan: 'professional', amount: 99 }, 30);
  await s.set('seeded', true);
}

// Route the site's /api/ calls to the real handlers running here.
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  const i = url.pathname.indexOf('/api/');
  if (i < 0) return realFetch(input, init);
  await ready;
  const path = url.pathname.slice(i);
  if (path === '/api/config') return new Response(JSON.stringify({ stripe: { starter: root + 'welcome.html?plan=starter', professional: root + 'welcome.html?plan=professional', enterprise: root + 'welcome.html?plan=enterprise', portal: root + 'contact.html' } }));
  if (path === '/api/opp') return oppApi(new Request('https://demo.local' + path + url.search));
  if (path.startsWith('/api/admin/')) {
    if (path === '/api/admin/logout') signOut();
    process.env.SITE_URL = new URL(root || './', location.href).href.replace(/\/$/, '');
    return admin(new Request('https://demo.local' + path + url.search, { method: init.method || 'GET', headers: init.headers, body: init.body }));
  }
  return new Response('{}', { status: 404 });
};

// Forms post to the real submit handler, then go where it says.
window.addEventListener('submit', async (e) => {
  const f = e.target;
  if (f.getAttribute('action') !== '/api/submit') return;
  e.preventDefault(); e.stopImmediatePropagation();
  await ready;
  const r = await submit(new Request('https://demo.local/api/submit', { method: 'POST', body: new FormData(f) }));
  const to = r.headers.get('x-redirect');
  if (to) {
    // A visitor who reaches the welcome page "paid": record it like the Stripe webhook would.
    const plan = new URLSearchParams(location.search).get('plan');
    if (f.name === 'subscriber-profile' && plan) await upsertCustomer(new FormData(f).get('email'), { plan, status: 'active', paidSince: new Date().toISOString(), event: `Subscribed to ${plan} through Stripe (demo checkout)` });
    location.href = root + to.replace(/^\//, '');
  } else {
    const box = document.createElement('div'); box.className = 'flash flash-error'; box.innerHTML = await r.text();
    f.prepend(box); box.scrollIntoView({ block: 'center' });
  }
}, true);

const ready = seed();

// Demo notice bar.
document.addEventListener('DOMContentLoaded', () => {
  const bar = document.createElement('aside');
  bar.className = 'pv'; bar.setAttribute('aria-label', 'About this demo');
  bar.innerHTML = `<p><b>Demo.</b> Sample businesses and listings. Nothing is sent or charged; data stays in this browser. Admin password: <b>demo</b></p>
    <nav><a href="${root}index.html">Public site</a><a href="${root}admin/index.html">Admin console</a><a href="#" id="demo-reset">Reset demo</a></nav>`;
  document.body.append(bar);
  bar.querySelector('#demo-reset').addEventListener('click', (e) => { e.preventDefault(); resetDemo(); signOut(); location.reload(); });
  if (location.pathname.endsWith('contract.html')) {
    const box = document.getElementById('c-official');
    const note = document.createElement('div'); note.className = 'flash flash-warn';
    note.innerHTML = '<strong>Demo:</strong> this is a sample listing, so there is no official notice to open. On the live site, a button here opens the exact notice on SAM.gov or the agency\'s website.';
    box?.replaceChildren(note);
  }
  if (location.pathname.endsWith('welcome.html')) {
    const plan = new URLSearchParams(location.search).get('plan');
    const flash = document.querySelector('.flash-ok');
    if (flash && !plan) flash.innerHTML = '<strong>Demo:</strong> on the live site, people arrive here after paying on Stripe. Choose a plan on the pricing page to see that flow.';
    else if (flash) flash.innerHTML = `<strong>Demo checkout complete (${plan}).</strong> On the live site Stripe takes the payment first. Fill this in and the new customer appears in the admin console.`;
  }
});
