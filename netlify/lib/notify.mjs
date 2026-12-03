// Emails the owner when something needs attention (a free search, a new
// customer profile, a message, a payment). Uses Resend. Without a domain of
// your own, Resend only delivers to the email address on your Resend account,
// which is exactly what an alert to yourself needs.
import { esc } from './core.mjs';

export async function notifyOwner(subject, rows, link) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { skipped: true };
  const to = process.env.NOTIFY_EMAIL || process.env.CONTACT_EMAIL || 'revantagekc@gmail.com';
  const from = process.env.NOTIFY_FROM || 'Revantage KC <onboarding@resend.dev>';
  const list = rows.filter(([, v]) => v != null && String(v).trim() !== '');
  const html = `<div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;max-width:560px;color:#1e293b;line-height:1.5">
<p style="font-size:16px;font-weight:700;margin:0 0 12px">${esc(subject)}</p>
<table cellpadding="0" cellspacing="0" style="font-size:14px;border-collapse:collapse;width:100%">${list.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#475569;vertical-align:top;width:140px;border-bottom:1px solid #e2e8f0">${esc(k)}</td><td style="padding:6px 0;border-bottom:1px solid #e2e8f0">${esc(v)}</td></tr>`).join('')}</table>
${link ? `<p style="margin:18px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#0369a1;color:#fff;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:8px">Open in the admin console</a></p>` : ''}
</div>`;
  const text = [subject, '', ...list.map(([k, v]) => `${k}: ${v}`), ...(link ? ['', link] : [])].join('\n');
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, html, text }),
    });
    if (!r.ok) console.error('notify failed', r.status, (await r.text()).slice(0, 300));
    return { ok: r.ok };
  } catch (e) { console.error('notify failed', e.message); return { ok: false }; }
}
