// Second step of a quote request when text-message checks are on
// (QUOTE_PHONE_VERIFY=yes with Twilio Verify): the homeowner types the code.
import { json, esc } from '../lib/core.mjs';
import { checkVerify } from '../lib/intake.mjs';
import { notifyOwner } from '../lib/notify.mjs';
import { TRADES } from './submit.mjs';
export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let b = {}; try { b = await req.json(); } catch {}
  const r = await checkVerify(String(b.id || '').slice(0, 80), String(b.t || '').slice(0, 64), b.code, { tradeLabel: '' });
  if (!r.ok) return json({ error: r.error }, 400);
  if (r.sub) {
    const f = r.sub.fields; const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
    await notifyOwner(`New quote request (phone confirmed): ${TRADES[f.trade] || f.trade} in ${f.address}`, [['Job', f.details], ['Where', f.address], ['Name', f.name], ['Phone', f.phone], ['Email', f.email], ['Sent to', (r.sub.sentTo || []).map((x) => x.name).join(', ') || 'Nobody yet']], `${site}/admin/#leads`).catch(() => {});
  }
  return json({ ok: true, next: '/quote-thanks.html' });
};
export const config = { path: '/api/verify-phone' };
