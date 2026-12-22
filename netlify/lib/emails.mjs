// Emails that go out automatically or in bulk: the free weekly "KC jobs this
// week" list and the private lead alerts for paying customers. Every message
// carries a one-click unsubscribe link and, when MAILING_ADDRESS is set, the
// business postal address (US CAN-SPAM rules ask for both in marketing email).
import { photoUrl } from './intake.mjs';
import crypto from 'node:crypto';
import { esc } from './core.mjs';
import { INDUSTRY_LABELS } from './match.mjs';
import { reachHtml, reachText } from './reach.mjs';
import { fitTrades, projectKey } from './tradefit.mjs';

const C = { ink: '#0f172a', text: '#334155', muted: '#64748b', line: '#e2e8f0', accent: '#0369a1', soft: '#f0f9ff' };
const KC_STATES = new Set(['MO', 'KS']);

/* ---------- unsubscribe links ---------- */
const secret = () => process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || 'dev';
export const unsubSig = (list, email) => crypto.createHmac('sha256', secret()).update(`unsub|${list}|${email}`).digest('base64url').slice(0, 24);
export const unsubUrl = (site, list, email) => `${site}/api/unsubscribe?l=${list}&e=${encodeURIComponent(email)}&s=${unsubSig(list, email)}`;

/* ---------- how sure we are that a lead needs work ----------
   likely:   the owner was ordered or forced to fix something, or a problem
             was reported (repair orders, 311 reports, dangerous buildings,
             demolitions). Nobody may be hired yet.
   possible: something is happening that usually leads to hiring, but the
             timing is unknown or a builder may already be lined up (new
             businesses, new homes, development plans, remodels).
   None of these are posted jobs: they are early signs from public records. */
const LIKELY = /order|reported|backup|leak|sidewalk|inspection|violation|overgrown|trash on|rats|dangerous|damaged|cleanout|smell|torn down|demolition|hail|tornado|wind damage|flooding|heavy snow|ice storm/i;
export const leadStrength = (l) => l.strength || (LIKELY.test(`${l.type || ''}`) ? 'likely' : 'possible');
export const STRENGTH_LABEL = { likely: 'Likely need', possible: 'Possible need' };
const tag = (l) => { const k = leadStrength(l); return `<span style="display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:bold;text-transform:none;${k === 'likely' ? 'background:#dcfce7;color:#166534' : 'background:#f1f5f9;color:#475569'}">${STRENGTH_LABEL[k]}</span>`; };
export const strengthTag = tag;

/* ---------- which leads fit a customer ---------- */
const ALIAS = { facilities: ['cleaning'], environmental: ['waste'], professional: [], supplies: [] };
export function tradesFor(profile = {}) {
  const ind = profile.industry || '';
  return new Set([ind, ...(ALIAS[ind] || [])].filter(Boolean));
}
export function leadsFor(profile, items) {
  const t = tradesFor(profile);
  if (!t.size) return [];
  const own = (l) => (l.trades || []).some((x) => t.has(x));
  const hit = items.filter((l) => fitTrades(l).some((x) => t.has(x)));
  // One card per project: skip a widened general upload when its trade copy is also in the list.
  const copies = new Set(hit.filter((l) => l.uploaded && own(l)).map(projectKey));
  return hit.filter((l) => own(l) || !l.uploaded || !copies.has(projectKey(l)));
}

/* ---------- open public jobs for the weekly email ---------- */
export function openJobs(opps, now = Date.now()) {
  return opps.filter((o) => !o.private && o.deadline && new Date(o.deadline) > now && (o.id.startsWith('loc-') || o.id.startsWith('man-') || KC_STATES.has(o.state)))
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
}

