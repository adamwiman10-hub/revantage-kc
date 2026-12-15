// Twilio webhooks for client tracking numbers.
//   /api/twilio/voice  set as the number's "A call comes in" webhook (POST).
//     Rings the client's phone. If nobody answers, texts the caller:
//     "Hey, sorry we missed your call! How can we help with your project?"
//     and saves the call as a lead (emailed to the client and sent to their CRM).
//   /api/twilio/sms    set as the number's "A message comes in" webhook (POST).
//     Saves the caller's text reply on their lead and emails it to the client.
// Every request must carry a valid Twilio signature.
import { db, esc } from '../lib/core.mjs';
import { clientByNumber, logMissedCall, logTextReply, emailClient, normPhone, pageBlock } from '../lib/clients.mjs';
import { twilioOn, validSignature, sendSms, twiml, say, dial, ringSeconds } from '../lib/twilio.mjs';
import { notifyOwner } from '../lib/notify.mjs';
import { notifyPrefs, ownerOfPage, textContractor } from '../lib/leadnotify.mjs';
import { sendGmail, canSendGmail } from '../lib/mailer.mjs';

const MISSED = new Set(['no-answer', 'busy', 'failed', 'canceled']);

export default async (req, { fetchFn } = {}) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
  if (!twilioOn()) return new Response('Twilio is not set up', { status: 503 });
  const url = new URL(req.url);
  const params = Object.fromEntries(await req.formData().catch(() => new FormData()));
  // Checked against the address Twilio called (and SITE_URL, in case a proxy changed the host).
  const sig = req.headers.get('x-twilio-signature');
  const alt = process.env.SITE_URL ? `${process.env.SITE_URL.replace(/\/$/, '')}${url.pathname}${url.search}` : '';
  if (!validSignature(req.url, params, sig) && !(alt && validSignature(alt, params, sig))) return new Response('Bad signature', { status: 403 });
  const c = await clientByNumber(params.To);
  const site = (process.env.SITE_URL || url.origin).replace(/\/$/, '');

  if (url.pathname.endsWith('/sms')) {
    if (!c) return twiml();
    const lead = await logTextReply(c, { from: params.From, body: params.Body });
    if (lead && c.email && canSendGmail() && notifyPrefs(await ownerOfPage(c)).email) {
      const who = lead.fields.phone;
      await sendGmail({ to: c.email, subject: `Text reply from ${who}`.slice(0, 150),
        text: `${who} replied to your missed-call text:\n\n"${params.Body}"\n\nCall or text them back: ${who}\n\nSent by Revantage KC`,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;color:#1e293b"><p><strong>${esc(who)}</strong> replied to your missed-call text:</p><blockquote style="margin:0 0 14px;padding:10px 14px;background:#f1f5f9;border-radius:8px">${esc(params.Body || '')}</blockquote><p><a href="tel:${esc(normPhone(who)?.e164 || '')}" style="color:#0369a1;font-weight:700">Call ${esc(who)}</a></p><p style="font-size:12px;color:#64748b">Sent by Revantage KC for ${esc(c.name)}.</p></div>` }).catch(() => {});
    }
    return twiml();
  }

  // Unknown number, or the page is paused, on a billing hold or on the $19 plan: just pass the call through.
  const ring = c && (c.forwardTo || c.phone);
  const live = c && c.active && !(await pageBlock(c));
  if (url.searchParams.get('step') !== 'done') {
    if (!c) return twiml(say('Sorry, this number is not in service.'));
    if (!ring) return live ? missed(c, params, site, fetchFn) : twiml(say('Sorry, no one is available right now.'));
    return twiml(dial(normPhone(ring).e164, { timeout: ringSeconds(), ...(live ? { action: `${site}/api/twilio/voice?step=done` } : {}) }));
  }
  // After the ring: answered calls end here; missed ones get the text.
  if (!c || !live || !MISSED.has(params.DialCallStatus)) return twiml();
  return missed(c, params, site, fetchFn);
};

async function missed(c, params, site, fetchFn) {
  const { lead, repeat } = await logMissedCall(c, { from: params.From, city: params.FromCity, state: params.FromState, callSid: params.CallSid, status: params.DialCallStatus || 'no-ring-number' },
    { fetchFn, sendText: (to, body) => sendSms(normPhone(c.trackingNumber).e164, to, body, fetchFn) });
  if (!repeat) {
    const cust = await ownerOfPage(c);
    lead.clientEmail = notifyPrefs(cust).email ? await emailClient(c, lead, { dashboard: `${site}/c/${c.slug}/dashboard?key=${c.key}` }) : { ok: false, skipped: true, error: 'Email alerts turned off in their dashboard' };
    lead.clientText = await textContractor(cust, c, lead, { dashboard: `${site}/portal`, fetchFn });
    await db().set(`clientlead:${c.slug}:${lead.id}`, lead);
    await notifyOwner(`Missed call for ${c.name}${lead.missed.text.ok ? ', texted back' : ''}`,
      [['Client', c.name], ['Caller', lead.fields.phone], ['Text sent', lead.missed.text.ok ? 'Yes' : lead.missed.text.error], ['Sent to CRM', c.webhook ? (lead.crm.ok ? 'Yes' : lead.crm.error) : 'No CRM'], ['Emailed to client', lead.clientEmail.ok ? `Yes, to ${c.email}` : lead.clientEmail.error]],
      `${site}/admin/#client:${c.slug}`).catch(() => {});
  }
  return twiml(say(lead.missed.text?.ok || repeat ? 'Sorry we missed your call. We just sent you a text and will get back to you soon.' : 'Sorry we missed your call. We will call you back soon.'));
}

export const config = { path: ['/api/twilio/voice', '/api/twilio/sms'] };
