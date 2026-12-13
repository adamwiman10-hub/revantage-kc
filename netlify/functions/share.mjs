// Public, unlisted page for a sent report: /r/<random token>. Enterprise
// customers forward the link to their team or save it as a PDF.
import { db, esc } from '../lib/core.mjs';

export default async (req) => {
  const t = new URL(req.url).pathname.split('/').pop();
  const rep = /^[A-Za-z0-9_-]{32}$/.test(t) ? await db().get(`share:${t}`) : null;
  const head = { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'cache-control': 'private, max-age=300' };
  if (!rep) return new Response('<!doctype html><meta charset="utf-8"><title>Report not found</title><body style="font-family:sans-serif;padding:40px"><h1>Report not found</h1><p>This link may be mistyped or the report may have been removed.</p><p><a href="/">Revantage KC</a></p>', { status: 404, headers: head });
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${esc(rep.subject)} | Revantage KC</title>
<style>body{margin:0;background:#e2e8f0;padding:20px 12px}.bar{max-width:680px;margin:0 auto 12px;display:flex;justify-content:space-between;align-items:center;gap:12px;font:14px -apple-system,'Segoe UI',Roboto,sans-serif;color:#334155}.bar button{font:inherit;font-weight:600;background:#0369a1;color:#fff;border:0;border-radius:8px;padding:10px 16px;min-height:44px;cursor:pointer}.bar button:focus-visible{outline:3px solid #0f172a;outline-offset:2px}.mail{max-width:680px;margin:0 auto;background:#fff;border-radius:12px;padding:20px 12px}
@media print{body{background:#fff;padding:0}.bar{display:none}.mail{padding:0;max-width:none}table{break-inside:avoid}}</style></head>
<body><div class="bar"><span>${esc(rep.subject)}</span><span><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> <button type="button" onclick="print()">Download as PDF</button></span></div><div class="mail">${rep.html}</div></body></html>`, { headers: head });
};
export const config = { path: '/r/*' };