const day = (d) => new Date(d).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' });
function shell(title, inner, footer) {
  return `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:${C.text}">
<div style="max-width:620px;margin:0 auto;padding:24px 16px">
<div style="background:#fff;border:1px solid ${C.line};border-radius:12px;padding:24px">
<p style="margin:0 0 4px;font-size:13px;color:${C.accent};font-weight:bold">Revantage KC</p>
<h1 style="margin:0 0 12px;font-size:22px;color:${C.ink}">${esc(title)}</h1>
${inner}
</div>
<p style="margin:16px 4px 0;font-size:12px;color:${C.muted};line-height:1.5">${footer}</p>
</div></body></html>`;
}
function footerHtml({ why, unsub, address }) {
  return `${esc(why)} <a href="${esc(unsub)}" style="color:${C.accent}">Unsubscribe</a>.${address ? `<br>Revantage KC · ${esc(address)}` : ''}<br>Revantage KC is a private company, not a government agency.`;
}
const footerText = ({ why, unsub, address }) => `${why} Unsubscribe: ${unsub}${address ? `\nRevantage KC · ${address}` : ''}`;

/* The free weekly list. `jobs` is openJobs(); `leadCount` is how many
   private leads we found this week (a teaser for the paid plans). */
export function buildWeekly({ jobs, leadCount = 0, site, unsub, address = '', trade = '', now = new Date(), tradeOf = () => 'other' }) {
  const mine = trade ? jobs.filter((o) => tradeOf(o.naics) === trade) : [];
  const soon = jobs.filter((o) => new Date(o.deadline) - now <= 14 * 86400e3);
  const pick = [...mine.slice(0, 6), ...soon.filter((o) => !mine.includes(o))].slice(0, 12);
  const label = INDUSTRY_LABELS[trade] || '';
  const link = (o) => `${site}/contract.html?id=${encodeURIComponent(o.id)}`;
  const rows = pick.map((o) => `<tr><td style="padding:10px 0;border-top:1px solid ${C.line}"><a href="${esc(link(o))}" style="color:${C.ink};font-weight:bold;text-decoration:none">${esc(o.title)}</a><br><span style="font-size:13px;color:${C.muted}">${esc(o.agency || '')}${o.city ? ` · ${esc(o.city)}` : ''}</span></td><td style="padding:10px 0 10px 12px;border-top:1px solid ${C.line};white-space:nowrap;font-size:13px;vertical-align:top">Due ${day(o.deadline)}</td></tr>`).join('');
  const subject = `KC jobs this week: ${jobs.length} open government jobs${pick[0] ? `, first due ${day(pick[0].deadline)}` : ''}`;
  const intro = `There are <b>${jobs.length}</b> government jobs open around Kansas City right now. Here are ${mine.length ? `the ones in ${esc(label.toLowerCase())}, plus ` : ''}the others closing in the next two weeks.`;
  const teaser = leadCount ? `<div style="margin:20px 0 0;padding:14px 16px;background:${C.soft};border-radius:8px;font-size:14px"><b>Private work too:</b> we also found ${leadCount} early leads for private work this week (new businesses, remodels, new homes and property repairs). Plans start at $19 a month. <a href="${site}/pricing.html" style="color:${C.accent}">See plans</a></div>` : '';
  const html = shell('KC jobs this week', `<p style="margin:0 0 12px;line-height:1.5">${intro}</p>
<table style="width:100%;border-collapse:collapse;font-size:14px">${rows || `<tr><td>No jobs are closing soon. See the full list below.</td></tr>`}</table>
<p style="margin:18px 0 0"><a href="${site}/jobs.html" style="display:inline-block;background:${C.accent};color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">See all ${jobs.length} open jobs</a></p>
<p style="margin:16px 0 0;font-size:14px;line-height:1.5">Want me to pick the ones that fit your business? <a href="${site}/free-search.html" style="color:${C.accent}">Get a free contract search</a>. Takes 3 minutes.</p>${teaser}
<p style="margin:18px 0 0;font-size:14px">– ${esc(process.env.SENDER_NAME || 'Adam')}, Revantage KC</p>`,
  footerHtml({ why: 'You get this because you signed up for the weekly KC jobs list.', unsub, address }));
  const text = [`KC jobs this week`, '', `${jobs.length} government jobs are open around Kansas City.`, '',
    ...pick.map((o) => `- ${o.title} (${o.agency || ''}), due ${day(o.deadline)}\n  ${link(o)}`), '',
    `All open jobs: ${site}/jobs.html`, `Free contract search: ${site}/free-search.html`,
    ...(leadCount ? ['', `We also found ${leadCount} early leads for private work this week. Plans from $19/month: ${site}/pricing.html`] : []), '',
    footerText({ why: 'You signed up for the weekly KC jobs list.', unsub, address })].join('\n');
  return { subject, html, text, count: pick.length };
}

