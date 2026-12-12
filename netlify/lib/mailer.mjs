// Sends email from the business Gmail account using a Google App Password
// (GMAIL_APP_PASSWORD). No domain of your own is needed. Messages show up in
// that Gmail's Sent folder, and replies come back to it.
import nodemailer from 'nodemailer';

export const gmailUser = () => (process.env.GMAIL_USER || process.env.CONTACT_EMAIL || 'revantagekc@gmail.com').trim();
export const canSendGmail = () => !!process.env.GMAIL_APP_PASSWORD;

let transport;
export async function sendGmail({ to, cc = [], subject, html, text, unsubscribe, replyTo }) {
  if (!canSendGmail()) throw new Error('Email sending is not set up yet. Add GMAIL_APP_PASSWORD in Netlify.');
  transport ||= nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: gmailUser(), pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, '') },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
  });
  const name = `${process.env.SENDER_NAME || 'Adam'} at Revantage KC`.replace(/["\r\n]/g, '');
  try {
    const info = await transport.sendMail({ from: { name, address: gmailUser() }, to, cc, subject: String(subject).replace(/[\r\n]+/g, ' '), html, text, ...(replyTo ? { replyTo } : {}),
      ...(unsubscribe ? { list: { unsubscribe: { url: unsubscribe, comment: 'Unsubscribe' } }, headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}) });
    return { id: info.messageId, accepted: info.accepted };
  } catch (e) {
    transport = null;
    if (/Invalid login|535|Username and Password not accepted/i.test(e.message)) throw new Error('Gmail rejected the app password. Create a new one and update GMAIL_APP_PASSWORD in Netlify.');
    if (/5\.4\.5|sending limit/i.test(e.message)) throw new Error("Gmail's daily sending limit is used up for revantagekc@gmail.com. It resets within 24 hours. Nothing is lost; try again tomorrow.");
    throw new Error(`Gmail could not send the email: ${e.message}`);
  }
}

// Puts a ready-to-send email in the Gmail Drafts folder (IMAP, same app password).
export async function saveGmailDraft({ to, cc = [], subject, html, text }) {
  if (!canSendGmail()) throw new Error('Add GMAIL_APP_PASSWORD in Netlify to save drafts to Gmail.');
  const { default: MailComposer } = await import('nodemailer/lib/mail-composer/index.js');
  const { ImapFlow } = await import('imapflow');
  const name = `${process.env.SENDER_NAME || 'Adam'} at Revantage KC`.replace(/["\r\n]/g, '');
  const raw = await new MailComposer({ from: { name, address: gmailUser() }, to, cc, subject: String(subject).replace(/[\r\n]+/g, ' '), html, text }).compile().build();
  const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, logger: false,
    auth: { user: gmailUser(), pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, '') }, socketTimeout: 20000 });
  try { await client.connect(); }
  catch (e) { throw new Error(/auth|invalid/i.test(e.message) ? 'Gmail rejected the app password. Create a new one and update GMAIL_APP_PASSWORD in Netlify.' : `Could not reach Gmail: ${e.message}`); }
  try {
    // Gmail's Drafts folder has a different name in some languages; find it by its flag.
    const drafts = (await client.list()).find((b) => b.specialUse === '\\Drafts')?.path || '[Gmail]/Drafts';
    await client.append(drafts, raw, ['\\Draft', '\\Seen']);
  } finally { await client.logout().catch(() => {}); }
}
