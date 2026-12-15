// Client funnels: a landing page for each client business at /c/{slug}/,
// with a quote form and a call button. Every lead goes to the client's CRM
// webhook and is counted in Revantage KC's numbers.
//   client:{slug}                 settings (name, city, niche, webhook, ...)
//   clientlead:{slug}:{id}        every lead, with how the CRM answered
//   clientstat:{slug}:{YYYY-MM-DD} daily numbers: views, leads, calls, CRM ok/failed, response time
//   clientrate:{slug}:{YYYY-MM-DDTHH} leads in that hour (spam limit)
import crypto from 'node:crypto';
import { db, getAll, esc, id, validEmail, normEmail, LEGAL_FOOT } from './core.mjs';
import { canSendGmail, sendGmail } from './mailer.mjs';
import { twilioOn, ringSeconds } from './twilio.mjs';

export const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/\b(llc|inc|corp|co|ltd)\b\.?/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
const dayKey = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const lines = (v, n, each) => (Array.isArray(v) ? v : String(v || '').split(/\n|;/)).map((x) => clean(x, each)).filter(Boolean).slice(0, n);

// Only public https addresses: no localhost, bare IPs or internal names.
export function checkWebhook(u) {
  let url;
  try { url = new URL(String(u || '').trim()); } catch { return 'The CRM webhook must be a full web address starting with https://'; }
  if (url.protocol !== 'https:') return 'The CRM webhook must start with https://';
  const h = url.hostname.toLowerCase();
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || /(^|\.)(localhost|local|internal|lan|home|corp)$/.test(h)) return 'That webhook address is not a public website.';
  if (url.username || url.password) return 'Leave the user name and password out of the webhook address.';
  return '';
}

export async function getClient(slug) { return slug ? db().get(`client:${slugify(slug)}`) : null; }

const yes = (v) => v === true || v === '1' || v === 'on';
// Creates or updates a lead page. Fields left out keep their saved value.
// autoSlug: pick the next free address (name-2, name-3...) instead of
// refusing when the name is taken (used when saving from Customers).
export async function saveClient(f) {
  const name = clean(f.name, 120);
  if (!name) throw new Error('Enter the business name');
  let slug = slugify(f.slug || name);
  if (!slug) throw new Error('Enter a business name with letters or numbers');
  let cur = await db().get(`client:${slug}`);
  if (f.isNew && cur) {
    if (!f.autoSlug) throw new Error(`There is already a client at /c/${slug}/. Open it to edit, or use a different name.`);
    const base = slug.slice(0, 46);
    for (let i = 2; cur; i++) { slug = `${base}-${i}`; cur = await db().get(`client:${slug}`); }
  }
  const g = (k) => (f[k] !== undefined ? f[k] : cur?.[k]);
  const webhook = clean(g('webhook'), 500);
  const bad = webhook ? checkWebhook(webhook) : '';
  if (bad) throw new Error(bad);
  const st = String(g('state') || '');
  const c = {
    slug, name,
    city: clean(g('city'), 60), state: /^(MO|KS)$/i.test(st) ? st.toUpperCase() : (cur?.state || 'MO'),
    niche: clean(g('niche'), 60), phone: clean(g('phone'), 30), email: normEmail(g('email')).slice(0, 254),
    headline: clean(g('headline'), 120), intro: clean(g('intro'), 400),
    services: lines(g('services'), 12, 80), badges: lines(g('badges'), 6, 60), areas: lines(g('areas'), 12, 40),
    trackingNumber: clean(g('trackingNumber'), 30), forwardTo: clean(g('forwardTo'), 30),
    webhook, smsConsent: f.smsConsent !== undefined ? yes(f.smsConsent) : !!cur?.smsConsent,
    active: f.active !== undefined ? f.active !== false && f.active !== '0' : cur?.active !== false,
    hidden: f.hidden !== undefined ? yes(f.hidden) : !!cur?.hidden,
    customerEmail: f.customerEmail !== undefined ? normEmail(f.customerEmail) : (cur?.customerEmail || ''),
    key: cur?.key || crypto.randomBytes(18).toString('base64url'),
    created: cur?.created || new Date().toISOString(), updated: new Date().toISOString(),
    ...(cur?.billingHold ? { billingHold: cur.billingHold } : {}), // only Stripe lifts a billing hold
  };
  if (!c.city) throw new Error('Enter the target city for their lead page');
  if (!c.niche) throw new Error('Enter the niche for their lead page (for example roofing)');
  if (c.email && !validEmail(c.email)) throw new Error('That email for leads does not look right');
  if (c.trackingNumber && !normPhone(c.trackingNumber)) throw new Error('The tracking number must be a 10-digit US phone number');
  if (c.forwardTo && !normPhone(c.forwardTo)) throw new Error('The "ring this phone" number must be a 10-digit US phone number');
  if (c.trackingNumber) {
    const t = normPhone(c.trackingNumber).e164;
    const other = (await getAll('client:')).find((x) => x.slug !== slug && x.trackingNumber && normPhone(x.trackingNumber)?.e164 === t);
    if (other) throw new Error(`That tracking number is already used by ${other.name}`);
    c.trackingNumber = normPhone(c.trackingNumber).pretty;
  }
  if (c.forwardTo) c.forwardTo = normPhone(c.forwardTo).pretty;
  await db().set(`client:${slug}`, c);
  return c;
}

