// Homeowner and business quote requests, from our own forms and from approved
// lead partners. One place for the rules:
//   - a real 10-digit phone number is required
//   - permission to share the request is required and recorded (wording, time,
//     page, IP address and browser), so we can show where every lead came from
//   - the same phone asking for the same kind of work within 7 days is a duplicate
//   - optional: confirm the phone by text message first (Twilio Verify)
//   - up to 3 photos, kept private; contractors get signed links
// We never look up a homeowner. Everything here is what they typed themselves.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getStore } from '@netlify/blobs';
import { db, id as newId, validEmail, normEmail } from './core.mjs';
import { normPhone } from './enrich.mjs';
import { routeQuote } from './quotes.mjs';

export const CONSENT_TEXT = 'I agree that Revantage KC may share this request with up to 3 local contractors who do this work, so they can call, text or email me about a quote for this project.';
export const BUDGETS = { u1k: 'Under $1,000', '1to5k': '$1,000 to $5,000', '5to15k': '$5,000 to $15,000', '15to50k': '$15,000 to $50,000', o50k: 'Over $50,000', unsure: 'Not sure yet' };
export const CONTACT_METHODS = { call: 'Phone call', text: 'Text message', email: 'Email' };
const DUP_DAYS = 7;
const secret = () => process.env.SESSION_SECRET || 'dev';
const sign = (v) => crypto.createHmac('sha256', secret()).update(v).digest('base64url').slice(0, 32);

/* ---------- photos (private, signed links) ---------- */
const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif' };
export const MAX_PHOTOS = 3, MAX_PHOTO_BYTES = 4 * 1024 * 1024;
function photoStore() {
  const dir = process.env.RKC_LOCAL_STORE && path.join(process.env.RKC_LOCAL_STORE, '_photos');
  if (dir) return {
    async set(k, buf, type) { await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, encodeURIComponent(k)), Buffer.from(buf)); await fs.writeFile(path.join(dir, encodeURIComponent(k) + '.type'), type); },
    async get(k) { try { return { data: await fs.readFile(path.join(dir, encodeURIComponent(k))), type: await fs.readFile(path.join(dir, encodeURIComponent(k) + '.type'), 'utf8') }; } catch { return null; } },
  };
  const s = getStore({ name: 'revantage-photos', consistency: 'strong' });
  return {
    set: (k, buf, type) => s.set(k, buf, { metadata: { type } }),
    async get(k) { const r = await s.getWithMetadata(k, { type: 'arrayBuffer' }); return r ? { data: Buffer.from(r.data), type: r.metadata?.type || 'image/jpeg' } : null; },
  };
}
export async function savePhotos(files, subId) {
  const keep = files.filter((f) => f && typeof f === 'object' && f.size > 0).slice(0, MAX_PHOTOS);
  const out = [];
  for (const [i, f] of keep.entries()) {
    const type = PHOTO_TYPES[f.type] ? f.type : '';
    if (!type) throw Object.assign(new Error('Photos must be JPG, PNG, WEBP or HEIC pictures.'), { status: 422 });
    if (f.size > MAX_PHOTO_BYTES) throw Object.assign(new Error('Each photo must be under 4 MB.'), { status: 422 });
    const k = `${subId}-${i + 1}.${PHOTO_TYPES[type]}`;
    await photoStore().set(k, await f.arrayBuffer(), type);
    out.push(k);
  }
  return out;
}
export const photoUrl = (site, k) => `${site}/api/photo?k=${encodeURIComponent(k)}&s=${sign(`photo|${k}`)}`;
export async function readPhoto(k, s) {
  if (!/^[\w-]{3,80}\.(jpg|png|webp|heic|heif)$/.test(k || '') || !s || s !== sign(`photo|${k}`)) return null;
  return photoStore().get(k);
}

