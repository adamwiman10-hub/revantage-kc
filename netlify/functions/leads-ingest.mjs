// Webhook for leads from connected tools (Zapier, Make, a website form, a lead seller).
//   POST /api/leads/ingest
//   Header: Authorization: Bearer <lead partner key from Admin → Contact enrichment → Lead partners>
//   Body: one lead, a list of leads, or { "tag": "...", "source": "...", "leads": [ ... ] } (up to 100)
//   Each lead:
//     "tag": "Inbound Quote" (a person asked for a quote) or "Local Prospect" (a business that may need the work)
//     "name", "company", "phone", "email", "address", "city", "state", "zip",
//     "trade" (roofing, concrete, hvac, plumbing, landscaping, cleaning ...), "details", "lead_id", "source", "date", "website"
//     Inbound Quote also: "budget", "start_date", "contact_method",
//       "consent": { "given": true, "text": "the exact words they agreed to", "at": "ISO time", "ip": "...", "url": "..." }
// Inbound Quotes go to up to 3 matching paying customers right away; Local Prospects go into
// the /portal list of every paying customer they fit (see lib/ingest.mjs).
// Answers 200 { accepted, duplicates, errors, results: [{ index, tag, status, id, sent_to, error }] },
// 401 for a missing or wrong key, 422 when no lead could be used.
// status: added (Local Prospect), sent (Inbound Quote), duplicate, error, or retry (not sent yet because
// the call ran long: send those leads again; leads already sent are never sent twice).
import { json, db } from '../lib/core.mjs';
import { partnerFor } from '../lib/intake.mjs';
import { ingestLeads, API_MAX } from '../lib/ingest.mjs';
import { notifyOwner } from '../lib/notify.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const p = await partnerFor(req);
  if (!p) return json({ error: 'Missing or wrong key. Send Authorization: Bearer <your lead partner key>.' }, 401);
  let b; try { b = await req.json(); } catch { return json({ error: 'Body must be JSON' }, 400); }
  const leads = Array.isArray(b) ? b : Array.isArray(b?.leads) ? b.leads : b && typeof b === 'object' ? [b] : [];
  if (!leads.length) return json({ error: 'No leads in the body' }, 422);
  if (leads.length > API_MAX) return json({ error: `Up to ${API_MAX} leads per call` }, 413);
  const r = await ingestLeads(leads.map((l, i) => ({ ...(l || {}), _row: i })), { tag: b?.tag || '', source: b?.source || p.name, partner: p, budgetMs: 7000 });
  const ok = r.results.filter((x) => x.status === 'sent' || x.status === 'added');
  if (ok.length) {
    await db().set(`partner:${p.id}`, { ...p, count: (p.count || 0) + ok.length, lastAt: new Date().toISOString() });
    const q = ok.filter((x) => x.tag === 'Inbound Quote').length;
    await notifyOwner(`Lead feed from ${p.name}: ${q} inbound quote${q === 1 ? '' : 's'}, ${ok.length - q} local prospect${ok.length - q === 1 ? '' : 's'}`,
      ok.slice(0, 20).map((x) => [`${x.tag}: ${x.trade || ''}`, `${x.name} in ${x.place} → ${x.sentTo.join(', ') || 'nobody yet'}`])).catch(() => {});
  }
  const results = r.results.map((x) => ({ index: x.row, tag: x.tag, status: x.status === 'waiting' ? 'retry' : x.status, id: x.id, sent_to: x.sentTo.length, ...(x.error ? { error: x.error } : {}) }));
  const errors = results.filter((x) => x.status === 'error').length;
  return json({ accepted: ok.length, duplicates: results.filter((x) => x.status === 'duplicate').length, errors, results }, errors === results.length ? 422 : 200);
};
export const config = { path: '/api/leads/ingest' };