// Everything the admin needs to show one lead page.
// Billing: when Stripe says a customer stopped paying (canceled, paused or unpaid),
// their lead page stops taking and delivering leads until they pay again.
// Kept apart from the admin's own on/off switch (active), so paying again
// only lifts the billing hold and never turns on a page the admin paused.
export const HOLD_STATUSES = new Set(['canceled', 'unpaid', 'paused', 'incomplete_expired']);
export async function setBillingHold(email, reason) {
  const store = db();
  const cust = await store.get(`cust:${email}`);
  const cl = cust?.clientSlug ? await getClient(cust.clientSlug) : null;
  if (!cl) return null;
  if (reason) cl.billingHold = { reason, at: new Date().toISOString() }; else delete cl.billingHold;
  await store.set(`client:${cl.slug}`, cl);
  return cl;
}
export function renderUnavailable(c) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Currently unavailable</title><link rel="stylesheet" href="/app.css"></head>
<body><main id="main" class="section"><div class="mid panel" style="max-width:520px;margin:40px auto;text-align:center"><h1>This page is currently unavailable</h1><p>${esc(c.name)} is not taking requests through this page right now.</p><p>Need this kind of work done? We can connect you with other local contractors.</p><p><a class="btn btn-primary" href="/get-quotes.html">Get free quotes</a></p></div></main>${LEGAL_FOOT}</body></html>`;
}

// The $19 Leads plan has no /c/ lead page; Starter, Professional and Enterprise do.
// (Pages without a customer, or with a custom plan, are the admin's call.)
export const planHasPage = (plan) => plan !== 'leads';
// Why a lead page can't show its form or take leads right now: 'billing', 'plan' or ''.
// Checked on every visit, form post and call, so a plan change takes effect at once.
export async function pageBlock(c) {
  if (!c) return '';
  if (c.billingHold) return 'billing';
  const owner = c.customerEmail ? await db().get(`cust:${c.customerEmail}`) : null;
  return owner && !planHasPage(owner.plan) ? 'plan' : '';
}

export async function leadPageInfo(c, site) {
  if (!c) return null;
  return { client: c, block: await pageBlock(c), stats: await statsFor(c.slug), leads: await leadsFor(c.slug, 50), page: `${site}/c/${c.slug}/`, dashboard: `${site}/c/${c.slug}/dashboard?key=${c.key}`, site, twilio: twilioOn(), ringSeconds: ringSeconds() };
}

/* ---- numbers ---- */
async function bump(slug, patch, t = Date.now()) {
  const k = `clientstat:${slug}:${dayKey(t)}`;
  const s = (await db().get(k)) || { day: dayKey(t), views: 0, leads: 0, calls: 0, crmOk: 0, crmFail: 0, msTotal: 0, msCount: 0 };
  for (const [f, n] of Object.entries(patch)) s[f] = (s[f] || 0) + n;
  await db().set(k, s);
}
// Removes a client and everything saved for it: settings, leads and numbers.
export async function deleteClient(slug) {
  const store = db();
  const s = slugify(slug);
  if (!s || !(await store.get(`client:${s}`))) throw new Error('Client not found');
  let n = 0;
  for (const prefix of [`clientlead:${s}:`, `clientstat:${s}:`, `clientrate:${s}:`]) for (const k of await store.keys(prefix)) { await store.del(k); n++; }
  await store.del(`client:${s}`);
  return { deleted: s, records: n + 1 };
}
export const countView = (slug) => bump(slug, { views: 1 }).catch(() => {});
export async function statsFor(slug, days = 30, now = Date.now()) {
  const from = dayKey(now - (days - 1) * 86400e3);
  const rows = (await getAll(`clientstat:${slug}:`)).filter((s) => s.day >= from).sort((a, b) => a.day.localeCompare(b.day));
  const t = rows.reduce((a, s) => { for (const k of ['views', 'leads', 'calls', 'missed', 'crmOk', 'crmFail', 'msTotal', 'msCount']) a[k] += s[k] || 0; return a; }, { views: 0, leads: 0, calls: 0, missed: 0, crmOk: 0, crmFail: 0, msTotal: 0, msCount: 0 });
  return { days, rows, ...t, avgMs: t.msCount ? Math.round(t.msTotal / t.msCount) : null, rate: t.views ? Math.round(((t.leads + t.calls) / t.views) * 1000) / 10 : null };
}
export async function leadsFor(slug, limit = 50) {
  return (await getAll(`clientlead:${slug}:`)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/* ---- sending to the client's CRM ---- */
export async function forward(webhook, payload, { fetchFn = fetch, tries = 2 } = {}) {
  const bad = checkWebhook(webhook);
  if (bad) return { ok: false, error: bad, ms: 0 };
  const started = Date.now();
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetchFn(webhook, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', 'user-agent': 'RevantageKC-Leads/1.0' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000) });
      if (r.ok) return { ok: true, status: r.status, ms: Date.now() - started };
      last = { ok: false, status: r.status, error: `The CRM answered ${r.status}` };
      if (r.status < 500 && r.status !== 429) break; // a 4xx won't fix itself on retry
    } catch (e) { last = { ok: false, error: e.name === 'TimeoutError' ? 'The CRM took more than 10 seconds to answer' : `Could not reach the CRM (${e.message})` }; }
  }
  return { ...last, ms: Date.now() - started };
}

// US phone numbers: 10 digits, or 11 starting with 1. Shown as (816) 555-0100.
export function normPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d.length !== 10 || /^[01]/.test(d)) return null;
  return { pretty: `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`, e164: `+1${d}` };
}
const telHref = (p) => `tel:${normPhone(p)?.e164 || String(p || '').replace(/[^\d+]/g, '')}`;

const payloadOf = (c, lead) => ({
  event: lead.event === 'call' ? 'call_click' : lead.event === 'missed_call' ? 'missed_call' : 'lead_captured', lead_id: lead.id, client_id: c.slug, client_name: c.name,
  source: lead.source, timestamp: lead.at, page: `/c/${c.slug}/`, test: !!lead.test,
  ...(lead.event === 'call' ? {} : { phone: lead.fields.phone, phone_e164: normPhone(lead.fields.phone)?.e164 || '', name: lead.fields.name, email: lead.fields.email, address: lead.fields.address, service: lead.fields.service, timeline: lead.fields.timeline || '', message: lead.fields.message, sms_consent: !!lead.fields.sms_consent,
    tcpa_consent: !!lead.consent?.given, tcpa_consent_text: lead.consent?.text || '', tcpa_consent_at: lead.consent?.at || '', tcpa_consent_ip: lead.consent?.ip || '',
    ...(lead.event === 'missed_call' ? { missed_call: { calls: lead.missed.calls, text_sent: !!lead.missed.text?.ok, text: lead.missed.text?.body || '', caller_city: lead.missed.city || '', caller_state: lead.missed.state || '' } } : {}) }),
});

// One form submission or call-button click.
// TCPA consent shown on every /c/ form. It names the business so the person knows exactly who
// will call or text. The exact words, time, IP address and browser are saved with the lead.
export const tcpaText = (c) => `By checking this box, I agree to receive calls and text messages about my request from ${c.name} and its partner contractors at the phone number I provided, including calls and texts made with automated technology or prerecorded voices. Consent is not a condition of any purchase. Message and data rates may apply. Reply STOP to opt out.`;
const agreed = (v) => v === true || v === '1' || v === 'on' || v === 'true' || v === 'yes';

export async function captureLead(c, input, { now = Date.now(), fetchFn, test = false, meta = {} } = {}) {
  const event = input.event === 'call' ? 'call' : 'lead';
  const fields = event === 'call' ? {} : {
    name: clean(input.name, 100), phone: clean(input.phone, 30), email: clean(input.email, 254).toLowerCase(),
    address: clean(input.address, 200), service: clean(input.service, 80), timeline: clean(input.timeline, 40), message: clean(input.message, 2000),
    sms_consent: agreed(input.tcpa_consent) || agreed(input.sms_consent),
  };
  if (event === 'lead') {
    const missing = [!fields.name && 'name', !fields.phone && 'phone number'].filter(Boolean);
    if (missing.length) { const e = new Error(`Missing: ${missing.join(', ')}.`); e.status = 422; throw e; }
    const ph = normPhone(fields.phone);
    if (!ph) { const e = new Error('Please enter a 10-digit phone number so they can call you back.'); e.status = 422; throw e; }
    fields.phone = ph.pretty;
    if (!test && !agreed(input.tcpa_consent)) { const e = new Error('Please check the box agreeing to calls and texts about your request.'); e.status = 422; throw e; }
    // Spam limit: 30 leads an hour per client.
    const rk = `clientrate:${c.slug}:${new Date(now).toISOString().slice(0, 13)}`;
    const n = ((await db().get(rk))?.n || 0) + 1;
    await db().set(rk, { n });
    if (n > 30 && !test) { const e = new Error('Too many requests right now. Please call instead.'); e.status = 429; throw e; }
  }
  const at = new Date(now).toISOString();
  const lead = { id: id(), at, event, source: clean(input.source, 60) || 'landing-page', fields, test,
    ...(event === 'lead' && agreed(input.tcpa_consent) ? { consent: { given: true, text: tcpaText(c), at, ip: clean(meta.ip, 64), userAgent: clean(meta.userAgent, 300), page: clean(meta.page, 300) || `/c/${c.slug}/` } } : {}) };
  const crm = c.webhook ? await forward(c.webhook, payloadOf(c, lead), { fetchFn }) : { ok: false, error: 'No CRM webhook set yet', ms: 0 };
  lead.crm = crm;
  await db().set(`clientlead:${c.slug}:${lead.id}`, lead);
  if (!test) await bump(c.slug, { [event === 'call' ? 'calls' : 'leads']: 1, ...(crm.ok ? { crmOk: 1, msTotal: crm.ms, msCount: 1 } : c.webhook ? { crmFail: 1 } : {}) }, now);
  return lead;
}

// Missed-call text-back: a homeowner called the client's tracking number and
// nobody picked up. One lead per caller per day; more calls add to its count.
export const MISSED_TEXT = 'Hey, sorry we missed your call! How can we help with your project?';
export async function clientByNumber(n) {
  const t = normPhone(n)?.e164;
  return t ? (await getAll('client:')).find((x) => x.trackingNumber && normPhone(x.trackingNumber)?.e164 === t) || null : null;
}
export async function logMissedCall(c, { from, city = '', state = '', callSid = '', status = '' }, { now = Date.now(), sendText, fetchFn } = {}) {
  const ph = normPhone(from);
  const at = new Date(now).toISOString();
  const dk = ph ? `missedcall:${c.slug}:${ph.e164}` : '';
  const recent = dk ? await db().get(dk) : null;
  if (recent && now - recent.t < 86400e3) {
    const lead = await db().get(`clientlead:${c.slug}:${recent.id}`);
    if (lead) {
      lead.missed.calls++; lead.missed.lastAt = at; lead.missed.sids = [...(lead.missed.sids || []), callSid].slice(-10);
      await db().set(`clientlead:${c.slug}:${lead.id}`, lead);
      return { lead, repeat: true };
    }
  }
  // Text back only real US numbers (not blocked or anonymous callers).
  const text = !ph ? { ok: false, error: 'Caller ID was hidden or not a US number' } : sendText ? await sendText(ph.e164, MISSED_TEXT).then((r) => ({ ok: true, sid: r.sid, body: MISSED_TEXT }), (e) => ({ ok: false, error: String(e.message || e).slice(0, 200) })) : { ok: false, error: 'Texting is not set up' };
  const lead = { id: id(), at, event: 'missed_call', source: 'missed call', test: false,
    fields: { name: '', phone: ph ? ph.pretty : clean(from, 30) || 'Unknown', email: '', address: '', service: text.ok ? 'Missed call, texted back' : 'Missed call', message: '' },
    missed: { calls: 1, callSid, status: clean(status, 20), city: clean(city, 60), state: clean(state, 20), trackingNumber: c.trackingNumber, text: { ...text, at } } };
  lead.crm = c.webhook ? await forward(c.webhook, payloadOf(c, lead), { fetchFn }) : { ok: false, error: 'No CRM webhook set yet', ms: 0 };
  await db().set(`clientlead:${c.slug}:${lead.id}`, lead);
  if (dk) await db().set(dk, { t: now, id: lead.id });
  await bump(c.slug, { missed: 1, ...(lead.crm.ok ? { crmOk: 1, msTotal: lead.crm.ms, msCount: 1 } : c.webhook ? { crmFail: 1 } : {}) }, now);
  return { lead, repeat: false };
}
// A text reply to the missed-call text: saved on that caller's lead.
export async function logTextReply(c, { from, body }, { now = Date.now() } = {}) {
  const ph = normPhone(from);
  const rec = ph ? await db().get(`missedcall:${c.slug}:${ph.e164}`) : null;
  const lead = rec && now - rec.t < 14 * 86400e3 ? await db().get(`clientlead:${c.slug}:${rec.id}`) : null;
  if (!lead) return null;
  const msg = clean(body, 1000);
  lead.missed.replies = [...(lead.missed.replies || []), { at: new Date(now).toISOString(), body: msg }].slice(-20);
  lead.fields.message = [lead.fields.message, msg].filter(Boolean).join('\n').slice(-2000);
  if (/^\s*(stop|stopall|unsubscribe|cancel|end|quit)\s*$/i.test(msg)) lead.missed.optedOut = true;
  await db().set(`clientlead:${c.slug}:${lead.id}`, lead);
  return lead;
}

// Send leads the CRM missed again.
export async function resendFailed(c, { fetchFn } = {}) {
  let ok = 0, failed = 0;
  for (const l of (await getAll(`clientlead:${c.slug}:`)).filter((x) => !x.crm?.ok && !x.test)) {
    const crm = await forward(c.webhook, payloadOf(c, l), { fetchFn });
    await db().set(`clientlead:${c.slug}:${l.id}`, { ...l, crm: { ...crm, resent: true } });
    if (crm.ok) { ok++; await bump(c.slug, { crmOk: 1, crmFail: -1 }, new Date(l.at).getTime()); } else failed++;
  }
  return { ok, failed };
}

// Emails a new lead straight to the client, so they can call back right away.
// Replies go to the lead (when they gave an email), not to Revantage KC.
export function leadEmail(c, lead, { dashboard = '' } = {}) {
  const f = lead.fields;
  const rows = [['Name', f.name], ['Phone', f.phone], ['Email', f.email], ['Needs', f.service], ['When', f.timeline], ['Address', f.address], ['Message', f.message], ['Agreed to calls and texts', lead.consent?.given ? `Yes, ${new Date(lead.consent.at).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'medium' })}` : ''], ['Found you through', lead.source]].filter(([, v]) => v);
  if (lead.event === 'missed_call') {
    rows.splice(0, rows.length, ['Phone', f.phone], ['Calling from', [lead.missed.city, lead.missed.state].filter(Boolean).join(', ')], ['Times they called', String(lead.missed.calls)], ['We texted them', lead.missed.text?.ok ? `Yes: "${lead.missed.text.body}"` : `No (${lead.missed.text?.error || 'not sent'})`], ['Their reply', f.message]);
    for (let i = rows.length - 1; i >= 0; i--) if (!rows[i][1]) rows.splice(i, 1);
  }
  const subject = lead.event === 'missed_call' ? `Missed call: ${f.phone}${lead.missed.text?.ok ? ', we texted them back' : ''}` : `New quote request: ${f.name}${f.phone ? `, ${f.phone}` : ''}${f.service ? `, ${f.service}` : ''}`.slice(0, 150);
  const text = [lead.event === 'missed_call' ? `You missed a call on your Revantage KC tracking number.` : `New quote request from your Revantage KC page.`, ...(f.phone ? [`CALL: ${f.phone}  (${telHref(f.phone)})`] : []), `Call them back fast. Most people hire whoever answers first.`, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', dashboard ? `All your leads: ${dashboard}` : '', '', 'Sent by Revantage KC'].join('\n');
  const html = `<div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;max-width:560px;color:#1e293b;line-height:1.5">
