---
name: deploy-client
description: Generate a high-converting local landing page for a client, wire lead capture to the client's CRM and Revantage KC live analytics, and deploy it.
disable-model-invocation: true
---

You are setting up a new client funnel for Revantage KC using the provided arguments: $ARGUMENTS
(Expected format: "Client Business Name" "Target City" "Niche" "Client CRM Webhook URL")

If any of the four arguments is missing, stop and ask for it. Do not invent a business name, city or webhook URL.

How this site is built (read before starting):
- Plain HTML pages in `public/`, Netlify Functions v2 in `netlify/functions/`, shared code in `netlify/lib/`, data in Netlify Blobs via `db()` / `getAll()` from `netlify/lib/core.mjs`.
- Pushing to `origin main` deploys to production on Netlify (https://revantagekc.netlify.app).
- Tests: `npm test`. Local server: `node dev/server.mjs` (see earlier sessions for the env vars it needs).
- Secrets (Twilio keys, etc.) live only in Netlify environment variables. Never ask for them in chat and never commit them. The repo is public.

Follow these steps in order:

1. **Generate the Client Landing Page**
   - The first time, create a shared template at `public/clients/_template.html` (or a function that renders client pages) based on the site's existing trade quote pages, so every client page shares one design.
   - Save the client's settings as a blob `client:{slug}`: name, city, niche, services, phone, CRM webhook URL, created date. Serve the page at `/c/{slug}`.
   - Customize the headline, service bullets, local city references and trust badges for the client's business name, niche and target city. Only use trust claims the client has confirmed (license, insurance, years in business, reviews). Never make up reviews or ratings.
   - The quote form and click-to-call button include hidden tracking fields `client_id`, `source` and `timestamp`.

2. **Wire the Lead-Routing & Live Numbers Webhook**
   - One function (e.g. `netlify/functions/client-lead.mjs`) handles every form submission and call click for all clients, so each:
     a) Sends an instant SMS confirmation to the lead, only if `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM` are set in Netlify and the lead ticked a box agreeing to texts. Otherwise skip SMS and say so in the output.
     b) POSTs the lead payload to the client's CRM webhook URL (with a timeout, one retry, and the failure saved so nothing is lost).
     c) Records the event metrics (`lead_captured`, `response_time`, `client_id`) in Netlify Blobs (`clientstat:{slug}:{day}`) so the client's dashboard and Admin → Clients update immediately.
   - Add the honeypot and rate limits the site's other forms use.

3. **Verify & Deploy**
   - Run `node --check` on changed files and `npm test`; add a test for the new handler. Load the page on the local server and submit the form once.
   - Commit the new client setup to git and push to `main` (Netlify deploys it).
   - Output the live client URL, their Revantage KC dashboard link, and a test `curl` command to verify the webhook fires cleanly.
