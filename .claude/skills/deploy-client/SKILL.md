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
- Plain HTML pages in `public/`, Netlify Functions v2 in `netlify/functions/`, shared code in `netlify/lib/`, data in Netlify Blobs.
- Pushing to `origin main` deploys to production on Netlify at https://revantagekc.netlify.app.
- The repo is public. Never commit secrets, and never ask for keys or passwords in chat. Secrets go only in Netlify environment variables.

The shared client funnel is already built. Reuse it; do not copy files per client:
- `netlify/lib/clients.mjs`: the landing page template (`renderClientPage`), lead capture (`captureLead`), CRM forwarding with a 10-second timeout and one retry, failed-lead saving, and daily numbers (`clientstat:{slug}:{day}`).
- `netlify/functions/client-page.mjs`: serves `/c/{slug}/`, `/c/{slug}/thanks` and the client's private numbers page `/c/{slug}/dashboard?key=...`.
- `netlify/functions/client-lead.mjs`: `/api/client-lead`. Takes the page's form post or JSON. Hidden fields `client_id`, `source`, `timestamp`; honeypot and a 30-an-hour limit.
- Admin → Customers: one **Add customer** form holds the profile and the **Lead page** section (niche, target city, client email, optional CRM webhook, trust badges, Hidden test). Saving makes or updates `client:{slug}` and links it with `clientSlug` on `cust:{email}`. The customer page shows the lead page numbers and leads, a test-lead button and a resend button. Unticking Lead page pauses it; deleting the customer deletes the page. Old `#client:{slug}` links redirect to the customer.
- Each client is one blob, `client:{slug}`, made with `saveClient()`. Its slug comes from `slugify(name)` (LLC, Inc and Co are dropped).

Steps:

1. **Create the client**
   - Save the client with `saveClient({ name, city, state, niche, phone, webhook, services, badges, areas, headline, intro, isNew: true })`. The easiest way is Admin → Customers → Add customer, with Lead page ticked; to do it from code, run a short script against the production store only if the user asks.
   - Use only details the client confirmed for services, badges, phone and areas. Never make up reviews, ratings, licenses or years in business. Ask for anything missing.
   - If the client needs something the shared template can't do, change `renderClientPage` for everyone rather than copying it.

2. **Check the lead path**
   - From Admin → Customers → the customer, press **Send a test lead to their CRM** and confirm their CRM received it.
   - Each lead is also emailed to the client's email (from `GMAIL_USER`, reply goes to the lead) and a copy to the owner. Set the client email in the client form.
   - Texting leads is not built. If the client wants it, it needs a Twilio account with keys in Netlify; add it to `captureLead` and only text people who ticked the text box.

3. **Build check and deploy (only if code changed)**
   - Run `node --check` on changed `.mjs` and `.js` files, then `npm test`, and fix any errors.
   - Commit and push to `origin main`. Netlify deploys it.

4. **Output**
   - The live page: `https://revantagekc.netlify.app/c/{slug}/`
   - Their private numbers page link (from Admin → Customers → the customer; send it only to the client)
   - The test `curl` command shown on that same admin page
