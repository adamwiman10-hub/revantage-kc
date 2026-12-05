// Reads bid alert emails from one Gmail label (default "Bid alerts") and
// turns them into listings. Uses the same Gmail app password as sending.
// It opens the label read-only: nothing is deleted, moved or marked read.
// Emails it can read fully (title, agency and a future due date) are added
// straight away; the rest wait in Admin → Opportunities for a quick check.
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { db, getAll } from './core.mjs';
import { parseBidText } from './parsebid.mjs';
import { manualOpp, allOpps } from './opps.mjs';
import { gmailUser } from './mailer.mjs';

export const alertLabel = () => (process.env.ALERT_LABEL || 'Bid alerts').trim();
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const hash = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };

// Decide what to do with one parsed email. Exported for tests.
export function triage(fields, existing, now = Date.now()) {
  const dup = fields.title && existing.find((o) => norm(o.title) === norm(fields.title) || (fields.solNumber && norm(o.solNumber) === norm(fields.solNumber) && norm(o.agency) === norm(fields.agency)));
  if (dup) return { action: 'duplicate', dup };
  const future = fields.deadline && new Date(fields.deadline).getTime() > now;
  if (fields.title && fields.title.length >= 8 && fields.agency && future) return { action: 'add' };
  if (fields.deadline && !future) return { action: 'expired' };
  return { action: 'review' };
}

export async function checkAlertMail({ days = 14, max = 40, budgetMs = 22000 } = {}) {
  if (!process.env.GMAIL_APP_PASSWORD) throw new Error('Add GMAIL_APP_PASSWORD in Netlify first.');
  const started = Date.now();
  const store = db();
  const seen = new Set((await store.get('alertmail:seen'))?.ids || []);
  const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, logger: false,
    auth: { user: gmailUser(), pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, '') }, socketTimeout: 20000 });
  const out = { at: new Date().toISOString(), label: alertLabel(), checked: 0, added: 0, review: 0, skipped: 0, titles: [] };
  await client.connect();
  try {
    let lock;
    try { lock = await client.getMailboxLock(alertLabel(), { readOnly: true }); }
    catch { throw new Error(`Gmail has no label called "${alertLabel()}". Create it (see BID-ALERTS.md) or set ALERT_LABEL.`); }
    try {
      const since = new Date(Date.now() - days * 86400e3);
      const uids = (await client.search({ since }, { uid: true })) || [];
      const todo = [];
      for await (const msg of client.fetch(uids.slice(-200), { uid: true, envelope: true }, { uid: true })) {
        const mid = msg.envelope?.messageId || `uid-${msg.uid}`;
        if (!seen.has(mid)) todo.push({ uid: msg.uid, mid });
      }
      const existing = await allOpps();
      for (const t of todo.slice(-max)) {
        if (Date.now() - started > budgetMs) break;
        const m = await client.fetchOne(String(t.uid), { source: true }, { uid: true });
        const mail = await simpleParser(m.source);
        const text = `Subject: ${mail.subject || ''}\n${mail.text || String(mail.html || '').replace(/<[^>]+>/g, ' ')}`;
        const fields = parseBidText(text);
        const verdict = triage(fields, existing);
        out.checked++;
        if (verdict.action === 'add') {
          const key = `mail-${hash(t.mid)}`;
          const o = { ...manualOpp({ ...fields, bonding: fields.bonding }, key), source: 'Bid alert email' };
          await store.set(`opp:${key}`, o);
          existing.push(o);
          out.added++; out.titles.push(o.title);
        } else if (verdict.action === 'review') {
          await store.set(`alertq:${hash(t.mid)}`, { id: hash(t.mid), at: new Date().toISOString(), subject: String(mail.subject || '').slice(0, 300), from: mail.from?.text?.slice(0, 200) || '', date: mail.date?.toISOString() || null, fields, text: text.slice(0, 20000) });
          out.review++;
        } else out.skipped++;
        seen.add(t.mid);
      }
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => {}); }
  await store.set('alertmail:seen', { ids: [...seen].slice(-3000) });
  return out;
}

export const alertQueue = async () => (await getAll('alertq:')).sort((a, b) => b.at.localeCompare(a.at));
