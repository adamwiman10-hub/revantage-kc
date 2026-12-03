# Revantage KC: going live

This folder is the whole business system:

- **The public website** in `public/`
- **The admin console** at `/admin/`
- **The server code** in `netlify/`, which saves forms, records Stripe payments, pulls SAM.gov listings and scores matches

It runs on Netlify's free plan. Netlify also stores the data, so there is no separate database.

## 1. Put the site on Netlify (about 10 minutes)

1. Create a free account at netlify.com. Signing in with GitHub is easiest.
2. Click **Add new site → Import an existing project → GitHub** and pick the `revantage-kc` repository.
3. Leave the build settings as Netlify fills them in (publish directory `public`), then click **Deploy**.
4. You get an address like `revantage-kc.netlify.app`. That is your live site until you buy a domain.

## 2. Set your admin password

In Netlify, go to **Site configuration → Environment variables → Add a variable** and add:

| Name | Value |
|---|---|
| `ADMIN_PASSWORD` | A long password only you know |
| `SESSION_SECRET` | Any long random text (mash the keyboard for 40+ characters) |

Then go to **Deploys → Trigger deploy → Deploy site**. Sign in at `your-site/admin/`.

## 3. Turn on federal listings from SAM.gov (free)

1. Sign in at sam.gov (it uses a free Login.gov account).
2. Open **Profile → Account Details → Public API Key**, then request and copy your key.
3. Add it in Netlify as `SAM_API_KEY`, then redeploy.
4. *Optional:* add `SAM_STATES` to choose which states to pull. The default is `MO,KS`; for example, use `MO,KS,NE,IA,OK`.

Listings update every morning by themselves. You can also press **Update now** under Opportunities. A basic SAM.gov key allows only about 10 requests a day, so don't press it repeatedly.

## 4. Take payments with Stripe (about 20 minutes)

1. Create a Stripe account and complete the business details so you can receive payouts.
2. **Products → Add product**, three times, each one a monthly recurring price:
   - Starter, $49
   - Professional, $99
   - Enterprise, $249

   Keep these exact prices. They are how the console knows which plan someone bought.
3. For each product, choose **Create payment link**. Under **After payment**, choose **Don't show confirmation page → Redirect** and enter `https://YOUR-SITE/welcome.html`. That page collects the new customer's business profile.
4. Add the three links in Netlify:
   - `STRIPE_LINK_STARTER`
   - `STRIPE_LINK_PROFESSIONAL`
   - `STRIPE_LINK_ENTERPRISE`
5. **Settings → Billing → Customer portal**: turn it on, copy the login link, and add it as `STRIPE_PORTAL_LINK`. This lets customers update their card or cancel on their own.
6. **Developers → Webhooks → Add endpoint**:
   - URL: `https://YOUR-SITE/api/stripe-webhook`
   - Events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`

   Copy the **signing secret** (it starts with `whsec_`) and add it as `STRIPE_WEBHOOK_SECRET`.
7. Redeploy. Test with Stripe's test mode first, using card number 4242 4242 4242 4242, before switching to live.

## How a normal day works

1. Open `/admin/`. **Today** shows the reports due (Starter weekly, the other plans daily) and any new free-search requests.
2. Click **Prepare report** next to a customer, then **Find matches now**. The best matches are already ticked. Untick anything that isn't a fit.
3. Click **Build report**, then **Copy for email**. Paste it into a new email to the customer and send it.
4. Click **Mark as sent**, which schedules their next report.
5. Found a city, county or school bid on a local procurement page? Add it under **Opportunities → Add a listing**, and it is included in everyone's matching.
6. A free-search lead works the same way: find matches, build the report and send it as their free sample.

## Later

- **Your own domain:** add it in Netlify under **Domain management**. Then update the Stripe redirect and webhook URLs to the new address.
- **Sending reports from the console:** once you have a business email, an email service can be connected so **Mark as sent** actually sends the report.

## For developers

```bash
npm install
```

```bash
npm test
```

```bash
ADMIN_PASSWORD=dev SESSION_SECRET=dev RKC_SAM_FIXTURE=dev/sam-fixture.json SAM_API_KEY=x npm run dev
```

The last command starts a local copy on http://localhost:8888, using sample SAM.gov data and storage in `dev/.store/`.

## Optional setting

- `SITE_URL`: your site's address, for example `https://revantagekc.com`. Report emails use it for the "View contract details" links. If it's not set, the address you used to open the admin console is used instead.
