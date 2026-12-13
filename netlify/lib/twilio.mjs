// Twilio helpers for the missed-call text-back.
// Needs TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN (the same ones phone checks use).
import crypto from 'node:crypto';

export const twilioOn = () => !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
// How long the contractor's phone rings before it counts as missed.
// Keep it shorter than their cell voicemail (most pick up after about 25 seconds).
export const ringSeconds = () => Math.min(60, Math.max(10, Number(process.env.TWILIO_RING_SECONDS) || 20));

// Twilio signs every webhook: HMAC-SHA1 of the full URL plus the sorted form fields.
export function signatureFor(url, params, token = process.env.TWILIO_AUTH_TOKEN) {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  return crypto.createHmac('sha1', token).update(data, 'utf8').digest('base64');
}
export function validSignature(url, params, sig, token = process.env.TWILIO_AUTH_TOKEN) {
  if (!token || !sig) return false;
  const want = Buffer.from(signatureFor(url, params, token)), got = Buffer.from(String(sig));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

export async function sendSms(from, to, body, fetchFn = fetch) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const r = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ From: from, To: to, Body: body }),
    signal: AbortSignal.timeout(8000),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.code === 21610 ? 'They opted out of texts (replied STOP before)' : b.message || `Twilio answered ${r.status}`);
  return b;
}

const x = (s) => String(s).replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[ch]));
export const twiml = (inner = '') => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, { headers: { 'content-type': 'text/xml; charset=utf-8' } });
export const say = (s) => `<Say>${x(s)}</Say>`;
export const dial = (number, { action, timeout, callerId } = {}) => `<Dial timeout="${timeout}"${action ? ` action="${x(action)}" method="POST"` : ''}${callerId ? ` callerId="${x(callerId)}"` : ''}><Number>${x(number)}</Number></Dial>`;