/* Private leads for one paying customer. */
export function buildLeadAlert({ customer, leads, site, unsub, address = '' }) {
  const biz = customer.profile?.business_name || 'your business';
  const map = (a) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`;
  const items = leads.map((l) => `<div style="padding:12px 0;border-top:1px solid ${C.line}">
<p style="margin:0;font-size:12px;color:${C.accent};font-weight:bold;text-transform:uppercase">${esc(l.type)}${tag(l)}</p>
<p style="margin:2px 0 0;font-weight:bold;color:${C.ink}">${esc(l.title)}</p>
${l.address ? `<p style="margin:2px 0 0;font-size:14px"><a href="${esc(map(l.address))}" style="color:${C.text}">${esc(l.address)}</a></p>` : ''}
${l.tip ? `<p style="margin:6px 0 0;font-size:14px;line-height:1.45">${esc(l.tip)}</p>` : ''}
${reachHtml(l, C)}
<p style="margin:6px 0 0;font-size:12px;color:${C.muted}">${esc(l.source)}${l.date ? ` · ${day(l.date)}` : ''}${l.url ? ` · <a href="${esc(l.url)}" style="color:${C.muted}">Public record</a>` : ''}</p></div>`).join('');
  const subject = `${leads.length} new early job lead${leads.length === 1 ? '' : 's'} for ${biz}`;
  const html = shell(`New job leads for ${biz}`, `<p style="margin:0 0 8px;line-height:1.5">These are early job leads from Kansas City area public records since my last email: properties that will likely need your kind of work soon. They are not posted jobs, so nobody is taking bids yet. Reach out first, before the owner starts looking. <b>Likely need</b> means the owner was ordered to fix something or a problem was reported. <b>Possible need</b> means something new is happening there that usually leads to hiring.</p>${items}
<p style="margin:16px 0 0;font-size:14px"><a href="${site}/portal" style="color:${C.accent}">See all your leads and contracts</a></p>
<p style="margin:12px 0 0;font-size:14px">– ${esc(process.env.SENDER_NAME || 'Adam')}, Revantage KC</p>`,
  footerHtml({ why: 'You get these lead alerts with your Revantage KC plan.', unsub, address }));
  const text = [`New job leads for ${biz}`, '', ...leads.map((l) => `- [${STRENGTH_LABEL[leadStrength(l)]}] ${l.type}: ${l.title}${l.address ? `, ${l.address}` : ''}\n  ${l.tip || ''}\n  ${reachText(l)}`), '',
    `All your leads: ${site}/portal`, '', footerText({ why: 'Lead alerts come with your Revantage KC plan.', unsub, address })].join('\n');
  return { subject, html, text };
}

/* A person who asked for quotes on the Get free quotes page, passed to one
   customer. They agreed to have their request shared with local contractors. */
const WHO = { home: 'Their home', business: 'Their business', property: 'A property they manage' };
const WHEN = { soon: 'As soon as possible', month: 'Within a month', later: 'In the next few months', pricing: 'Just getting prices' };
export function buildQuoteLead({ customer, quote, tradeLabel = '' }) {
  const f = quote.fields || {};
  const biz = customer.profile?.business_name || 'your business';
  const first = String(f.name || '').trim().split(/\s+/)[0] || 'them';
  const telNum = String(f.phone || '').replace(/[^\d+]/g, '');
  const site = (process.env.SITE_URL || 'https://revantagekc.us.com').replace(/\/$/, '');
  const BUDGET = { u1k: 'Under $1,000', '1to5k': '$1,000 to $5,000', '5to15k': '$5,000 to $15,000', '15to50k': '$15,000 to $50,000', o50k: 'Over $50,000', unsure: 'Not sure yet' };
  const start = f.start_date ? new Date(`${f.start_date}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
  const rows = [['Name', f.name], ['Phone', f.phone], ['Email', f.email], ['Best way to reach', { call: 'Phone call', text: 'Text message', email: 'Email' }[f.contact_method]], ['Needs', tradeLabel || f.trade], ['Job', f.details], ['Where', f.address], ['Budget', BUDGET[f.budget]], ['Start', start], ['For', WHO[f.who] || f.who], ['When', WHEN[f.timeline] || f.timeline], ['Source', quote.source && quote.source !== 'Website' ? quote.source : '']].filter(([, v]) => v);
  const photos = (quote.photos || []).map((k) => photoUrl(site, k));
  const subject = `New customer for ${biz}: ${tradeLabel || 'quote request'} in ${f.address || 'the KC area'}`.slice(0, 150);
  const html = shell(`Someone wants a quote`, `${telNum ? `<p style="margin:0 0 4px;font-size:26px;font-weight:800"><a href="tel:${esc(telNum.length === 10 ? '+1' + telNum : telNum)}" style="color:${C.accent};text-decoration:none">&#128222; ${esc(f.phone)}</a></p>` : ''}${f.email ? `<p style="margin:0 0 12px;font-size:15px"><a href="mailto:${esc(f.email)}" style="color:${C.accent}">${esc(f.email)}</a></p>` : ''}<p style="margin:0 0 10px;line-height:1.5">This person asked on our website for quotes from local contractors and agreed to be contacted. Call them soon: most people hire whoever gets back first.</p>
<div style="border:2px solid #16a34a;border-radius:10px;padding:12px 14px">
<table cellpadding="0" cellspacing="0" style="font-size:15px;border-collapse:collapse;width:100%">${rows.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:${C.muted};vertical-align:top;width:90px">${esc(k)}</td><td style="padding:6px 0">${k === 'Phone' ? `<a href="tel:${esc(telNum)}" style="color:${C.accent};font-weight:bold">${esc(v)}</a>` : k === 'Email' ? `<a href="mailto:${esc(v)}" style="color:${C.accent}">${esc(v)}</a>` : esc(v)}</td></tr>`).join('')}</table>
<p style="margin:12px 0 0">${telNum ? `<a href="tel:${esc(telNum)}" style="display:inline-block;margin:0 6px 6px 0;padding:9px 14px;border-radius:8px;background:${C.accent};color:#ffffff;text-decoration:none;font-weight:bold">Call ${esc(first)}</a>` : ''}${f.email ? `<a href="mailto:${esc(f.email)}" style="display:inline-block;margin:0 6px 6px 0;padding:9px 14px;border-radius:8px;border:1px solid ${C.accent};color:${C.accent};text-decoration:none;font-weight:bold">Email ${esc(first)}</a>` : ''}</p></div>
${photos.length ? `<p style="margin:12px 0 0;font-size:14px"><strong>Photos of the job:</strong> ${photos.map((u, i) => `<a href="${esc(u)}" style="color:${C.accent}">Photo ${i + 1}</a>`).join(' · ')}</p>` : ''}
<p style="margin:14px 0 0;font-size:14px">Let me know how it goes. – ${esc(process.env.SENDER_NAME || 'Adam')}, Revantage KC</p>`, '');
  const text = [`Someone wants a quote`, ...(f.phone ? [`CALL: ${f.phone}`] : []), ...(f.email ? [`EMAIL: ${f.email}`] : []), '', 'This person asked on our website for quotes from local contractors and agreed to be contacted. Call them soon.', '', ...rows.map(([k, v]) => `${k}: ${v}`), ...photos.map((u, i) => `Photo ${i + 1}: ${u}`), '', `– ${process.env.SENDER_NAME || 'Adam'}, Revantage KC`].join('\n');
  return { subject, html, text };
}

