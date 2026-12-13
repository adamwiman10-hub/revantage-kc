// Two things that help a free-sample request turn into a customer:
//  1. previewFor: a quick count of what we found for a trade and city, shown
//     on the thank-you page right after the free search (city only, no
//     street addresses).
//  2. runFollowUps: automatic follow-up emails after the free sample.
//     Day 3: "did any of these look worth a bid?"
//     Day 7: "here's what came in this week in your trade"
//     Only for people who asked for a sample and haven't subscribed, never
//     more than these two, and every email has a one-click unsubscribe.
import { db, getAll, esc, PLANS, upsertCustomer } from './core.mjs';
import { rank, rankLeads, leadCity, INDUSTRY_LABELS } from './match.mjs';
import { allOpps } from './opps.mjs';
import { leadsFor, leadStrength, STRENGTH_LABEL, unsubUrl } from './emails.mjs';
import { canSendGmail, sendGmail } from './mailer.mjs';
import { MIN_SCORE } from './alerts.mjs';

const DAY = 86400e3;
// A bare profile (trade and city only) gets about 60 on almost anything,
// so only clear fits count in the preview.
const GOV_MIN = 70;

// Up to 3 examples of different kinds, a "likely need" one first.
function pickExamples(leads) {
  const out = [], types = new Set();
  for (const l of [...leads.filter((x) => leadStrength(x) === 'likely'), ...leads]) {
    if (out.length >= 3) break;
    if (types.has(l.type)) continue;
    types.add(l.type); out.push(l);
  }
  return out;
}
export function previewFor(profile, items, opps, now = Date.now()) {
  const leads = rankLeads(profile, leadsFor(profile, items), now).filter((r) => r.score >= MIN_SCORE);
  const gov = rank(profile, opps, now).filter((r) => r.score >= GOV_MIN);
  return {
    trade: INDUSTRY_LABELS[profile.industry] || '',
    leadCount: leads.length,
    likely: leads.filter((r) => leadStrength(r.lead) === 'likely').length,
    examples: pickExamples(leads.map((r) => r.lead)).map((l) => ({ type: l.type, title: l.title, city: [leadCity(l.address), (String(l.address).match(/\b(MO|KS)\b/) || [])[1]].filter(Boolean).join(', '), strength: leadStrength(l) })),
    govCount: gov.length,
  };
}

const isPaying = (c) => !!PLANS[c.plan] && ['active', 'trialing', 'past_due'].includes(c.status);
export const followUpStage = (c, now = Date.now()) => {
  if (isPaying(c) || c.followUpsOff || !c.lastReportAt || !['lead', 'profile-only'].includes(c.status)) return 0;
  const since = now - new Date(c.lastReportAt).getTime();
  if (!c.followedUpAt) return since >= 3 * DAY ? 1 : 0;
  if (!c.followup2At && since >= 7 * DAY && now - new Date(c.followedUpAt).getTime() >= 3 * DAY) return 2;
  return 0;
};

const wrap = (inner, unsub, address) => `<div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1e293b;max-width:600px">${inner}
<p style="margin:28px 0 0;font-size:12px;color:#64748b">You're getting this because you asked Revantage KC for a free contract search.${address ? ` ${esc(address)}.` : ''} <a href="${esc(unsub)}" style="color:#64748b">Stop these emails</a></p></div>`;