<p style="font-size:18px;font-weight:800;margin:0 0 4px">${lead.event === 'missed_call' ? 'Missed call' : 'New quote request'}</p>
${f.phone ? `<p style="margin:10px 0 4px;font-size:26px;font-weight:800"><a href="${esc(telHref(f.phone))}" style="color:#0369a1;text-decoration:none">&#128222; ${esc(f.phone)}</a></p>
<p style="margin:0 0 6px"><a href="${esc(telHref(f.phone))}" style="display:inline-block;background:#0369a1;color:#fff;text-decoration:none;font-weight:700;padding:11px 18px;border-radius:8px">Call ${esc(String(f.name || '').split(' ')[0] || 'them')} now</a></p>` : ''}
<p style="margin:8px 0 14px;color:#475569">Call them back fast. Most people hire whoever answers first.</p>
<table cellpadding="0" cellspacing="0" style="font-size:15px;border-collapse:collapse;width:100%">${rows.map(([k, v]) => `<tr><td style="padding:7px 12px 7px 0;color:#475569;vertical-align:top;width:130px;border-bottom:1px solid #e2e8f0">${esc(k)}</td><td style="padding:7px 0;border-bottom:1px solid #e2e8f0">${k === 'Phone' ? `<a href="${esc(telHref(v))}" style="color:#0369a1;font-weight:700">${esc(v)}</a>` : k === 'Email' ? `<a href="mailto:${esc(v)}" style="color:#0369a1">${esc(v)}</a>` : esc(v)}</td></tr>`).join('')}</table>
${dashboard ? `<p style="margin:18px 0 0;font-size:14px"><a href="${esc(dashboard)}" style="color:#0369a1">See all your leads and numbers</a></p>` : ''}
<p style="margin:22px 0 0;font-size:12px;color:#64748b">Sent by Revantage KC for ${esc(c.name)}.</p></div>`;
  return { subject, text, html };
}

export async function emailClient(c, lead, { dashboard = '' } = {}) {
  if (!c.email) return { ok: false, skipped: true, error: 'No client email set' };
  if (!canSendGmail()) return { ok: false, error: 'Email sending is not set up (GMAIL_APP_PASSWORD)' };
  const m = leadEmail(c, lead, { dashboard });
  try { await sendGmail({ to: c.email, subject: m.subject, html: m.html, text: m.text, ...(validEmail(lead.fields.email) ? { replyTo: lead.fields.email } : {}) }); return { ok: true, at: new Date().toISOString() }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
}

/* ---- the landing page ---- */
const tel = (p) => String(p || '').replace(/[^\d+]/g, '');
const shell = (title, desc, body, { noindex = false } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">${noindex ? '<meta name="robots" content="noindex">' : ''}<meta name="theme-color" content="#0f172a">
<link rel="stylesheet" href="/app.css"><style>
.cl-head{background:#0f172a;color:#fff}.cl-head .wrap{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-top:14px;padding-bottom:14px}
.cl-name{font-weight:800;font-size:1.15rem;color:#fff;text-decoration:none}.cl-call{white-space:nowrap}
.cl-hero{background:#0f172a;color:#cbd5e1;padding:40px 0 56px}.cl-hero h1{color:#fff;font-size:clamp(2rem,4.6vw,3.2rem);line-height:1.08;letter-spacing:-.03em;margin:0 0 .4em}
.cl-grid{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);gap:clamp(24px,5vw,60px);align-items:start}
.cl-form{background:#fff;color:#1e293b;border-radius:16px;padding:22px;box-shadow:0 20px 50px rgb(0 0 0/.3)}.cl-form h2{margin:0 0 12px;font-size:1.3rem}
.cl-progress{display:flex;justify-content:space-between;font-size:.85rem;color:#64748b;font-weight:600;margin:0 0 6px}
.cl-bar{height:8px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin:0 0 16px}.cl-bar span{display:block;height:100%;width:33.4%;background:#0ea5e9;border-radius:999px;transition:width .25s ease}
.cl-step{border:0;padding:0;margin:0 0 14px;min-width:0}.cl-step legend{font-weight:800;font-size:1.15rem;margin:0 0 10px;padding:0;color:#0f172a}
.cl-opts{display:grid;gap:8px}.cl-opt{display:block;cursor:pointer}.cl-opt input{position:absolute;opacity:0;width:1px;height:1px}
.cl-opt span{display:block;border:2px solid #e2e8f0;border-radius:12px;padding:13px 14px;font-weight:600;background:#fff;transition:border-color .15s,background .15s}
.cl-opt:hover span{border-color:#94a3b8}.cl-opt input:checked+span{border-color:#0ea5e9;background:#f0f9ff}.cl-opt input:focus-visible+span{outline:3px solid #0ea5e9;outline-offset:2px}
.cl-nav{display:flex;gap:10px;align-items:center}.cl-nav .btn{flex:1}.cl-back{background:none;border:0;color:#475569;font-weight:600;cursor:pointer;padding:10px 4px;text-decoration:underline}
.cl-more{margin-top:12px}.cl-more summary{cursor:pointer;color:#0369a1;font-weight:600;font-size:.95rem}.cl-more .field{margin-top:10px}
.cl-err{color:#b91c1c;font-weight:600;font-size:.92rem;margin:0 0 10px}
.js-steps .cl-step[hidden],.js-steps .cl-nav[hidden]{display:none}
@media (prefers-reduced-motion:reduce){.cl-bar span{transition:none}}
.cl-list{list-style:none;padding:0;margin:18px 0}.cl-list li{padding:6px 0 6px 28px;position:relative}.cl-list li::before{content:"✓";position:absolute;left:0;color:#38bdf8;font-weight:800}
.cl-badges{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 0}.cl-badges span{border:1px solid rgb(148 163 184/.4);border-radius:999px;padding:5px 12px;font-size:.9rem;color:#e2e8f0}
.cl-foot{padding:24px 0;font-size:.85rem;color:#64748b;border-top:1px solid #e2e8f0}
@media (max-width:800px){.cl-grid{grid-template-columns:1fr}.cl-hero{padding-top:24px}}
</style></head><body>${body}</body></html>`;

