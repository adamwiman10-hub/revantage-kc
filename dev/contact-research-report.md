# Contact research: what was built and the real 200-lead test

Date: December 15, 2026. Branch `claude/contact-research`. **Not pushed and not deployed** (owner's instruction).

## What it does

For every new lead, every morning (and on demand from Admin), in this order:

1. **Keeps what is already verified.** A contact you typed in Admin always wins. Verified company records are never overwritten.
2. **Reads the official record behind the lead** to find *who* to contact:
   - **KCMO permits (CompassKC):** the licensed contractor, the applicant business and the business opening. It also captures an email when one is written on the permit.
   - **Overland Park development cases:** Planning Commission and City Council agendas say "Application made by …". That gives the developer or applicant.
   - **Raymore permits:** the contractor and the phone written on the city permit.
   - **KCMO commercial permits with no business named:** businesses with a city license at that exact address. One business is Medium confidence. Two to four go to your review queue. More than four (a multi-tenant building) are skipped.
3. **Finds that business's phone and email**, cheapest first: the company website, then the Google business listing, then **Outscraper** (only if you switch it on), then any other licensed provider.
4. **Removes duplicates** and attaches the result to the lead. Possible matches wait for your review.
5. **Updates both dashboards.**

### Rules it follows

- **Private people are never named.** People listed on a permit without a business (homeowners) are dropped.
- **Low-confidence matches stay hidden** until you approve them.
- **Nothing is made up.**

### Confidence on every contact

- **High:** named in the official permit or agenda.
- **Medium:** one business licensed at the address, or the business Google lists at the address.
- **Low:** a possible match. Hidden from customers until you approve it.

### What customers see (`/portal`)

Each lead card has a **Who to contact** block:

- Company, contact person, position, phone, email
- Relationship to the job (for example "Licensed contractor on the permit" or "Developer (applied for this case)")
- Confidence, and the record it came from

Buttons: **Call now**, **Send email**, **View website**, **View original permit** (or planning agenda).

Filters: has phone, has email, verified, decision-maker, project value, trade, location, date posted.

### What you see (Admin → Contact enrichment)

**Coverage numbers:**
- Total leads; leads with phone, email or both; missing
- Unique phones and emails
- Duplicate contacts
- Coverage %
- How each contact was found and where each phone came from
- Research status and reasons
- Outscraper usage, monthly spend, cost per verified contact

**Buttons:**
- **Find missing contacts**
- **Research all existing leads**
- **Verify existing contacts**
- **Retry failed searches**
- **Review possible matches** (Approve / Reject)
- **Download a backup of all data**

### Runs by itself

- **Daily:** the existing 6 a.m. job now researches new leads first. Each run continues where the last one stopped, so the backlog clears without anyone clicking.
- **Research all existing leads:** a one-time run. It took 90 seconds for 200 leads, so all ~375 existing leads should take about 3 minutes.

## Real test: 200 existing leads

**Data used:** the same lead sources the site pulls each morning, pulled fresh into this test machine (1,331 leads). The research read the live city records. The production database cannot be reached from here, so production data was not touched.

**Sample:**
- All 44 Overland Park development cases
- All 5 Raymore permits
- 151 KCMO permits spread across every permit type

| Result | Count |
|---|---|
| Leads researched | 200 (90 seconds, 0 errors from the city sites; 1 license lookup failed and is retried the next day) |
| Business to contact identified | **139 (70%)** |
| …of those, a decision-maker (contractor, developer, business owner) | **123** |
| Unique businesses | 112 |
| A named person at that business | 66 |
| Confidence | 133 high, 6 medium, 1 lead with possible matches sent to review |
| Phones found in this test | 0, because the phone steps cannot run here (see below) |
| Emails found in this test | 1, written on a permit |
| Fabricated contacts | 0 |

### Business identified, by lead type

| Lead type | Identified |
|---|---|
| KCMO permits | 115 of 151 (76%) |
| Commercial demolition | 10 of 10 |
| Commercial remodel | 20 of 25 |
| New homes being built or finished | 26 of 32 |
| New business openings | 38 of 59 |
| Overland Park development cases | 20 of 44 (45%). The rest are not on a recent agenda yet; they are picked up when they are. |
| Raymore | 4 of 5 |

### Methods that worked best

| Method | Businesses found |
|---|---|
| CompassKC permit contacts | 108 |
| Overland Park agendas | 20 |
| Business licenses at the address | 6 |
| Builder already named on the lead | 5 |

### Why the other 61 leads found no business

| Reason | Leads |
|---|---|
| No business licensed at the address (and the permit named none) | 36 |
| The permit lists only private persons, who are never shown | 31 |
| Overland Park case not on a recent agenda yet | 24 |
| No business named on the permit | 9 |
| Multi-tenant building (more than four licensed businesses) | 3 |

Some leads have more than one reason, so these add up to more than 61.

### Why phones and emails could not be measured in this test

This test machine has no Google key and no Outscraper key, and its network blocks company websites. Those three steps find the phones and emails, and they only run on the live site.

Once deployed, they work on the 112 businesses found here. Run **Research all existing leads** right after the deploy to see the real phone and email numbers in Admin.

### The whole lead pool (1,331 leads)

Only **374 leads (28%)** come from records that name businesses.

| Leads | Why they are not researched |
|---|---|
| 810 | Property complaints (311, dangerous buildings, code cases). No business is named; homeowners are never guessed. These use the existing "Get owner's phone" lookup. |
| 95 | Overland Park and Olathe permit portals block automated reading (browser check). Not bypassed. |
| 35 | Olathe plans list only the city planner (already shown on the lead). |
| 17 | KCMO short-term rentals, which are not in CompassKC. |

## Your targets (per 1,000 leads), honestly

These are **estimates**, not measurements. They assume Google finds 60–80% of named businesses, and that 35–55% of businesses have an email on their website or through Outscraper.

| | Current lead mix | Business leads only (permits and development cases) |
|---|---|---|
| Business identified | ~195 | ~695 (measured 70%) |
| Unique business phones | ~95–125 | ~335–450 (target 400–525) |
| Verified emails | ~55–85 | ~195–310 (target 300+) |

- **Phones:** the target is close to reachable for business leads. It is not reachable for the current mix, because 61% of leads are homeowner complaints with no business behind them.
- **Emails:** they depend mostly on Outscraper and company websites.

## Cost per month

| Item | Cost |
|---|---|
| City records (CompassKC, agendas, business licenses) | Free |
| Google, new business lookups (~300 a month) | Inside Google's 1,000 free a month: $0 |
| Google phone renewals | **This is the main cost risk.** Google-only phones are renewed every day. With ~100 such phones that is about 3,000 calls a month, about $40, but the $10 spending limit (`ENRICH_MONTHLY_BUDGET`) stops it, and phones it cannot renew are hidden after 24 hours. Phones found on a company's own website do not expire. |
| Outscraper (~100–200 domains a month) | Inside the 500 free domains: $0. Paid use only if you allow it ($3 per 1,000 domains), capped at the limit you set (default $20). |
| Netlify | About 10–60 extra seconds a day in the existing morning job (the Overland Park agendas are read once a day). |

**Expected total: about $0–10 a month.** The hard ceiling is your Google limit plus your Outscraper limit. To keep the total under $20, set the Outscraper limit to $10.

## Integrations that would help most

1. **A working Google Places key in production.** This is the biggest lever for phones. Test it with Admin → Contact sources → Google → **Test**.
2. **Outscraper.** For emails, once its license is confirmed.
3. **Overland Park and Olathe permit data.** Ask both cities for an open-data export or API access that includes permit contacts. Their portals block automated reading.
4. **Overland Park staff-report PDFs.** They are attached to each agenda item. Reading them could add engineer and applicant contact details. Not built yet: it needs a PDF reader.

## How to switch on Outscraper (when you are ready)

1. Sign up at app.outscraper.com.
2. Email legal@outscraper.com and confirm you may show its results to your paying customers. Their public terms do not say so either way.
3. Add the key in Netlify:
   1. Go to **Site configuration → Environment variables → Add a variable**.
   2. Key: `OUTSCRAPER_API_KEY`.
   3. Value: your key from Outscraper (Profile → API key).
   4. Tick **Contains secret values**.

   Add it *before* the next production deploy so that deploy picks it up. Don't paste the key in chat.
4. In Admin → Contact enrichment → **Settings**:
   1. Tick **Outscraper license confirmed**.
   2. Optionally tick **Allow paid Outscraper use**.
   3. Set the monthly limit.
5. Click **Test** on the Outscraper row.

## Safety and existing data

- **No data migration.** Only new record types were added (`research:`, `planning:op`, `outscraper:`). No existing customer, subscription, saved lead or contact record changes shape.
- **Backup before going live.** Use **Download a backup of all data** in Admin.
- **Tests:** 88 automated tests pass, 5 of them new. The portal and admin pages were checked in a local browser.
