// Builds the email report a customer receives: HTML with inline styles (so it
// survives being pasted into Gmail or Outlook) plus a plain-text version.
import { esc } from './core.mjs';

const TZ = 'America/Chicago';
const date = (iso, withTime = false) => iso ? new Date(iso).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' } : {}) }) : 'Not published';
const value = (o) => o.valueMin == null && o.valueMax == null ? 'Not published'
  : o.valueMax != null && o.valueMax !== o.valueMin ? `$${(o.valueMin ?? 0).toLocaleString('en-US')} to $${o.valueMax.toLocaleString('en-US')}` : `$${(o.valueMin ?? o.valueMax).toLocaleString('en-US')}`;
const place = (o) => [o.city, o.state].filter(Boolean).join(', ') || 'Not published';

export function buildReport(customer, matches, intro, now = new Date(), siteUrl = '') {
  const detail = (o) => siteUrl ? `${siteUrl.replace(/\/$/, '')}/contract.html?id=${encodeURIComponent(o.id)}` : o.url;
  const p = customer.profile || {};
  const who = p.contact_name ? p.contact_name.split(' ')[0] : 'there';
  const biz = p.business_name || customer.email;
  const when = now.toLocaleDateString('en-US', { timeZone: TZ, month: 'long', day: 'numeric', year: 'numeric' });
  const opening = intro?.trim() || (matches.length
    ? `Here ${matches.length === 1 ? 'is the opportunity' : `are ${matches.length} opportunities`} we found for ${biz}. Each one was checked by a person before it was sent.`
    : `We checked new listings for ${biz} and found nothing that fits well this time. We will keep looking.`);

  const card = (m) => {
    const o = m.opp;
    const good = m.parts.filter((x) => x.status === 'good').map((x) => x.note);
    const check = [...m.barriers, ...m.verify, ...m.parts.filter((x) => x.status === 'unknown').map((x) => x.note)];
    const li = (t, c) => `<li style="margin:0 0 4px;color:${c}">${esc(t)}</li>`;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:12px;margin:0 0 16px;border-collapse:separate">
<tr><td style="padding:18px 20px">
<p style="margin:0 0 4px;font-size:13px;color:#0369a1;font-weight:600">${esc(o.agency)} · ${esc(o.level)}</p>
<h2 style="margin:0 0 10px;font-size:18px;line-height:1.3;color:#0f172a">${esc(o.title)}</h2>
<p style="margin:0 0 12px;font-size:14px;color:#334155"><strong style="color:#0f172a">Match ${m.score}/100</strong> · Due ${esc(date(o.deadline, true))} · ${esc(place(o))} · Value: ${esc(value(o))}${o.solNumber ? ` · No. ${esc(o.solNumber)}` : ''}</p>
${good.length ? `<p style="margin:0 0 4px;font-size:13px;font-weight:600;color:#047857">Why it fits</p><ul style="margin:0 0 10px;padding-left:18px;font-size:14px">${good.map((t) => li(t, '#1e293b')).join('')}</ul>` : ''}
${check.length ? `<p style="margin:0 0 4px;font-size:13px;font-weight:600;color:#92400e">Check before you bid</p><ul style="margin:0 0 12px;padding-left:18px;font-size:14px">${check.map((t) => li(t, '#1e293b')).join('')}</ul>` : ''}
${detail(o) ? `<a href="${esc(detail(o))}" target="_blank" style="display:inline-block;background:#0369a1;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 16px;border-radius:8px">View contract details</a>` : ''}${o.url && siteUrl ? ` <a href="${esc(o.url)}" target="_blank" style="display:inline-block;margin-left:10px;font-size:13px;color:#0369a1">Official notice</a>` : ''}
</td></tr></table>`;
  };

  const html = `<div style="font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:640px;margin:0 auto;color:#1e293b;line-height:1.55">
<div style="background:#0f172a;color:#fff;padding:18px 22px;border-radius:12px 12px 0 0"><strong style="font-size:17px">Revantage <span style="color:#7dd3fc">KC</span></strong><span style="float:right;color:#cbd5e1;font-size:13px;line-height:26px">${esc(when)}</span></div>
<div style="padding:22px 4px 4px">
<p style="margin:0 0 6px;font-size:15px">Hi ${esc(who)},</p>
<p style="margin:0 0 20px;font-size:15px">${esc(opening)}</p>
${matches.map(card).join('\n')}
<p style="margin:20px 0 6px;font-size:13px;color:#475569">Questions about any of these? Reply to this email.</p>
<p style="margin:0;font-size:12px;color:#64748b">Match scores and notes are informational, not eligibility rulings. Always confirm requirements in the original solicitation. Revantage KC is a private company and is not a government agency.</p>
</div></div>`;

  const text = [`Revantage KC report for ${biz}, ${when}`, '', `Hi ${who},`, '', opening, '',
    ...matches.flatMap((m, i) => {
      const o = m.opp;
      return [`${i + 1}. ${o.title}`, `   ${o.agency} (${o.level})`, `   Match ${m.score}/100. Due ${date(o.deadline, true)}. ${place(o)}. Value: ${value(o)}.`,
        ...[...m.barriers, ...m.verify].map((t) => `   Check: ${t}`), detail(o) ? `   Details: ${detail(o)}` : '', ''];
    }),
    'Match scores are informational, not eligibility rulings. Always confirm requirements in the original solicitation.'].join('\n');
  return { html, text, subject: `${matches.length} government contract match${matches.length === 1 ? '' : 'es'} for ${biz}` };
}