/* ---------- optional phone check by text message (Twilio Verify) ---------- */
export const verifyOn = () => /^(yes|on|true|1)$/i.test(process.env.QUOTE_PHONE_VERIFY || '') && !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_VERIFY_SERVICE_SID);
async function twilio(pathPart, params, fetchFn = fetch) {
  const auth = Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
  const r = await fetchFn(`https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}/${pathPart}`, {
    method: 'POST', headers: { authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params), signal: AbortSignal.timeout(10000),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.message || `Twilio answered ${r.status}`);
  return b;
}
export const verifyToken = (subId) => sign(`verify|${subId}`);
export async function startVerify(phoneE164, fetchFn) { return twilio('Verifications', { To: phoneE164, Channel: 'sms' }, fetchFn); }
export async function checkVerify(subId, token, code, { fetchFn, tradeLabel = '' } = {}) {
  const store = db();
  if (!subId || token !== verifyToken(subId)) return { ok: false, error: 'That link is not right.' };
  const sub = await store.get(`sub:${subId}`);
  if (!sub || sub.kind !== 'quote-request') return { ok: false, error: 'Request not found.' };
  if (sub.phoneVerified) return { ok: true, already: true };
  sub.verifyTries = (sub.verifyTries || 0) + 1;
  if (sub.verifyTries > 6) { await store.set(`sub:${subId}`, sub); return { ok: false, error: 'Too many tries. Please send the form again.' }; }
  let res;
  try { res = await twilio('VerificationCheck', { To: normPhone(sub.fields.phone).e164, Code: String(code || '').replace(/\D/g, '').slice(0, 10) }, fetchFn); }
  catch (e) { await store.set(`sub:${subId}`, sub); return { ok: false, error: 'That code did not work. Check it and try again.' }; }
  if (res.status !== 'approved') { await store.set(`sub:${subId}`, sub); return { ok: false, error: 'That code did not work. Check it and try again.' }; }
  sub.phoneVerified = true; sub.status = 'new'; sub.verifiedAt = new Date().toISOString();
  await store.set(`sub:${subId}`, sub);
  sub.sentTo = await routeQuote(sub, { tradeLabel }).catch(() => []);
  await store.set(`sub:${subId}`, sub);
  return { ok: true, sub };
}

/* ---------- spam brakes ---------- */
const ipHash = (ip) => crypto.createHash('sha256').update(`${secret()}|${ip}`).digest('hex').slice(0, 24);
export async function tooMany(ip, limit = 6) {
  if (!ip) return false;
  const k = `ratelimit:quote:${ipHash(ip)}:${new Date().toISOString().slice(0, 13)}`;
  const n = ((await db().get(k))?.n || 0) + 1;
  await db().set(k, { n });
  return n > limit;
}

/* ---------- the intake itself ---------- */
// fields: name, phone, email, city, zip, address, trade, details, budget, start_date, contact_method, who, timeline
// meta:   { source, partner, partnerLeadId, imported, consent: { given, text, at, ip, userAgent, url }, photos: [File] }
//         imported: from an uploaded list (ingest.mjs), so no text-message check (nobody is on the page)
// route:  passed on to routeQuote (customers and recent counts, when sending many at once)
export async function acceptQuote(raw, meta, { tradeLabel = '', fetchFn, route = {} } = {}) {
  const f = { ...raw };
  const phone = normPhone(f.phone);
  if (!phone) return { error: 'Please enter a 10-digit phone number so contractors can call you back.', status: 422 };
  f.phone = phone.pretty;
  f.email = normEmail(f.email);
  if (f.email && !validEmail(f.email)) return { error: 'That email address does not look right.', status: 422 };
  if (!f.trade || !String(f.details || '').trim()) return { error: 'Please choose the kind of work and describe the job.', status: 422 };
  f.zip = String(f.zip || '').replace(/[^\d]/g, '').slice(0, 5);
  if (f.zip && f.zip.length !== 5) return { error: 'ZIP code should be 5 digits.', status: 422 };
  if (!f.address) f.address = [f.city, f.zip].filter(Boolean).join(' ');
  else if (f.city && !String(f.address).toLowerCase().includes(String(f.city).toLowerCase())) f.address = `${f.address}, ${f.city}${f.zip ? ` ${f.zip}` : ''}`;
  if (!f.address) return { error: 'Please tell us the city or ZIP code of the job.', status: 422 };
  const c = meta.consent || {};
  if (!c.given) return { error: 'Please tick the box that lets us share your request with contractors.', status: 422 };
  if (f.budget && !BUDGETS[f.budget]) delete f.budget;
  if (f.contact_method && !CONTACT_METHODS[f.contact_method]) delete f.contact_method;
  if (f.start_date && !/^\d{4}-\d{2}-\d{2}$/.test(f.start_date)) delete f.start_date;

  const store = db();
  // duplicates: same phone, same kind of work, within 7 days; and the same partner lead twice
  const dupKey = `quotedupe:${phone.digits}:${String(f.trade).slice(0, 30)}`;
  const prev = await store.get(dupKey);
  if (prev && Date.now() - new Date(prev.at).getTime() < DUP_DAYS * 864e5) return { duplicate: true, id: prev.id };
  if (meta.partner && meta.partnerLeadId) {
    const pk = `partnerlead:${meta.partner}:${String(meta.partnerLeadId).slice(0, 100)}`;
    const p = await store.get(pk);
    if (p) return { duplicate: true, id: p.id };
  }

  const sub = { id: newId(), kind: 'quote-request', label: 'Quote request', created: new Date().toISOString(), status: 'new', email: f.email, fields: { ...f, consent: '1' },
    source: meta.source || 'Website', ...(meta.partner ? { partner: meta.partner, partnerLeadId: String(meta.partnerLeadId || '').slice(0, 100) } : {}),
    consent: { text: String(c.text || CONSENT_TEXT).slice(0, 1000), at: c.at || new Date().toISOString(), ip: String(c.ip || '').slice(0, 64), userAgent: String(c.userAgent || '').slice(0, 300), url: String(c.url || '').slice(0, 300) } };
  if (meta.photos?.length) sub.photos = await savePhotos(meta.photos, sub.id);
  const verifying = verifyOn() && !meta.partner && !meta.imported;
  if (verifying) {
    sub.status = 'unverified';
    try { await startVerify(phone.e164, fetchFn); } catch (e) { sub.status = 'new'; sub.verifyError = String(e.message || e).slice(0, 200); }
  }
  await store.set(`sub:${sub.id}`, sub);
  await store.set(dupKey, { id: sub.id, at: sub.created });
  if (meta.partner && meta.partnerLeadId) await store.set(`partnerlead:${meta.partner}:${String(meta.partnerLeadId).slice(0, 100)}`, { id: sub.id, at: sub.created });
  if (sub.status === 'unverified') return { sub, verify: true, token: verifyToken(sub.id) };
  sub.sentTo = await routeQuote(sub, { tradeLabel, ...route }).catch(() => []);
  await store.set(`sub:${sub.id}`, sub);
  return { sub };
}

/* ---------- lead partner keys ---------- */
const keyHash = (k) => crypto.createHash('sha256').update(String(k)).digest('hex');
export async function createPartner(name) {
  const key = `rkcp_${crypto.randomBytes(24).toString('base64url')}`;
  const p = { id: newId(), name: String(name || '').trim().slice(0, 100), keyHash: keyHash(key), keyHint: key.slice(-4), active: true, created: new Date().toISOString(), count: 0 };
  await db().set(`partner:${p.id}`, p);
  return { partner: p, key };
}
export async function partnerFor(req) {
  const m = String(req.headers.get('authorization') || '').match(/^Bearer\s+(rkcp_[\w-]{20,})$/);
  if (!m) return null;
  const h = keyHash(m[1]);
  const { getAll } = await import('./core.mjs');
  const p = (await getAll('partner:')).find((x) => x.keyHash.length === h.length && crypto.timingSafeEqual(Buffer.from(x.keyHash), Buffer.from(h)));
  return p?.active ? p : null;
}
