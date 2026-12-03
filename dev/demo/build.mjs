import { build } from 'esbuild';
import path from 'node:path';
const repo = '/home/user/revantage-kc';
const swap = { 'core.mjs': `${repo}/dev/demo/core-browser.mjs`, 'node:fs/promises': `${repo}/dev/demo/fs-browser.mjs` };
const env = { ADMIN_PASSWORD: 'demo', SESSION_SECRET: 'demo', SAM_API_KEY: 'demo', RKC_SAM_FIXTURE: 'demo', SAM_STATES: 'MO,KS', STRIPE_WEBHOOK_SECRET: 'demo', STRIPE_LINK_STARTER: 'demo', STRIPE_LINK_PROFESSIONAL: 'demo', STRIPE_LINK_ENTERPRISE: 'demo', STRIPE_PORTAL_LINK: 'demo' };
await build({
  entryPoints: [`${repo}/dev/demo/entry.mjs`], bundle: true, format: 'iife', platform: 'browser', target: 'es2020', outfile: process.argv[2],
  define: Object.fromEntries([...Object.entries(env).map(([k, v]) => [`process.env.${k}`, JSON.stringify(v)]), ['process.env.RKC_LOCAL_STORE', '""']]),
  banner: { js: `var process = { env: ${JSON.stringify(env)} };` },
  plugins: [{ name: 'swap', setup(b) {
    b.onResolve({ filter: /(^node:fs\/promises$|\/core\.mjs$)/ }, (a) => {
      if (a.importer.includes('/dev/demo/')) return;
      const k = a.path === 'node:fs/promises' ? a.path : 'core.mjs';
      return { path: swap[k] };
    });
    b.onResolve({ filter: /^(node:|@netlify\/blobs)/ }, (a) => ({ path: a.path, namespace: 'empty' }));
    b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'export default {}; export const getStore = () => { throw new Error("no blobs in demo"); };' }));
  } }],
});
console.log('built');