// Choices for the first two questions on the quote form.
const DEFAULT_NEEDS = ['Repair', 'Replacement or new install', 'Free inspection or estimate'];
export const TIMELINES = ['As soon as possible', 'Within 2 weeks', 'Within a month', 'Just getting prices'];

export function renderClientPage(c, { now = Date.now() } = {}) {
  const where = [c.city, c.state].filter(Boolean).join(', ');
  const niche = c.niche.split(' ').map((w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase())).join(' '); // "HVAC" and "IT" stay capitals
  const headline = c.headline || `${c.city}'s trusted ${niche} company`;
  const intro = c.intro || `Get a free, no-pressure quote from ${c.name}. Tell us what you need and we'll get back to you fast.`;
  const services = [...(c.services.length ? c.services : DEFAULT_NEEDS), 'Something else'];
  const call = c.phone ? `<a class="btn btn-primary cl-call" href="tel:${esc(tel(c.phone))}" data-call>Call ${esc(c.phone)}</a>` : '';
  const body = `<header class="cl-head"><div class="wrap"><a class="cl-name" href="/c/${esc(c.slug)}/">${esc(c.name)}</a>${call}</div></header>
<main id="main"><section class="cl-hero"><div class="wrap cl-grid">
<div><p style="color:#38bdf8;font-weight:700;margin:0 0 8px">${esc(c.niche)} in ${esc(where)}</p><h1>${esc(headline)}</h1><p style="font-size:1.1rem">${esc(intro)}</p>
${c.services.length ? `<ul class="cl-list">${c.services.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
${c.badges.length ? `<div class="cl-badges">${c.badges.map((b) => `<span>${esc(b)}</span>`).join('')}</div>` : ''}
${call ? `<p style="margin:22px 0 0">${call.replace('btn-primary', 'btn-secondary')}</p>` : ''}</div>
<form class="cl-form form" method="POST" action="/api/client-lead" data-steps><h2>Get your free quote</h2>
<div class="cl-progress" aria-hidden="true"><span data-step-label>Step 1 of 3</span><span data-step-hint>About 30 seconds</span></div>
<div class="cl-bar" role="progressbar" aria-label="Form progress" aria-valuemin="1" aria-valuemax="3" aria-valuenow="1" aria-valuetext="Step 1 of 3"><span data-bar></span></div>
<input type="hidden" name="client_id" value="${esc(c.slug)}"><input type="hidden" name="source" value="landing-page" data-source><input type="hidden" name="timestamp" value="${now}">
<div class="hp" aria-hidden="true"><label>Leave this empty<input type="text" name="company_fax" tabindex="-1" autocomplete="off"></label></div>
<p class="cl-err" role="alert" data-err hidden></p>
<fieldset class="cl-step" data-step="1"><legend tabindex="-1">What do you need help with?</legend><div class="cl-opts">
${services.map((o) => `<label class="cl-opt"><input type="radio" name="service" value="${esc(o)}"><span>${esc(o)}</span></label>`).join('')}</div></fieldset>
<fieldset class="cl-step" data-step="2"><legend tabindex="-1">When do you want it done?</legend><div class="cl-opts">
${TIMELINES.map((o) => `<label class="cl-opt"><input type="radio" name="timeline" value="${esc(o)}"><span>${esc(o)}</span></label>`).join('')}</div>
<details class="cl-more"><summary>Add your address or job details (optional)</summary>
<div class="field"><label for="cl-addr">Address or ZIP</label><input id="cl-addr" name="address" maxlength="200" autocomplete="street-address"></div>
<div class="field"><label for="cl-msg">Anything else we should know?</label><textarea id="cl-msg" name="message" rows="3" maxlength="2000"></textarea></div></details></fieldset>
<fieldset class="cl-step" data-step="3"><legend tabindex="-1">Where should we send your quote?</legend>
<div class="field"><label for="cl-name">Your name</label><input id="cl-name" name="name" required maxlength="100" autocomplete="name"></div>
<div class="field"><label for="cl-phone">Phone number <span class="req">required</span></label><input id="cl-phone" name="phone" required maxlength="30" type="tel" inputmode="tel" autocomplete="tel" placeholder="(816) 555-0123" pattern="[^0-9]*([0-9][^0-9]*){10,11}" title="Enter a 10-digit phone number"></div>
<div class="field"><label for="cl-email">Email <span class="opt">optional</span></label><input id="cl-email" name="email" maxlength="254" type="email" autocomplete="email"></div>
<label class="check"><input type="checkbox" name="tcpa_consent" value="1" required><span>${esc(tcpaText(c))}</span></label></fieldset>
<div class="cl-nav" data-nav><button class="cl-back" type="button" data-back hidden>Back</button><button class="btn btn-primary" type="button" data-next hidden>Next</button><button class="btn btn-primary" type="submit" data-submit>Get my free quote</button></div>
<p class="hint" style="margin:10px 0 0">We never sell your information. <a href="/privacy">Privacy policy</a></p></form>
</div></section>
${c.areas.length ? `<section class="section"><div class="wrap"><h2>Areas we serve</h2><p>${c.areas.map(esc).join(' · ')}</p></div></section>` : ''}</main>
<footer class="cl-foot"><div class="wrap">${esc(c.name)} · ${esc(where)}${c.phone ? ` · ${esc(c.phone)}` : ''}<br>Website by <a href="/">Revantage KC</a> · <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a></div></footer>
<script>(function(){var q=new URLSearchParams(location.search),s=q.get('utm_source')||q.get('source')||(document.referrer&&!document.referrer.startsWith(location.origin)?(new URL(document.referrer)).hostname.replace(/^www\\./,''):'');document.querySelectorAll('[data-source]').forEach(function(i){if(s)i.value=s.slice(0,60)});
var F=document.querySelector('[data-steps]');if(F){var steps=[].slice.call(F.querySelectorAll('[data-step]')),cur=0,err=F.querySelector('[data-err]'),bar=F.querySelector('[data-bar]'),pb=F.querySelector('[role=progressbar]'),lab=F.querySelector('[data-step-label]'),hint=F.querySelector('[data-step-hint]'),back=F.querySelector('[data-back]'),next=F.querySelector('[data-next]'),sub=F.querySelector('[data-submit]'),hints=['About 30 seconds','Almost there','Last step'];
F.classList.add('js-steps');F.noValidate=true;addEventListener('pageshow',function(){sub.disabled=false;sub.textContent='Get my free quote'});
function say(m){err.textContent=m||'';err.hidden=!m}
function show(i,focus){cur=i;steps.forEach(function(s,j){s.hidden=j!==i});var n=i+1;bar.style.width=(n/3*100)+'%';pb.setAttribute('aria-valuenow',n);pb.setAttribute('aria-valuetext','Step '+n+' of 3');lab.textContent='Step '+n+' of 3';hint.textContent=hints[i];back.hidden=i===0;next.hidden=i===2;sub.hidden=i!==2;say('');if(focus)steps[i].querySelector('legend').focus()}
function picked(i){return !!steps[i].querySelector('input[type=radio]:checked')}
function go(){if(cur<2&&!picked(cur)){say('Please pick one to continue.');return}show(cur+1,true)}
next.addEventListener('click',go);back.addEventListener('click',function(){show(cur-1,true)});
steps.slice(0,2).forEach(function(s){s.addEventListener('change',function(e){if(e.target.type==='radio')setTimeout(go,180)})});
F.addEventListener('keydown',function(e){if(e.key==='Enter'&&cur<2&&e.target.tagName!=='TEXTAREA'){e.preventDefault();go()}});
F.addEventListener('submit',function(e){if(cur<2){e.preventDefault();go();return}var nm=F.elements.name,ph=F.elements.phone,ok=F.elements.tcpa_consent,d=ph.value.replace(/\\D/g,'');if(d.length===11&&d[0]==='1')d=d.slice(1);
var m=!nm.value.trim()?['Please enter your name.',nm]:(d.length!==10||/^[01]/.test(d))?['Please enter a 10-digit phone number.',ph]:!ok.checked?['Please check the box agreeing to calls and texts about your request.',ok]:null;
if(m){e.preventDefault();say(m[0]);m[1].focus();return}sub.disabled=true;sub.textContent='Sending...'});
show(0,false)}
document.querySelectorAll('[data-call]').forEach(function(a){a.addEventListener('click',function(){var f=new FormData();f.append('client_id',${JSON.stringify(c.slug)});f.append('event','call');f.append('source',s||'landing-page');f.append('timestamp',Date.now());navigator.sendBeacon&&navigator.sendBeacon('/api/client-lead',f)})})})();</script>`;
  return shell(`${c.name} | ${c.niche} in ${where}`, `${c.name}: ${niche} in ${where}. ${intro}`.slice(0, 160), body, { noindex: !!c.hidden });
}

export function renderThanks(c) {
  return shell(`Thank you | ${c.name}`, '', `<header class="cl-head"><div class="wrap"><a class="cl-name" href="/c/${esc(c.slug)}/">${esc(c.name)}</a></div></header>
<main id="main" class="section"><div class="wrap" style="max-width:640px"><h1>Thanks, we got your request</h1><p>${esc(c.name)} will contact you soon about your quote.${c.phone ? ` Need it sooner? Call <a href="tel:${esc(tel(c.phone))}">${esc(c.phone)}</a>.` : ''}</p><p><a class="btn btn-secondary" href="/c/${esc(c.slug)}/">Back to ${esc(c.name)}</a></p></div></main>`, { noindex: true });
}

// The client's own numbers page, opened with their private link.
export function renderDashboard(c, s, leads) {
  const n = (v) => Number(v || 0).toLocaleString('en-US');
  const fmt = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return shell(`Your leads | ${c.name}`, '', `<header class="cl-head"><div class="wrap"><span class="cl-name">${esc(c.name)}: your leads</span></div></header>
<main id="main" class="section"><div class="wrap"><p class="muted">Last ${s.days} days. Updates every time someone fills in your form or taps your call button.</p>
<div class="grid-3" style="gap:12px;margin:0 0 20px">${[['Page visits', n(s.views)], ['Quote requests', n(s.leads)], ['Call button taps', n(s.calls)], ['Visitors who reached out', s.rate == null ? '–' : `${s.rate}%`], ['Sent to your CRM', `${n(s.crmOk)}${s.crmFail ? ` (${n(s.crmFail)} waiting)` : ''}`], ['Time to reach your CRM', s.avgMs == null ? '–' : `${(s.avgMs / 1000).toFixed(1)} sec`]].map(([k, v]) => `<div class="panel"><p class="muted" style="margin:0">${esc(k)}</p><p style="font-size:1.8rem;font-weight:800;margin:4px 0 0">${esc(v)}</p></div>`).join('')}</div>
<h2>Recent requests</h2>${leads.length ? `<div style="overflow-x:auto"><table class="table" style="width:100%"><thead><tr><th>When</th><th>What</th><th>Name</th><th>Phone</th><th>Email</th><th>Source</th></tr></thead><tbody>${leads.map((l) => `<tr><td>${esc(fmt(l.at))}</td><td>${l.event === 'call' ? 'Tapped call' : esc(l.fields.service || 'Quote request')}</td><td>${esc(l.fields.name || '')}</td><td>${l.fields.phone ? `<a href="tel:${esc(tel(l.fields.phone))}">${esc(l.fields.phone)}</a>` : ''}</td><td>${esc(l.fields.email || '')}</td><td>${esc(l.source)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No requests yet.</p>'}
<p class="small muted" style="margin-top:24px">Keep this link private: anyone with it can see your leads. Questions? Contact Revantage KC.</p></div></main>${LEGAL_FOOT}`, { noindex: true });
}
