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

## 5. Get an email for every new request (about 5 minutes, free)

This sends an alert to revantagekc@gmail.com whenever someone requests a free search, fills in their customer profile, sends a message or pays. You don't need your own domain.

1. Go to resend.com and **sign up using revantagekc@gmail.com**. It must be that address: without your own domain, Resend only delivers to the email you signed up with.
2. Go to **API Keys → Create API key**. Name it "Revantage alerts", choose **Sending access**, and click **Add**.
3. Copy the key (it starts with `re_`). Don't send it to anyone.
4. In Netlify, add it as `RESEND_API_KEY`, then redeploy.
5. Test it: submit the free search form on your site with your own details. The alert should arrive within a minute. If it's not in your inbox, check Spam and mark it "Not spam".

## 6. Optional settings

| Name | What it does |
|---|---|
| `CONTACT_PHONE` | Your business phone, e.g. `(816) 555-1234`. It appears on the website footer, About and Contact pages, and in report emails. |
| `SENDER_NAME` | The name that signs each report. Default: `Adam`. |
| `FOLLOWUP_OFFER` | A line added to free-sample follow-up emails, e.g. `Reply this week and your first month is 20% off.` If you mention a discount, create the coupon in Stripe too. |
| `SITE_URL` | Your site's address. Report links use it. |

## How a normal day works

1. Check your email. Each free search sends you an alert with a button that opens that customer in the console.
2. Open `/admin/`. **Today** shows:
   - reports due (Starter weekly, the other plans daily)
   - new free searches
   - **Follow-ups due**: free-sample leads who got their report 3 or more days ago and haven't subscribed
3. Click **Prepare report** next to a customer, then **Find matches now**. The best matches are already ticked. Untick anything that isn't a fit.
4. Click **Build report**. The email is laid out to match the customer's plan:
   - **Starter:** short contract cards and a deadline list
   - **Professional:** adds "Can you bid?" checks, score breakdowns and reminders for contracts sent earlier that are due within 7 days
   - **Enterprise:** everything in Professional, plus contracts grouped by state, their team list and a link to view or download the report as a PDF
   - **No plan yet (free search):** a free sample that ends with a link to the plans
5. Open **Contract summaries** and write a sentence or two about each job in plain English. Each summary is saved with the contract, so you write it once and it's reused for every customer.
6. Click **Update preview**, then **Copy addresses** and **Copy for email**. Paste both into a new email and send it.
7. Click **Mark as sent**. That schedules the next report and turns on the Enterprise share link.
8. For each follow-up due, click **Copy follow-up email**, send it, then click **Mark followed up**.
9. Found a city, county or school bid? Add it under **Opportunities → Add a listing**. It's included in everyone's matching.

## Get found on Google (free, about 15 minutes, then a few days for verification)

1. Go to business.google.com and sign in with revantagekc@gmail.com.
2. Add your business:
   - name: **Revantage KC**
   - category: **Business management consultant** or **Consultant**
3. Choose **"I deliver goods and services to my customers"** and add the Kansas City metro as your service area. That keeps your home address hidden.
4. Add your phone number and website: `https://revantagekc.netlify.app`.
5. Complete Google's verification, usually a video or a phone call.
6. Add a short description, your photo or logo, and ask your first happy customers for a review.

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

