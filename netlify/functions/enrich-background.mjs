// Background job (up to 15 minutes on Netlify): finds phone numbers and emails
// for companies on leads. Started by the admin CONTACT ENRICHMENT buttons or by
// the daily schedule (enrich-daily.mjs). Answers 202 right away; progress is
// saved in enrich:job.
import crypto from 'node:crypto';
import { db, isAdmin, safeEqual } from '../lib/core.mjs';
import { runEnrichment, TASKS } from '../lib/enrichjob.mjs';
import { refreshLeads } from '../lib/leads.mjs';
import { refreshLocal } from '../lib/local.mjs';

export const jobToken = () => crypto.createHmac('sha256', `${process.env.SESSION_SECRET || ''}|enrich`).update('enrich-job').digest('hex');

export default async (req) => {
  const internal = process.env.SESSION_SECRET && safeEqual(req.headers.get('x-rkc-job') || '', jobToken());
  if (!internal && !(isAdmin(req) && req.headers.get('x-rkc') === '1')) return new Response('Not allowed', { status: 401 });
  const u = new URL(req.url);
  const task = TASKS[u.searchParams.get('task')] ? u.searchParams.get('task') : 'daily';
  const cur = await db().get('enrich:job');
  if (cur?.running && Date.now() - new Date(cur.startedAt).getTime() < 16 * 60e3) return new Response('Already running', { status: 409 });
  const max = Math.min(Number(u.searchParams.get('max')) || 80, 200);
  // A background function may run 15 minutes; the full research run uses most of it.
  const timeMs = task === 'research' ? 12 * 60e3 : 6 * 60e3;
  const onBefore = task === 'search' ? async () => {
    const [a, b] = await Promise.allSettled([refreshLeads(), refreshLocal()]);
    return `Leads: ${a.status === 'fulfilled' ? a.value.count : 'failed'}; local bids: ${b.status === 'fulfilled' ? b.value.count : 'failed'}`;
  } : null;
  await runEnrichment(task, { max, timeMs, onBefore });
  return new Response('Done', { status: 202 });
};
