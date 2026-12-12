---
name: deploy-client
description: Set up a client funnel for Revantage KC. Copies the main landing page template into a new client route, sends lead form submissions to the client's CRM webhook and the Revantage KC analytics database, runs a build check, and deploys.
argument-hint: "\"Client Business Name\" \"Target City\" \"Niche\" \"Client CRM Webhook URL\""
disable-model-invocation: true
---

Set up a new client funnel for Revantage KC using these arguments: $ARGUMENTS

Expected format: "Client Business Name" "Target City" "Niche" "Client CRM Webhook URL"

If any of the four is missing, or the webhook URL is not an https:// URL, stop and ask for it. Never make up a business name, city or webhook URL.

How this project is built:
- Plain HTML pages in `public/`. The main landing page template is `public/index.html`, and the trade quote pages in `public/` show the layout for a lead form.
- Netlify Functions v2 in `netlify/functions/` and shared code in `netlify/lib/`. Data is stored in Netlify Blobs through `db()` and `getAll()` from `netlify/lib/core.mjs`.
- Pushing to `origin main` deploys to production on Netlify at https://revantagekc.netlify.app.
- The repo is public. Never commit secrets, and never ask for keys or passwords in chat. Secrets go only in Netlify environment variables.

Steps:

1. **Copy the landing page template into a client route**
   - Make a slug from the business name, e.g. "Smith Roofing LLC" becomes `smith-roofing`.
   - Copy the main landing page template into `public/c/{slug}/index.html` so it is served at `/c/{slug}/`.
   - Change the headline, services, city references and call to action to fit the client's business name, niche and target city. Use only claims the client has confirmed. Never make up reviews, ratings, licenses or years in business.
   - The quote form posts to `/api/client-lead`. It includes hidden fields `client_id` (the slug), `source` and `timestamp`, plus the honeypot field the site's other forms use.
   - Save the client's settings as the blob `client:{slug}` with name, city, niche, CRM webhook URL and created date. Do not put the webhook URL in the page HTML.

2. **Send each lead to the client's CRM and to Revantage KC analytics**
   - Create `netlify/functions/client-lead.mjs` (path `/api/client-lead`) the first time, and reuse it for later clients.
   - For every submission:
     a) Check the form fields and the honeypot, and limit repeated sends the way the site's other forms do.
     b) POST the lead as JSON to the client's CRM webhook URL from `client:{slug}`, with a 10-second timeout and one retry. If it still fails, save the lead as `clientlead-failed:{slug}:{time}` so nothing is lost.
     c) Record the analytics event (`lead_captured`, `response_time`, `client_id`) in Netlify Blobs as `clientstat:{slug}:{YYYY-MM-DD}`, so the Revantage KC dashboard updates right away.
   - Add the new route to `dev/server.mjs` so it works on the local server too.

3. **Build check and deploy**
   - Run `node --check` on every changed `.mjs` and `.js` file, then `npm test`. Add a test for `client-lead` with a fake webhook. Fix any errors before going on.
   - Start the local server, open `/c/{slug}/` and submit the form once to make sure it works.
   - Commit with a clear message and push to `origin main`. Netlify deploys it.
   - Output:
     - The live page: `https://revantagekc.netlify.app/c/{slug}/`
     - Where to see the client's numbers in Revantage KC
     - A test `curl` command that posts a fake lead to `/api/client-lead` for this client
