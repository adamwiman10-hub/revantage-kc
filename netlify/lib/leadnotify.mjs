// How a contractor hears about a new lead, as they chose in /portal:
// an email (on unless they turn it off) and/or a text message (off until they
// turn it on and give a mobile number). Saved on the customer record:
//   cust.notify = { email: true|false, sms: true|false, smsTo, smsConsentAt }
// Texts come from TWILIO_NOTIFY_FROM, or else the contractor's own tracking number.
import { db } from './core.mjs';
import { sendSms, twilioOn } from './twilio.mjs';
import { normPhone } from './clients.mjs';

export function notifyPrefs(cust) {
  const n = cust?.notify || {};
  return { email: n.email !== false, sms: !!n.sms && !!normPhone(n.smsTo), smsTo: n.smsTo || '' };
}
export const smsFromFor = (client) => process.env.TWILIO_NOTIFY_FROM || client?.trackingNumber || '';
export const textingReady = (client) => twilioOn() && !!normPhone(smsFromFor(client));

// The customer who owns a lead page, if the page was made for one.
export async function ownerOfPage(client) {
  return client?.customerEmail ? db().get(`cust:${client.customerEmail}`) : null;
}

export function leadSms(lead, { dashboard = '' } = {}) {
  const f = lead.fields || {};
  const head = lead.event === 'missed_call'
    ? `Missed call from ${f.phone || 'a caller'}.`
    : `New lead: ${[f.name, f.phone, f.service, f.address].filter(Boolean).join(', ')}.`;
  return `${head} Call them back fast.${dashboard ? ` ${dashboard}` : ''} Reply STOP to stop these texts.`.slice(0, 320);
}

export async function textContractor(cust, client, lead, { dashboard = '', fetchFn } = {}) {
  const p = notifyPrefs(cust);
  if (!p.sms) return { ok: false, skipped: true, error: 'Texts are off' };
  if (!textingReady(client)) return { ok: false, error: 'Texting is not set up yet' };
  try {
    const r = await sendSms(normPhone(smsFromFor(client)).e164, normPhone(p.smsTo).e164, leadSms(lead, { dashboard }), fetchFn);
    return { ok: true, sid: r.sid, at: new Date().toISOString() };
  } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 200) }; }
}
