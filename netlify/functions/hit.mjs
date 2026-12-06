// Private visitor counts. No cookies, no IP addresses, nothing personal:
// each page view adds one to a daily total, by page and by where the
// visitor came from. A "visit" is the first page in a browser tab session.
import { db, json } from '../lib/core.mjs';

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|curl|wget|python|node-fetch|axios|monitor/i;
const clean = (s, n) => String(s || '').toLowerCase().replace(/[^a-z0-9._\-/]/g, '').slice(0, n);

export default async (req) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  if (BOT.test(req.headers.get('user-agent') || '')) return new Response(null, { status: 204 });
  let b; try { b = await req.json(); } catch { return new Response(null, { status: 204 }); }
  let page = clean(b.p, 80).replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
  if (page.startsWith('/admin') || page.startsWith('/r/') || page.startsWith('/api')) return new Response(null, { status: 204 });
  if (!page.startsWith('/')) page = '/' + page;
  const self = new URL(req.url).hostname;
  let source = clean(b.s, 40);
  if (!source) { source = clean(String(b.r || '').replace(/^www\./, ''), 40); if (!source || source === self.replace(/^www\./, '')) source = b.v ? 'direct' : ''; }
  if (/google\./.test(source)) source = 'google'; else if (/facebook|fb\.|m\.facebook/.test(source)) source = 'facebook'; else if (/instagram/.test(source)) source = 'instagram'; else if (/bing\./.test(source)) source = 'bing';
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const store = db();
  const k = `stats:${day}`;
  const s = (await store.get(k)) || { day, views: 0, visits: 0, pages: {}, sources: {}, refs: 0 };
  s.views++;
  if (b.v) { s.visits++; if (source) s.sources[source] = (s.sources[source] || 0) + 1; }
  if (Object.keys(s.pages).length < 300 || s.pages[page]) s.pages[page] = (s.pages[page] || 0) + 1;
  if (b.ref && b.v) s.refs = (s.refs || 0) + 1;
  await store.set(k, s);
  return new Response(null, { status: 204 });
};
export const config = { path: '/api/hit' };
