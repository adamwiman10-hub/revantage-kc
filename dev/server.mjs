// Local stand-in for Netlify: serves public/ and routes /api/* to the functions.
// Usage: ADMIN_PASSWORD=x SESSION_SECRET=y node dev/server.mjs
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.RKC_LOCAL_STORE ||= path.join(root, 'dev/.store');
const routes = {
  '/api/submit': (await import('../netlify/functions/submit.mjs')).default,
  '/api/config': (await import('../netlify/functions/config.mjs')).default,
  '/api/hit': (await import('../netlify/functions/hit.mjs')).default,
  '/api/client-lead': (await import('../netlify/functions/client-lead.mjs')).default,
  '/api/preview': (await import('../netlify/functions/preview.mjs')).default,
  '/api/opp': (await import('../netlify/functions/opp.mjs')).default,
  '/api/jobs': (await import('../netlify/functions/jobs.mjs')).default,
  '/api/unsubscribe': (await import('../netlify/functions/unsubscribe.mjs')).default,
  '/api/stripe-webhook': (await import('../netlify/functions/stripe-webhook.mjs')).default,
  '/api/twilio/voice': (await import('../netlify/functions/twilio.mjs')).default,
  '/api/twilio/sms': (await import('../netlify/functions/twilio.mjs')).default,
  '/api/checkout': (await import('../netlify/functions/checkout.mjs')).default,
  '/api/create-portal-session': (await import('../netlify/functions/create-portal-session.mjs')).default,
  '/api/photo': (await import('../netlify/functions/photo.mjs')).default,
  '/api/verify-phone': (await import('../netlify/functions/verify-phone.mjs')).default,
  '/api/partner/leads': (await import('../netlify/functions/partner.mjs')).default,
  '/api/leads/ingest': (await import('../netlify/functions/leads-ingest.mjs')).default,
  '/.netlify/functions/enrich-background': (await import('../netlify/functions/enrich-background.mjs')).default,
};
const admin = (await import('../netlify/functions/admin.mjs')).default;
const share = (await import('../netlify/functions/share.mjs')).default;
const my = (await import('../netlify/functions/my.mjs')).default;
const clientPage = (await import('../netlify/functions/client-page.mjs')).default;
const tradeJobs = (await import('../netlify/functions/trade-jobs.mjs')).default;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png' };
const port = Number(process.env.PORT || 8888);
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const fn = routes[url.pathname] || (url.pathname.startsWith('/api/admin/') ? admin : url.pathname === '/api/my' || url.pathname.startsWith('/api/my/') ? my : url.pathname.startsWith('/r/') ? share : url.pathname.startsWith('/government-jobs') ? tradeJobs : url.pathname.startsWith('/c/') ? clientPage : null);
  if (fn) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await fn(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
    const headers = Object.fromEntries(r.headers);
    res.writeHead(r.status, headers); res.end(Buffer.from(await r.arrayBuffer())); return;
  }
  let p = path.join(root, 'public', decodeURIComponent({ '/privacy': '/privacy.html', '/terms': '/terms.html', '/portal': '/my.html' }[url.pathname] || url.pathname));
  if (!p.startsWith(path.join(root, 'public'))) { res.writeHead(403); res.end(); return; }
  try { if ((await fs.stat(p)).isDirectory()) p = path.join(p, 'index.html'); const data = await fs.readFile(p); res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); res.end(data); }
  catch { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found'); }
}).listen(port, () => console.log(`Revantage KC running at http://localhost:${port}  (admin: /admin/)`));
