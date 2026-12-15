// Client landing pages: /c/{slug}/, the thank-you page /c/{slug}/thanks and
// the client's private numbers page /c/{slug}/dashboard?key=...
import { safeEqual, isAdmin } from '../lib/core.mjs';
import { getClient, countView, renderClientPage, renderThanks, renderDashboard, statsFor, leadsFor, renderUnavailable, pageBlock } from '../lib/clients.mjs';

const html = (body, status = 200, extra = {}) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...extra } });
const notFound = () => html('<!doctype html><meta charset="utf-8"><title>Not found</title><p>This page does not exist. <a href="/">Revantage KC</a></p><footer style="text-align:center;font-size:.85rem;color:#64748b;padding:20px 12px 28px"><a href="/" style="color:inherit">Revantage KC</a> · <a href="/privacy" style="color:inherit">Privacy Policy</a> · <a href="/terms" style="color:inherit">Terms of Service</a></footer>', 404);

export default async (req) => {
  const url = new URL(req.url);
  const [, , slug = '', sub = ''] = url.pathname.split('/');
  if (!slug) return notFound();
  if (!url.pathname.startsWith(`/c/${slug}/`) && !sub) return Response.redirect(`${url.origin}/c/${slug}/${url.search}`, 301);
  const c = await getClient(slug);
  if (!c || c.slug !== slug) return notFound();
  if (sub === 'dashboard') {
    if (!safeEqual(url.searchParams.get('key') || '', c.key)) return notFound();
    return html(renderDashboard(c, await statsFor(c.slug), (await leadsFor(c.slug, 50)).filter((l) => !l.test)), 200, { 'x-robots-tag': 'noindex, nofollow' });
  }
  if (!c.active) return notFound();
  // Their subscription stopped (canceled, paused or unpaid), or they are on the $19 Leads plan,
  // which has no lead page: no form, no call button, no leads.
  const block = await pageBlock(c);
  if (block === 'billing') return html(renderUnavailable(c), 503, { 'x-robots-tag': 'noindex', 'retry-after': '86400' });
  if (block) return html(renderUnavailable(c), 404, { 'x-robots-tag': 'noindex' });
  if (sub === 'thanks') return html(renderThanks(c), 200, { 'x-robots-tag': 'noindex' });
  if (sub) return notFound();
  // Only real visitors count: not bots, not you in Admin, not a customer signed in to their dashboard.
  const own = isAdmin(req) || /(?:^|;\s*)rkc_my=/.test(req.headers.get('cookie') || '');
  if (!own && !/bot|crawl|spider|preview|headless/i.test(req.headers.get('user-agent') || '')) await countView(c.slug);
  return html(renderClientPage(c), 200, c.hidden ? { 'x-robots-tag': 'noindex, nofollow' } : {});
};
export const config = { path: ['/c/*'] };
