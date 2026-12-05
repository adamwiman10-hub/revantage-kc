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

### Local and state listings (automatic, no setup needed)

Every morning the site also collects open bids from these sites:

- City of Kansas City, MO (Bonfire)
- Jackson County, MO (Bonfire)
- City of Olathe (Bonfire)
- Johnson County, KS (IonWave)
- Olathe Public Schools (IonWave)
- KCATA (RideKC transit)
- Cass County and Clay County, MO
- Shawnee, Bonner Springs, Edwardsville, De Soto, Lansing, Basehor and Roeland Park, KS (city "Bid Postings" pages)
- City of Lee's Summit
- Wyandotte County / Kansas City, KS
- MoDOT highway lettings, Kansas City area counties only

These sites don't publish an industry code, so the site guesses one from the title. Listings appear under **Opportunities → Local and state listings**, and each source shows **Working** or **Problem**. If a source has a problem, its listings from the last good update are kept. The section also lists other agencies that need a free vendor account. Sign up there with the business Gmail so their bid alerts reach your inbox.

## 4. Take payments with Stripe (about 20 minutes)

1. Create a Stripe account and complete the business details so you can receive payouts.
2. **Products → Add product**, four times, each one a monthly recurring price:
   - Leads only, $19
   - Starter, $49
   - Professional, $99
   - Enterprise, $249

   Keep these exact prices. They are how the console knows which plan someone bought.

   **Founding customers (half price for 2 months):** in Stripe, go to **Products → Coupons → New**. Choose **Percentage discount** 50%, **Duration: Multiple months**, 2 months, and limit it to 5 redemptions. Give your first 5 customers the code, or turn on **Allow promotion codes** on your payment links.
3. For each product, choose **Create payment link**. Under **After payment**, choose **Don't show confirmation page → Redirect** and enter `https://YOUR-SITE/welcome.html`. That page collects the new customer's business profile.
4. Add the links in Netlify:
   - `STRIPE_LINK_LEADS`
   - `STRIPE_LINK_STARTER`
   - `STRIPE_LINK_PROFESSIONAL`
   - `STRIPE_LINK_ENTERPRISE`
5. **Settings → Billing → Customer portal**: turn it on, copy the login link, and add it as `STRIPE_PORTAL_LINK`. This lets customers update their card or cancel on their own.
6. **Developers → Webhooks → Add endpoint**:
   - URL: `https://YOUR-SITE/api/stripe-webhook`
   - Events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`

   Copy the **signing secret** (it starts with `whsec_`) and add it as `STRIPE_WEBHOOK_SECRET`.
7. Redeploy. Test with Stripe's test mode first, using card number 4242 4242 4242 4242, before switching to live.

## 5. Send reports and get alerts from your Gmail (about 5 minutes, free)

One setting turns on two things:
- a **Send email** button that delivers reports straight from revantagekc@gmail.com
- an email alert to you for every free search, profile, message and payment

1. Sign in to revantagekc@gmail.com, then go to **myaccount.google.com → Security**.
2. Turn on **2-Step Verification** if it's off. Google requires it for app passwords.
3. Go to **myaccount.google.com/apppasswords**, or search "App passwords" in the account settings.
4. Type a name like **Revantage site** and click **Create**.
5. Google shows a 16-letter code. Copy it. Don't send it to anyone.
6. In Netlify, add it as `GMAIL_APP_PASSWORD`, then redeploy.
7. Test it: submit the free search form with your own details. An alert should arrive within a minute. If it's not in your inbox, check Spam.

Reports you send appear in your Gmail **Sent** folder, and customer replies come back to the same inbox. Gmail allows about 500 emails a day.

If you ever change the Gmail password, Google cancels app passwords. Create a new one and update it in Netlify.

*Alternative for alerts only:* add a Resend key as `RESEND_API_KEY`, created at resend.com with an account signed up under revantagekc@gmail.com.

## 6. Optional settings

| Name | What it does |
|---|---|
| `CONTACT_PHONE` | Your business phone, e.g. `(816) 555-1234`. It appears on the website footer, About and Contact pages, and in report emails. |
| `SENDER_NAME` | The name that signs each report. Default: `Adam`. |
| `FOLLOWUP_OFFER` | A line added to free-sample follow-up emails, e.g. `Reply this week and your first month is 20% off.` If you mention a discount, create the coupon in Stripe too. |
| `MAILING_ADDRESS` | Your business mailing address, e.g. `PO Box 1234, Kansas City, MO 64141`. It's printed at the bottom of the weekly jobs email and lead alerts. The CAN-SPAM law requires a postal address in marketing emails. A P.O. box or virtual mailbox is fine. |
| `SITE_URL` | Your site's address. Report links use it. |
| `BONFIRE_EXTRA` | More agencies that use Bonfire, in the form `org\|Name\|City\|State\|Level`, separated by `;`. For example, `olatheks\|City of Olathe\|Olathe\|KS\|City`. The org is the first part of the agency's Bonfire address (`org.bonfirehub.com`). |
| `CIVIC_EXTRA` | More cities whose site has a standard "Bid Postings" page, in the form `https://www.city.gov/Bids.aspx\|Name\|City\|State\|Level`, separated by `;`. |
| `IONWAVE_EXTRA` | More agencies that use IonWave, in the same form as `BONFIRE_EXTRA`. The org is the first part of `org.ionwave.net`. |
| `MODOT_COUNTIES` | The Missouri counties to keep from MoDOT lettings. Default: `JACKSON,CLAY,PLATTE,CASS,RAY,LAFAYETTE,JOHNSON,CLINTON,BATES`. |

### Private-work leads (automatic, no setup needed)

