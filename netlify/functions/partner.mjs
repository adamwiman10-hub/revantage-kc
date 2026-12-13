// Inbound API for approved lead partners: POST /api/partner/leads
// Header: Authorization: Bearer <partner key from Admin → Contact enrichment → Lead partners>
// JSON body (see the admin page for the full list):
//   { "lead_id": "their id", "name", "phone", "email", "city", "zip", "category", "description",
//     "budget", "start_date": "YYYY-MM-DD", "contact_method": "call|text|email",
//     "consent": { "given": true, "text": "exact words the person agreed to", "at": "ISO time", "ip": "...", "url": "page they agreed on" } }
// Answers 201 { id, sent_to } on success, 200 { duplicate: true } for a repeat, 4xx with { error } otherwise.
import { json, db } from '../lib/core.mjs';
import { acceptQuote, partnerFor } from '../lib/intake.mjs';
import { notifyOwner } from '../lib/notify.mjs';
import { TRADES } from './submit.mjs';

const CATEGORY = { ...Object.fromEntries(Object.keys(TRADES).map((k) => [k, k])), paving: 'concrete', driveway: 'concrete', asphalt: 'concrete', remodel: 'construction', remodeling: 'construction', repair: 'construction', handyman: 'construction', plumbing: 'hvac', heating: 'hvac', cooling: 'hvac', ac: 'hvac', lawn: 'landscaping', snow: 'landscaping', fencing: 'fence', gates: 'fence', brick: 'masonry', janitorial: 'cleaning', junk: 'waste', dumpster: 'waste' };
export default async (req) => {
  if (new URL(req.url).pathname !== '/api/partner/leads') return json({ error: 'Not found' }, 404);
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const p = await partnerFor(req);
  if (!p) return json({ error: 'Missing or wrong partner key' }, 401);
  let b; try { b = await req.json(); } catch { return json({ error: 'Body must be JSON' }, 400); }
  const c = b.consent || {};
  if (!(c.given === true && String(c.text || '').length >= 20 && !Number.isNaN(Date.parse(c.at || '')))) return json({ error: 'consent.given (true), consent.text (the exact words) and consent.at (time) are required' }, 422);
  if (!b.lead_id) return json({ error: 'lead_id (your id for this lead) is required' }, 422);
  const cat = String(b.category || '').toLowerCase().trim();
  const trade = CATEGORY[cat] || CATEGORY[cat.split(/[\s/,-]+/)[0]] || 'other';
  const s = (v, n) => String(v ?? '').trim().slice(0, n);
  const f = { name: s(b.name, 100), phone: s(b.phone, 30), email: s(b.email, 254), city: s(b.city, 80), zip: s(b.zip, 10), address: s(b.address, 200), trade, details: s(b.description, 4000), budget: s(b.budget, 20), start_date: s(b.start_date, 10), contact_method: s(b.contact_method, 10), who: s(b.property_type, 20) };
  if (!f.name) return json({ error: 'name is required' }, 422);
  const r = await acceptQuote(f, { source: `Partner: ${p.name}`, partner: p.id, partnerLeadId: b.lead_id, consent: { given: true, text: c.text, at: new Date(c.at).toISOString(), ip: c.ip, userAgent: c.user_agent, url: c.url } }, { tradeLabel: TRADES[trade] || '' });
  if (r.error) return json({ error: r.error }, r.status || 422);
  if (r.duplicate) return json({ duplicate: true, id: r.id }, 200);
  await db().set(`partner:${p.id}`, { ...p, count: (p.count || 0) + 1, lastAt: new Date().toISOString() });
  const sent = r.sub.sentTo || [];
  await notifyOwner(`Partner lead from ${p.name}: ${TRADES[trade] || trade} in ${r.sub.fields.address}`, [['Job', f.details], ['Where', r.sub.fields.address], ['Name', f.name], ['Phone', r.sub.fields.phone], ['Sent to', sent.map((x) => x.name).join(', ') || 'Nobody yet']]).catch(() => {});
  return json({ id: r.sub.id, sent_to: sent.length }, 201);
};
export const config = { path: '/api/partner/*' };
