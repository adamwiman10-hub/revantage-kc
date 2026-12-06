// One-click unsubscribe for the weekly jobs list (l=weekly) and customer lead
// alerts (l=alerts) and free-sample follow-ups (l=followups). Links are signed, so nobody can unsubscribe someone else.
import { db, normEmail, htmlPage, upsertCustomer, safeEqual } from '../lib/core.mjs';
import { unsubSig } from '../lib/emails.mjs';

export default async (req) => {
  const u = new URL(req.url);
  const list = u.searchParams.get('l');
  const email = normEmail(u.searchParams.get('e'));
  if (!['weekly', 'alerts', 'followups'].includes(list) || !email || !safeEqual(u.searchParams.get('s') || '', unsubSig(list, email))) {
    return htmlPage('Link not valid', '<h1>That unsubscribe link is not valid</h1><p>Reply to any of our emails with "unsubscribe" and we will take you off the list.</p>', 400);
  }
  const store = db();
  if (list === 'weekly') await store.del(`wsub:${email}`);
  else if (list === 'followups') { if (await store.get(`cust:${email}`)) await upsertCustomer(email, { followUpsOff: true, event: 'Unsubscribed from follow-up emails' }); }
  else if (await store.get(`cust:${email}`)) await upsertCustomer(email, { leadAlerts: false, event: 'Unsubscribed from lead alerts' });
  if (req.method === 'POST') return new Response('Unsubscribed', { status: 200 });
  return htmlPage('Unsubscribed', `<h1>You are unsubscribed</h1><p>${list === 'weekly' ? 'You will not get the weekly KC jobs email any more.' : list === 'followups' ? 'You will not get any more follow-up emails from us.' : 'You will not get lead alert emails any more. Your plan and reports are not affected.'}</p><p><a href="/">Back to Revantage KC</a></p>`);
};
export const config = { path: '/api/unsubscribe' };