The **Leads** page in the console has two kinds of leads to pass to your customers:

- **Quote requests** from your website's **Get free quotes** page (`/get-quotes.html`). Homeowners, businesses and property managers say what they need, and you get an email alert for each one. Share that page on Facebook, Nextdoor and your Google Business Profile.
- **Public-record leads**, updated every morning from Kansas City, MO open data (data.kcmo.org) and Overland Park building permits:
  - new businesses getting a business license, commercial spaces about to open, and commercial construction, remodels and demolition (from city permits)
  - 311 reports that the property owner usually has to pay to fix: sewer backups, yard water line leaks, property maintenance violations, weeds, trash, rats and rental inspections
  - Overland Park permits: commercial construction, tenant finish and demolition, new homes, pools (they need a fence) and large additions
  - KCMO Dangerous Buildings List: buildings the owner must repair or tear down (cases already handed to a city demolition contractor are left out)

Each lead shows which trades it fits and which of your customers work in that trade. After you pass a lead on, type the customer's name under it and click **Save**, so you know it's been handled. Public-record leads have an address but no name or phone number. Your customer can stop by or mail a postcard. They shouldn't mention that a neighbor reported it.

### Bid alert emails (automatic)

Sign up for the bid alert sites in `BID-ALERTS.md` with revantagekc@gmail.com and make the Gmail label **Bid alerts**. Every 2 hours the site reads new emails under that label (using `GMAIL_APP_PASSWORD`) and adds each bid it can read fully. The rest wait under **Opportunities → Bid alert emails** for a quick check. To use a different label name, set `ALERT_LABEL`.

### Free weekly "KC jobs this week" email

The **Open jobs** page (`/jobs.html`) has a signup box. Each Monday, open **Emails** in the console, click **Send a test to myself** to check it, then **Send this week's email**. It sends 20 at a time from your Gmail, so press it again until it says everyone has it. Every email has an unsubscribe link that works on its own. Needs `GMAIL_APP_PASSWORD` and `MAILING_ADDRESS`.

### Automatic lead alerts for paying customers

Every morning at about 7 a.m., customers on a plan get an email with new public-record leads in their trade (their **Main industry**). Leads only and Starter get them once a week, Professional and Enterprise daily. Each lead goes to a customer once, and only leads from the last 10 days are sent, up to 15 per email. **Emails** in the console shows how many leads are waiting for each customer, with a **Send now** button. Customers can unsubscribe from alerts without affecting their plan. Quote requests from your website are still sent by hand from **Leads**, so you can pick the best contractor.

### Customer dashboard (`/my.html`)

Customers sign in with their email. They get a one-time sign-in link from your Gmail (no passwords). The dashboard shows the open contracts you've sent them with days left, their private leads (paying customers only; free accounts see how many they're missing and a link to plans), their past reports, and a **Report a win** form. Wins show up on **Today** in the console, and you get an email for each one. When a customer ticks "You can quote me", ask them for a Google review and add their quote to your website. Needs `GMAIL_APP_PASSWORD` and `SESSION_SECRET`. The link is in the website footer ("Customer sign in") and at the bottom of every report.

### Pages for Google

- **Trade pages by city** (63 pages, like `fence-companies-olathe-ks.html`): seven homeowner trades in nine suburbs, each with the quote form. They're built from the Kansas City trade pages. After editing a Kansas City trade page, run `node dev/build-city-pages.mjs` to rebuild the city pages and `sitemap.xml`.
- **Government jobs by trade** (`/government-jobs/` and `/government-jobs/concrete`, etc.): live lists of open bids for each trade, built fresh from your listings so Google can read them.

After deploying, open Google Search Console (search.google.com/search-console), add your site, and submit `sitemap.xml` so Google finds the new pages faster.

## How a normal day works

1. Check your email. Each free search sends you an alert with a button that opens that customer in the console.
2. Add bids from your alert emails (MissouriBUYS, QuestCDN, Public Purchase and others). Open the alert in Gmail, select all, and copy it. In the console, go to **Opportunities → Paste a bid email**, paste it and click **Fill in the form**. Check the fields, then save. If you already have that bid, the console warns you.
3. Open `/admin/`. **Today** shows:
   - reports due (Starter weekly, the other plans daily)
   - new free searches
   - **Follow-ups due**: free-sample leads who got their report 3 or more days ago and haven't subscribed
4. Click **Prepare report** next to a customer, then **Find matches now**. The best matches are already ticked. Untick anything that isn't a fit.
5. Click **Build report**. The email is laid out to match the customer's plan:
   - **Starter:** short contract cards and a deadline list
   - **Professional:** adds "Can you bid?" checks, score breakdowns and reminders for contracts sent earlier that are due within 7 days
   - **Enterprise:** everything in Professional, plus contracts grouped by state, their team list and a link to view or download the report as a PDF
   - **No plan yet (free search):** a free sample that ends with a link to the plans
6. Open **Contract summaries** and write a sentence or two about each job in plain English. Each summary is saved with the contract, so you write it once and it's reused for every customer.
7. Click **Update preview**, then **Send email**. The report goes out from your Gmail, the next report is scheduled and the Enterprise share link turns on.
   - No Gmail app password yet? Click **Copy and open Gmail**, paste into the draft, send it, then click **Mark as sent**.
8. For each follow-up due, click **Send follow-up**.
9. Open **Leads**. Send each new quote request to a customer in that trade, then mark it sent. Public-record leads go out to customers automatically. On Mondays, send the weekly jobs email from **Emails**.
10. Found a city, county or school bid? Add it under **Opportunities → Add a listing**. It's included in everyone's matching.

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

