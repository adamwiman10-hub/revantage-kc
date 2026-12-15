// Every quote form and call-button tap on a client page lands here. The lead
// goes to the client's CRM webhook, is saved, and is counted in the numbers.
// Accepts a normal form post (the page) or JSON (for testing with curl).
import { json, redirect } from '../lib/core.mjs';
import { db } from '../lib/core.mjs';
import { getClient, captureLead, emailClient, pageBlock } from '../lib/clients.mjs';
import { notifyOwner } from '../lib/notify.mjs';
import { notifyPrefs, ownerOfPage, textContractor } from '../lib/leadnotify.mjs';

export default async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
  const isJson = (req.headers.get('content-type') || '').includes('application/json');
  let input;
  try { input = isJson ? await req.json() : Object.fromEntries(await req.formData()); } catch { return json({ error: 'Could not read the request' }, 400); }
  const c = await getClient(String(input.client_id || ''));
  if (!c || !c.active) return json({ error: 'Unknown client_id' }, 404);
  // Billing hold or the $19 plan (no lead page): nothing is saved, emailed or sent to their CRM.
  if (await pageBlock(c)) return isJson ? json({ error: 'This page is not taking requests right now.' }, 503) : redirect(`/c/${c.slug}/`);
  const back = (ok) => isJson ? json(ok) : redirect(`/c/${c.slug}/thanks`);
  // Spam traps: the hidden field is filled in, or the form was sent within 3 seconds of loading.
  const ts = Number(input.timestamp);
  if (String(input.company_fax || '').trim() || (!isJson && input.event !== 'call' && ts > 1e12 && Date.now() - ts < 3000)) return back({ ok: true });
  try {
    const lead = await captureLead(c, input, { meta: {
      ip: req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '',
      userAgent: req.headers.get('user-agent') || '', page: req.headers.get('referer') || '' } });
    if (lead.event === 'lead') {
      const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
      // Email and/or text the contractor, as they chose in their dashboard.
      const cust = await ownerOfPage(c);
      lead.clientEmail = notifyPrefs(cust).email ? await emailClient(c, lead, { dashboard: `${site}/c/${c.slug}/dashboard?key=${c.key}` }) : { ok: false, skipped: true, error: 'Email alerts turned off in their dashboard' };
      lead.clientText = await textContractor(cust, c, lead, { dashboard: `${site}/portal` });
      await db().set(`clientlead:${c.slug}:${lead.id}`, lead);
      await notifyOwner(`New lead for ${c.name}${c.webhook && !lead.crm.ok ? ' (CRM did not get it)' : ''}${c.email && !lead.clientEmail.ok && !lead.clientEmail.skipped ? ' (client email failed)' : ''}`,
        [['Client', c.name], ['Name', lead.fields.name], ['Phone', lead.fields.phone], ['Email', lead.fields.email], ['Needs', lead.fields.service], ['Message', lead.fields.message], ['Address', lead.fields.address], ['Source', lead.source], ['Sent to CRM', c.webhook ? (lead.crm.ok ? `Yes, in ${(lead.crm.ms / 1000).toFixed(1)} sec` : lead.crm.error) : 'No CRM'], ['Emailed to client', lead.clientEmail.ok ? `Yes, to ${c.email}` : lead.clientEmail.error], ...(lead.clientText.skipped ? [] : [['Texted to client', lead.clientText.ok ? 'Yes' : lead.clientText.error]])],
        `${site}/admin/#client:${c.slug}`).catch(() => {});
    }
    return back({ ok: true, lead_id: lead.id, event: lead.event, crm: { ok: lead.crm.ok, status: lead.crm.status, ms: lead.crm.ms, error: lead.crm.error }, client_email: lead.clientEmail ? { ok: lead.clientEmail.ok, error: lead.clientEmail.error } : undefined });
  } catch (e) {
    if (e.status) return isJson ? json({ error: e.message }, e.status) : new Response(`${e.message} Go back and try again.`, { status: e.status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    throw e;
  }
};
export const config = { path: '/api/client-lead' };