export function buildFollowUp(stage, c, { site, preview, offer = '', sender = 'Adam', unsub, address = '' }) {
  const first = (c.profile?.contact_name || '').trim().split(/\s+/)[0] || 'there';
  const biz = c.profile?.business_name || 'your business';
  const trade = (preview?.trade || 'your trade').toLowerCase();
  if (stage === 1) {
    const subject = 'Any of those contracts worth a bid?';
    const text = `Hi ${first},\n\nA few days ago I sent you a free list of government contracts that fit ${biz}. Did any of them look worth bidding on?\n\nIf you would like matches like these sent to you every week, checked by hand the same way, plans start at $49 a month. Early private job leads in your trade start at $19 a month:\n${site}/pricing.html\n${offer ? `\n${offer}\n` : ''}\nHappy to answer any questions about the contracts or how bidding works. Just reply to this email.\n\n${sender}\nRevantage KC\n\nStop these emails: ${unsub}`;
    const html = wrap(`<p>Hi ${esc(first)},</p><p>A few days ago I sent you a free list of government contracts that fit ${esc(biz)}. Did any of them look worth bidding on?</p><p>If you would like matches like these sent to you every week, checked by hand the same way, plans start at $49 a month. Early private job leads in your trade start at $19 a month.</p><p><a href="${esc(site)}/pricing.html" style="display:inline-block;background:#0369a1;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">See the plans</a></p>${offer ? `<p>${esc(offer)}</p>` : ''}<p>Happy to answer any questions about the contracts or how bidding works. Just reply to this email.</p><p><strong>${esc(sender)}</strong><br>Revantage KC</p>`, unsub, address);
    return { subject, text, html };
  }
  const p = preview || { leadCount: 0, govCount: 0, examples: [] };
  const subject = p.leadCount ? `${p.leadCount} early job leads for ${trade} near you this month` : `New contracts for ${biz}`;
  const ex = p.examples.map((l) => `- [${STRENGTH_LABEL[l.strength]}] ${l.type}${l.title !== l.type ? `: ${l.title}` : ''}${l.city ? ` (${l.city})` : ''}`);
  const text = `Hi ${first},\n\nQuick update. Since your free sample, here's what we're seeing for ${trade} in the Kansas City area:\n\n${p.leadCount ? `- ${p.leadCount} early private job leads from public records (${p.likely} marked "likely need")\n` : ''}${p.govCount ? `- ${p.govCount} open government contracts that fit your business\n` : ''}${ex.length ? `\nA few of them:\n${ex.join('\n')}\n` : ''}\nSubscribers get these with full addresses, sent as they come in. Leads only is $19 a month, and weekly contract reports start at $49:\n${site}/pricing.html\n\nAny questions, just reply.\n\n${sender}\nRevantage KC\n\nStop these emails: ${unsub}`;
  const html = wrap(`<p>Hi ${esc(first)},</p><p>Quick update. Since your free sample, here's what we're seeing for ${esc(trade)} in the Kansas City area:</p><ul>${p.leadCount ? `<li><strong>${p.leadCount} early private job leads</strong> from public records (${p.likely} marked "likely need")</li>` : ''}${p.govCount ? `<li><strong>${p.govCount} open government contracts</strong> that fit your business</li>` : ''}</ul>${ex.length ? `<p style="margin:16px 0 6px;font-weight:bold">A few of them:</p>${p.examples.map((l) => `<div style="border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;margin:0 0 8px"><span style="font-size:12px;font-weight:bold;color:#0369a1;text-transform:uppercase">${esc(l.type)}</span> <span style="font-size:11px;font-weight:bold;padding:1px 7px;border-radius:999px;${l.strength === 'likely' ? 'background:#dcfce7;color:#166534' : 'background:#f1f5f9;color:#475569'}">${esc(STRENGTH_LABEL[l.strength])}</span><br>${l.title !== l.type ? `<strong>${esc(l.title)}</strong><br>` : ''}${l.city ? `<span style="color:#64748b;font-size:14px">${esc(l.city)}</span>` : ''}</div>`).join('')}` : ''}<p>Subscribers get these with full addresses, sent as they come in. Leads only is $19 a month, and weekly contract reports start at $49.</p><p><a href="${esc(site)}/pricing.html" style="display:inline-block;background:#0369a1;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">See the plans</a></p><p>Any questions, just reply.</p><p><strong>${esc(sender)}</strong><br>Revantage KC</p>`, unsub, address);
  return { subject, text, html };
}

export const autoFollowOn = async () => ((await db().get('settings:autofollow')) || { on: true }).on !== false;

export async function runFollowUps({ site, now = Date.now(), dry = false, limit = 25 } = {}) {
  const at = new Date(now).toISOString();
  if (!dry && !(await autoFollowOn())) return { at, off: true, sent: 0, rows: [] };
  if (!dry && !canSendGmail()) return { at, sent: 0, rows: [], error: 'Gmail is not set up' };
  site = (site || process.env.SITE_URL || '').replace(/\/$/, '');
  const due = (await getAll('cust:')).map((c) => ({ c, stage: followUpStage(c, now) })).filter((r) => r.stage).slice(0, limit);
  if (!due.length) return { at, sent: 0, rows: [] };
  const items = (await db().get('leads:public'))?.items || [];
  const opps = due.some((r) => r.stage === 2) ? (await allOpps()).filter((o) => !o.private) : [];
  const rows = [];
  for (const { c, stage } of due) {
    const mail = buildFollowUp(stage, c, { site, preview: stage === 2 ? previewFor(c.profile || {}, items, opps, now) : null, offer: process.env.FOLLOWUP_OFFER || '', sender: process.env.SENDER_NAME || 'Adam', unsub: unsubUrl(site, 'followups', c.email), address: process.env.MAILING_ADDRESS || '' });
    if (dry) { rows.push({ email: c.email, stage, subject: mail.subject }); continue; }
    try {
      await sendGmail({ to: c.email, subject: mail.subject, html: mail.html, text: mail.text, unsubscribe: unsubUrl(site, 'followups', c.email) });
      await upsertCustomer(c.email, stage === 1 ? { followedUpAt: at, event: 'Follow-up 1 emailed automatically (day 3)' } : { followup2At: at, event: 'Follow-up 2 emailed automatically (day 7, new leads)' });
      rows.push({ email: c.email, stage, subject: mail.subject, ok: true });
    } catch (e) {
      rows.push({ email: c.email, stage, ok: false, error: String(e.message || e) });
      if (/limit/i.test(e.message)) break;
    }
  }
  return { at, sent: rows.filter((r) => r.ok).length, rows };
}
