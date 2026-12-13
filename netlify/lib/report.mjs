// Builds the email report a customer receives: HTML with inline styles (so it
// survives being pasted into Gmail or Outlook) plus a plain-text version.
// What is included depends on the customer's plan, matching the pricing page:
//   Starter       weekly; short summaries, reasons and a deadline list
//   Professional  daily; adds eligibility checks, score breakdown, reminders
//   Enterprise    Professional plus state grouping, team list, share link
//   no plan       a free sample, with a nudge towards the plans
import { esc } from './core.mjs';
import { INDUSTRY_LABELS } from './match.mjs';
import { subLeadsHtml } from './awards.mjs';
import { strengthTag, STRENGTH_LABEL, leadStrength } from './emails.mjs';
import { reachHtml, reachText } from './reach.mjs';

const TZ = 'America/Chicago';
const C = { navy: '#0f172a', accent: '#0369a1', ink: '#1e293b', mute: '#475569', line: '#e2e8f0', soft: '#f1f5f9', good: '#047857', goodBg: '#ecfdf5', warn: '#92400e', warnBg: '#fffbeb', bad: '#b91c1c', badBg: '#fef2f2', info: '#eff6ff' };
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const dt = (iso, opt) => new Date(iso).toLocaleString('en-US', { timeZone: TZ, ...opt });
const dueLong = (iso) => iso ? dt(iso, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : 'Not published';
const dueShort = (iso) => iso ? dt(iso, { month: 'short', day: 'numeric' }) : '';
const money = (n) => n >= 1e6 ? `$${(n / 1e6).toFixed(n % 1e6 >= 1e5 ? 1 : 0)}M` : n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${n}`;
const value = (o) => o.valueMin == null && o.valueMax == null ? 'Not published'
  : o.valueMax != null && o.valueMin != null && o.valueMax !== o.valueMin ? `${money(o.valueMin)} to ${money(o.valueMax)}` : money(o.valueMin ?? o.valueMax);
const place = (o) => [o.city, o.state].filter(Boolean).join(', ') || 'Not published';
const daysTo = (iso, now) => Math.ceil((new Date(iso).getTime() - now) / 86400e3);
const clip = (s, n) => s.length > n ? s.slice(0, s.lastIndexOf(' ', n) > n * 0.6 ? s.lastIndexOf(' ', n) : n).trim() + '…' : s;
const usd = (n) => '$' + Number(n).toLocaleString('en-US');

/* ---- turning match notes into plain English for the customer ---- */
function reasons(m, p, full) {
  const out = [];
  for (const x of m.parts) {
    if (x.status !== 'good' && x.status !== 'partial') continue;
    if (x.factor === 'Industry') {
      const label = INDUSTRY_LABELS[p.industry];
      out.push(x.points >= 30 ? 'Exactly the kind of work you do' : label && p.industry !== 'other' && /^Fits/.test(x.note) ? `Fits your ${label.toLowerCase()} work` : 'Close to the work you do');
    } else if (x.factor === 'Services' && x.status === 'good') {
      const w = x.note.replace(/^Mentions /, '').split(', ').map((s) => `“${s}”`);
      out.push(`The listing mentions ${w.length > 1 ? w.slice(0, -1).join(', ') + ' and ' + w.at(-1) : w[0]}, which match your services`);
    } else if (x.factor === 'Location') out.push(x.note);
    else if (x.factor === 'Project size' && x.status === 'good') out.push('Fits the contract sizes you want');
    else if (!full && x.factor === 'Certifications' && x.status === 'good' && !/Open to all/.test(x.note)) out.push(x.note.replace(' matches your certifications', ', which you qualify for'));
  }
  return out;
}

function eligibility(m, p, o, now) {
  const rows = [];
  const cert = m.parts.find((x) => x.factor === 'Certifications');
  if (cert?.status === 'good') rows.push([true, /Open to all/.test(cert.note) ? 'Open to all businesses, no certification needed' : cert.note.replace(' matches your certifications', ': you qualify')]);
  else if (cert?.status === 'poor') rows.push([false, `Set aside for ${o.setAside || o.setAsideCode}. That certification is not on your profile`]);
  else if (cert) rows.push([false, `Confirm you qualify for the set-aside: ${o.setAside || o.setAsideCode}`]);
  if (o.level === 'Federal') rows.push([[].concat(p.certifications || []).includes('sam'), [].concat(p.certifications || []).includes('sam') ? 'Your SAM.gov registration is on file' : 'Federal bids need an active SAM.gov registration (free at sam.gov)']);
  const ins = Number(String(p.insurance_amount || '').replace(/[$,\s]/g, '')) || 0;
  if (o.insuranceMin != null) rows.push(ins >= o.insuranceMin ? [true, `Your liability coverage meets the ${usd(o.insuranceMin)} minimum`] : [false, `Requires ${usd(o.insuranceMin)} liability coverage${ins ? `. Your profile shows ${usd(ins)}` : ''}`]);
  if (o.bonding) rows.push(Number(String(p.bonding_capacity || '').replace(/[$,\s]/g, '')) > 0 ? [true, 'A bond is required, and your profile shows bonding capacity'] : [false, 'A bid or performance bond is required']);
  if (o.meetingDate) { const d = daysTo(o.meetingDate, now); rows.push([false, d >= 0 ? `Mandatory pre-bid meeting ${dueLong(o.meetingDate)}. You must attend to bid` : 'The mandatory pre-bid meeting has passed']); }
  return rows;
}

function flags(m, o, now) {
  const f = [];
  if (o.deadline) { const d = daysTo(o.deadline, now); if (d <= 7) f.push(d <= 0 ? 'Due today' : `Due in ${d} day${d === 1 ? '' : 's'}`); }
  if (o.meetingDate && daysTo(o.meetingDate, now) >= 0) f.push('Pre-bid meeting required');
  if (o.bonding) f.push('Bond required');
  for (const b of m.barriers) if (!/deadline has passed|meeting has passed/.test(b)) f.push(b);
  return [...new Set(f)];
}

/* ---- pieces of HTML ---- */
const chip = (t, fg, bg) => `<span style="display:inline-block;background:${bg};color:${fg};font-size:12px;font-weight:700;padding:3px 9px;border-radius:999px;margin:0 6px 4px 0">${esc(t)}</span>`;
const fitChip = (s) => s >= 75 ? chip('Strong match', C.good, C.goodBg) : s >= 55 ? chip('Good match', C.accent, C.info) : chip('Worth a look', C.mute, C.soft);
const dueChip = (iso, now) => { if (!iso) return chip('Deadline not published', C.mute, C.soft); const d = daysTo(iso, now); const [fg, bg] = d <= 7 ? [C.bad, C.badBg] : d <= 14 ? [C.warn, C.warnBg] : [C.mute, C.soft]; return chip(d <= 0 ? 'Due today' : `Due in ${d} day${d === 1 ? '' : 's'}`, fg, bg); };
const button = (t, href, primary = true) => `<a href="${esc(href)}" target="_blank" style="display:inline-block;${primary ? `background:${C.accent};color:#ffffff` : `background:#ffffff;color:${C.accent};border:1px solid ${C.accent}`};text-decoration:none;font-weight:600;font-size:14px;padding:10px 16px;border-radius:8px;margin:0 8px 8px 0">${esc(t)}</a>`;
const label = (t, color = C.navy) => `<p style="margin:0 0 4px;font-size:13px;font-weight:700;color:${color}">${esc(t)}</p>`;
const box = (html, bg = C.soft, color = C.ink) => `<div style="background:${bg};border-radius:8px;padding:10px 12px;margin:0 0 12px;font-size:14px;color:${color}">${html}</div>`;

export function buildReport(customer, allMatches, opts = {}) {
  // The same contract is sometimes posted twice (an amendment gets a new id).
  const seen = new Set();
  const matches = allMatches.filter((m) => { const k = `${String(m.opp.title || '').toLowerCase().trim()}|${m.opp.deadline || ''}|${String(m.opp.agency || '').toLowerCase()}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const now = (opts.now || new Date()).getTime();
  const site = (opts.siteUrl || '').replace(/\/$/, '');
  const notes = opts.notes || {};
  const sender = { name: 'Adam', email: 'revantagekc@gmail.com', phone: '', ...(opts.sender || {}) };
  const plan = ['starter', 'professional', 'enterprise'].includes(customer.plan) ? customer.plan : 'sample';
  const full = plan === 'professional' || plan === 'enterprise';
  const p = customer.profile || {};
  const who = p.contact_name ? p.contact_name.trim().split(/\s+/)[0] : 'there';
  const biz = p.business_name || customer.email;
  const n = matches.length;
  const detail = (o) => site ? `${site}/contract.html?id=${encodeURIComponent(o.id)}` : o.url;
  const sorted = matches.filter((m) => m.opp.deadline).sort((a, b) => a.opp.deadline.localeCompare(b.opp.deadline));
  const first = sorted[0]?.opp.deadline;
  const total = matches.reduce((s, m) => s + (m.opp.valueMax ?? m.opp.valueMin ?? 0), 0);
  const kicker = plan === 'sample' ? 'Free sample' : plan === 'starter' ? `Weekly report · ${dt(now, { month: 'short', day: 'numeric' })}` : `Daily alert · ${dt(now, { weekday: 'short', month: 'short', day: 'numeric' })}`;
  const s = n === 1 ? '' : 's';
  const opening = opts.intro?.trim() || (!n ? `I checked new listings for ${biz} and found nothing that fits well this time. I will keep looking.`
    : plan === 'sample' && opts.leadsFirst && (opts.leads || []).length ? `Here is your free sample: early private job leads near you, plus ${n} open government contract${s} that ${n === 1 ? 'fits' : 'fit'} ${biz.replace(/\.$/, '')}. I checked ${n === 1 ? 'it' : 'each one'} by hand.`
    : plan === 'sample' ? `Here is your free sample: ${n} open government contract${s} that ${n === 1 ? 'fits' : 'fit'} ${biz.replace(/\.$/, '')}. I checked ${n === 1 ? 'it' : 'each one'} by hand.`
    : plan === 'starter' ? `Here ${n === 1 ? 'is this week\'s best contract' : `are this week's ${n} best contracts`} for ${biz}. I checked ${n === 1 ? 'it' : 'each one'} by hand before sending it.`
    : `${n} new contract${s} that ${n === 1 ? 'fits' : 'fit'} ${biz.replace(/\.$/, '')}. I checked ${n === 1 ? 'it' : 'each one'} by hand before sending it.`);

  const card = (m) => {
    const o = m.opp;
    const why = reasons(m, p, full).slice(0, full ? 4 : 2);
    const summary = String(notes[o.id] || o.summary || '').trim();
    const el = full ? eligibility(m, p, o, now) : [];
    const fl = flags(m, o, now);
    const facts = [['Buyer', o.agency], ['Where', place(o)], ['Due', dueLong(o.deadline)], ['Value', value(o)], ...(full && o.solNumber ? [['Bid no.', o.solNumber]] : [])];
    const k = o.contact && (o.contact.phone || o.contact.email) ? o.contact : null;
    const kTel = k?.phone ? `tel:${String(k.phone).replace(/[^\d+]/g, '').replace(/^(\d{10})$/, '+1$1')}` : '';
    const contactHtml = k ? `<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:10px 12px;margin:0 0 12px;font-size:14px"><span style="display:block;font-size:11px;font-weight:800;letter-spacing:.04em;color:${C.accent};text-transform:uppercase;margin:0 0 3px">Who to contact</span>${k.name ? `<strong>${esc(k.name)}</strong>${k.title ? `, ${esc(k.title)}` : ''}<br>` : ''}${k.phone ? `<a href="${esc(kTel)}" style="color:${C.accent};font-weight:700">${esc(k.phone)}</a>` : ''}${k.phone && k.email ? ' · ' : ''}${k.email ? `<a href="mailto:${esc(k.email)}" style="color:${C.accent}">${esc(k.email)}</a>` : ''}</div>` : '';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${C.line};border-radius:12px;margin:0 0 16px;border-collapse:separate"><tr><td style="padding:18px 20px">
<p style="margin:0 0 6px">${fitChip(m.score)}${dueChip(o.deadline, now)}</p>
<h2 style="margin:0 0 10px;font-size:18px;line-height:1.3;color:${C.navy}">${esc(o.title)}</h2>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:14px;margin:0 0 12px;border-collapse:collapse">${facts.map(([k, v]) => `<tr><td style="padding:3px 12px 3px 0;color:${C.mute};width:64px;vertical-align:top">${k}</td><td style="padding:3px 0;color:${C.ink}">${esc(v)}</td></tr>`).join('')}</table>
${contactHtml}${summary ? box(`<strong>What they want:</strong> ${esc(full ? summary : clip(summary, 180))}`) : ''}
${why.length ? label('Why it fits you', C.good) + `<ul style="margin:0 0 12px;padding-left:18px;font-size:14px;color:${C.ink}">${why.map((w) => `<li style="margin:0 0 3px">${esc(w)}</li>`).join('')}</ul>` : ''}
${el.length ? label('Can you bid?') + `<ul style="list-style:none;margin:0 0 12px;padding:0;font-size:14px">${el.map(([ok, t]) => `<li style="margin:0 0 4px;color:${C.ink}"><span style="color:${ok ? C.good : C.warn};font-weight:700">${ok ? '&#10003;' : '!'}</span>&nbsp; ${esc(t)}</li>`).join('')}</ul>` : ''}
${full ? label(`Score breakdown: ${m.score}/100`) + `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:13px;margin:0 0 12px;border-collapse:collapse">${m.parts.map((x) => { const r = x.max ? x.points / x.max : 0; return `<tr><td style="padding:2px 8px 2px 0;color:${C.mute};width:140px">${esc(x.factor)}</td><td style="padding:2px 0"><div style="background:${C.soft};border-radius:4px;height:8px"><div style="background:${r >= 0.7 ? C.good : r >= 0.4 ? '#d97706' : C.bad};height:8px;border-radius:4px;width:${Math.max(2, Math.round(r * 100))}%"></div></div></td><td style="padding:2px 0 2px 8px;color:${C.ink};width:44px;text-align:right">${esc(x.points)}/${x.max}</td></tr>`; }).join('')}</table>` : ''}
${fl.length ? box(`<strong>Heads up:</strong> ${fl.map(esc).join(' · ')}`, C.warnBg, C.warn) : ''}
${detail(o) ? button('See the full contract', detail(o)) : ''}${full && o.url && site ? button('Official notice', o.url, false) : ''}
</td></tr></table>`;
  };

  const stat = (v, l) => `<td style="padding:12px 6px;text-align:center;width:33%"><div style="font-size:22px;font-weight:800;color:${C.navy}">${esc(v)}</div><div style="font-size:12px;color:${C.mute}">${esc(l)}</div></td>`;
  const strip = n ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.soft};border-radius:12px;margin:0 0 20px"><tr>${stat(n, n === 1 ? 'new contract' : 'new contracts')}${stat(first ? dueShort(first) : '—', 'first one due')}${stat(total ? money(total) : '—', total ? 'combined value' : 'value not published')}</tr></table>` : '';

  // Enterprise: group by state when the contracts span more than one.
  const states = [...new Set(matches.map((m) => m.opp.state || 'Other'))];
  const body = plan === 'enterprise' && states.length > 1
    ? states.map((st) => { const list = matches.filter((m) => (m.opp.state || 'Other') === st); return `<p style="margin:22px 0 10px;font-size:13px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:${C.mute}">${esc(STATE_NAMES[st] || st)} · ${list.length}</p>${list.map(card).join('')}`; }).join('')
    : matches.map(card).join('');

  const reminders = full ? (opts.reminders || []).filter((r) => r.deadline) : [];
  const team = plan === 'enterprise' ? String(p.team || '').split(/[\s,;]+/).filter((e) => e.includes('@')).slice(0, 10) : [];
  const deadlineRows = plan === 'starter' ? [...matches.map((m) => ({ title: m.opp.title, deadline: m.opp.deadline })), ...(opts.upcoming || []).map((r) => ({ ...r, earlier: true }))].filter((r) => r.deadline).sort((a, b) => a.deadline.localeCompare(b.deadline)) : [];
  const shareUrl = plan === 'enterprise' ? opts.shareUrl : '';
  // Private jobs from KC public records that fit the customer's trade. Free
  // samples get a short taste with house numbers hidden.
  const block = (a) => String(a || '').replace(/^(\d+)(\d{2})\b/, (_, h) => `${h}00 block of`).replace(/^(\d{1,2})\b(?! block)/, 'Block of');
  const noRepeat = (type, title) => { const t = String(title || ''); return type && t.toLowerCase().startsWith(String(type).toLowerCase()) ? t.slice(type.length).replace(/^[\s:,–-]+/, '') : t; };
  const leads = (opts.leads || []).slice(0, plan === 'sample' ? 3 : 6).map((l) => ({ ...l, title: noRepeat(l.type, l.title), where: plan === 'sample' ? block(l.address) : l.address }));
  const leadsHtml = leads.length ? `<p style="margin:26px 0 4px;font-size:17px;font-weight:800;color:${C.navy}">Early private job leads near you</p>
<p style="margin:0 0 10px;font-size:14px;color:${C.mute}">From Kansas City area public records this week: properties that will likely need your kind of work soon. These are not posted jobs. Reach out first, before the owner starts looking.</p>
${leads.map((l) => `<div style="border:1px solid ${C.line};border-radius:10px;padding:12px 14px;margin:0 0 10px"><p style="margin:0;font-size:12px;font-weight:700;color:${C.accent};text-transform:uppercase">${esc(l.type)}${strengthTag(l)}</p>${l.title ? `<p style="margin:2px 0 0;font-weight:700;color:${C.navy}">${esc(l.title)}</p>` : ''}${l.where ? `<p style="margin:2px 0 0;font-size:14px">${plan === 'sample' ? esc(l.where) : `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.where)}" style="color:${C.ink}">${esc(l.where)}</a>`}</p>` : ''}${l.tip ? `<p style="margin:6px 0 0;font-size:14px">${esc(l.tip)}</p>` : ''}${plan === 'sample' ? '' : reachHtml(l, C)}</div>`).join('')}
${plan === 'sample' ? box(`<strong>Want every early lead in your trade?</strong> Full addresses and how to reach each one (the builder, developer or owner), sent to you as they come in. Leads only is $19 a month, and every plan includes them.${site ? ` <a href="${esc(site)}/pricing.html" style="color:${C.accent};font-weight:700">See the plans</a>` : ''}`, C.info) : ''}` : '';
  const subs = plan === 'sample' ? [] : (opts.subs || []).slice(0, 3);
  const subsHtml = subLeadsHtml(subs, C);
  const manage = opts.portalUrl || (site ? `${site}/pricing.html#manage` : '');

  const html = `<div style="font-family:${FONT};max-width:640px;margin:0 auto;color:${C.ink};line-height:1.55">
<div style="background:${C.navy};color:#ffffff;padding:18px 22px;border-radius:12px 12px 0 0"><strong style="font-size:17px">Revantage <span style="color:#7dd3fc">KC</span></strong><span style="float:right;color:#cbd5e1;font-size:13px;line-height:26px">${esc(kicker)}</span></div>
<div style="padding:22px 4px 4px">
${team.length ? box(`Also sent to your team: ${team.map(esc).join(', ')}`, C.soft, C.mute) : ''}
${reminders.length ? `<div style="border:1px solid ${C.line};border-left:4px solid ${C.bad};border-radius:8px;padding:14px 16px;margin:0 0 20px">${label('Deadline reminders')}<ul style="margin:0;padding-left:18px;font-size:14px">${reminders.map((r) => { const d = daysTo(r.deadline, now); return `<li style="margin:0 0 3px"><strong>${d <= 0 ? 'Due today' : `Due in ${d} day${d === 1 ? '' : 's'}`}:</strong> ${r.url ? `<a href="${esc(r.url)}" target="_blank" style="color:${C.accent}">${esc(r.title)}</a>` : esc(r.title)}${r.sentAt ? ` <span style="color:${C.mute}">(sent ${esc(dueShort(r.sentAt))})</span>` : ''}</li>`; }).join('')}</ul></div>` : ''}
<p style="margin:0 0 6px;font-size:16px">Hi ${esc(who)},</p>
<p style="margin:0 0 18px;font-size:15px">${esc(opening)}</p>
${plan !== 'sample' && site ? `<p style="margin:0 0 20px">${button('Open your dashboard', `${site}/my.html`)}</p><p style="margin:-12px 0 20px;font-size:13px;color:${C.mute}">See every lead and contract in one place, mark the ones you win, and update what you do. Sign in with this email address.</p>` : ''}
${opts.leadsFirst ? `${leadsHtml}
<div style="height:14px"></div>${strip}${body}` : `${strip}${body}
${leadsHtml}`}
${subsHtml}
${deadlineRows.length ? `<p style="margin:22px 0 8px;font-size:15px;font-weight:700;color:${C.navy}">Deadline list</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-collapse:collapse;margin:0 0 8px">${deadlineRows.map((r) => `<tr><td style="padding:8px 0;border-bottom:1px solid ${C.line};width:80px;font-weight:700;color:${C.navy};vertical-align:top">${esc(dueShort(r.deadline))}</td><td style="padding:8px 0;border-bottom:1px solid ${C.line}">${esc(r.title)}${r.earlier ? ` <span style="color:${C.mute}">(sent earlier)</span>` : ''}</td></tr>`).join('')}</table>` : ''}
${shareUrl ? `<div style="text-align:center;margin:12px 0 8px">${button('View or download this report (PDF)', shareUrl)}</div><p style="margin:0 0 16px;font-size:13px;color:${C.mute};text-align:center">Forward this link to anyone on your team: <a href="${esc(shareUrl)}" style="color:${C.accent}">${esc(shareUrl)}</a></p>` : ''}
${full ? box(`<strong>Question about a solicitation?</strong> Reply with the contract name and your question. I will dig through the documents and get back to you${plan === 'enterprise' ? ' the same business day' : ' within one business day'}.`, C.info) : ''}
${plan === 'enterprise' ? box(`<strong>Priority support:</strong> ${sender.phone ? `Call or text me directly at ${esc(sender.phone)}.` : 'Reply any time.'} Enterprise questions are answered first.`, C.info) : ''}
${plan !== 'sample' && opts.refUrl ? box(`<strong>Know a business that could use this?</strong> Send them your link. When they subscribe, you both get a month free: <a href="${esc(opts.refUrl)}" style="color:${C.accent}">${esc(opts.refUrl)}</a>`, C.soft) : ''}
${plan === 'sample' && n ? box(`<strong>Want contracts like these every week?</strong> Plans start at $49 a month, and every match is checked by hand like these were.${site ? ` <a href="${esc(site)}/pricing.html" style="color:${C.accent};font-weight:700">See the plans</a>` : ''}`, C.info) : ''}
<div style="border-top:1px solid ${C.line};margin:24px 0 0;padding:18px 0 0;font-size:15px">
<p style="margin:0 0 10px">${n ? 'Want help putting a bid together on any of these? Just reply to this email.' : 'Questions? Just reply to this email.'}</p>
<p style="margin:0;font-weight:700;color:${C.navy}">${esc(sender.name)}</p><p style="margin:0;color:${C.mute};font-size:14px">${['Revantage KC', sender.phone, sender.email].filter(Boolean).map(esc).join(' · ')}</p>
</div>
<p style="margin:24px 0 0;font-size:12px;color:#64748b">${plan === 'sample' ? `You received this free sample because you asked for one.` : `You get this ${plan === 'starter' ? 'every week' : 'every weekday'} on the ${plan[0].toUpperCase() + plan.slice(1)} plan for ${esc(biz)}.${manage ? ` <a href="${esc(manage)}" style="color:${C.accent}">Manage your plan</a>` : ''}${site ? ` · <a href="${esc(site)}/my.html" style="color:${C.accent}">Your dashboard</a> · <a href="${esc(site)}/welcome.html" style="color:${C.accent}">Update your business profile</a>` : ''}`}<br>Match notes are guidance, not eligibility rulings. Always confirm requirements in the official notice. Revantage KC is a private company, not a government agency.</p>
</div></div>`;

  const line = (t) => `   ${t}`;
  const GOV_TEXT = [
    ...matches.flatMap((m, i) => {
      const o = m.opp; const summary = String(notes[o.id] || o.summary || '').trim();
      return [`${i + 1}. ${o.title}`, line(`Buyer: ${o.agency}`), line(`Where: ${place(o)}`), line(`Due: ${dueLong(o.deadline)}`), line(`Value: ${value(o)}`),
        ...(summary ? [line(`What they want: ${full ? summary : clip(summary, 180)}`)] : []),
        ...reasons(m, p, full).slice(0, full ? 4 : 2).map((r) => line(`+ ${r}`)),
        ...(full ? eligibility(m, p, o, now).map(([ok, t]) => line(`${ok ? 'OK' : '!'} ${t}`)) : []),
        ...flags(m, o, now).map((f) => line(`Heads up: ${f}`)),
        ...(o.contact && (o.contact.phone || o.contact.email) ? [line(`Contact: ${[o.contact.name, o.contact.phone, o.contact.email].filter(Boolean).join(', ')}`)] : []),
        ...(detail(o) ? [line(`Details: ${detail(o)}`)] : []), ''];
    })
  ];
  const LEAD_TEXT = [
    ...(leads.length ? ['EARLY PRIVATE JOB LEADS NEAR YOU (from public records, not posted jobs)', ...leads.map((l) => `- [${STRENGTH_LABEL[leadStrength(l)]}] ${l.type}${l.title ? `: ${l.title}` : ''}${l.where ? `, ${l.where}` : ''}${plan === 'sample' ? '' : `\n  ${reachText(l)}`}`), ...(plan === 'sample' && site ? [`Every early lead in your trade, from $19 a month: ${site}/pricing.html`] : []), ''] : [])
  ];
  const text = [`Revantage KC: ${kicker}`, '', `Hi ${who},`, '', opening, '',
    ...(plan !== 'sample' && site ? [`Your dashboard (every lead and contract in one place; sign in with this email): ${site}/my.html`, ''] : []),
    ...reminders.flatMap((r, i) => [...(i ? [] : ['DEADLINE REMINDERS']), `- ${r.title}: due ${dueLong(r.deadline)}`, ...(i === reminders.length - 1 ? [''] : [])]),
    ...(opts.leadsFirst ? [] : GOV_TEXT),
    ...LEAD_TEXT,
    ...(opts.leadsFirst ? GOV_TEXT : []),
    ...(subs.length ? ['WINNERS WHO MAY NEED A SUBCONTRACTOR (reply and I will introduce you)', ...subs.map((a) => `- ${a.winner} won ${a.opp.title} (${a.opp.agency})${a.amount ? `, ${a.amount}` : ''}`), ''] : []),
    ...(deadlineRows.length ? ['DEADLINE LIST', ...deadlineRows.map((r) => `${dueShort(r.deadline)}  ${r.title}${r.earlier ? ' (sent earlier)' : ''}`), ''] : []),
    ...(shareUrl ? [`View or download this report: ${shareUrl}`, ''] : []),
    ...(plan !== 'sample' && opts.refUrl ? [`Know a business that could use this? Send them your link. When they subscribe, you both get a month free: ${opts.refUrl}`, ''] : []),
    ...(plan === 'sample' && n && site ? [`Want contracts like these every week? Plans start at $49 a month: ${site}/pricing.html`, ''] : []),
    n ? 'Want help putting a bid together on any of these? Just reply to this email.' : 'Questions? Just reply to this email.', '',
    sender.name, ['Revantage KC', sender.phone, sender.email].filter(Boolean).join(' · '), '',
    'Match notes are guidance, not eligibility rulings. Always confirm requirements in the official notice.'].join('\n');

  const subject = !n ? `No strong matches for ${biz} this time`
    : plan === 'sample' ? `Your free contract matches: ${n} for ${biz}`
    : plan === 'starter' ? `Your weekly contracts: ${n} for ${biz}${first ? `, first due ${dueShort(first)}` : ''}`
    : `${n} new contract${s} for ${biz}${first ? `, first due ${dueShort(first)}` : ''}`;
  return { html, text, subject };
}

const STATE_NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
