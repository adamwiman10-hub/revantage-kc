# Bid alert sign-ups: get every Kansas City area bid in your inbox

Many cities, schools and utilities around Kansas City post their bids only on sites that need a free vendor account. Your website can't read those sites on its own. Their alert emails are the way to get those bids.

**Use revantagekc@gmail.com for every account.** Then all alerts land in one place, and you can paste each one into **Admin → Opportunities → Paste a bid email**.

**Trades to pick on every site** (search each word and tick the matches):
concrete, asphalt, paving, sidewalk, construction, renovation, roofing, demolition, excavation, sewer, water main, landscaping, mowing, snow removal, tree, janitorial, custodial, cleaning, electrical, lighting, HVAC, plumbing, mechanical, computer, network, software, security, pest control, trash, signs.

**Business type:** pick "Construction" or "Services" and "Small business". If a site asks for a business address, use your virtual mailbox address.

---

## Do these first (they cover the most agencies)

### 1. Public Purchase: City of Independence, Metropolitan Community College, and more
1. Go to **publicpurchase.com** and click **Register** (top right). It's free.
2. Fill in your business details and pick the trades above.
3. After you sign in, go to the **Independence, MO** page and the **Metropolitan Community College** page and click **Register with this agency** on each.
4. Search agencies for "Missouri" and "Kansas" and register with any others within about an hour of KC.

### 2. BidNet Direct: Kansas City, Kansas Public Schools, Kansas City BPU, and the Kansas Purchasing Group
1. Go to **bidnetdirect.com/kansas** and click **Register**.
2. Choose the **free** option for the Kansas Purchasing Group. You don't need the paid statewide plan.
3. Pick the trades above.
4. Repeat at **bidnetdirect.com/missouri** for Missouri agencies that use BidNet.

### 3. QuestCDN: Overland Park and lots of KC construction projects
1. Go to **questcdn.com** and click **Register**. It's free; some projects charge a small fee to download plans.
2. Under alert settings, choose **Kansas** and **Missouri** and the construction trades above.

### 4. MissouriBUYS: State of Missouri
1. Go to **missouribuys.mo.gov** and click **Register**.
2. Pick your commodity codes by searching the trade words above. You'll get emails when Missouri agencies post matching bids.

### 5. State of Kansas supplier portal
1. Go to **supplier.sok.ks.gov** and click **Register**.
2. Pick your commodity codes the same way.

---

## Then these (one agency each)

| Agency | Where | What to do |
|---|---|---|
| City of Lawrence, KS | procurement.opengov.com/portal/lawrenceks | Click **Sign up**, then **Follow** the portal for new bids |
| City of Lenexa | lenexa.com → Bids and Requests for Proposals | Register with the Drexel Technologies plan room (free) |
| Kansas City Public Schools | kcpublicschools.org → Purchasing → Online Bidding System | Register for bid notifications |
| KCATA | kcata.org/procurement | Register with KC Blueprint (their plan room) |
| Port KC | portkc.com → RFPs / RFQs | Click **Bidding Notification** and enter your email |
| Lee's Summit R-7, Shawnee Mission, Blue Valley schools | Each district's Purchasing page | Email the purchasing office and ask to be added to the bidders list |
| City of St. Joseph | stjosephmo.gov → Bids & RFPs | Fill out the vendor forms (Purchasing, 816-271-5330) |
| Leavenworth County | leavenworthcounty.gov → Bid Notices | Call the County Clerk to be added to the bidders list |

---

## Already automatic (no sign-up needed)

The website already pulls these every morning: City of Kansas City MO, Jackson County, City of Olathe, Johnson County KS, Olathe Schools, North Kansas City Schools, KCATA open bids, Cass and Clay counties, Shawnee, Bonner Springs, Edwardsville, De Soto, Lansing, Basehor, Roeland Park, Lee's Summit, Wyandotte County/KCK, MoDOT KC-area lettings, and federal jobs from SAM.gov in Missouri and Kansas.

---

## Make the alerts easy to find in Gmail (2 minutes)

1. In Gmail, type this in the search bar and press Enter:
   `from:(publicpurchase.com OR bidnetdirect.com OR questcdn.com OR missouribuys.mo.gov OR sok.ks.gov OR opengov.com OR portkc.com OR mopublicnotices.com OR kansaspublicnotices.com OR civicplus.com OR libertymissouri.gov OR co.platte.mo.us OR nkc.org OR gladstone.mo.us OR lps53.org OR parkhill.k12.mo.us OR plattecountyschooldistrict.com)`
2. Click the **Show search options** icon at the right end of the search bar, then **Create filter**.
3. Tick **Apply the label**, choose **New label**, name it **Bid alerts**, and click **Create filter**.

Now every alert goes into **Bid alerts**, and **your website reads that label every 2 hours and adds the bids by itself.** The label name has to be exactly `Bid alerts`.

- Bids it can read fully (name, agency and due date) are added right away and start matching your customers.
- Emails it can't read fully (for example, one email listing several bids) wait in **Admin → Opportunities → Bid alert emails → Need a quick look**. Click **Open in form**, fix anything missing, save, then click **Dismiss**.
- To check right away instead of waiting, click **Check Gmail now** on that same page.
- It only reads the Bid alerts label. It never deletes, moves or marks your emails as read.

## Private invitations to bid (builders and general contractors)

Builders send invitations to bid to subcontractors on their bid lists (by email, or through BuildingConnected and similar tools). To pass these to paying customers:

1. Ask local builders to add revantagekc@gmail.com to their bid lists, or forward invitations you receive.
2. In Gmail, create a label called **Private bids** (or set `PRIVATE_BID_LABEL` in Netlify to another name) and put those emails under it. A Gmail filter can do this by sender.
3. Every 2 hours the site reads that label (read-only). Invitations with a title, a future due date and an estimator email or phone are added as "Private invitation to bid". The builder is listed as the buyer, and the person who sent it is the contact.
4. They show only to paying customers (dashboard, reports, alerts), never on public pages.
