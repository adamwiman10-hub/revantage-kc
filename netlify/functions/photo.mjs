// Job photos homeowners attach to a quote request. Private: only signed links
// (sent to the matched contractors and shown in Admin) open them.
import { readPhoto } from '../lib/intake.mjs';
export default async (req) => {
  const u = new URL(req.url);
  const p = await readPhoto(u.searchParams.get('k'), u.searchParams.get('s'));
  if (!p) return new Response('Not found', { status: 404 });
  return new Response(p.data, { headers: { 'content-type': p.type, 'cache-control': 'private, max-age=86400', 'x-robots-tag': 'noindex', 'content-disposition': 'inline' } });
};
export const config = { path: '/api/photo' };
