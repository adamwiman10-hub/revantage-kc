{
const $ = (s, el = document) => el.querySelector(s);
const main = $('#main');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (iso, time) => iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', ...(time ? { hour: 'numeric', minute: '2-digit' } : {}) }) : '—';
const ago = (iso) => { if (!iso) return 'never'; const d = Math.round((Date.now() - new Date(iso)) / 86400e3); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
const PLAN = { leads: 'Leads only', starter: 'Starter', professional: 'Professional', enterprise: 'Enterprise' };
const STATUS = { active: ['Active', 'chip-good'], trialing: ['Trial', 'chip-good'], past_due: ['Payment failed', 'chip-bad'], canceled: ['Canceled', 'chip-neutral'], lead: ['Free-search lead', 'chip-info'], 'profile-only': ['Profile, no payment yet', 'chip-warn'], paused: ['Paused', 'chip-neutral'], incomplete: ['Payment incomplete', 'chip-warn'], unpaid: ['Unpaid', 'chip-bad'] };
const INDUSTRY = { concrete: 'Concrete and asphalt', cleaning: 'Commercial cleaning', landscaping: 'Landscaping', construction: 'General construction', electrical: 'Electrical', hvac: 'Plumbing and HVAC', roofing: 'Roofing', metal: 'Metal fabrication', masonry: 'Masonry and restoration', cabinets: 'Cabinets and millwork', excavation: 'Excavation', security: 'Security', pest: 'Pest control', engineering: 'Engineering', rental: 'Equipment rental', printing: 'Commercial printing', catering: 'Catering', waste: 'Waste management', it: 'IT services', other: 'Other' };
const INDUSTRY_OLD = { facilities: 'Janitorial and facility services', professional: 'Professional and consulting services', transportation: 'Transportation and logistics', supplies: 'Supplies and equipment', food: 'Food service and catering', health: 'Health and social services', marketing: 'Marketing, print and media', environmental: 'Waste and environmental services' };
const CERTS = { small: 'Small business', sam: 'Active SAM.gov registration', wosb: 'WOSB', sdvosb: 'SDVOSB', edwosb: 'EDWOSB', iee: 'IEE / ISBEE', vosb: 'Veteran-owned', '8a': 'SBA 8(a)', hubzone: 'HUBZone', mbe: 'MBE', wbe: 'WBE', dbe: 'DBE', slbe: 'Local small business' };
const NAICS_HINT = { 56171: 'Pest control', 56172: 'Commercial cleaning', 56173: 'Landscaping', 23816: 'Roofing', 23821: 'Electrical', 23822: 'Plumbing and HVAC', 23814: 'Masonry', 332: 'Metal fabrication', 23811: 'Concrete', 23731: 'Concrete and asphalt', 23711: 'Excavation', 236: 'General construction', 5616: 'Security', 5413: 'Engineering', 5324: 'Equipment rental', 3231: 'Printing', 722: 'Catering', 562: 'Waste management', 5415: 'IT services', 541611: 'Consulting or professional' };
const MORE_SOURCES = [
  ['City of Overland Park', 'https://www.opkansas.gov', 'bids go out on QuestCDN; register there for alerts'],
  ['City of Independence', 'https://www.independencemo.gov/government/city-departments/internal-services/finance-department/procurement-division/bidrfp-opportunities', 'Public Purchase vendor account'],
  ['Kansas City Public Schools', 'https://www.kcpublicschools.org/about/departments/business-finance/purchasing', 'bid alerts sign-up'],
  ['Kansas City, Kansas Public Schools', 'https://www.kckschools.org/operations/purchasing', 'BidNet Direct (Kansas Purchasing Group)'],
  ['North Kansas City Schools', 'https://www.nkcschools.org/district/dept/purchasing', ''],
  ['Johnson County Community College', 'https://www.jccc.edu/about/leadership-governance/administration/procurement-services/bid-opportunities.html', 'ProcureWare'],
  ['Metropolitan Community College', 'https://mcckc.edu/procurement-services/', ''],
  ['City of Kansas City, MO construction', 'https://www.kcmo.gov/city-hall/departments/general-services/bids', 'KCMO Plan Room for construction projects'],
  ['State of Missouri (MissouriBUYS)', 'https://missouribuys.mo.gov/bidboard', 'register for automatic bid emails'],
  ['Kansas Register (weekly)', 'https://rules.ks.gov/browse/collections/29b1a920-facc-44b1-89b2-a5ef675bf1bc', 'Kansas cities must publish bids here, incl. Overland Park, JCCC, KCKCC and KDOT. Open the newest issue, then Notices'],
  ['Kansas DOT lettings', 'https://www.ksdot.gov/burconsmain/letdates.asp', 'road and bridge work in Kansas'],
];
const TRADE = { concrete: 'Concrete or paving', construction: 'Remodel or building work', roofing: 'Roofing', electrical: 'Electrical', hvac: 'Plumbing or HVAC', excavation: 'Excavation or utility lines', masonry: 'Masonry', landscaping: 'Landscaping', fence: 'Fencing', cleaning: 'Cleaning', pest: 'Pest control', it: 'IT', security: 'Security', waste: 'Trash hauling', printing: 'Signs and printing', other: 'Other' };
const QUOTE_TRADES = { fence: ['construction', 'other'], other: [] };
const statusChip = (s) => { const [t, c] = STATUS[s] || [s || 'Unknown', 'chip-neutral']; return `<span class="chip ${c}">${esc(t)}</span>`; };

let toastT;
function toast(msg, bad) { const t = $('#toast'); t.textContent = msg; t.className = 'toast on' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(() => (t.className = 'toast'), 4200); }

async function api(path, opts = {}) {
  const r = await fetch('/api/admin/' + path, { method: opts.method || 'GET', headers: { 'content-type': 'application/json', 'x-rkc': '1' }, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin' });
  let data = {}; try { data = await r.json(); } catch {}
  if (r.status === 401 && path !== 'login') { showLogin(); throw new Error('Signed out'); }
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

/* ---------- sign in ---------- */
function showLogin() { $('#app').hidden = true; $('#login').hidden = false; $('#pw').focus(); }
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-err').textContent = '';
  const b = e.submitter; b.disabled = true;
  try { await api('login', { method: 'POST', body: { password: $('#pw').value } }); $('#pw').value = ''; start(); }
  catch (err) { $('#login-err').textContent = err.message; }
  b.disabled = false;
});
$('#logout').addEventListener('submit', async (e) => { e.preventDefault(); await api('logout', { method: 'POST' }).catch(() => {}); showLogin(); });

/* ---------- routing ---------- */
const views = { today, inbox, customers, opportunities, leads, emails, visitors, prospects, winners, clients: customers, enrichment, cimport, bulk, demo };
async function route() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'today';
  const [name, arg, extra] = h.split(':');
  for (const a of document.querySelectorAll('[data-nav]')) a.toggleAttribute('aria-current', a.dataset.nav === (['customer', 'client', 'clients'].includes(name) ? 'customers' : name));
  $('#side-nav').classList.remove('open');
  main.innerHTML = '<p class="muted">Loading…</p>';
  try { if (name === 'customer') await customer(arg, extra); else if (name === 'client') await clientView(arg); else await (views[name] || today)(arg); }
  catch (err) { if (err.message !== 'Signed out') main.innerHTML = `<div class="flash flash-error">${esc(err.message)}</div>`; }
  main.focus({ preventScroll: true });
  badges();
}
window.addEventListener('hashchange', route);

async function badges() {
  try {
    const [inb, cus] = await Promise.all([api('inbox'), api('customers')]);
    const n = inb.rows.filter((r) => r.status === 'new').length, d = cus.rows.filter((c) => c.due.due).length;
    const set = (el, v) => { el.hidden = !v; el.textContent = v; };
    set($('#n-inbox'), n); set($('#n-due'), d);
    set($('#n-leads'), inb.rows.filter((r) => r.kind === 'quote-request' && r.status === 'new').length);
  } catch {}
}

async function start() {
  try { await api('me'); }
  catch (err) {
    // Never leave a blank page: show the sign-in box with the reason.
    if (err.message !== 'Signed out') { showLogin(); $('#login-err').textContent = `Admin could not load: ${err.message}. Wait a minute, then reload or sign in again.`; }
    return;
  }
  $('#login').hidden = true; $('#app').hidden = false;
  route();
}

/* ---------- Today ---------- */
/* Summary bar at the top of Today: revenue, leads coming in, customers going without. */
const dollars = (cents) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
function summaryBar(s) {
  if (!s) return '<div class="flash flash-error">Could not load the summary numbers.</div>';
  const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const split = (l) => [l.quotes && `${pl(l.quotes, 'quote request')}`, l.page && `${l.page} from client pages`, l.missed && pl(l.missed, 'missed call')].filter(Boolean).join(' · ') || 'none yet';
  const low = s.lowLeads;
  return `<section class="sumbar" aria-label="Summary">
    <div class="sum"><span>Active MRR</span><strong>${esc(dollars(s.mrrCents))}</strong><small>${s.paying} paying customer${s.paying === 1 ? '' : 's'}${s.pastDue ? ` · ${s.pastDue} card retrying` : ''}</small></div>
    <div class="sum"><span>Leads, last 7 days</span><strong>${s.leads7.total}</strong><small>${esc(split(s.leads7))}</small></div>
    <div class="sum"><span>Leads, last 30 days</span><strong>${s.leads30.total}</strong><small>${esc(split(s.leads30))}</small></div>
    <div class="sum ${low.length ? 'sum-bad' : 'sum-good'}"><span>Low Lead Alert</span><strong>${low.length}</strong><small>${low.length ? `paying customer${low.length === 1 ? '' : 's'} with 0 leads in ${s.lowLeadDays} days` : `every paying customer got leads in the last ${s.lowLeadDays} days`}</small></div>
    ${low.length ? `<div class="sum-list">${low.map((c) => `<a class="chip chip-bad" href="#customer:${encodeURIComponent(c.email)}" title="${esc(c.lastLeadAt ? 'Last lead ' + fmt(c.lastLeadAt) : 'No leads yet')}">⚠ Low Lead Alert: ${esc(c.name)} · ${esc(PLAN[c.plan] || c.plan)} · ${esc(c.lastLeadAt ? 'last lead ' + ago(c.lastLeadAt) : 'no leads yet')}</a>`).join('')}</div>` : ''}
  </section>`;
}

async function today() {
  const [me, cus, inb, wins, drafts, af, aw, sum] = await Promise.all([api('me'), api('customers'), api('inbox'), api('wins'), api('drafts').catch(() => ({ rows: [] })), api('autofollow').catch(() => null), api('awards').catch(() => null), api('summary').catch(() => null)]);
  const draft = Object.fromEntries(drafts.rows.map((d) => [d.email, d]));
  const due = cus.rows.filter((c) => c.due.due);
  const active = cus.rows.filter((c) => ['active', 'trialing', 'past_due'].includes(c.status));
  const fresh = inb.rows.filter((r) => r.status === 'new');
  const s = me.setup;
  const todayKey = new Date().toISOString().slice(0, 10);
  const setup = [
    [s.sam, 'SAM.gov key added, so federal listings load automatically', 'Add SAM_API_KEY to pull federal listings'],
    [s.stripeLinks, 'Stripe checkout links on the pricing page', 'Add the three STRIPE_LINK_ values so visitors can pay'],
    [s.stripeWebhook, 'Stripe tells this console about payments and cancellations', 'Add STRIPE_WEBHOOK_SECRET so payments appear here automatically'],
    [s.checkout, 'Automatic sign-up: Stripe Checkout sends new customers to /portal with their lead page made', 'Add STRIPE_SECRET_KEY and the four STRIPE_PRICE_ values for automatic sign-up'],
    [s.stripeKey || s.portal, 'Customers can manage their own subscription', 'Add STRIPE_SECRET_KEY so customers can cancel, switch plans and update cards from /portal'],
    [s.gmail, 'Reports and alerts send from your Gmail', 'Add GMAIL_APP_PASSWORD to send reports and get an email for every free search'],
    ...(s.gmail ? [] : [[s.alerts, 'You get an email for every new request', '']]).filter(([ok]) => ok),
    [s.phone, 'Your phone number appears in reports', 'Add CONTACT_PHONE to show your number in reports'],
  ];
  const followups = cus.rows.filter((c) => !c.followUpsOff && !PLAN[c.plan] && ['lead', 'profile-only'].includes(c.status) && c.lastReportAt && !c.followedUpAt && Date.now() - new Date(c.lastReportAt) >= 3 * 86400e3);
  main.innerHTML = `
  ${summaryBar(sum)}
  <div class="page-head"><h1>Today</h1><p class="muted">${esc(new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))}</p></div>
  <div class="stats">
    <div class="stat"><span>Reports due</span><strong>${due.length}</strong><small>Starter weekly, other plans daily</small></div>
    <div class="stat"><span>New in inbox</span><strong>${fresh.length}</strong><small>Free searches, profiles, messages</small></div>
    <div class="stat"><span>Paying customers</span><strong>${active.length}</strong><small>${esc(Object.entries(PLAN).map(([k, v]) => `${active.filter((c) => c.plan === k).length} ${v}`).join(' · '))}</small></div>
    <div class="stat"><span>Open listings</span><strong>${me.federal.count + me.local.count}</strong><small>${esc(me.local.count)} local · ${esc(me.federal.count)} federal</small></div>
  </div>
  <div class="two-col">
    <section><h2>Reports to send</h2>
      ${due.length ? `<ul class="list">${due.map((c) => `<li><div class="row between"><div><h3>${esc(c.profile.business_name || c.email)}</h3><p class="meta">${esc(PLAN[c.plan] || c.plan || 'No plan')} · last report ${esc(ago(c.lastReportAt))} · ${esc(c.due.reason)}</p>${(() => { const d = draft[c.email]; return d ? `<p class="small" style="margin:4px 0 0">${d.picks ? `<strong>Ready:</strong> ${d.picks} contract${d.picks === 1 ? '' : 's'} picked (best match ${d.top})` : 'No new contracts scored 60 or more'}${d.leads ? ` · ${d.leads} private lead${d.leads === 1 ? '' : 's'}` : ''}</p>` : ''; })()}</div><a class="btn btn-primary btn-sm" href="#customer:${encodeURIComponent(c.email)}:review">Review and send</a></div></li>`).join('')}</ul><p class="hint">Each report is already built with the best new matches ticked. Open it, check it, and press Send.</p>`
        : `<div class="empty"><p>No reports due right now.</p></div>`}
      <h2>Free searches waiting</h2>
      ${(() => { const leads = fresh.filter((r) => r.kind.startsWith('free-search')); return leads.length ? `<ul class="list">${leads.map((r) => `<li><div class="row between"><div><h3>${esc(r.fields.business_name)}</h3><p class="meta">${esc(r.fields.contact_name)} · ${esc((INDUSTRY[r.fields.industry] || INDUSTRY_OLD[r.fields.industry]) || r.fields.industry)} · ${esc(r.fields.city)}, ${esc(r.fields.state)} · ${esc(fmt(r.created, true))}</p></div><a class="btn btn-secondary btn-sm" href="#customer:${encodeURIComponent(r.email)}">Find matches</a></div></li>`).join('')}</ul>` : '<div class="empty"><p>No new free-search requests.</p></div>'; })()}
      <h2>Follow-ups due</h2>
      <p class="sub">Free-sample leads who got their report 3 or more days ago and have not subscribed.</p>
      ${af ? `<div class="panel" style="margin:0 0 14px"><div class="row between"><div><strong>Automatic follow-ups: ${af.on ? (af.gmail ? 'On' : 'On, but waiting for Gmail') : 'Off'}</strong>
        <p class="small muted" style="margin:4px 0 0">${af.on ? 'Every morning around 9 a.m.: a check-in on day 3, then new leads in their trade on day 7. Two emails at most, each with a link to stop them.' : 'Turn on to send the day-3 and day-7 follow-ups for you.'}${af.on && !af.gmail ? ' Add GMAIL_APP_PASSWORD in Netlify to start sending.' : ''}</p>
        ${af.upcoming.length ? `<p class="small" style="margin:6px 0 0">Next run: ${af.upcoming.map((r) => `${esc(r.email)} (day ${r.stage === 1 ? 3 : 7})`).join(', ')}</p>` : ''}
        ${af.log ? `<p class="small muted" style="margin:4px 0 0">Last run ${esc(fmt(af.log.at, true))}: ${af.log.ok ? (af.log.off ? 'switched off' : af.log.error ? esc(af.log.error) : `${af.log.sent} sent`) : `<span class="err">${esc(af.log.error)}</span>`}</p>` : ''}</div>
        <div class="row">${af.on && af.gmail && af.upcoming.length ? '<button class="btn btn-secondary btn-sm" id="af-run">Send now</button>' : ''}<button class="btn btn-secondary btn-sm" id="af-toggle">${af.on ? 'Turn off' : 'Turn on'}</button></div></div></div>` : ''}
      ${followups.length ? `<ul class="list">${followups.map((c) => `<li><div class="row between"><div><h3>${esc(c.profile.business_name || c.email)}</h3><p class="meta">${esc(c.profile.contact_name || '')} · ${esc(c.email)} · sample sent ${esc(ago(c.lastReportAt))}</p></div><div class="row">${s.gmail ? `<button class="btn btn-primary btn-sm" data-sendfu="${esc(c.email)}">Send follow-up</button><button class="btn btn-secondary btn-sm" data-fu="${esc(c.email)}">I followed up another way</button>` : `<button class="btn btn-secondary btn-sm" data-copyfu="${esc(c.email)}">Copy follow-up email</button><button class="btn btn-primary btn-sm" data-fu="${esc(c.email)}">Mark followed up</button>`}</div></div></li>`).join('')}</ul>` : '<div class="empty"><p>No follow-ups due.</p></div>'}
    </section>
    <aside>
      ${(() => { const owed = cus.rows.filter((c) => c.referredBy && PLAN[c.plan] && ['active', 'trialing', 'past_due'].includes(c.status) && !c.refRewardedAt); const name = (e) => { const x = cus.rows.find((r) => r.email === e); return x?.profile?.business_name || e; }; return owed.length ? `<section class="panel"><h2>Referral rewards to give</h2><p class="hint">These customers signed up from a referral and are now paying. Give both businesses one free month, then press Done.</p><ul class="plain">${owed.map((c) => `<li><strong>${esc(c.profile.business_name || c.email)}</strong> (referred by ${esc(name(c.referredBy))})<br><button class="btn btn-secondary btn-sm" data-reward="${esc(c.email)}">Done: both got a free month</button></li>`).join('')}</ul></section>` : ''; })()}
      ${aw && aw.toCheck.length ? `<section class="panel"><h2>Bids that closed: who won?</h2><p class="hint">${aw.toCheck.length} bid${aw.toCheck.length === 1 ? '' : 's'} you sent customers have closed. The winners may need subcontractors. Look up each winner, then introduce your customer.</p><a class="btn btn-secondary btn-sm" href="#winners">Find the winners</a></section>` : ''}
      <section class="panel"><h2>Customer wins</h2>
      ${wins.rows.length ? `<ul class="plain">${wins.rows.slice(0, 10).map((w) => `<li><strong>${esc(w.business || w.email)}</strong> won ${esc(w.title)}${w.amount ? ` (${esc(w.amount)})` : ''} · ${esc(fmt(w.at))}${w.quote ? `<br><span class="small">"${esc(w.quote)}"</span>` : ''}<br><span class="small">${w.share ? '<span class="chip chip-good">OK to quote on the website</span>' : '<span class="muted">Private, don\'t quote</span>'}</span></li>`).join('')}</ul>` : '<p class="hint">When customers win a job, they can report it from their dashboard at /portal. Wins and quotes show here. Ask the ones marked "OK to quote" for a Google review too.</p>'}</section>
      <section class="panel"><h2>Setup</h2><ul class="plain setup">${setup.map(([ok, y, n]) => `<li class="${ok ? '' : 'no'}">${esc(ok ? y : n)}</li>`).join('')}</ul>
      <p class="hint">Federal states: ${esc(s.states)}. SAM.gov requests today: ${esc(me.federal.requests[todayKey] || 0)}.</p>
      ${me.daily ? `<p class="hint">Daily federal update ${esc(fmt(me.daily.at, true))}: ${me.daily.ok ? `${esc(me.daily.count)} open listings` : `<span class="err">${esc(me.daily.error)}</span>`}</p>` : ''}</section>
    </aside>
  </div>`;
  const fuSubject = 'Any of those contracts worth a bid?';
  const fuText = (c) => { const first = (c.profile.contact_name || '').trim().split(/\s+/)[0] || 'there'; const biz = c.profile.business_name || 'your business'; return `Hi ${first},\n\nA few days ago I sent you a free list of government contracts that fit ${biz}. Did any of them look worth bidding on?\n\nIf you would like matches like these sent to you every week, checked by hand the same way, plans start at $49 a month:\n${me.site}/pricing.html\n${me.offer ? `\n${me.offer}\n` : ''}\nHappy to answer any questions about the contracts or how bidding works. Just reply to this email.\n\n${me.sender}\nRevantage KC`; };
  main.querySelectorAll('[data-copyfu]').forEach((b) => b.addEventListener('click', async () => {
    const c = followups.find((x) => x.email === b.dataset.copyfu);
    try { await navigator.clipboard.writeText(`To: ${c.email}\nSubject: ${fuSubject}\n\n${fuText(c)}`); toast('Follow-up email copied. Paste it into a new email.'); } catch { toast('Copy was blocked by the browser.', true); }
  }));
  main.querySelectorAll('[data-sendfu]').forEach((b) => b.addEventListener('click', async () => {
    const c = followups.find((x) => x.email === b.dataset.sendfu);
    if (!confirm(`Send this follow-up to ${c.email}?\n\nSubject: ${fuSubject}\n\n${fuText(c)}`)) return;
    b.disabled = true; try { await api('followup', { method: 'POST', body: { email: c.email, send: true, subject: fuSubject, text: fuText(c) } }); toast('Follow-up sent from your Gmail.'); today(); } catch (e) { toast(e.message, true); b.disabled = false; }
  }));
  main.querySelectorAll('[data-fu]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true; try { await api('followup', { method: 'POST', body: { email: b.dataset.fu } }); toast('Marked as followed up.'); today(); } catch (e) { toast(e.message, true); b.disabled = false; }
  }));
  $('#af-toggle')?.addEventListener('click', async (e) => { e.target.disabled = true; try { await api('autofollow', { method: 'POST', body: { on: !af.on } }); toast(af.on ? 'Automatic follow-ups turned off.' : 'Automatic follow-ups turned on.'); today(); } catch (err) { toast(err.message, true); e.target.disabled = false; } });
  $('#af-run')?.addEventListener('click', async (e) => { if (!confirm(`Send follow-ups now to ${af.upcoming.length} ${af.upcoming.length === 1 ? 'person' : 'people'}?`)) return; e.target.disabled = true; try { const r = await api('autofollow', { method: 'POST', body: { runNow: true } }); toast(`${r.sent} follow-up${r.sent === 1 ? '' : 's'} sent.`); today(); } catch (err) { toast(err.message, true); e.target.disabled = false; } });
  main.querySelectorAll('[data-reward]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Did both businesses get their free month?')) return;
    b.disabled = true; try { await api('ref-reward', { method: 'POST', body: { email: b.dataset.reward } }); toast('Saved in both customers\' history.'); today(); } catch (e) { toast(e.message, true); b.disabled = false; }
  }));
}

/* ---------- Inbox ---------- */
const LABEL = { trade: 'Needs', details: 'Job', who: 'For', timeline: 'When', address: 'Address', consent: 'OK to share', contact_name: 'Name', business_name: 'Business', name: 'Name', email: 'Email', phone: 'Phone', website: 'Website', industry: 'Industry', size: 'Size', services: 'Services', city: 'City', state: 'State', travel_radius: 'Travel radius (mi)', service_states: 'Other states', nationwide: 'Nationwide', certifications: 'Certifications', pref_min: 'Smallest contract', pref_max: 'Largest contract', insurance_amount: 'Liability coverage', bonding_capacity: 'Bonding capacity', experience: 'Experience', naics: 'NAICS', notes: 'Notes', subject: 'Subject', message: 'Message', marketing: 'News opt-in', plan: 'Plan', amount: 'Amount ($/mo)', contact: 'Prefers' };
const show = (k, v) => k === 'industry' ? INDUSTRY[v] || INDUSTRY_OLD[v] || v : k === 'certifications' ? [].concat(v).map((c) => CERTS[c] || c).join(', ') || 'None' : k === 'marketing' || k === 'nationwide' ? 'Yes' : v;
let inboxFilter = 'new';
async function inbox() {
  const { rows } = await api('inbox');
  const list = rows.filter((r) => inboxFilter === 'all' || r.status === 'new');
  main.innerHTML = `
  <div class="page-head"><h1>Inbox</h1></div>
  <div class="tabs"><a href="#inbox" data-f="new" ${inboxFilter === 'new' ? 'aria-current="page"' : ''}>New (${rows.filter((r) => r.status === 'new').length})</a><a href="#inbox" data-f="all" ${inboxFilter === 'all' ? 'aria-current="page"' : ''}>Everything (${rows.length})</a></div>
  ${list.length ? `<ul class="list">${list.map((r) => `<li class="${r.status === 'done' ? 'done' : ''}">
    <div class="row between"><div><h3>${esc(r.label)}${r.fields.business_name ? `: ${esc(r.fields.business_name)}` : r.kind === 'quote-request' ? `: ${esc(TRADE[r.fields.trade] || r.fields.trade)}, ${esc(r.fields.address)}` : ''}</h3><p class="meta">${esc(fmt(r.created, true))} · ${esc(r.email)}</p></div>
    <div class="row">${r.kind === 'quote-request' ? `<a class="btn btn-secondary btn-sm" href="#leads">Open leads</a>` : r.kind !== 'contact' ? `<a class="btn btn-secondary btn-sm" href="#customer:${encodeURIComponent(r.email)}">Open customer</a>` : `<a class="btn btn-secondary btn-sm" href="mailto:${esc(r.email)}">Reply by email</a>`}
    <button class="btn btn-sm ${r.status === 'new' ? 'btn-primary' : 'btn-secondary'}" data-mark="${esc(r.id)}" data-to="${r.status === 'new' ? 'done' : 'new'}">${r.status === 'new' ? 'Mark done' : 'Mark as new'}</button></div></div>
    <details><summary>Details</summary><dl class="kv">${Object.entries(r.fields).filter(([k]) => k !== 'email').map(([k, v]) => `<dt>${esc(LABEL[k] || k)}</dt><dd>${esc(show(k, v))}</dd>`).join('')}</dl></details></li>`).join('')}</ul>`
    : `<div class="empty"><p>${inboxFilter === 'new' ? 'Nothing new. Form submissions from the website appear here.' : 'No submissions yet.'}</p></div>`}`;
  main.querySelectorAll('[data-f]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); inboxFilter = a.dataset.f; inbox(); }));
  main.querySelectorAll('[data-mark]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true; try { await api('inbox', { method: 'POST', body: { id: b.dataset.mark, status: b.dataset.to } }); await inbox(); badges(); } catch (e) { toast(e.message, true); b.disabled = false; }
  }));
}

/* ---------- Customers ---------- */
async function customers() {
  const { rows, unlinked = [] } = await api('customers');
  main.innerHTML = `
  <div class="page-head"><h1>Customers</h1><button class="btn btn-primary btn-sm" id="add">Add customer</button></div>
  <div class="filters-bar"><label class="sr" for="q">Search customers</label><input id="q" type="search" placeholder="Search by name, business or email"></div>
  <div class="table-wrap"><table><thead><tr><th>Business</th><th>Status</th><th>Plan</th><th>Lead page</th><th>Last report</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>
  ${unlinked.length ? `<section class="panel" style="margin-top:18px"><h2>Older lead pages without a customer</h2><p class="hint">Made before Customers and Clients were merged.</p><ul class="plain">${unlinked.map((u) => `<li><a href="#client:${esc(u.slug)}">${esc(u.name)}</a> <span class="small muted">${esc(u.niche)} · ${esc(u.city)}${u.hidden ? ' · hidden test' : ''}${u.active ? '' : ' · paused'}</span></li>`).join('')}</ul></section>` : ''}`;
  const draw = () => {
    const q = $('#q').value.toLowerCase();
    const list = rows.filter((c) => !q || `${c.email} ${c.profile.business_name || ''} ${c.profile.contact_name || ''}`.toLowerCase().includes(q));
    $('#rows').innerHTML = list.length ? list.map((c) => `<tr><td><strong>${esc(c.profile.business_name || '—')}</strong><br><span class="muted small">${esc(c.profile.contact_name || '')} ${esc(c.email)}</span></td><td>${statusChip(c.status)}${c.lowLead ? ` <span class="chip chip-bad" title="Paying, but no leads in the last 14 days${c.lowLead.lastLeadAt ? '. Last lead ' + esc(fmt(c.lowLead.lastLeadAt)) : ''}">⚠ Low Lead Alert</span>` : ''}${c.due.due ? ' <span class="chip chip-warn">Report due</span>' : ''}${c.cancelAtPeriodEnd ? ' <span class="chip chip-neutral">Cancels at period end</span>' : ''}${c.inactive ? ` <span class="chip chip-bad" title="Set by Stripe ${esc(fmt(c.inactiveAt))}">Inactive</span>` : ''}</td><td>${esc(PLAN[c.plan] || '—')}</td><td>${c.leadPage ? `${c.leadPage.planHidden ? '<span class="chip chip-neutral" title="The $19 Leads plan has no lead page">Hidden: $19 plan</span>' : c.leadPage.billingHold ? '<span class="chip chip-bad">Paused: not paying</span>' : c.leadPage.active ? (c.leadPage.hidden ? '<span class="chip chip-neutral">Hidden test</span>' : '<span class="chip chip-good">Live</span>') : '<span class="chip chip-neutral">Paused</span>'} <span class="small muted">${c.leadPage.leads} lead${c.leadPage.leads === 1 ? '' : 's'}</span>` : '<span class="muted">—</span>'}</td><td>${esc(ago(c.lastReportAt))}</td><td><a class="btn btn-secondary btn-sm" href="#customer:${encodeURIComponent(c.email)}">Open</a></td></tr>`).join('')
      : `<tr><td colspan="6">${rows.length ? 'No customers match that search.' : 'No customers yet. They appear when someone requests a free search, fills in a profile or pays.'}</td></tr>`;
  };
  $('#q').addEventListener('input', draw); draw();
  $('#add').addEventListener('click', () => profileForm(null));
}

/* ---------- One customer ---------- */
async function customer(email, mode) {
  const { customer: c, reports, leadPage: lp } = await api('customer?email=' + encodeURIComponent(email));
  const p = c.profile || {};
  main.innerHTML = `
  <p><a href="#customers">← All customers</a></p>
  <div class="page-head"><div><h1>${esc(p.business_name || c.email)}</h1><p class="row">${statusChip(c.status)} <span class="chip">${esc(PLAN[c.plan] || 'No plan')}</span>${c.due.due ? '<span class="chip chip-warn">Report due</span>' : ''}${c.cancelAtPeriodEnd ? `<span class="chip chip-neutral">Cancels ${esc(fmt(c.periodEnd))}</span>` : ''}${c.inactive ? `<span class="chip chip-bad">Inactive: subscription ${esc(c.inactiveReason)} ${esc(fmt(c.inactiveAt))}</span>` : ''}</p></div>
  <div class="row"><a class="btn btn-secondary btn-sm" href="mailto:${esc(c.email)}">Email ${esc(p.contact_name ? p.contact_name.split(' ')[0] : 'them')}</a><a class="btn btn-secondary btn-sm" href="#leads:${encodeURIComponent(c.email)}">Private job matches</a><button class="btn btn-secondary btn-sm" id="edit">Edit profile and plan</button><a class="btn btn-primary btn-sm" href="/portal?as=${encodeURIComponent(c.email)}" target="_blank" rel="noopener">View their dashboard</a></div></div>
  ${lp ? `<section class="panel" id="lead-page"><div class="row between"><h2 style="margin:0">Lead page ${lp.block === 'plan' ? '<span class="chip chip-neutral" title="The $19 Leads plan has no lead page. It comes back on if they move to Starter or up.">Hidden: $19 Leads plan</span>' : lp.client.billingHold ? `<span class="chip chip-bad">Paused: subscription ${esc(lp.client.billingHold.reason)}</span>` : lp.client.active ? (lp.client.hidden ? '<span class="chip chip-neutral">Hidden test</span>' : '<span class="chip chip-good">Live</span>') : '<span class="chip chip-neutral">Paused</span>'}</h2><div class="row"><a class="btn btn-secondary btn-sm" href="${esc(lp.page)}" target="_blank" rel="noopener">Open their page</a><button class="btn btn-secondary btn-sm" id="lp-edit">Change lead page</button></div></div>
    <p class="small muted" style="margin:4px 0 12px">${esc(lp.client.niche)} in ${esc(lp.client.city)}, ${esc(lp.client.state)} · leads emailed to ${esc(lp.client.email || 'nobody yet')}${lp.client.webhook ? ' and sent to their CRM' : ''}</p>
    ${leadPageBody(lp)}</section>`
    : `<p class="hint">No lead page yet. To make one, press <strong>Edit profile and plan</strong> and tick <strong>Lead page</strong>.</p>`}
  <div class="two-col">
    <section>
      <div class="row between"><h2>Matches</h2><button class="btn btn-primary" id="find">Find matches now</button></div>
      <p class="sub">Scored against every open federal listing and the local listings you have entered. Tick the ones worth sending, then build the report.</p>
      <div id="matches"></div>
      <div id="report"></div>
    </section>
    <aside>
      ${(() => { const gaps = [
        [!p.industry, 'Main industry', 'Without it, no listings or leads match well.'],
        [!/\d{6}/.test(p.naics || ''), 'NAICS codes', 'Their 6-digit industry codes (on their SAM.gov or tax records). Worth up to 3 points on every match.'],
        [String(p.services || '').split(/[\s,]+/).filter((w) => w.length > 3).length < 8, 'More detail on services', 'A list of the work they do, e.g. "driveways, sidewalks, curb and gutter, parking lots, asphalt patching". Up to 5 points.'],
        [!p.pref_min && !p.pref_max, 'Job size range', 'Smallest and largest job they want. Up to 3 points.'],
        [!p.insurance_amount, 'Liability insurance amount', 'For example $1,000,000. Needed to pass insurance checks.'],
        [!p.bonding_capacity, 'Bonding capacity', 'Many construction bids need a bond.'],
        [!p.experience, 'Government experience', 'Up to 1 point.'],
        [!(p.certifications || []).includes('sam'), 'SAM.gov registration', 'Required for federal bids. Free at sam.gov.'],
      ].filter(([miss]) => miss); return gaps.length ? `<section class="panel"><h2>Raise their match scores</h2><p class="hint">Ask the customer for these, then add them under Edit profile. A complete profile is how good jobs reach 90 or more.</p><ul class="plain">${gaps.map(([, t, why]) => `<li><strong>${esc(t)}</strong><br><span class="small muted">${esc(why)}</span></li>`).join('')}</ul></section>` : ''; })()}
      ${PLAN[c.plan] ? `<section class="panel" id="setup"><h2>After-checkout setup ${c.onboardedAt ? `<span class="chip chip-good">Done ${esc(fmt(c.onboardedAt))}</span>` : '<span class="chip chip-warn">Not finished yet</span>'}</h2>
        ${c.onboardedAt ? '' : '<p class="hint">They are asked in /portal right after checkout. Answers show here once they save.</p>'}<dl class="kv">
        ${[['Business name', p.business_name], ['Trade', INDUSTRY[p.industry] || INDUSTRY_OLD[p.industry]], ['City', [p.city, p.state].filter(Boolean).join(', ')],
          ['Lead alert phone', c.notify?.smsTo ? `${c.notify.smsTo} · texts ${c.notify.sms ? `on${c.notify.smsConsentAt ? ` (agreed ${fmt(c.notify.smsConsentAt)})` : ''}` : 'off'}` : ''],
          ['Service area', p.service_area], ['Top services', p.services]].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v ? esc(v) : '<span class="muted">—</span>'}</dd>`).join('')}
        <dt>Website / Google</dt><dd>${/^https?:\/\//.test(p.website || '') ? `<a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.website.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>` : p.website ? esc(p.website) : '<span class="muted">—</span>'}</dd>
      </dl></section>` : ''}
      <section class="panel"><h2>Profile</h2><dl class="kv">
        ${[['Contact', p.contact_name], ['Email', c.email], ['Phone', p.phone], ['Website', p.website], ['Industry', INDUSTRY[p.industry] || INDUSTRY_OLD[p.industry]], ['Services', p.services], ['Location', [p.city, p.state].filter(Boolean).join(', ')], ['Service area', p.service_area], ['Travel radius', p.travel_radius && p.travel_radius + ' miles'], ['Other states', p.service_states], ['Nationwide', p.nationwide ? 'Yes' : ''], ['NAICS', p.naics], ['Certifications', [].concat(p.certifications || []).map((x) => CERTS[x] || x).join(', ')], ['Contract size', (p.pref_min || p.pref_max) && `$${p.pref_min || 0} to ${p.pref_max ? '$' + p.pref_max : 'any'}`], ['Liability coverage', p.insurance_amount && '$' + p.insurance_amount], ['Bonding', p.bonding_capacity && '$' + p.bonding_capacity], ['Experience', p.experience], ['Team (Enterprise)', p.team], ['Their notes', p.notes], ['Your notes', c.adminNotes], ['Referred by', c.referredBy], ['Referral link', `${location.origin}/?ref=${c.refCode}`]].filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}
      </dl></section>
      <section class="panel"><h2>Reports sent</h2>${reports.length ? `<ul class="plain">${reports.map((r) => `<li>${esc(fmt(r.at, true))}: ${esc(r.count)} match${r.count === 1 ? '' : 'es'}</li>`).join('')}</ul>` : '<p class="muted">None yet.</p>'}</section>
      <section class="panel"><h2>History</h2><ul class="plain small">${(c.history || []).slice().reverse().map((h) => `<li><span class="muted">${esc(fmt(h.at, true))}</span> ${esc(h.text)}</li>`).join('') || '<li class="muted">Nothing yet.</li>'}</ul></section>
    </aside>
  </div>`;
  $('#edit').addEventListener('click', () => profileForm(c, lp));
  if (lp) { $('#lp-edit').addEventListener('click', () => profileForm(c, lp, true)); wireLeadPage(lp, () => customer(email)); }
  $('#find').addEventListener('click', () => findMatches(c));
  // From Today's "Review and send": matches are scored and the report is built straight away.
  if (mode === 'review') { await findMatches(c, true); $('#rep-h')?.scrollIntoView({ block: 'start' }); }
}

async function findMatches(c, auto) {
  const box = $('#matches'); $('#report').innerHTML = '';
  box.innerHTML = '<p class="muted">Scoring listings…</p>';
  const { rows } = await api('match?email=' + encodeURIComponent(c.email));
  if (!rows.length) { box.innerHTML = '<div class="empty"><p>No open listings to score yet. Add local listings under Opportunities, or load federal listings once the SAM.gov key is set.</p><p><a class="btn btn-secondary" href="#opportunities">Go to opportunities</a></p></div>'; return; }
  const cls = (s) => (s >= 70 ? '' : s >= 50 ? 'mid' : 'lo');
  const pre = new Set(rows.filter((r) => r.score >= 60 && !r.sentBefore && !r.noContact).slice(0, 8).map((r) => r.opp.id));
  box.innerHTML = `<ul class="list">${rows.map((r, i) => { const o = r.opp; return `<li><label class="match" for="m-${i}">
      <input type="checkbox" id="m-${i}" value="${esc(o.id)}" ${pre.has(o.id) ? 'checked' : ''} ${r.noContact ? 'disabled title="Needs the buyer name, phone and email first"' : ''}>
      <div><p class="agency">${esc(o.agency)} · ${esc(o.level)}</p><h3>${esc(o.title)}</h3>
        <p class="meta">Due ${esc(fmt(o.deadline, true))} · ${esc([o.city, o.state].filter(Boolean).join(', ') || 'Place not published')}${o.naics ? ` · NAICS ${esc(o.naics)}` : ''}${o.setAside ? ` · ${esc(o.setAside)}` : ''}${r.sentBefore ? ' · <strong>Sent before</strong>' : ''}${r.noContact ? ' · <span class="chip chip-warn">Needs buyer name, phone and email</span> <a href="#enrichment">Add it</a>' : ''}</p>
        <div class="parts">${r.parts.map((x) => `<span class="chip ${x.status === 'good' ? 'chip-good' : x.status === 'poor' ? 'chip-bad' : x.status === 'unknown' ? 'chip-neutral' : 'chip-info'}" title="${esc(x.factor)}: ${esc(x.points)} of ${esc(x.max)}">${esc(x.note)}</span>`).join('')}${r.barriers.map((b) => `<span class="chip chip-bad">${esc(b)}</span>`).join('')}</div>
        <p class="small row" style="margin:8px 0 0"><a href="../contract.html?id=${encodeURIComponent(o.id)}">Contract page</a>${o.url ? `<a href="${esc(o.url)}" target="_blank" rel="noopener">Official notice</a>` : ''}</p></div>
      <div class="score ${cls(r.score)}"><strong>${esc(r.score)}</strong><span>match</span></div></label></li>`; }).join('')}</ul>
    <div class="sticky-bar row between"><span id="picked" class="muted"></span><div class="row">
      <button class="btn btn-primary" id="build">Build report</button></div></div>`;
  const count = () => { $('#picked').textContent = `${box.querySelectorAll('input:checked').length} selected for the report`; };
  box.addEventListener('change', count); count();
  const titles = Object.fromEntries(rows.map((r) => [r.opp.id, r.opp.title]));
  $('#build').addEventListener('click', () => buildReport(c, [...box.querySelectorAll('input:checked')].map((i) => i.value), '', titles));
  if (auto) await buildReport(c, [...pre], '', titles);
}

let leadsFirst = true;
async function buildReport(c, ids, intro, titles, notes, shareToken) {
  // The report opens in a big pop-up window over the page.
  let dlg = $('#rep-dlg');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'rep-dlg'; dlg.className = 'rep-dlg'; document.body.append(dlg); dlg.addEventListener('close', () => { document.body.style.overflow = ''; }); }
  const box = dlg;
  if (!dlg.open) { dlg.innerHTML = '<p class="muted" style="padding:30px">Building the report…</p>'; dlg.showModal(); document.body.style.overflow = 'hidden'; }
  let rep;
  try { rep = await api('report', { method: 'POST', body: { email: c.email, ids, intro, notes, shareToken, leadsFirst } }); }
  catch (e) { dlg.close(); toast(e.message, true); return; }
  const ent = c.plan === 'enterprise';
  box.innerHTML = `<div class="rep-top">
      <div><h2 id="rep-h" tabindex="-1" style="margin:0">Report for ${esc(c.profile?.business_name || c.email)}</h2>
        <p class="small muted" style="margin:2px 0 0">To: <strong>${esc(rep.recipients.join(', '))}</strong> · Subject: <strong>${esc(rep.subject)}</strong></p></div>
      <button class="btn btn-secondary btn-sm" id="rep-close" aria-label="Close">✕ Close</button></div>
    <div class="rep-actions">
      <button class="btn btn-primary btn-lg" id="copyrep">📋 Copy report</button>
      ${rep.canSend ? '<button class="btn btn-primary btn-lg" id="draft">✉️ Put in my Gmail drafts</button>' : ''}
      <button class="btn btn-secondary" id="gmail">Copy and open new Gmail</button>
      ${rep.canSend ? '<button class="btn btn-secondary" id="send">Send now</button>' : ''}
      <button class="btn btn-secondary" id="sent">Mark as sent</button></div>
    <p class="hint" id="rep-step" style="margin:0 0 10px">${rep.canSend ? '<strong>Easiest:</strong> press <strong>Put in my Gmail drafts</strong>, open Gmail, click <strong>Drafts</strong>, open it and press Send. Then press <strong>Mark as sent</strong> here.' : 'Press <strong>Copy report</strong>, open a new email, click in the message box and paste (Ctrl+V, or Cmd+V on a Mac). Then press <strong>Mark as sent</strong> here. To save straight to your Gmail drafts, add GMAIL_APP_PASSWORD in Netlify (see SETUP.md).'}</p>
    <iframe class="report-frame" title="Report preview" sandbox="allow-popups allow-popups-to-escape-sandbox"></iframe>
    <details class="panel" style="margin-top:12px"><summary><strong>Change the report</strong> <span class="muted small">opening line, contract summaries, order</span></summary>
      <label class="row small" style="margin:10px 0"><input type="checkbox" id="leadsfirst" ${leadsFirst ? 'checked' : ''}> Show private job leads first</label>
      <div class="field"><label for="intro">Opening line <span class="opt">optional, replaces the standard one</span></label><textarea id="intro" rows="2">${esc(intro || '')}</textarea></div>
      ${ids.length ? `<p class="hint">Contract summaries in plain English: what the job is, when it happens and anything unusual. Saved with the contract and reused for every customer. ${Object.values(rep.summaries).filter(Boolean).length} of ${ids.length} written.</p>
      ${ids.map((id, i) => `<div class="field"><label for="sum-${i}">${esc(titles?.[id] || id)}</label><textarea id="sum-${i}" data-sum="${esc(id)}" rows="2">${esc(rep.summaries[id] || '')}</textarea></div>`).join('')}` : ''}
      <div class="row"><button class="btn btn-secondary" id="redo">Update preview</button><button class="btn btn-secondary btn-sm" id="copyto">Copy email address</button></div>
      ${ent ? `<p class="hint">Share and PDF link in this report: <code>${esc(location.origin)}/r/${esc(rep.shareToken)}</code>. It starts working when you press Mark as sent.</p>${rep.recipients.length === 1 ? '<p class="hint">Enterprise plan: add their team emails under Edit profile and plan.</p>' : ''}` : ''}
    </details>`;
  $('#rep-close').addEventListener('click', () => dlg.close());
  const copyRep = async (msg) => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([rep.html], { type: 'text/html' }), 'text/plain': new Blob([rep.text], { type: 'text/plain' }) })]); toast(msg); return true; }
    catch { try { await navigator.clipboard.writeText(rep.text); toast('Copied as plain text (this browser blocked the formatted copy).'); return true; } catch { toast('Copy was blocked by the browser.', true); return false; } }
  };
  $('#copyrep').addEventListener('click', async (e) => { if (await copyRep('Report copied. Open a new email and paste it into the message box.')) { e.target.textContent = '✓ Copied'; setTimeout(() => { e.target.textContent = '📋 Copy report'; }, 2500); } });
  $('#draft')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Saving to Gmail…';
    try {
      await api('report', { method: 'POST', body: { email: c.email, ids, intro: $('#intro').value, notes: sums(), shareToken: rep.shareToken, draft: true, leadsFirst } });
      e.target.textContent = '✓ In your Gmail drafts';
      $('#rep-step').innerHTML = `Saved. <a href="https://mail.google.com/mail/u/0/#drafts" target="_blank" rel="noopener"><strong>Open Gmail Drafts</strong></a>, open the email, check it and press Send. Then press <strong>Mark as sent</strong> here.`;
      toast('Saved to your Gmail drafts.');
    } catch (err) { toast(err.message, true); e.target.disabled = false; e.target.textContent = '✉️ Put in my Gmail drafts'; }
  });
  box.querySelector('iframe').srcdoc = `<!doctype html><meta charset="utf-8"><body style="margin:16px">${rep.html}</body>`;
  $('#rep-h').focus();
  const sums = () => Object.fromEntries([...box.querySelectorAll('[data-sum]')].map((el) => [el.dataset.sum, el.value]));
  $('#redo').addEventListener('click', () => buildReport(c, ids, $('#intro').value, titles, sums(), rep.shareToken));
  $('#leadsfirst').addEventListener('change', (e) => { leadsFirst = e.target.checked; buildReport(c, ids, $('#intro').value, titles, sums(), rep.shareToken); });
  $('#copyto').addEventListener('click', async () => { try { await navigator.clipboard.writeText(rep.recipients.join(', ')); toast('Addresses copied.'); } catch { toast('Copy was blocked by the browser.', true); } });
  $('#gmail').addEventListener('click', async () => {
    // Open the new email first, while the click still counts as the user's action, then copy.
    window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(rep.recipients[0])}${rep.recipients.length > 1 ? `&cc=${encodeURIComponent(rep.recipients.slice(1).join(','))}` : ''}&su=${encodeURIComponent(rep.subject)}`, '_blank', 'noopener');
    await copyRep('Report copied. Click in the message box of the new Gmail email and paste.');
  });
  $('#copytxt')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(rep.text); toast('Plain text copied.'); } catch { toast('Copy was blocked by the browser.', true); } });
  $('#send')?.addEventListener('click', async (e) => {
    if (!confirm(`Send this report to ${rep.recipients.join(', ')}?\n\nSubject: ${rep.subject}`)) return;
    e.target.disabled = true; e.target.textContent = 'Sending…';
    try { await api('report', { method: 'POST', body: { email: c.email, ids, intro: $('#intro').value, notes: sums(), shareToken: rep.shareToken, send: true, leadsFirst } }); toast(`Report sent to ${rep.recipients.join(', ')}.`); dlg.close(); customer(c.email); }
    catch (err) { toast(err.message, true); e.target.disabled = false; e.target.textContent = 'Send email'; }
  });
  $('#sent').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { await api('report', { method: 'POST', body: { email: c.email, ids, intro: $('#intro').value, notes: sums(), shareToken: rep.shareToken, save: true, leadsFirst } }); toast('Marked as sent. Next report date updated.'); dlg.close(); customer(c.email); }
    catch (err) { toast(err.message, true); e.target.disabled = false; }
  });
}

function profileForm(c, lp, jump) {
  const p = c?.profile || {};
  const L = lp?.client || {};
  const lpOn = lp ? L.active !== false : !c;
  const certs = new Set([].concat(p.certifications || []));
  const opt = (obj, cur, blank) => `${blank ? `<option value="">${esc(blank)}</option>` : ''}${Object.entries(obj).map(([k, v]) => `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(v)}</option>`).join('')}`;
  const f = (k, label, extra = '') => `<div class="field"><label for="pf-${k}">${esc(label)}</label><input id="pf-${k}" name="${k}" value="${esc(p[k] || '')}" ${extra}></div>`;
  main.innerHTML = `
  <p><a href="${c ? '#customer:' + encodeURIComponent(c.email) : '#customers'}">← Back</a></p>
  <div class="page-head"><h1>${c ? 'Edit ' + esc(p.business_name || c.email) : 'Add a customer'}</h1></div>
  <form class="panel form wide" id="pf">
    <fieldset><legend>Account</legend><div class="grid-3">
      <div class="field"><label for="pf-email">Email</label><input id="pf-email" name="email" type="email" required value="${esc(c?.email || '')}" ${c ? 'readonly' : ''}></div>
      <div class="field"><label for="pf-plan">Plan</label><select id="pf-plan" name="plan">${opt(PLAN, c?.plan, 'No plan')}</select></div>
      <div class="field"><label for="pf-status">Status</label><select id="pf-status" name="status">${opt(Object.fromEntries(Object.entries(STATUS).filter(([k]) => ['lead', 'active', 'past_due', 'canceled', 'paused', 'profile-only'].includes(k)).map(([k, v]) => [k, v[0]])), c?.status || 'lead')}</select></div>
    </div><p class="hint">Stripe updates plan and status on its own when someone pays or cancels. Change them here only for customers handled outside Stripe.</p></fieldset>
    <fieldset><legend>Business</legend><div class="grid-2">
      ${f('contact_name', 'Contact name')}${f('business_name', 'Business name')}${f('phone', 'Phone')}${f('website', 'Website')}
      <div class="field"><label for="pf-industry">Main industry</label><select id="pf-industry" name="industry">${opt(INDUSTRY, p.industry, 'Choose')}</select></div>
      ${f('naics', 'NAICS codes', 'placeholder="561720, 561730"')}
    </div>
    <div class="field"><label for="pf-services">Services</label><textarea id="pf-services" name="services" rows="3">${esc(p.services || '')}</textarea></div></fieldset>
    <fieldset><legend>Area</legend><div class="grid-3">${f('city', 'City')}${f('state', 'State', 'maxlength="2" placeholder="MO"')}${f('travel_radius', 'Travel radius (miles)', 'inputmode="numeric"')}</div>
      ${f('service_area', 'Service area (cities they cover)', 'placeholder="Olathe, Lenexa, Overland Park" maxlength="300"')}
      <div class="grid-2">${f('service_states', 'Other states served', 'placeholder="KS, MO"')}<div class="field"><span class="label">Nationwide</span><label class="check"><input type="checkbox" name="nationwide" value="1" ${p.nationwide ? 'checked' : ''}><span>Takes work anywhere in the US</span></label></div></div></fieldset>
    <fieldset><legend>Qualifications</legend><div class="check-grid">${Object.entries(CERTS).map(([k, v]) => `<label class="check"><input type="checkbox" name="certifications" value="${k}" ${certs.has(k) ? 'checked' : ''}><span>${esc(v)}</span></label>`).join('')}</div>
      <div class="grid-2">${f('pref_min', 'Smallest contract ($)', 'inputmode="numeric"')}${f('pref_max', 'Largest contract ($)', 'inputmode="numeric"')}${f('insurance_amount', 'Liability coverage ($)', 'inputmode="numeric"')}${f('bonding_capacity', 'Bonding capacity ($)', 'inputmode="numeric"')}
      <div class="field"><label for="pf-experience">Government experience</label><select id="pf-experience" name="experience">${opt({ none: 'None yet', sub: 'As a subcontractor', some: 'A few contracts', extensive: 'Many contracts' }, p.experience, 'Not given')}</select></div></div></fieldset>
    <fieldset id="lp-set"><legend>Lead page</legend>
      <label class="check"><input type="checkbox" name="leadOn" id="pf-leadOn" value="1" ${lpOn ? 'checked' : ''}><span><strong>Make a lead page for this customer</strong> — a page that collects job requests from homeowners, plus a private numbers page for the customer. Starter, Professional and Enterprise only: on the $19 Leads plan the page stays hidden.</span></label>
      <div id="lp-fields"><div class="grid-2">
        <div class="field"><label for="pf-lpniche">Niche</label><input id="pf-lpniche" name="lpNiche" value="${esc(L.niche || '')}" placeholder="roofing"><span class="hint">Leave empty to use their main industry.</span></div>
        <div class="field"><label for="pf-lpcity">Target city</label><input id="pf-lpcity" name="lpCity" value="${esc(L.city || '')}" placeholder="Same as their city"></div>
        <div class="field"><label for="pf-lpemail">Send leads to (client email)</label><input id="pf-lpemail" name="lpEmail" type="email" value="${esc(L.email || '')}" placeholder="Same as their account email"></div>
        <div class="field"><label for="pf-lpwebhook">CRM webhook URL <span class="opt">optional</span></label><input id="pf-lpwebhook" name="lpWebhook" type="url" value="${esc(L.webhook || '')}" placeholder="https://"></div>
        <div class="field"><label for="pf-lptrack">Tracking number <span class="opt">optional</span></label><input id="pf-lptrack" name="lpTracking" type="tel" value="${esc(L.trackingNumber || '')}" placeholder="(816) 555-0123"><span class="hint">The Twilio number on their ads and Google profile. Leave empty to turn off missed-call texts.</span></div>
        <div class="field"><label for="pf-lpfwd">Ring this phone <span class="opt">optional</span></label><input id="pf-lpfwd" name="lpForward" type="tel" value="${esc(L.forwardTo || '')}" placeholder="Their business phone"><span class="hint">Calls to the tracking number ring here. Empty: their business phone.</span></div>
      </div>
      <div class="field"><label for="pf-lpbadges">Trust badges <span class="opt">one per line, only things they confirmed</span></label><textarea id="pf-lpbadges" name="lpBadges" rows="2" placeholder="Licensed and insured">${esc([].concat(L.badges || []).join('\n'))}</textarea></div>
      <label class="check"><input type="checkbox" name="lpHidden" value="1" ${L.hidden ? 'checked' : ''}><span><strong>Hidden test</strong> — search engines won't list the page. Use this for tests.</span></label>
      ${lp ? `<p class="hint">Their page: <a href="${esc(lp.page)}" target="_blank" rel="noopener">${esc(lp.page)}</a>. Unticking the box above pauses the page.</p>` : ''}</div>
    </fieldset>
    <fieldset><legend>Team</legend><div class="field"><label for="pf-team">Team members who also get reports <span class="opt">Enterprise plan, up to 10 emails separated by commas</span></label><textarea id="pf-team" name="team" rows="2" placeholder="jen@example.com, tom@example.com">${esc(p.team || '')}</textarea></div></fieldset>
    <fieldset><legend>Notes</legend><div class="field"><label for="pf-notes">Their notes</label><textarea id="pf-notes" name="notes" rows="2">${esc(p.notes || '')}</textarea></div>
      <div class="field"><label for="pf-admin">Your private notes</label><textarea id="pf-admin" name="adminNotes" rows="3">${esc(c?.adminNotes || '')}</textarea></div></fieldset>
    <div class="row between"><button class="btn btn-primary" type="submit">Save</button>${c ? '<button class="btn btn-danger" type="button" id="del">Delete customer</button>' : ''}</div>
  </form>`;
  $('#pf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const profile = {};
    for (const k of ['contact_name', 'business_name', 'phone', 'website', 'industry', 'naics', 'services', 'city', 'state', 'service_area', 'travel_radius', 'service_states', 'pref_min', 'pref_max', 'insurance_amount', 'bonding_capacity', 'experience', 'notes', 'team']) profile[k] = fd.get(k) || '';
    profile.state = profile.state.toUpperCase();
    profile.nationwide = fd.get('nationwide') ? '1' : '';
    profile.certifications = fd.getAll('certifications');
    try {
      const leadPage = { on: !!fd.get('leadOn'), niche: fd.get('lpNiche') || '', city: fd.get('lpCity') || '', email: fd.get('lpEmail') || '', webhook: fd.get('lpWebhook') || '', trackingNumber: fd.get('lpTracking') || '', forwardTo: fd.get('lpForward') || '', badges: fd.get('lpBadges') || '', hidden: !!fd.get('lpHidden') };
      const r = await api('customer', { method: 'POST', body: { email: fd.get('email'), isNew: !c, plan: fd.get('plan'), status: fd.get('status'), adminNotes: fd.get('adminNotes'), profile, leadPage } });
      toast('Saved.'); location.hash = 'customer:' + encodeURIComponent(r.customer.email); if (c) customer(c.email);
    } catch (err) { toast(err.message, true); }
  });
  const syncLp = () => { $('#lp-fields').hidden = !$('#pf-leadOn').checked; };
  $('#pf-leadOn').addEventListener('change', syncLp); syncLp();
  if (jump) $('#lp-set').scrollIntoView();
  $('#del')?.addEventListener('click', async () => {
    if ($('#del').dataset.sure !== '1') { $('#del').dataset.sure = '1'; $('#del').textContent = 'Press again to delete for good'; return; }
    try { await api('customer?email=' + encodeURIComponent(c.email), { method: 'DELETE' }); toast('Customer deleted.'); location.hash = 'customers'; } catch (err) { toast(err.message, true); }
  });
}

/* ---------- Opportunities ---------- */
async function opportunities() {
  const [data, me, am] = await Promise.all([api('opps'), api('me'), api('alert-mail')]);
  const todayKey = new Date().toISOString().slice(0, 10);
  main.innerHTML = `
  <div class="page-head"><h1>Opportunities</h1></div>
  <div class="two-even">
    <section class="panel"><h2>Federal listings from SAM.gov</h2>
      <p>${esc(data.federal.length)} open listings in ${esc(me.setup.states)}. Updated ${esc(ago(data.fetchedAt))}${data.fetchedAt ? ` (${esc(fmt(data.fetchedAt, true))})` : ''}.</p>
      <p class="hint">They update every morning by themselves. Basic SAM.gov keys allow only about 10 requests a day; ${esc(me.federal.requests[todayKey] || 0)} used today.</p>
      ${me.setup.sam ? '<button class="btn btn-secondary" id="refresh">Update now</button>' : '<div class="flash flash-warn">Add your SAM.gov key (SAM_API_KEY) in Netlify to load federal listings.</div>'}
    </section>
    <section class="panel"><h2>Bid alert emails from Gmail</h2>
      <p class="hint">Every 2 hours the site reads new emails under your Gmail label <strong>${esc(am.label)}</strong> and adds the bids. It only reads that label and never deletes or changes your email. Set up the label with BID-ALERTS.md.</p>
      <p class="small">${am.log ? (am.log.ok ? `Last check ${esc(fmt(am.log.at, true))}: ${am.log.checked} new emails, ${am.log.added} added, ${am.log.review} need a look.` : `<span class="err">${esc(am.log.error)}</span>`) : 'Not checked yet.'}</p>
      <button class="btn btn-secondary" id="checkmail" ${am.gmail ? '' : 'disabled'}>Check Gmail now</button>
      ${am.queue.length ? `<h3>Need a quick look (${am.queue.length})</h3><p class="hint">These emails were missing a title, agency or due date. Open one, fix the form and save it, then press Dismiss. If an email lists several bids, add each one.</p><ul class="list">${am.queue.map((q) => `<li><strong>${esc(q.subject || '(no subject)')}</strong><br><span class="small muted">${esc(q.from)} · ${esc(fmt(q.date))}</span><div class="row"><button class="btn btn-primary btn-sm" data-aq="${esc(q.id)}">Open in form</button><button class="btn btn-secondary btn-sm" data-aqx="${esc(q.id)}">Dismiss</button></div></li>`).join('')}</ul>` : ''}
    </section>
    <section class="panel"><h2>Add a local listing</h2><p>Got a bid alert email? Paste it and the form fills itself in. You can also type one in.</p><div class="row"><button class="btn btn-primary" id="pasteopp">Paste a bid email</button><button class="btn btn-secondary" id="addopp">Type it in</button></div></section>
  </div>
  <section class="panel"><div class="row between"><h2>Local and state listings</h2><button class="btn btn-secondary" id="refresh-local">Update now</button></div>
    <p>${esc(data.local.length)} open listings, pulled automatically every morning. Updated ${esc(ago(data.localAt))}${data.localAt ? ` (${esc(fmt(data.localAt, true))})` : ''}.</p>
    ${Object.keys(data.localSources).length ? `<ul class="plain small">${Object.values(data.localSources).map((s) => `<li>${s.ok ? '<span class="chip chip-good">Working</span>' : '<span class="chip chip-bad">Problem</span>'} <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>: ${esc(s.count)} open${s.ok ? '' : ` <span class="err">(${esc(s.error)}; showing listings from the last good update)</span>`}</li>`).join('')}</ul>` : '<p class="hint">Not loaded yet. Press Update now.</p>'}
    <details><summary>More places to check by hand</summary>
      <p class="hint">These agencies need a free vendor account to see or receive bids. Sign up with revantagekc@gmail.com and pick the categories your customers work in, so bid alerts come to your inbox. Add good ones under Add a listing.</p>
      <ul class="plain small">${MORE_SOURCES.map(([n, u, how]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a> <span class="muted">${esc(how)}</span></li>`).join('')}</ul>
    </details>
  </section>
  <div id="oppform"></div>
  <h2>Listings you entered (${data.manual.length})</h2>
  ${data.manual.length ? `<div class="table-wrap"><table><thead><tr><th>Listing</th><th>Due</th><th>Place</th><th></th></tr></thead><tbody>${data.manual.map((o) => `<tr><td><strong>${esc(o.title)}</strong><br><span class="muted small">${esc(o.agency)} · ${esc(o.level)}</span></td><td>${esc(fmt(o.deadline, true))}</td><td>${esc([o.city, o.state].filter(Boolean).join(', '))}</td><td class="row"><button class="btn btn-secondary btn-sm" data-edit="${esc(o.id)}">Edit</button><button class="btn btn-danger btn-sm" data-del="${esc(o.id)}">Delete</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><p>None yet.</p></div>'}
  <h2>Local and state listings</h2>
  <div class="filters-bar"><label class="sr" for="lq">Search local listings</label><input id="lq" type="search" placeholder="Search title, agency or city"><span class="muted small" id="lcount"></span></div>
  <div class="table-wrap"><table><thead><tr><th>Listing</th><th>Due</th><th>Place</th><th>Likely industry</th></tr></thead><tbody id="lrows"></tbody></table></div>
  <h2>Federal listings</h2>
  <div class="filters-bar"><label class="sr" for="fq">Search federal listings</label><input id="fq" type="search" placeholder="Search title, agency, NAICS or city"><span class="muted small" id="fcount"></span></div>
  <div class="table-wrap"><table><thead><tr><th>Listing</th><th>Due</th><th>Place</th><th>NAICS</th></tr></thead><tbody id="frows"></tbody></table></div>`;
  const draw = () => {
    const q = $('#fq').value.toLowerCase();
    const list = data.federal.filter((o) => !q || `${o.title} ${o.agency} ${o.naics} ${o.city} ${o.setAside}`.toLowerCase().includes(q));
    $('#fcount').textContent = `Showing ${Math.min(list.length, 150)} of ${list.length}`;
    $('#frows').innerHTML = list.slice(0, 150).map((o) => `<tr><td><a href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.title)}</a><br><span class="muted small">${esc(o.agency)}${o.setAside ? ' · ' + esc(o.setAside) : ''}</span></td><td>${esc(fmt(o.deadline))}</td><td>${esc([o.city, o.state].filter(Boolean).join(', '))}</td><td>${esc(o.naics)}</td></tr>`).join('') || '<tr><td colspan="4">No federal listings loaded.</td></tr>';
  };
  $('#fq').addEventListener('input', draw); draw();
  const naicsName = (code) => { const hit = Object.entries(NAICS_HINT).find(([k]) => code && code.startsWith(k)); return hit ? hit[1] : '—'; };
  const drawLocal = () => {
    const q = $('#lq').value.toLowerCase();
    const list = data.local.filter((o) => !q || `${o.title} ${o.agency} ${o.city} ${o.summary}`.toLowerCase().includes(q));
    $('#lcount').textContent = `Showing ${Math.min(list.length, 150)} of ${list.length}`;
    $('#lrows').innerHTML = list.slice(0, 150).map((o) => `<tr><td><a href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.title)}</a><br><span class="muted small">${esc(o.agency)}${o.solNumber ? ' · ' + esc(o.solNumber) : ''}</span></td><td>${esc(fmt(o.deadline, true))}</td><td>${esc([o.city, o.state].filter(Boolean).join(', '))}</td><td>${esc(naicsName(o.naics))}</td></tr>`).join('') || '<tr><td colspan="4">No local listings loaded. Press Update now above.</td></tr>';
  };
  $('#lq').addEventListener('input', drawLocal); drawLocal();
  $('#refresh-local').addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Updating…';
    try { const r = await api('refresh-local', { method: 'POST', body: {} }); const bad = Object.values(r.sources).filter((s) => !s.ok).length; toast(`Updated: ${r.count} open local listings${bad ? `. ${bad} source${bad === 1 ? '' : 's'} had a problem.` : '.'}`, bad > 0); opportunities(); }
    catch (err) { toast(err.message, true); e.target.disabled = false; e.target.textContent = 'Update now'; }
  });
  $('#refresh')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Updating…';
    try { const r = await api('refresh', { method: 'POST', body: {} }); toast(`Updated: ${r.count} open listings.`); opportunities(); }
    catch (err) { toast(err.message, true); e.target.disabled = false; e.target.textContent = 'Update now'; }
  });
  $('#addopp').addEventListener('click', () => oppForm());
  $('#pasteopp').addEventListener('click', pasteForm);
  main.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => oppForm(data.manual.find((o) => o.id === b.dataset.edit))));
  $('#checkmail')?.addEventListener('click', async (e) => { e.target.disabled = true; e.target.textContent = 'Checking…'; try { const r = await api('alert-mail', { method: 'POST' }); toast(`${r.checked} new emails: ${r.added} added, ${r.review} need a look.`); opportunities(); } catch (err) { toast(err.message, true); opportunities(); } });
  main.querySelectorAll('[data-aq]').forEach((b) => b.addEventListener('click', async () => { const q = am.queue.find((x) => x.id === b.dataset.aq); oppForm({ ...q.fields, bonding: q.fields.bonding === 'yes' ? true : null }, { fields: q.fields, duplicate: null }); $('#oppform')?.scrollIntoView(); }));
  main.querySelectorAll('[data-aqx]').forEach((b) => b.addEventListener('click', async () => { try { await api('alert-dismiss', { method: 'POST', body: { id: b.dataset.aqx } }); opportunities(); } catch (err) { toast(err.message, true); } }));
  main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Press again'; return; }
    try { await api('opps?id=' + encodeURIComponent(b.dataset.del), { method: 'DELETE' }); toast('Listing deleted.'); opportunities(); } catch (err) { toast(err.message, true); }
  }));
}

function pasteForm() {
  const box = $('#oppform');
  box.innerHTML = `<form class="panel form" id="pf"><h2>Paste a bid email</h2>
    <p class="hint">Open the bid alert in Gmail, select everything in the message (Ctrl+A or Cmd+A), copy it, and paste it here. Forwarded emails and city notices work too.</p>
    <div class="field"><label for="pf-text">Bid email</label><textarea id="pf-text" rows="12" required placeholder="Paste the whole email here"></textarea></div>
    <div class="row"><button class="btn btn-primary" type="submit">Fill in the form</button><button class="btn btn-secondary" type="button" id="pfc">Cancel</button></div></form>`;
  $('#pf-text').focus();
  $('#pfc').addEventListener('click', () => (box.innerHTML = ''));
  $('#pf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Reading…';
    try {
      const r = await api('parse-bid', { method: 'POST', body: { text: $('#pf-text').value } });
      oppForm({ ...r.fields, bonding: r.fields.bonding === 'yes' ? true : null }, r);
    } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = 'Fill in the form'; }
  });
}

function oppForm(o = {}, parsed = null) {
  const local = (iso) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const f = (k, label, extra = '', v = o[k]) => `<div class="field"><label for="of-${k}">${label}</label><input id="of-${k}" name="${k}" value="${esc(v ?? '')}" ${extra}></div>`;
  const box = $('#oppform');
  box.innerHTML = `<form class="panel form" id="of"><h2>${o.id ? 'Edit listing' : 'Add a local listing'}</h2>
    <div class="grid-2">${f('title', 'Title', 'required')}${f('agency', 'Agency', 'required placeholder="City of Overland Park"')}
    <div class="field"><label for="of-level">Level</label><select id="of-level" name="level">${['City', 'County', 'State', 'School district', 'University', 'Other local'].map((l) => `<option ${o.level === l ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    ${f('solNumber', 'Solicitation number <span class="opt">optional</span>')}
    ${f('deadline', 'Response deadline', 'type="datetime-local"', local(o.deadline))}${f('meetingDate', 'Mandatory pre-bid meeting <span class="opt">optional</span>', 'type="datetime-local"', local(o.meetingDate))}
    ${f('city', 'City')}${f('state', 'State', 'maxlength="2" placeholder="KS"')}
    ${f('naics', 'NAICS code <span class="opt">optional, improves matching</span>', 'inputmode="numeric" maxlength="6"')}${f('url', 'Link to the solicitation', 'type="url" placeholder="https://"')}
    ${f('valueMin', 'Value from ($) <span class="opt">optional</span>', 'inputmode="numeric"')}${f('valueMax', 'Value to ($) <span class="opt">optional</span>', 'inputmode="numeric"')}
    ${f('insuranceMin', 'Liability coverage required ($) <span class="opt">optional</span>', 'inputmode="numeric"')}
    <div class="field"><label for="of-bonding">Bond required?</label><select id="of-bonding" name="bonding"><option value="">Not stated</option><option value="yes" ${o.bonding === true ? 'selected' : ''}>Yes</option><option value="no" ${o.bonding === false ? 'selected' : ''}>No</option></select></div>
    ${f('setAside', 'Set-aside or preference <span class="opt">optional</span>', 'placeholder="Local small business"')}
    <div class="field"><label for="of-setAsideCode">Set-aside type</label><select id="of-setAsideCode" name="setAsideCode"><option value="">None, open to all</option>${[['SBA', 'Small business'], ['LOCAL', 'Local small business'], ['MBE', 'MBE'], ['WBE', 'WBE'], ['DBE', 'DBE'], ['WOSB', 'WOSB'], ['SDVOSBC', 'SDVOSB'], ['VSA', 'Veteran-owned'], ['8A', '8(a)'], ['HZC', 'HUBZone']].map(([k, v]) => `<option value="${k}" ${o.setAsideCode === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
    <div class="grid-3">${f('contactName', 'Buyer contact name <span class="opt">optional</span>', '', o.contact?.name ?? o.contactName)}${f('contactPhone', 'Buyer phone', 'type="tel"', o.contact?.phone ?? o.contactPhone)}${f('contactEmail', 'Buyer email', 'type="email"', o.contact?.email ?? o.contactEmail)}</div>
    <p class="hint" style="margin-top:-6px">The purchasing contact on the notice. Customers see it with a Call and Email button.</p>
    <div class="field"><label for="of-summary">Scope summary <span class="opt">optional, words here are matched against services</span></label><textarea id="of-summary" name="summary" rows="3">${esc(o.summary || '')}</textarea></div>
    <div class="row"><button class="btn btn-primary" type="submit">Save listing</button><button class="btn btn-secondary" type="button" id="ofc">Cancel</button></div></form>`;
  if (parsed) {
    const names = { title: 'title', agency: 'agency', solNumber: 'bid number', deadline: 'due date', city: 'city', url: 'link', naics: 'industry' };
    const missing = Object.keys(names).filter((k) => !parsed.fields.found.includes(k)).map((k) => names[k]);
    box.querySelector('h2').insertAdjacentHTML('afterend', `${parsed.duplicate ? `<p class="err">This looks like a listing you already have: <strong>${esc(parsed.duplicate.title)}</strong> (${esc(parsed.duplicate.source || parsed.duplicate.agency)}). Check before saving so it isn't listed twice.</p>` : ''}
      <p class="hint">Filled in from the email. Check each field before saving${missing.length ? `. Not found in the email: <strong>${esc(missing.join(', '))}</strong>` : ''}.</p>`);
    parsed.fields.found.forEach((k) => box.querySelector(`[name="${k}"]`)?.classList.add('prefilled'));
  }
  $('#of-title').focus();
  $('#ofc').addEventListener('click', () => (box.innerHTML = ''));
  $('#of').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.target));
    for (const k of ['deadline', 'meetingDate']) b[k] = b[k] ? new Date(b[k]).toISOString() : '';
    if (o.id) b.id = o.id;
    try { await api('opps', { method: 'POST', body: b }); toast('Listing saved.'); opportunities(); } catch (err) { toast(err.message, true); }
  });
}

/* ---------- Bulk Pull KC Leads (Google Places Text Search, inside the free tier) ---------- */
function usagePanel(u, d) {
  const meter = (n, cap, free) => { const pct = Math.min(100, Math.round((100 * n) / free)); const bad = n >= cap; return `<div class="gmeter" role="img" aria-label="${n} of ${free}"><span style="width:${pct}%" class="${bad ? 'bad' : pct >= 75 ? 'warn' : ''}"></span><i style="left:${Math.min(100, Math.round((100 * cap) / free))}%" title="Your limit: ${cap}"></i></div>`; };
  const row = (label, n, left, sub) => `<div class="gu"><div class="row between"><strong>${esc(label)}</strong><span><b>${esc(n)}</b> / ${esc(u.free.toLocaleString())} free</span></div>${meter(n, u.cap, u.free)}<p class="small muted" style="margin:4px 0 0">${left ? `${esc(left)} left before your limit of ${esc(u.cap)}` : `<span class="err">Limit of ${esc(u.cap)} reached: paused until next month</span>`} · ${esc(sub)}</p></div>`;
  const day = new Date().toISOString().slice(0, 10), today = u.byDay?.[day] || { text: 0, added: 0 };
  return `<section class="panel" id="gusage" aria-live="polite"><h2>Google lookups this month</h2>
    ${row('Searches (Text Search, up to 20 businesses each)', u.text, u.textLeft, `bulk pulls ${u.bulkText}, contact finder ${u.enrichText}`)}
    ${row('Phone renewals (Place Details)', u.details, u.detailsLeft, 'used by the contact finder to keep Google phones current')}
    <p class="small" style="margin:8px 0 0">Today: ${esc(today.text)} search${today.text === 1 ? '' : 'es'}, ${esc(today.added)} new business${today.added === 1 ? '' : 'es'}. This month: ${esc(u.added)} businesses added. Resets in ${esc(u.daysLeft)} day${u.daysLeft === 1 ? '' : 's'}.</p>
    ${d ? `<p class="small muted" style="margin:4px 0 0">Morning pull (about 5:36 a.m., before the daily lead pull): ${d.target ? `up to ${esc(d.target)} new businesses a day using at most ${esc(d.requests)} searches (about ${esc(d.requests * 30)} a month)` : 'off'}. ${d.last ? `Last run ${esc(fmt(d.last.at, true))}: ${d.last.ok ? `${esc(d.last.added || 0)} new from ${esc(d.last.requests || 0)} search${d.last.requests === 1 ? '' : 'es'}${d.last.capped ? ' (limit reached)' : ''}${d.last.off ? ' (off)' : ''}` : `<span class="err">${esc(d.last.error || 'failed')}</span>`}.` : 'Has not run yet.'} Change these in Settings.</p>` : ''}
  </section>`;
}
async function bulk() {
  const d = await api('bulk');
  let running = false, stop = false;
  main.innerHTML = `
  <div class="page-head"><h1>Bulk Pull KC Leads</h1><p class="muted">Commercial businesses with phone numbers, straight from Google, inside the free 1,000 searches a month. <span id="b-pulled">${esc(d.pulled)}</span> pulled so far.</p></div>
  ${d.keySet ? '' : '<div class="flash flash-error">Add GOOGLE_PLACES_API_KEY in Netlify first.</div>'}
  <div id="gusage-wrap">${usagePanel(d.usage, d.daily)}</div>
  <section class="panel"><h2>Pull now</h2>
    <form id="bulk-form" class="row" style="flex-wrap:wrap;gap:12px;align-items:flex-end">
      <div class="field" style="margin:0"><label for="b-cat">Category</label><select id="b-cat">${d.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}</select></div>
      <div class="field" style="margin:0"><label for="b-area">City</label><select id="b-area">${d.areas.map((a) => `<option value="${esc(a.id)}">${esc(a.label)}</option>`).join('')}<option value="zip">ZIP code…</option></select></div>
      <div class="field" style="margin:0" id="b-zip-f" hidden><label for="b-zip">ZIP code</label><input id="b-zip" inputmode="numeric" maxlength="5" placeholder="64081" style="width:90px"></div>
      <div class="field" style="margin:0"><label for="b-target">How many</label><select id="b-target"><option value="60">60</option><option value="100" selected>100</option><option value="150">150</option></select></div>
      <button class="btn btn-primary" id="b-go" type="submit">BULK PULL KC LEADS</button>
      <button class="btn btn-secondary" id="b-stop" type="button" hidden>Stop</button>
    </form>
    <label class="small" style="display:block;margin-top:8px"><input type="checkbox" id="b-force"> Run searches again even if they ran in the last ${esc(d.rotateDays)} days (usually finds only businesses you already have)</label>
    <p class="hint">One press uses at most ${esc(d.perClick)} searches (Google looks at up to 20 businesses per search). Only businesses with a phone, open, in the KC metro and not already in your database are added. They become Local Prospect leads, and customers whose trade fits get them in the next morning's lead pull. Google's phone shows for ${esc(d.keepHours)} hours (Google's rule), then the lead links to the Google listing.</p>
    <div id="b-combos" class="small"></div>
    <div id="b-log" class="small" style="margin-top:10px"></div>
    <div id="b-results"></div>
  </section>
  <section class="panel" id="apify"><h2>Search anything (Apify)</h2><p class="muted">Loading…</p></section>`;
  apifyPanel();
  const $cat = $('#b-cat'), $area = $('#b-area'), $zip = $('#b-zip');
  const areaVal = () => ($area.value === 'zip' ? `zip-${$zip.value.trim()}` : $area.value);
  const showUsage = (u) => { $('#gusage-wrap').innerHTML = usagePanel(u, d.daily); };
  const combos = async () => {
    if ($area.value === 'zip' && !/^\d{5}$/.test($zip.value.trim())) { $('#b-combos').innerHTML = ''; return; }
    try {
      const r = await api(`bulk?cat=${encodeURIComponent($cat.value)}&area=${encodeURIComponent(areaVal())}`);
      $('#b-combos').innerHTML = r.combos.length ? `<p style="margin:6px 0 2px"><strong>Searches for this pick:</strong></p><ul class="plain">${r.combos.map((c) => `<li>"${esc(c.query)}": ${c.at ? `ran ${esc(ago(c.at))}, ${esc(c.added || 0)} added` : 'not run yet'}${c.lastError ? ` · <span class="err">last try failed: ${esc(c.lastError)}</span>` : ''}</li>`).join('')}</ul>` : '';
    } catch (e) { $('#b-combos').textContent = e.message; }
  };
  $area.addEventListener('change', () => { $('#b-zip-f').hidden = $area.value !== 'zip'; combos(); });
  $cat.addEventListener('change', combos); $zip.addEventListener('input', combos);
  combos();
  $('#b-stop').addEventListener('click', () => { stop = true; });
  $('#bulk-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (running) return;
    const cat = d.categories.find((c) => c.id === $cat.value), area = areaVal(), target = Number($('#b-target').value), force = $('#b-force').checked;
    if ($area.value === 'zip' && !/^\d{5}$/.test($zip.value.trim())) { toast('Type a 5-digit ZIP code.', true); return; }
    running = true; stop = false; $('#b-go').disabled = true; $('#b-stop').hidden = false;
    const log = $('#b-log'), out = $('#b-results');
    const say = (html) => { log.insertAdjacentHTML('beforeend', `<div>${html}</div>`); };
    log.innerHTML = ''; out.innerHTML = '';
    const added = []; let requests = 0, end = '';
    const table = () => { out.innerHTML = added.length ? `<h3 style="margin-top:14px">${added.length} new business${added.length === 1 ? '' : 'es'} added</h3><div class="table-wrap"><table class="table"><thead><tr><th>Business</th><th>Phone</th><th>Category</th><th>Address</th></tr></thead><tbody>${added.map((p) => `<tr><td>${p.website ? `<a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.name)}</a>` : esc(p.name)}</td><td><a href="tel:${esc(p.phone.replace(/\D/g, ''))}">${esc(p.phone)}</a></td><td>${esc(p.category)}</td><td>${esc(p.address)}</td></tr>`).join('')}</tbody></table></div>` : ''; };
    try {
      outer: for (let v = 0; v < cat.queries.length; v++) {
        let token = '';
        for (let page = 0; page < 3; page++) {
          if (stop) { end = 'Stopped.'; break outer; }
          if (added.length >= target) { end = `Reached ${target}.`; break outer; }
          if (requests >= d.perClick) { end = `Used the ${d.perClick} searches one press may use. Press again to keep going.`; break outer; }
          say(`<span class="muted">Searching Google: "${esc(`${cat.queries[v]}`)}"${page ? `, page ${page + 1}` : ''}…</span>`);
          const r = await api('bulk/pull', { method: 'POST', body: { cat: cat.id, area, v, pageToken: token, force } });
          log.lastElementChild.remove();
          if (r.usage) showUsage(r.usage);
          if (r.skipped) { say(`Skipped "${esc(r.query)}": already ran ${esc(ago(r.lastAt))} (${esc(r.lastAdded)} added). No search used.`); break; }
          if (r.capped) { end = `<span class="err">Your monthly Google limit is reached, so nothing was sent to Google.</span> It resets next month, or raise the limit in Settings.`; break outer; }
          requests++;
          added.push(...r.added); table(); $('#b-pulled').textContent = d.pulled + added.length;
          say(`"${esc(r.query)}"${page ? ` page ${page + 1}` : ''}: <strong>${esc(r.added.length)} new</strong>${r.dupes ? ` · ${esc(r.dupes)} already had` : ''}${r.noPhone ? ` · ${esc(r.noPhone)} no phone` : ''}${r.outside ? ` · ${esc(r.outside)} outside KC` : ''}${r.closed ? ` · ${esc(r.closed)} closed` : ''}`);
          if (r.error) { end = `<span class="err">${esc(r.error)}</span>`; break outer; }
          if (!r.next) break;
          token = r.next;
        }
      }
      if (!end) end = `That was every search for ${esc(cat.label)} here. For more, pick another city or a ZIP code.`;
      say(`<strong>Done:</strong> ${esc(added.length)} new business${added.length === 1 ? '' : 'es'} with phones from ${esc(requests)} search${requests === 1 ? '' : 'es'}. ${end}`);
    } catch (err) { say(`<span class="err">${esc(err.message)}</span>`); }
    running = false; $('#b-go').disabled = false; $('#b-stop').hidden = true;
    combos();
  });
}

/* Apify any-search import (inside Bulk Pull KC Leads) */
const money2 = (n) => `$${Number(n || 0).toFixed(2)}`;
async function apifyPanel() {
  const box = $('#apify'); if (!box) return;
  let d;
  try { d = await api('apify'); } catch (e) { box.innerHTML = `<h2>Search anything (Apify)</h2><div class="flash flash-error">${esc(e.message)}</div>`; return; }
  let u = d.usage;
  function spendHtml(u) { return `<div class="gu"><div class="row between"><strong>Apify spending this month</strong><span><b>${esc(money2(u.spent))}</b> / ${esc(money2(u.limit))} limit</span></div>
      <div class="gmeter"><span style="width:${Math.min(100, Math.round((100 * (u.spent + u.pending)) / (u.limit || 1)))}%" class="${u.left <= 0 ? 'bad' : (u.spent + u.pending) / (u.limit || 1) >= 0.75 ? 'warn' : ''}"></span></div>
      <p class="small muted" style="margin:4px 0 0">${esc(money2(u.left))} left${u.pending ? ` (${esc(money2(u.pending))} held for a search still running)` : ''} · ${esc(u.runs)} search${u.runs === 1 ? '' : 'es'}, ${esc(u.places)} places found, ${esc(u.added)} added. Change the limit in Settings.</p></div>`; }
  const runRow = (r) => `<li><strong>"${esc(r.query)}"</strong> in ${esc(r.areaLabel)} · ${r.imported ? `${esc(r.added || 0)} new of ${esc(r.found || 0)} found${r.dupes ? `, ${esc(r.dupes)} already had` : ''} · ${esc(money2(r.spent))}` : `<span class="chip chip-info">${esc(r.status === 'READY' ? 'starting' : String(r.status || '').toLowerCase())}</span>`}${r.status && !['SUCCEEDED', 'READY', 'RUNNING'].includes(r.status) ? ` <span class="err">(${esc(r.status.toLowerCase())})</span>` : ''} · ${esc(ago(r.startedAt))}</li>`;
  box.innerHTML = `<h2>Search anything (Apify)</h2>
    <p class="hint">Type any search and pick a city. Apify's Google Maps Scraper finds the businesses (usually 1 to 3 minutes), and every open KC business with a phone that you don't already have is imported as a lead. Apify phones are kept; they don't disappear after a day like the Google search phones above.</p>
    ${d.keySet ? '' : '<div class="flash flash-error">Add APIFY_API_TOKEN in Netlify (Site configuration, Environment variables, mark it secret), then deploy.</div>'}
    <div id="a-usage">${spendHtml(u)}</div>
    <form id="a-form" class="row" style="flex-wrap:wrap;gap:12px;align-items:flex-end;margin-top:10px">
      <div class="field" style="margin:0;flex:1 1 220px"><label for="a-q">Search for</label><input id="a-q" maxlength="80" placeholder="property management, auto body shop, dentist office…" required></div>
      <div class="field" style="margin:0"><label for="a-area">City</label><select id="a-area">${d.areas.map((a) => `<option value="${esc(a.id)}">${esc(a.label)}</option>`).join('')}<option value="zip">ZIP code…</option></select></div>
      <div class="field" style="margin:0" id="a-zip-f" hidden><label for="a-zip">ZIP code</label><input id="a-zip" inputmode="numeric" maxlength="5" placeholder="64081" style="width:90px"></div>
      <div class="field" style="margin:0"><label for="a-max">How many</label><select id="a-max">${[100, 200, 300, d.maxPerRun].map((n) => `<option value="${n}"${n === 100 ? ' selected' : ''}>up to ${n}</option>`).join('')}</select></div>
      <div class="field" style="margin:0"><label for="a-cat">Lead type (who gets it)</label><select id="a-cat">${d.leadTypes.map((c) => `<option value="${esc(c.id)}"${c.id === 'other' ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select></div>
      <button class="btn btn-primary" id="a-go" type="submit"${d.keySet ? '' : ' disabled'}>IMPORT FROM APIFY</button>
    </form>
    <p class="small" id="a-est" style="margin:6px 0 0"></p>
    <div id="a-status" class="small" style="margin-top:10px" aria-live="polite"></div>
    <div id="a-results"></div>
    ${d.runs.length ? `<h3 style="margin-top:14px">Recent Apify searches</h3><ul class="plain small">${d.runs.map(runRow).join('')}</ul>` : ''}`;
  const est = () => { const n = Number($('#a-max').value); const cost = (n / 1000) * u.per1000 + 0.01; $('#a-est').textContent = `About ${money2(cost)} for up to ${n} places (${money2(u.per1000)} per 1,000). Apify stops at ${money2(Math.min(u.left, Math.max(cost, 0.05)))}, so it can't go past your limit.`; return cost; };
  est(); $('#a-max').addEventListener('change', est);
  $('#a-area').addEventListener('change', () => { $('#a-zip-f').hidden = $('#a-area').value !== 'zip'; });
  $('#a-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const area = $('#a-area').value === 'zip' ? `zip-${$('#a-zip').value.trim()}` : $('#a-area').value;
    if ($('#a-area').value === 'zip' && !/^\d{5}$/.test($('#a-zip').value.trim())) { toast('Type a 5-digit ZIP code.', true); return; }
    const q = $('#a-q').value.trim(), where = $('#a-area').value === 'zip' ? `ZIP ${$('#a-zip').value.trim()}` : $('#a-area').selectedOptions[0].textContent;
    if (!confirm(`Search Apify for "${q}" in ${where}?\n\nAbout ${money2(est())} of the ${money2(u.left)} left on your Apify limit this month.`)) return;
    const go = $('#a-go'), st = $('#a-status'); go.disabled = true; $('#a-results').innerHTML = '';
    try {
      const { run, usage } = await api('apify/start', { method: 'POST', body: { query: q, area, max: Number($('#a-max').value), cat: $('#a-cat').value } });
      if (usage) { u = usage; $('#a-usage').innerHTML = spendHtml(u); }
      const t0 = Date.now();
      let r = run;
      while (!r.imported) {
        st.innerHTML = `<span class="chip chip-info">Searching</span> Apify is looking up "${esc(q)}" in ${esc(where)} on Google Maps… ${Math.round((Date.now() - t0) / 1000)} s. You can leave this page: the results are imported when you come back.`;
        await new Promise((ok) => setTimeout(ok, 5000));
        if (!document.body.contains(st)) return; // the page changed: imported on the next visit
        const res = await api(`apify/run?id=${encodeURIComponent(run.id)}`); r = res.run;
        if (res.usage) { u = res.usage; $('#a-usage').innerHTML = spendHtml(u); }
      }
      const list = r.businesses || [];
      st.innerHTML = `<strong>Done:</strong> ${esc(r.added)} new business${r.added === 1 ? '' : 'es'} imported from ${esc(r.found)} found${r.dupes ? ` · ${esc(r.dupes)} already had` : ''}${r.noPhone ? ` · ${esc(r.noPhone)} no phone` : ''}${r.outside ? ` · ${esc(r.outside)} outside KC` : ''}${r.closed ? ` · ${esc(r.closed)} closed` : ''} · cost ${esc(money2(r.spent))}.${r.status !== 'SUCCEEDED' ? ` <span class="err">Apify stopped early (${esc(r.status.toLowerCase())}); what it found was imported.</span>` : ''}`;
      $('#a-results').innerHTML = list.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Business</th><th>Phone</th><th>Type</th><th>Address</th></tr></thead><tbody>${list.map((p) => `<tr><td>${p.website ? `<a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.name)}</a>` : esc(p.name)}</td><td><a href="tel:${esc(p.phone.replace(/\D/g, ''))}">${esc(p.phone)}</a></td><td>${esc(p.category)}</td><td>${esc(p.address)}</td></tr>`).join('')}</tbody></table></div>` : '';
    } catch (err) { st.innerHTML = `<span class="err">${esc(err.message)}</span>`; }
    go.disabled = false;
  });
}

start().catch(() => showLogin());

/* ---------- leads: quote requests and public-record leads ---------- */
// Likely need: the owner was ordered to fix something or a problem was reported.
// Possible need: something new is happening that usually leads to hiring.
const LIKELY_RE = /order|reported|backup|leak|sidewalk|inspection|violation|overgrown|trash on|rats|dangerous|damaged|cleanout|smell|torn down|demolition|hail|tornado|wind damage|flooding|heavy snow|ice storm/i;
/* ---------- Import researched contacts (contactimport.mjs) ---------- */
const CI_STATUS = { uploaded: ['Uploaded', 'chip-info'], 'dry-run': ['Dry run done', 'chip-info'], applied: ['Applied', 'chip-good'], 'rolled-back': ['Undone', 'chip-neutral'] };
const CI_CHECK = { found: ['Found on source', 'chip-good'], 'not found': ['Not on source', 'chip-bad'], unreachable: ["Couldn't read source", 'chip-warn'], none: ['—', 'chip-neutral'] };
const CI_ST = { confirmed: ['Shown', 'chip-good'], approved: ['Approved', 'chip-good'], held: ['Held', 'chip-warn'], rejected: ['Rejected', 'chip-bad'], ok: ['Linked', 'chip-good'] };
const ciChip = (map, v, title) => { const [t, c] = map[v] || [v || '—', 'chip-neutral']; return `<span class="chip ${c}"${title ? ` title="${esc(title)}"` : ''}>${esc(t)}</span>`; };
const ciSrc = (urls) => (urls || []).map((u) => { const url = typeof u === 'string' ? u : u.url; let h = ''; try { h = new URL(url).hostname.replace(/^www\./, ''); } catch {} return /^https?:/.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(h)}</a>` : ''; }).filter(Boolean).join(' · ');
const ciTel = (p) => (p ? `<a href="tel:+1${esc(p.replace(/\D/g, '').slice(-10))}">${esc(p)}</a>` : '');
async function cimport(batch) {
  const d = await api('cimport');
  const cur = batch || d.imports[0]?.batch || '';
  main.innerHTML = `
  <div class="page-head"><h1>Import researched contacts</h1><p class="muted">Upload a research file (JSON) or paste a table from a spreadsheet. Each record is matched to a lead you already have (same city and record ID, then the address and unit). Phones and emails are rechecked on their source pages before any customer sees them. The file stays private in your database, never on the public site or in the code.</p></div>
  <section class="panel"><h2>1. Upload the file</h2>
    <form id="ci-up" class="row" style="gap:12px;align-items:flex-end;flex-wrap:wrap"><div class="field" style="margin:0"><label for="ci-file">Research file (.json)</label><input id="ci-file" type="file" accept=".json,application/json" required></div><button class="btn btn-primary" type="submit">Upload</button></form>
    <details style="margin-top:14px"${d.imports.length ? '' : ' open'}><summary><strong>Or paste a table</strong> (copied from Google Sheets or Excel)</summary>
      <form id="ci-tab" style="margin-top:10px"><div class="field"><label for="ci-paste">Select the whole table in your spreadsheet, including the header row, copy it, and paste it here. Columns it reads: Record (the permit or case ID), Lead, Contact (or Company, Person and Job title), Phone, Email, Notes or Caution, Score, Connection, and Source 1, Source 2… "Hold" in Connection waits for your approval; "Research" stays in Admin only.</label>
      <textarea id="ci-paste" rows="7" style="width:100%;font-family:ui-monospace,monospace;font-size:12px" placeholder="Score	Record	Lead	Connection	Contact	Phone	Email	Notes	Source 1" required></textarea></div>
      <button class="btn btn-primary" type="submit">Read the table</button></form>
      <div id="ci-tab-out"></div></details>
    ${d.imports.length ? `<p class="small" style="margin-top:10px">Imports: ${d.imports.map((i) => `<a href="#cimport:${esc(i.batch)}"${i.batch === cur ? ' aria-current="true"' : ''}>${esc(i.batch)}</a> ${ciChip(CI_STATUS, i.status)}`).join(' · ')}</p>` : ''}
  </section>
  <div id="ci-body"></div>
  <section class="panel" id="ci-held"><h2>Held for review</h2><p class="muted">Loading…</p></section>
  <section class="panel"><h2>Next research batch</h2><p class="muted">Permit and planning leads that still have no researched contact, in the same file format. Fill it in, then upload it above: matching records are updated and nothing is added twice. Homeowner complaints are left out on purpose.</p><a class="btn btn-secondary" href="/api/admin/cimport/request" download>Download research request (JSON)</a></section>
  ${d.resources.length ? `<section class="panel"><h2>City records offices (research only)</h2><p class="muted">For looking up permits and plans. Never shown to customers and never sales contacts.</p><ul class="plain">${d.resources.map((r) => `<li><strong>${esc(r.name)}</strong>${r.phone ? ` · ${ciTel(r.phone)}` : ''}${r.email ? ` · <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}${r.sourceUrls?.length ? ` · ${ciSrc(r.sourceUrls)}` : ''}</li>`).join('')}</ul></section>` : ''}`;
  $('#ci-up').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = $('#ci-file').files[0]; if (!f) return;
    const b = e.submitter; b.disabled = true;
    try {
      if (f.size > 2e6) throw new Error('That file is too big (over 2 MB).');
      const r = await api('cimport/upload', { method: 'POST', body: { file: await f.text() } });
      toast(`Uploaded ${r.import.batch}: ${r.import.counts.matches} records, ${r.import.counts.contacts} contacts.`);
      if (location.hash === `#cimport:${r.import.batch}`) route(); else location.hash = `cimport:${r.import.batch}`;
    } catch (err) { toast(err.message, true); }
    b.disabled = false;
  });
  $('#ci-tab').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = e.submitter; b.disabled = true; const out = $('#ci-tab-out'); out.innerHTML = '';
    try {
      const r = await api('cimport/table', { method: 'POST', body: { table: $('#ci-paste').value } });
      toast(`Read ${r.rows} rows: ${r.import.counts.matches} records, ${r.import.counts.contacts} contacts.`);
      if (r.skipped.length) {
        out.innerHTML = `<div class="flash flash-error" style="margin-top:10px"><strong>${r.skipped.length} row${r.skipped.length === 1 ? '' : 's'} skipped:</strong><ul class="plain">${r.skipped.slice(0, 40).map((x) => `<li>Row ${x.row}: ${esc(x.record || '(no record)')} ${esc(x.lead)} · ${esc(x.why)}</li>`).join('')}</ul><a class="btn btn-secondary" href="#cimport:${esc(r.import.batch)}">Continue to step 2</a></div>`;
      } else if (location.hash === `#cimport:${r.import.batch}`) route(); else location.hash = `cimport:${r.import.batch}`;
    } catch (err) { toast(err.message, true); }
    b.disabled = false;
  });
  ciHeld();
  if (cur) ciBody(cur);
}
async function ciBody(batch) {
  const box = $('#ci-body'); if (!box) return;
  let r;
  try { r = await api(`cimport/report?batch=${encodeURIComponent(batch)}`); } catch (e) { box.innerHTML = `<div class="flash flash-error">${esc(e.message)}</div>`; return; }
  const checked = r.toCheck.filter((c) => c.check).length;
  const t = r.report?.totals;
  box.innerHTML = `
  <section class="panel"><h2>${esc(r.batch)} ${ciChip(CI_STATUS, r.status)}</h2>
    <p class="muted">Researched ${esc(r.researchDate || 'date not given')} · uploaded ${esc(fmt(r.uploadedAt, true))} · ${esc(r.counts.matches)} records · ${esc(r.counts.contacts)} contacts, ${esc(r.counts.toCheck)} of them may be shown to customers${r.counts.offices ? ` · ${esc(r.counts.offices)} city records offices (Admin only)` : ''}.${r.appliedAt ? ` Applied ${esc(fmt(r.appliedAt, true))}.` : ''}${r.rolledBackAt ? ` Undone ${esc(fmt(r.rolledBackAt, true))}.` : ''}</p>
  </section>
  <section class="panel"><h2>2. Recheck the sources</h2>
    <p class="muted">Opens each contact's source pages and looks for the phone and the email on them. Found → may be shown. Not found or unreadable → held for you to review. ${esc(checked)} of ${esc(r.toCheck.length)} checked.</p>
    <button class="btn btn-primary" id="ci-check" type="button">${checked ? 'Recheck all sources' : 'Recheck sources'}</button> <span id="ci-check-log" class="small"></span>
    <div class="table-wrap" style="margin-top:10px"><table class="table"><thead><tr><th>Contact</th><th>Phone</th><th>Email</th><th>Source pages</th></tr></thead><tbody id="ci-checks">${r.toCheck.map(ciCheckRow).join('')}</tbody></table></div>
  </section>
  <section class="panel"><h2>3. Dry run</h2>
    <p class="muted">Shows exactly what would change. Nothing is saved to leads.</p>
    <button class="btn btn-primary" id="ci-dry" type="button">Run dry run</button>
    <div id="ci-report">${r.report ? ciReport(r.report) : ''}</div>
  </section>
  <section class="panel"><h2>4. Apply</h2>
    <p class="muted">Saves a backup of every lead record it changes, then writes the contacts. Customers see only contacts marked Shown or Approved. You can undo it.</p>
    <button class="btn btn-primary" id="ci-apply" type="button" ${r.report ? '' : 'disabled'}>Apply to database</button>
    ${r.canUndo ? '<button class="btn btn-secondary" id="ci-undo" type="button">Undo this import</button>' : ''}
    <div id="ci-applied" class="small" style="margin-top:8px">${r.applied ? `Last applied ${esc(fmt(r.applied.at, true))}: ${esc(r.applied.written)} records written.` : ''}</div>
  </section>`;
  $('#ci-check').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    const ids = r.toCheck.map((c) => c.id); const log = $('#ci-check-log');
    try {
      for (let i = 0; i < ids.length; i += r.perCall || 4) {
        log.textContent = `Checking ${Math.min(i + (r.perCall || 4), ids.length)} of ${ids.length}…`;
        const out = await api('cimport/check', { method: 'POST', body: { batch, ids: ids.slice(i, i + (r.perCall || 4)) } });
        for (const x of out.results) { const c = r.toCheck.find((y) => y.id === x.id); if (c) c.check = x; }
        $('#ci-checks').innerHTML = r.toCheck.map(ciCheckRow).join('');
      }
      log.textContent = 'Done. Run the dry run to see what this means.';
    } catch (err) { log.textContent = err.message; }
    b.disabled = false;
  });
  $('#ci-dry').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { const out = await api('cimport/dryrun', { method: 'POST', body: { batch } }); $('#ci-report').innerHTML = ciReport(out.report); $('#ci-apply').disabled = false; toast('Dry run done. Nothing was changed.'); }
    catch (err) { toast(err.message, true); }
    b.disabled = false;
  });
  $('#ci-apply').addEventListener('click', async (e) => {
    if (!confirm('Apply this import? A backup is saved first, and you can undo it.')) return;
    const b = e.currentTarget; b.disabled = true;
    try { const out = await api('cimport/apply', { method: 'POST', body: { batch } }); toast(`Applied: ${out.applied.written} records written.`); ciBody(batch); ciHeld(); }
    catch (err) { toast(err.message, true); b.disabled = false; }
  });
  $('#ci-undo')?.addEventListener('click', async (e) => {
    if (!confirm('Undo this import? Every lead record it changed goes back to how it was before.')) return;
    const b = e.currentTarget; b.disabled = true;
    try { const out = await api('cimport/rollback', { method: 'POST', body: { batch } }); toast(`Undone: ${out.restored} records put back.`); ciBody(batch); ciHeld(); }
    catch (err) { toast(err.message, true); b.disabled = false; }
  });
}
function ciCheckRow(c) {
  const k = c.check;
  return `<tr><td><strong>${esc(c.name)}</strong></td><td>${c.phone ? `${esc(c.phone)}<br>${k ? ciChip(CI_CHECK, k.phone) : '<span class="muted small">not checked</span>'}` : '—'}</td>
    <td>${c.email ? `${esc(c.email)}<br>${k ? ciChip(CI_CHECK, k.email) : '<span class="muted small">not checked</span>'}` : '—'}</td>
    <td class="small">${(k?.pages || c.sources).map((p) => `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.host)}</a>${k ? (p.ok ? ' ✓' : ` <span class="err">(${esc(p.why)})</span>`) : ''}`).join('<br>')}</td></tr>`;
}
function ciReport(rep) {
  const t = rep.totals;
  const stat = (n, label, cls = '') => `<div class="stat ${cls}"><b>${esc(n)}</b><span>${esc(label)}</span></div>`;
  const line = (c) => `<li><strong>${esc(c.name)}</strong>${c.about ? ` · ${esc(c.about)}` : ''} <span class="muted">(${esc(c.role)}, ${esc(c.rating)}/10)</span>${c.action === 'add' ? '' : ` <span class="muted">· ${esc(c.action)}</span>`}<br>
    ${c.phone ? `📞 ${esc(c.phone)} ${ciChip(CI_ST, c.phoneStatus, c.phoneWhy)}` : ''} ${c.email ? `✉️ ${esc(c.email)} ${ciChip(CI_ST, c.emailStatus, c.emailWhy)}` : ''} ${c.linkStatus === 'held' ? `<span class="chip chip-warn" title="${esc(c.linkWhy)}">Link held</span>` : ''}
    ${[c.phoneWhy, c.emailWhy, c.linkWhy].filter(Boolean).map((w) => `<br><span class="small muted">${esc(w)}</span>`).join('')}</li>`;
  return `<p class="small muted" style="margin-top:10px">Dry run ${esc(fmt(rep.at, true))}</p>
  <div class="stats">${stat(`${t.matched} of ${t.records}`, 'records matched to a lead', 'good')}${stat(t.unmatched, 'not matched (skipped)', t.unmatched ? 'warn' : '')}${stat(t.phonesAdded, 'phones customers will see')}${stat(t.emailsAdded, 'emails customers will see')}${stat(t.leadsWithBoth, 'leads with a phone and an email')}${stat(t.held, 'held for your review', t.held ? 'warn' : '')}${stat(t.dupesPrevented + t.merged, 'duplicates prevented')}${stat(t.internal, 'Admin-only research suggestions')}</div>
  <div class="table-wrap" style="margin-top:12px"><table class="table"><thead><tr><th>Record</th><th>Lead</th><th>Contacts customers may see</th><th>Admin only</th></tr></thead><tbody>
  ${rep.records.map((x) => `<tr><td><strong>${esc(x.recordId)}</strong><br><span class="small muted">${esc(x.jurisdiction)} · ${esc(x.label)}</span></td>
    <td>${x.status === 'matched' ? `<span class="chip chip-good">Matched</span><br><span class="small">${esc(x.leadAddress || '')}</span>` : `<span class="chip ${x.status === 'conflict' ? 'chip-bad' : 'chip-warn'}">${esc(x.status === 'missing' ? 'No such lead' : x.status === 'conflict' ? 'Conflict' : x.status === 'ambiguous' ? 'More than one lead' : 'Skipped')}</span><br><span class="small">${esc(x.why)}</span>`}</td>
    <td>${x.contacts.length ? `<ul class="plain">${x.contacts.map(line).join('')}</ul>` : '<span class="muted small">None</span>'}${(x.notes || []).map((n) => `<div class="small muted">${esc(n)}</div>`).join('')}</td>
    <td class="small">${x.internal?.length ? x.internal.map((i) => esc(i.name)).join('<br>') : '—'}</td></tr>`).join('')}
  </tbody></table></div>`;
}
async function ciHeld() {
  const box = $('#ci-held'); if (!box) return;
  let h;
  try { h = (await api('cimport/held')).held; } catch (e) { box.innerHTML = `<h2>Held for review</h2><div class="flash flash-error">${esc(e.message)}</div>`; return; }
  const what = { phone: 'Phone', email: 'Email', link: 'Link to the project' };
  box.innerHTML = `<h2>Held for review (${esc(h.length)})</h2><p class="muted">Customers do not see these yet. Open the sources, then approve to show it on every lead it is saved for, or reject to hide it for good. No calls or emails are sent.</p>
  ${h.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Contact</th><th>Held</th><th>Why</th><th>Leads</th><th></th></tr></thead><tbody>${h.map((g, i) => `<tr>
    <td><strong>${esc(g.name)}</strong>${g.about ? ` · ${esc(g.about)}` : ''}<br><span class="small muted">${esc(g.role)} · ${esc(g.rating)}/10</span>${g.notes ? `<br><span class="small">${esc(g.notes)}</span>` : ''}<br><span class="small">${ciSrc(g.sources)}</span></td>
    <td>${esc(what[g.channel])}<br>${g.channel === 'phone' ? ciTel(g.value) : g.channel === 'email' ? `<a href="mailto:${esc(g.value)}">${esc(g.value)}</a>` : ''}</td>
    <td class="small">${esc(g.why)}</td>
    <td class="small">${g.records.map((x) => `${esc(x.ref)}${x.address ? ` · ${esc(x.address)}` : ''}`).join('<br>')}</td>
    <td style="white-space:nowrap"><button class="btn btn-secondary" type="button" data-ci-ok="${i}">Approve</button> <button class="btn btn-secondary" type="button" data-ci-no="${i}">Reject</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing is waiting.</p>'}`;
  box.querySelectorAll('[data-ci-ok],[data-ci-no]').forEach((b) => b.addEventListener('click', async () => {
    const g = h[Number(b.dataset.ciOk ?? b.dataset.ciNo)]; const decision = 'ciOk' in b.dataset ? 'approved' : 'rejected';
    if (decision === 'rejected' && !confirm('Hide this from customers for good?')) return;
    b.disabled = true;
    try { const r = await api('cimport/review', { method: 'POST', body: { key: g.key, channel: g.channel, decision } }); toast(`${decision === 'approved' ? 'Approved' : 'Rejected'} on ${r.changed} lead${r.changed === 1 ? '' : 's'}.`); ciHeld(); }
    catch (err) { toast(err.message, true); b.disabled = false; }
  }));
}

const strengthOf = (l) => l.strength || (LIKELY_RE.test(l.type || '') ? 'likely' : 'possible');
const strengthChip = (l) => strengthOf(l) === 'likely' ? '<span class="chip chip-good" title="The owner was ordered to fix something or a problem was reported">Likely need</span>' : '<span class="chip chip-neutral" title="Something new is happening that usually leads to hiring">Possible need</span>';
let leadStrengthFilter = '';
async function leadMatches(email) {
  const box = $('#lm-out');
  box.innerHTML = '<p class="muted">Scoring leads…</p>';
  const { rows, customer: cu, canSend } = await api('lead-match?email=' + encodeURIComponent(email));
  if (!rows.length) { box.innerHTML = `<div class="empty"><p>No leads fit ${esc(cu.name)} yet.${cu.industry ? '' : ' Add their main industry under Edit profile first.'} Press Update now below to pull the latest leads.</p></div>`; return; }
  const cls = (s) => (s >= 70 ? '' : s >= 50 ? 'mid' : 'lo');
  const pre = new Set(rows.filter((r) => r.score >= 70 && !r.sentBefore).slice(0, 10).map((r) => r.lead.id));
  box.innerHTML = `<p class="small">${rows.length} leads scored for <a href="#customer:${encodeURIComponent(cu.email)}">${esc(cu.name)}</a>${cu.city ? ` in ${esc(cu.city)}` : ''}. The best ones are ticked.</p>
    <ul class="list">${rows.map((r, i) => { const l = r.lead; return `<li><label class="match" for="lm-${i}">
      <input type="checkbox" id="lm-${i}" value="${esc(l.id)}" ${pre.has(l.id) ? 'checked' : ''}>
      <div><p class="agency">${strengthChip(l)} ${esc(l.source)} · ${esc(fmt(l.date))}</p><h3>${esc(l.title)}</h3>
        <p class="meta"><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.address)}" target="_blank" rel="noopener">${esc(l.address)}</a> · ${esc(l.ref)}${r.sentBefore ? ' · <strong>Sent before</strong>' : ''}</p>
        <p class="small">${esc(l.tip)}</p>
        <div class="parts">${r.parts.map((x) => `<span class="chip ${x.status === 'good' ? 'chip-good' : x.status === 'poor' ? 'chip-bad' : x.status === 'unknown' ? 'chip-neutral' : 'chip-info'}" title="${esc(x.factor)}: ${esc(x.points)} of ${esc(x.max)}">${esc(x.note)}</span>`).join('')}</div>
        ${l.url ? `<p class="small" style="margin:8px 0 0"><a href="${esc(l.url)}" target="_blank" rel="noopener">Public record</a></p>` : ''}</div>
      <div class="score ${cls(r.score)}"><strong>${esc(r.score)}</strong><span>match</span></div></label></li>`; }).join('')}</ul>
    <div class="sticky-bar row between"><span id="lm-picked" class="muted"></span><div class="row">
      <button class="btn btn-secondary" id="lm-copy">Copy as text</button>
      ${canSend ? '<button class="btn btn-primary" id="lm-send">Email to customer</button>' : ''}</div></div>`;
  const picked = () => [...box.querySelectorAll('input:checked')].map((i) => i.value);
  const count = () => { $('#lm-picked').textContent = `${picked().length} selected`; };
  box.addEventListener('change', count); count();
  const byId = Object.fromEntries(rows.map((r) => [r.lead.id, r.lead]));
  $('#lm-copy').addEventListener('click', async () => {
    const t = picked().map((id) => { const l = byId[id]; return `${l.title}\n${l.address}\n${l.tip}`; }).join('\n\n');
    if (!t) return toast('Tick at least one lead.', true);
    await navigator.clipboard.writeText(t); toast('Copied. Paste it into an email or text.');
  });
  $('#lm-send')?.addEventListener('click', async (e) => {
    const ids = picked();
    if (!ids.length) return toast('Tick at least one lead.', true);
    if (!confirm(`Email ${ids.length} lead${ids.length === 1 ? '' : 's'} to ${cu.name} now?`)) return;
    e.target.disabled = true;
    try { const r = await api('lead-send', { method: 'POST', body: { email: cu.email, ids } }); toast(`Sent ${r.count} lead${r.count === 1 ? '' : 's'} to ${cu.name}.`); leadMatches(cu.email); }
    catch (err) { toast(err.message, true); e.target.disabled = false; }
  });
}

let leadTrade = '';
async function leads(pick) {
  const d = await api('leads');
  const mk = (id) => d.marks[id];
  const fits = (trades) => d.customers.filter((c) => c.industry && trades.includes(c.industry));
  const custOpts = d.customers.map((c) => `<option value="${esc(c.name)}">`).join('');
  const markBox = (id) => { const m = mk(id); return m ? `<p class="small"><span class="chip chip-good">Sent to ${esc(m.sentTo || '—')}</span> ${esc(fmt(m.at))}${m.note ? ' · ' + esc(m.note) : ''} <button class="btn btn-secondary btn-sm" data-unmark="${esc(id)}">Undo</button></p>`
    : `<form class="row small" data-mark-lead="${esc(id)}"><input name="sentTo" list="lead-custs" placeholder="Sent to which customer?" maxlength="200" style="max-width:260px"><input name="note" placeholder="Note (optional)" maxlength="500" style="max-width:220px"><button class="btn btn-secondary btn-sm">Save</button></form>`; };
  const quoteTrades = (q) => QUOTE_TRADES[q.fields.trade] || [q.fields.trade];
  const qs = d.quotes;
  const items = d.public.items;
  main.innerHTML = `
  <div class="page-head"><h1>Leads</h1></div>
  <p class="hint">Private jobs you can pass to your customers. Quote requests come from your website's <a href="/get-quotes.html" target="_blank" rel="noopener">Get free quotes</a> page. Public-record leads come from Kansas City, MO permits and 311 reports, the Dangerous Buildings List, Overland Park permits, development plans, code cases and rental registrations, Raymore permits, and National Weather Service storm reports, and update every morning.</p>
  <datalist id="lead-custs">${custOpts}</datalist>
  <section class="panel"><h2>Find matches for a customer</h2>
    <p class="hint">Scores every private lead for one customer, like the government matches: trade, services, location, how new it is and job size. Tick the best ones and email them.</p>
    <form class="row" id="lm-form"><label class="sr" for="lm-cust">Customer</label><select id="lm-cust" style="max-width:320px"><option value="">Choose a customer…</option>${d.customers.slice().sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<option value="${esc(c.email)}" ${pick === c.email ? 'selected' : ''}>${esc(c.name)}${c.industry ? ` (${esc(INDUSTRY[c.industry] || c.industry)})` : ''}</option>`).join('')}</select><button class="btn btn-primary">Find matches</button></form>
    <div id="lm-out"></div>
  </section>
  <section class="panel" id="upload"><h2>Upload leads (CSV)</h2>
    <p class="hint">Add a spreadsheet of leads and send them to your subscribers' <a href="/portal" target="_blank" rel="noopener">/portal</a> right away. Tag each row:
      <span class="chip chip-info">Inbound Quote</span> a person asked for a quote and agreed to be contacted. It goes to up to 3 customers in that trade by email or text, $49+ plans first.
      <span class="chip chip-neutral">Local Prospect</span> a business or property that may need the work. It goes into the lead list of every paying customer it fits.
      Save the spreadsheet as CSV. <a href="/admin/lead-upload-template.csv" download>Download the template</a>.</p>
    <div class="row" style="flex-wrap:wrap;gap:10px;align-items:end">
      <label class="small">CSV file<br><input type="file" id="up-file" accept=".csv,.txt,text/csv"></label>
      <label class="small">Rows with no tag are<br><select id="up-tag"><option value="">an error</option><option value="Local Prospect">Local Prospects</option><option value="Inbound Quote">Inbound Quotes</option></select></label>
      <label class="small">List name (shown as the source)<br><input id="up-source" maxlength="80" placeholder="e.g. Olathe landlord list" style="max-width:260px"></label>
    </div>
    <label class="sr" for="up-csv">Or paste the rows</label><textarea id="up-csv" rows="4" style="width:100%;margin-top:8px" placeholder="Or paste rows here, column names on the first line (tag, name, company, phone, email, address, city, state, zip, trade, details, consent, consent_text, source)"></textarea>
    <div class="row" style="gap:8px;margin-top:8px"><button class="btn btn-secondary" id="up-check">Check the file</button><button class="btn btn-primary" id="up-send" disabled>Send to subscribers</button></div>
    <div id="up-out"></div>
    <details class="small" style="margin-top:8px"><summary>What each row needs</summary>
      <p><strong>Inbound Quote:</strong> name, a 10-digit phone, the job (details), city or ZIP, and consent = yes. Only put yes if the person agreed to be contacted by contractors; put their exact words in consent_text if you have them. Repeats of the same phone and trade within 7 days are skipped.</p>
      <p><strong>Local Prospect:</strong> a trade (roofing, concrete, plumbing, landscaping, cleaning…), a business or person's name, a phone or email, and a city, ZIP or address. They stay in the lead pool for 30 days. Uploading the same business and trade again updates it and doesn't send it twice.</p>
      <p>Up to 500 rows a file, and up to 25 Inbound Quotes (they are emailed and texted right away). Connected tools can send the same fields to the webhook: see Contact enrichment → Lead partners.</p></details>
  </section>
  <section class="panel"><h2>Quote requests (${qs.length})</h2>
  ${qs.length ? `<ul class="list">${qs.map((q) => { const f = q.fields; const who = fits(quoteTrades(q)); return `<li class="${mk(q.id) ? 'done' : ''}">
    <h3>${esc(TRADE[f.trade] || f.trade)}: ${esc(f.address)}</h3>
    <p class="meta">${esc(fmt(q.created, true))} · ${esc(f.name)} · <a href="tel:${esc(f.phone)}">${esc(f.phone)}</a>${f.email ? ` · <a href="mailto:${esc(f.email)}">${esc(f.email)}</a>` : ''}${q.source && q.source !== 'Website' ? ` · <span class="chip chip-info">${esc(q.source)}</span>` : ''}${q.status === 'unverified' ? ' · <span class="chip chip-warn">Phone not confirmed yet</span>' : ''}</p>
    ${f.budget || f.start_date || f.contact_method || q.photoLinks?.length ? `<p class="small">${[f.budget && `Budget: ${esc({ u1k: 'Under $1,000', '1to5k': '$1,000–$5,000', '5to15k': '$5,000–$15,000', '15to50k': '$15,000–$50,000', o50k: 'Over $50,000', unsure: 'Not sure' }[f.budget] || f.budget)}`, f.start_date && `Start: ${esc(f.start_date)}`, f.contact_method && `Prefers: ${esc(f.contact_method)}`].filter(Boolean).join(' · ')}${(q.photoLinks || []).map((u, i) => ` · <a href="${esc(u)}" target="_blank" rel="noopener">Photo ${i + 1}</a>`).join('')}</p>` : ''}
    ${q.consent ? `<p class="small muted">Consent: “${esc(q.consent.text)}” ${esc(fmt(q.consent.at, true))}${q.consent.ip ? ` · IP ${esc(q.consent.ip)}` : ''}</p>` : ''}
    <p>${esc(f.details)}</p>
    <p class="small muted">For ${esc({ home: 'their home', business: 'their business', property: 'a property they manage' }[f.who] || f.who || '—')} · ${esc({ soon: 'as soon as possible', month: 'within a month', later: 'next few months', pricing: 'just getting prices' }[f.timeline] || f.timeline || '')}</p>
    <p class="small">${who.length ? `Customers who fit: ${who.map((c) => `<a href="#customer:${encodeURIComponent(c.email)}">${esc(c.name)}</a>`).join(', ')}` : '<span class="muted">No customer in this trade yet. Good reason to sign one up.</span>'}</p>
    <form class="row small" data-quote-send="${esc(q.id)}" style="margin:6px 0"><label class="sr" for="qs-${esc(q.id)}">Send to which customer</label><select id="qs-${esc(q.id)}" name="email" style="max-width:280px"><option value="">Send their name, phone and email to…</option>${[...who, ...d.customers.filter((c) => !who.includes(c))].map((c) => `<option value="${esc(c.email)}">${esc(c.name)}${who.includes(c) ? ' (fits)' : ''}</option>`).join('')}</select><button class="btn btn-primary btn-sm">Email to customer</button></form>
    ${markBox(q.id)}</li>`; }).join('')}</ul>` : '<p class="muted">No quote requests yet. Share your Get free quotes page on Facebook, Nextdoor and your Google Business Profile.</p>'}
  </section>
  <section class="panel"><div class="row between"><h2>Public-record leads (${items.length})</h2><button class="btn btn-secondary" id="refresh-leads">Update now</button></div>
    <p class="small">Updated ${esc(ago(d.public.fetchedAt))}. ${Object.values(d.public.sources).map((s) => `${s.ok ? '<span class="chip chip-good">Working</span>' : '<span class="chip chip-bad">Problem</span>'} ${esc(s.name)}: ${esc(s.count)}${s.ok ? '' : ` <span class="err">(${esc(s.error)})</span>`}`).join(' &nbsp; ')}</p>
    <p class="hint"><strong>These are early leads, not posted jobs.</strong> <span class="chip chip-good">Likely need</span> the owner was ordered to fix something or a problem was reported, and may not have hired anyone yet. <span class="chip chip-neutral">Possible need</span> something new is happening there that usually leads to hiring, but timing is unknown or a builder may already be lined up. They are public records with an address but no name or phone. Best uses: your customer stops by or mails a postcard to the address, or for permits, looks up the owner or builder on the permit. Don't mention that a neighbor reported it.</p>
    <div class="filters-bar"><label class="sr" for="lt">Trade</label><select id="lt"><option value="">All trades</option>${Object.entries(INDUSTRY).filter(([k]) => items.some((i) => i.trades.includes(k))).map(([k, v]) => `<option value="${k}" ${leadTrade === k ? 'selected' : ''}>${esc(v)} (${items.filter((i) => i.trades.includes(k)).length})</option>`).join('')}</select>
    <label class="sr" for="ls">How sure</label><select id="ls"><option value="">Likely and possible</option><option value="likely" ${leadStrengthFilter === 'likely' ? 'selected' : ''}>Likely need only (${items.filter((i) => strengthOf(i) === 'likely').length})</option><option value="possible" ${leadStrengthFilter === 'possible' ? 'selected' : ''}>Possible need only (${items.filter((i) => strengthOf(i) === 'possible').length})</option></select>
    <label class="sr" for="lq2">Search</label><input id="lq2" type="search" placeholder="Search address or type"><span class="muted small" id="lcount2"></span></div>
    <div class="table-wrap"><table><thead><tr><th>Lead</th><th>Date</th><th>Address</th><th>Fits</th></tr></thead><tbody id="leadrows"></tbody></table></div>
  </section>`;
  main.querySelectorAll('[data-quote-send]').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = f.email.value, label = f.email.selectedOptions[0]?.textContent.replace(/ \(fits\)$/, '');
    if (!email) return toast('Choose a customer first.', true);
    if (!confirm(`Email this person's name, phone, email and job details to ${label}?`)) return;
    const btn = f.querySelector('button'); btn.disabled = true;
    try { await api('quote-send', { method: 'POST', body: { id: f.dataset.quoteSend, email } }); toast(`Sent to ${label}.`); leads(); }
    catch (err) { toast(err.message, true); btn.disabled = false; }
  }));
  uploadPanel();
  $('#lm-form').addEventListener('submit', (e) => { e.preventDefault(); if (!$('#lm-cust').value) return toast('Choose a customer first.', true); leadMatches($('#lm-cust').value); });
  if (pick) leadMatches(pick);
  let shown = 200; // rows on screen; "Show all" lifts it
  const draw = () => {
    const q = $('#lq2').value.toLowerCase();
    const list = items.filter((i) => (!leadTrade || i.trades.includes(leadTrade)) && (!leadStrengthFilter || strengthOf(i) === leadStrengthFilter) && (!q || `${i.title} ${i.address} ${i.detail}`.toLowerCase().includes(q)));
    $('#lcount2').innerHTML = `Showing ${Math.min(list.length, shown)} of ${list.length}${list.length > shown ? ` · <button class="btn btn-secondary btn-sm" type="button" id="l-more">Show 200 more</button> <button class="btn btn-secondary btn-sm" type="button" id="l-all">Show all ${list.length}</button>` : ''}`;
    $('#l-more')?.addEventListener('click', () => { shown += 200; draw(); });
    $('#l-all')?.addEventListener('click', () => { shown = Infinity; draw(); });
    $('#leadrows').innerHTML = list.slice(0, shown).map((i) => { const who = fits(i.trades); return `<tr class="${mk(i.id) ? 'done' : ''}"><td>${i.uploaded ? '<span class="chip chip-neutral">Local Prospect</span> ' : strengthChip(i)} <strong>${esc(i.title)}</strong><br><span class="muted small">${esc(i.detail)} · ${esc(i.ref)}</span><br><span class="small">${esc(i.tip)}</span>${who.length ? `<br><span class="small">Customers who fit: ${who.map((c) => esc(c.name)).join(', ')}</span>` : ''}${markBox(i.id)}</td><td>${esc(fmt(i.date))}</td><td><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(i.address)}" target="_blank" rel="noopener">${esc(i.address)}</a></td><td class="small">${esc(i.trades.map((t) => INDUSTRY[t] || t).join(', '))}</td></tr>`; }).join('') || '<tr><td colspan="4">No leads loaded. Press Update now.</td></tr>';
    wire();
  };
  const wire = () => {
    main.querySelectorAll('[data-mark-lead]').forEach((f) => { if (f.dataset.w) return; f.dataset.w = 1; f.addEventListener('submit', async (e) => {
      e.preventDefault(); const fd = new FormData(f);
      if (!fd.get('sentTo') && !fd.get('note')) return toast('Type who you sent it to.', true);
      try { await api('lead-mark', { method: 'POST', body: { id: f.dataset.markLead, sentTo: fd.get('sentTo'), note: fd.get('note') } }); toast('Saved.'); leads(); } catch (err) { toast(err.message, true); }
    }); });
    main.querySelectorAll('[data-unmark]').forEach((b) => { if (b.dataset.w) return; b.dataset.w = 1; b.addEventListener('click', async () => {
      try { await api('lead-mark', { method: 'POST', body: { id: b.dataset.unmark } }); leads(); } catch (err) { toast(err.message, true); }
    }); });
  };
  $('#lt').addEventListener('change', (e) => { leadTrade = e.target.value; draw(); });
  $('#ls').addEventListener('change', (e) => { leadStrengthFilter = e.target.value; draw(); });
  $('#lq2').addEventListener('input', draw);
  draw();
  $('#refresh-leads').addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Updating…';
    try { const r = await api('refresh-leads', { method: 'POST', body: {} }); toast(`Updated: ${r.count} leads.`); leads(); }
    catch (err) { toast(err.message, true); e.target.disabled = false; e.target.textContent = 'Update now'; }
  });
}


/* ---------- CONTACT ENRICHMENT ---------- */
let enrichPoll;
async function enrichment() {
  clearTimeout(enrichPoll);
  const [d, sv] = await Promise.all([api('enrichment'), api('settings').catch(() => ({ settings: [] }))]);
  const t = d.totals;
  const job = d.job;
  const money = (n) => `$${Number(n || 0).toFixed(2)}`;
  const stat = (n, label, cls = '') => `<div class="stat ${cls}"><b>${esc(n)}</b><span>${esc(label)}</span></div>`;
  const BTN = [['missing', 'FIND MISSING CONTACTS'], ['research', 'RESEARCH ALL EXISTING LEADS'], ['verify', 'VERIFY EXISTING CONTACTS'], ['retry', 'RETRY FAILED SEARCHES']];
  const MORE = [['missing-phones', 'Find missing phone numbers'], ['missing-emails', 'Find missing emails'], ['addresses', 'Check addresses for businesses'], ['owners', 'Look up property owners'], ['all', 'Enrich all existing leads'], ['search', 'Search for new private leads']];
  const A = d.analytics || null;
  const at = A?.totals || {};
  const osc = A?.outscraper || null;
  const bar = (n, total) => `<span style="display:inline-block;height:8px;width:${Math.max(2, Math.round(120 * (total ? n / total : 0)))}px;background:#2563eb;border-radius:4px;vertical-align:middle"></span>`;
  const maxM = Math.max(1, ...(A?.byMethod || []).map((x) => x.n));
  const maxP = Math.max(1, ...(A?.phoneFrom || []).map((x) => x.n));
  main.innerHTML = `
  <div class="page-head"><h1>Contact enrichment</h1></div>
  <p class="hint">Finds a way to reach every private lead. <strong>Leads that name a company:</strong> project documents, the company's website, the Google business listing, then any licensed contact API you switch on. <strong>Street address only:</strong> a business Google lists at that exact address; otherwise customers click <em>Get owner's phone</em> (one paid property-owner lookup per click). Runs by itself every morning at about 6 a.m. Anything not found waits below for you to research.</p>
  <section class="panel"><div class="stats">
    ${stat(t.leads, 'Leads discovered')}${stat(t.withPhone, 'With phone')}${stat(t.withEmail, 'With email')}${stat(t.withBoth, 'With both')}
    ${stat(t.publishable, 'Leads with contact info', 'good')}${stat(t.missing, 'Missing contact (worth researching)', t.missing ? 'warn' : '')}${stat(t.success + '%', 'Contact success')}
    ${stat(t.failed, 'Failed API requests this month', t.failed ? 'bad' : '')}${stat(money(t.cost) + ' / ' + money(t.budget), 'API cost this month / limit')}${stat(t.awaiting, 'Awaiting research')}
    ${stat(`${t.contractsReady} of ${t.contracts}`, 'Open contracts with buyer name, phone and email')}${stat(`${t.companiesFound} of ${t.companies}`, 'Companies with a contact')}
  </div></section>
  ${A ? `<section class="panel"><h2>Contact coverage</h2>
    <div class="stats">
      ${stat(at.leads, 'Total leads')}${stat(at.withPhone, 'Leads with a phone', 'good')}${stat(at.withEmail, 'Leads with an email')}${stat(at.withBoth, 'Leads with both')}${stat(at.missing, 'Missing contact', at.missing ? 'warn' : '')}
      ${stat(at.uniqueBusinessPhones, 'Unique business phones')}${stat(at.uniqueEmails, 'Unique emails')}${stat(at.duplicateContacts, 'Duplicate contacts (one number, 2+ names)', at.duplicateContacts ? 'warn' : '')}
      ${stat(at.coverage + '%', 'Coverage (phone or email)')}${stat(at.inScopeCoverage + '%', `Coverage of ${at.inScope} business leads`)}${stat(at.businessIdentified, 'Leads with a business identified')}${stat(at.decisionMakers, 'Decision-makers reachable')}
      ${stat(money(at.spend), 'API spend this month')}${stat(at.costPerVerified ? money(at.costPerVerified) : '—', 'Cost per verified contact')}${stat(A.reviewQueue.length, 'Possible matches to review', A.reviewQueue.length ? 'warn' : '')}
    </div>
    <div class="row" style="gap:24px;flex-wrap:wrap;margin-top:10px">
      <div class="small"><strong>Who to contact, found by</strong>${(A.byMethod || []).map((x) => `<div>${bar(x.n, maxM)} ${esc(x.n)} · ${esc(x.label)}</div>`).join('') || '<div class="muted">Nothing yet</div>'}</div>
      <div class="small"><strong>Phone numbers came from</strong>${(A.phoneFrom || []).map((x) => `<div>${bar(x.n, maxP)} ${esc(x.n)} · ${esc(x.label)}</div>`).join('') || '<div class="muted">Nothing yet</div>'}</div>
      <div class="small"><strong>Research</strong><div>${esc(A.research.status.found || 0)} found · ${esc(A.research.status.review || 0)} to review · ${esc(A.research.status.none || 0)} nothing named · ${esc(A.research.status.error || 0)} errors · ${esc(A.research.status.notYet || 0)} not researched yet</div>
        <div>Confidence: ${esc(A.confidence.high || 0)} high · ${esc(A.confidence.medium || 0)} medium · ${esc(A.confidence.low || 0)} low</div>
        <details><summary>Leads not researched, and why (${esc((A.research.skipped || []).reduce((n, x) => n + x.n, 0))})</summary>${(A.research.skipped || []).map((x) => `<div>${esc(x.n)} · ${esc(x.why)}</div>`).join('')}</details></div>
    </div></section>` : ''}
  <section class="panel"><h2>Run now</h2>
    <div class="row" style="flex-wrap:wrap;gap:8px">${BTN.map(([k, l]) => `<button class="btn ${k === 'missing' ? 'btn-primary' : 'btn-secondary'}" data-run="${k}">${l}</button>`).join('')}<a class="btn btn-secondary" href="#review">REVIEW POSSIBLE MATCHES${A?.reviewQueue?.length ? ` (${A.reviewQueue.length})` : ''}</a><button class="btn btn-secondary" data-test-all>TEST API CONNECTIONS</button></div>
    <details style="margin-top:8px"><summary class="small">More runs</summary><div class="row" style="flex-wrap:wrap;gap:6px;margin-top:6px">${MORE.map(([k, l]) => `<button class="btn btn-secondary btn-sm" data-run="${k}">${l}</button>`).join('')} <a class="btn btn-secondary btn-sm" href="/api/admin/backup" download>Download a backup of all data</a></div></details>
    <div id="job" style="margin-top:12px">${job ? `<p class="small">${job.running ? '<span class="chip chip-info">Running</span>' : job.error ? '<span class="chip chip-bad">Stopped</span>' : '<span class="chip chip-good">Finished</span>'} <strong>${esc(job.label)}</strong>: ${esc(job.done)} of ${esc(job.total)} companies checked, ${esc(job.found)} with a contact.${job.research ? ` Research: ${esc(job.research.done)} of ${esc(job.research.due)} leads, ${esc(job.research.found)} with a business to contact${job.research.review ? `, ${esc(job.research.review)} to review` : ''}.` : ''} Started ${esc(fmt(job.startedAt, true))}${job.finishedAt ? `, finished ${esc(fmt(job.finishedAt, true))}` : ''}.${job.error ? ` <span class="err">${esc(job.error)}</span>` : ''}</p>${job.log?.length ? `<details><summary class="small">What it found</summary><ul class="small">${job.log.slice(-60).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}` : '<p class="small muted">Nothing has run yet.</p>'}</div>
  </section>
  ${sv.settings.length ? `<section class="panel"><h2>Settings</h2><p class="hint">Changes here work right away, with no Netlify deploy (saves credits). Leave a box empty to use the value set in Netlify.</p>
    <form id="settings" class="stack" style="display:grid;gap:8px;max-width:640px">${sv.settings.map((s) => s.type === 'bool'
      ? `<label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="${esc(s.key)}" ${s.value ? 'checked' : ''}> ${esc(s.label)}</label>`
      : `<label class="row" style="gap:8px;align-items:center;justify-content:space-between"><span>${esc(s.label)}</span><input name="${esc(s.key)}" inputmode="decimal" value="${esc(s.saved)}" placeholder="${esc(s.value)}" style="max-width:110px"></label>`).join('')}
      <div><button class="btn btn-primary btn-sm" type="submit">Save settings</button></div></form></section>` : ''}
  <section class="panel"><h2>Homeowner opt-out</h2><p class="hint">If a homeowner asks not to be contacted, enter their street address or phone number. Their name and numbers are removed from every lead and never looked up again.</p>
    <form id="optout" class="row" style="gap:8px;flex-wrap:wrap"><input name="address" placeholder="1013 Camelback Trl, Raymore, MO" style="flex:2;min-width:220px"><input name="phone" placeholder="(816) 555-0123" style="flex:1;min-width:150px"><button class="btn btn-secondary" type="submit">Remove</button></form></section>
  <section class="panel"><h2>Contact sources</h2>
    <div class="table-wrap"><table><thead><tr><th>Source</th><th>Status</th><th>Searches this month</th><th>Cost</th><th>Credits left</th><th></th></tr></thead><tbody>
    ${d.providers.map((p) => `<tr><td><strong>${esc(p.name)}</strong><br><span class="small muted">${esc(p.terms)}</span>${!p.configured && p.needs ? `<br><span class="small">Needs <code>${esc(p.needs)}</code> in Netlify.${p.signup ? ` <a href="${esc(p.signup)}" target="_blank" rel="noopener">Sign up</a>` : ''}</span>` : ''}</td>
      <td>${p.configured ? (p.enabled ? '<span class="chip chip-good">Connected, on</span>' : '<span class="chip chip-neutral">Connected, off</span>') : '<span class="chip chip-warn">Not connected</span>'}${p.stats.lastError ? `<br><span class="small err">Last error ${esc(fmt(p.stats.lastErrorAt, true))}: ${esc(p.stats.lastError)}</span>` : ''}<div class="small" data-test-out="${esc(p.id)}"></div></td>
      <td class="small">${esc(p.stats.ok)} found · ${esc(p.stats.miss)} not found · ${esc(p.stats.fail)} failed</td>
      <td class="small">${p.cost ? `${money(p.cost)} per lookup${p.free ? ` after ${esc(p.free)} free a month` : ''}` : 'Free'}<br>${money(p.spent)} this month</td>
      <td class="small">${p.left == null ? '—' : esc(p.left)}${p.id === 'google' ? ' free lookups' : ''}</td>
      <td style="white-space:nowrap"><button class="btn btn-secondary btn-sm" data-test="${esc(p.id)}">Test</button> <button class="btn btn-secondary btn-sm" data-toggle="${esc(p.id)}" data-on="${p.enabled ? '0' : '1'}">${p.enabled ? 'Turn off' : 'Turn on'}</button></td></tr>`).join('')}
    </tbody></table></div>
    <p class="hint">Add another licensed contact provider without changing code: in Netlify set <code>CONTACT_API_1_NAME</code>, <code>CONTACT_API_1_URL</code> (use {name}, {city} and {domain} in it), <code>CONTACT_API_1_KEY</code>, <code>CONTACT_API_1_COST</code> and, once their license allows showing contacts to your customers, <code>CONTACT_API_1_TERMS_OK=yes</code>. Monthly spending limit: <code>ENRICH_MONTHLY_BUDGET</code> (now ${money(t.budget)}).</p>
  </section>
  ${osc ? `<section class="panel"><h2>Outscraper Emails &amp; Contacts</h2>
    <p class="hint">Finds emails and phones on a company's own website domain, only when the free methods left one missing. ${osc.keySet ? '' : '<strong>Not connected:</strong> add <code>OUTSCRAPER_API_KEY</code> in Netlify → Site configuration → Environment variables (mark it secret), then deploy once. '}Before switching it on, confirm with Outscraper that you may show its results to paying customers, then tick <em>Outscraper license confirmed</em> in Settings above.</p>
    <div class="stats">${stat(osc.domains || 0, 'Domains looked up this month')}${stat(osc.found || 0, 'Domains with contacts')}${stat(osc.cached || 0, 'Repeat lookups saved (cache)')}${stat(`${money(osc.spent)} / ${money(osc.limit)}`, 'Spent / monthly limit')}${stat(`${Math.max(0, osc.free - (osc.found || 0))}`, 'Free domains left this month')}</div>
    <p class="small">${osc.gate?.ok ? '<span class="chip chip-good">On</span> Lookups run when needed.' : `<span class="chip chip-warn">Paused</span> ${esc(osc.gate?.why || '')}`}${osc.lastError ? ` · <span class="err">Last error: ${esc(osc.lastError)}</span>` : ''}</p></section>` : ''}
  <section class="panel" id="review"><h2>Review possible matches (${A?.reviewQueue?.length || 0})</h2>
    <p class="hint">Businesses that <em>might</em> be the one to contact (for example, several businesses are licensed at the same address). They are hidden from customers until you approve them. Reject anything that is not right.</p>
    ${A?.reviewQueue?.length ? `<ul class="list">${A.reviewQueue.map((k) => `<li data-review="${esc(k.leadId)}" data-i="${esc(k.i)}"><h3>${esc(k.company)}</h3><p class="meta">${esc(k.relationship)} · for <strong>${esc(k.lead?.title || k.leadId)}</strong>${k.lead?.address ? `, ${esc(k.lead.address)}` : ''}${k.lead?.url ? ` · <a href="${esc(k.lead.url)}" target="_blank" rel="noopener">Open the lead record</a>` : ''}${k.sourceUrl ? ` · <a href="${esc(k.sourceUrl)}" target="_blank" rel="noopener">${esc(k.sourceLabel || 'Source')}</a>` : ''}</p>
      <div class="row" style="gap:6px"><button class="btn btn-primary btn-sm" data-decide="approved">Approve</button><button class="btn btn-secondary btn-sm" data-decide="rejected">Reject</button></div></li>`).join('')}</ul>` : '<p class="muted">Nothing to review.</p>'}
  </section>
  <section class="panel"><h2>People asking for bids</h2><p class="hint">Confirmed hiring opportunities come from: government bids (SAM.gov and local), homeowners on your <a href="/get-quotes.html" target="_blank" rel="noopener">Get free quotes</a> page, approved lead partners (below), and <strong>private invitations to bid</strong> from builders. For those, ask builders to add your email to their bid lists, then label the emails <strong>Private bids</strong> in Gmail. They are read every 2 hours and shown only to paying customers.</p></section>
  <section class="panel"><h2>Research queue (${d.queue.length})</h2>
    <p class="hint">Leads that name a business or a development but have no phone or email yet, and open contracts missing the buyer's name, phone or email. Open the record, find the builder's or buyer's business contact, and add it. A contact you add for a company is used on all its projects. Never add a homeowner's personal number.</p>
    ${d.queue.length ? `<ul class="list">${d.queue.map((q) => `<li data-q="${esc(q.kind)}:${esc(q.id)}">
      <h3>${q.kind === 'contract' ? '🏛️ ' : ''}${esc(q.title)}</h3>
      <p class="meta">${esc(q.kind === 'contract' ? q.agency : q.address)} · ${esc(q.kind === 'contract' ? 'due ' + fmt(q.date) : fmt(q.date))}${q.source ? ` · ${esc(q.source)}` : ''}${q.url ? ` · <a href="${esc(q.url)}" target="_blank" rel="noopener">Open the record</a>` : ''}${q.company ? ` · <a href="https://www.google.com/search?q=${encodeURIComponent('"' + q.company + '" ' + (q.address || 'Kansas City') + ' phone')}" target="_blank" rel="noopener">Search Google</a>` : ''}</p>
      ${q.company ? `<p class="small">Business: <strong>${esc(q.company)}</strong>${q.tried?.length ? ` · already tried: ${esc(q.tried.join(', '))}` : ' · not searched yet'}</p>` : ''}
      ${q.planner ? `<p class="small">City planner: ${esc(q.planner.name)} ${esc(q.planner.phone || '')} ${esc(q.planner.email || '')} (ask who the developer is)</p>` : ''}
      ${q.contact ? `<p class="small">Has now: ${esc([q.contact.name, q.contact.phone, q.contact.email].filter(Boolean).join(', ') || 'nothing')}</p>` : ''}
      <form class="row small" data-add-contact style="flex-wrap:wrap;gap:6px">
        ${q.kind === 'lead' && !q.company ? '<input name="company" placeholder="Company name" maxlength="120" style="max-width:200px">' : ''}
        <input name="name" placeholder="${q.kind === 'contract' ? 'Buyer name' : 'Person (optional)'}" maxlength="120" style="max-width:170px">
        ${q.kind === 'lead' ? '<input name="title" placeholder="Job title (optional)" maxlength="80" style="max-width:150px">' : ''}
        <input name="phone" placeholder="Business phone" maxlength="30" style="max-width:150px">
        <input name="email" placeholder="Business email" maxlength="120" style="max-width:200px">
        ${q.kind === 'lead' ? '<input name="website" placeholder="Website (optional)" maxlength="200" style="max-width:180px">' : ''}
        <input type="hidden" name="key" value="${esc(q.key || '')}"><input type="hidden" name="companyName" value="${esc(q.company || '')}">
        <button class="btn btn-primary btn-sm">Save contact</button> <button class="btn btn-secondary btn-sm" type="button" data-skip>Skip</button>
      </form></li>`).join('')}</ul>` : '<p class="muted">Nothing waiting. 🎉</p>'}
  </section>
  ${d.companies.length ? `<section class="panel"><h2>Companies checked (${d.companies.length})</h2><div class="table-wrap"><table><thead><tr><th>Company</th><th>Phone</th><th>Email</th><th>How we know</th><th>Last tried</th></tr></thead><tbody>
    ${d.companies.map((c) => `<tr><td><strong>${esc(c.name)}</strong><br><span class="small muted">${esc(c.area || '')}${c.website ? ` · <a href="${esc(c.website)}" target="_blank" rel="noopener">website</a>` : ''}</span></td><td>${c.phone ? `<a href="tel:${esc(c.phone.replace(/\D/g, ''))}">${esc(c.phone)}</a>` : '<span class="muted">—</span>'}</td><td class="small">${esc(c.email || '—')}${c.person ? `<br>${esc(c.person)}${c.title ? `, ${esc(c.title)}` : ''}` : ''}</td><td class="small">${esc(c.verified || (c.status === 'missing' ? 'Not found yet' : ''))}${c.siteBlocked ? '<br>Website blocks automated reading' : ''}</td><td class="small">${esc(ago(c.lastTry || c.adminAt))}</td></tr>`).join('')}
  </tbody></table></div></section>` : ''}`;

  main.querySelectorAll('[data-run]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await fetch(`/.netlify/functions/enrich-background?task=${encodeURIComponent(b.dataset.run)}`, { method: 'POST', headers: { 'x-rkc': '1' }, credentials: 'same-origin' });
    if (r.status === 409) toast('A run is already going. Wait for it to finish.', true);
    else if (r.status === 401) toast('Signed out. Sign in again.', true);
    else if (r.status >= 400) toast(`Could not start (${r.status}).`, true);
    else toast('Started. This page updates as it works.');
    setTimeout(enrichment, 2500);
  }));
  main.querySelectorAll('[data-decide]').forEach((b) => b.addEventListener('click', async () => {
    const li = b.closest('[data-review]');
    try { await api('research/review', { method: 'POST', body: { leadId: li.dataset.review, i: Number(li.dataset.i), decision: b.dataset.decide } }); li.remove(); toast(b.dataset.decide === 'approved' ? 'Approved: customers now see this business.' : 'Rejected: hidden for good.'); } catch (err) { toast(err.message, true); }
  }));
  const test = async (id, real) => { const out = main.querySelector(`[data-test-out="${id}"]`); out.textContent = 'Testing…'; try { const r = await api('enrichment/test', { method: 'POST', body: { id, real: !!real } }); out.innerHTML = `<span class="${r.ok ? '' : 'err'}">${r.ok ? '✔ ' : '✖ '}${esc(r.message)}</span>`; } catch (err) { out.innerHTML = `<span class="err">${esc(err.message)}</span>`; } };
  main.querySelectorAll('[data-test]').forEach((b) => b.addEventListener('click', () => { const id = b.dataset.test; if (id === 'skiptrace' && !confirm('This runs one real property owner lookup, which your provider charges for. Go ahead?')) return; test(id, true); }));
  main.querySelector('#optout')?.addEventListener('submit', async (e) => { e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target)); try { const r = await api('enrichment/owner-remove', { method: 'POST', body: fd }); toast(`Removed (${r.removed} record${r.removed === 1 ? '' : 's'}).`); e.target.reset(); } catch (err) { toast(err.message, true); } });
  main.querySelector('#settings')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = {}; sv.settings.forEach((s) => { const el = e.target.elements[s.key]; b[s.key] = s.type === 'bool' ? el.checked : el.value.trim(); });
    try { await api('settings', { method: 'POST', body: b }); toast('Settings saved.'); enrichment(); } catch (err) { toast(err.message, true); }
  });
  main.querySelector('[data-test-all]').addEventListener('click', () => d.providers.forEach((p) => test(p.id)));
  main.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => { try { await api('enrichment/enable', { method: 'POST', body: { id: b.dataset.toggle, on: b.dataset.on === '1' } }); enrichment(); } catch (err) { toast(err.message, true); } }));
  main.querySelectorAll('[data-add-contact]').forEach((f) => {
    const [kind, ...rest] = f.closest('[data-q]').dataset.q.split(':'); const id = rest.join(':');
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); const fd = new FormData(f);
      const b = { kind, id, name: fd.get('name'), title: fd.get('title'), phone: fd.get('phone'), email: fd.get('email'), website: fd.get('website'), company: fd.get('company') || fd.get('companyName') };
      if (kind === 'lead' && fd.get('key')) b.key = fd.get('key');
      try { await api('enrichment/contact', { method: 'POST', body: b }); toast('Saved. Customers will see it on their next visit or email.'); enrichment(); } catch (err) { toast(err.message, true); }
    });
    f.querySelector('[data-skip]').addEventListener('click', async () => { try { await api('enrichment/skip', { method: 'POST', body: { kind, id } }); f.closest('li').remove(); } catch (err) { toast(err.message, true); } });
  });
  if (job?.running) enrichPoll = setTimeout(() => { if (location.hash === '#enrichment') enrichment(); }, 5000);
  partnersPanel();
}
// Admin > Leads > Upload leads: check the file first (nothing is saved), then send.
function uploadPanel() {
  let checked = '';
  const read = async () => { const f = $('#up-file').files[0]; return f ? f.text() : $('#up-csv').value; };
  const STATUS = { ready: ['chip-good', 'Ready'], sent: ['chip-good', 'Sent'], added: ['chip-good', 'Added'], duplicate: ['chip-neutral', 'Already have it'], error: ['chip-bad', 'Fix this row'], waiting: ['chip-warn', 'Sending…'] };
  const show = (r) => {
    const c = r.counts, n = (k) => c[k].ok;
    const head = r.dry
      ? `<p><strong>${n('quote')} Inbound Quote${n('quote') === 1 ? '' : 's'}</strong> and <strong>${n('prospect')} Local Prospect${n('prospect') === 1 ? '' : 's'}</strong> ready to send.`
      : `<p class="flash">Sent ${n('quote')} Inbound Quote${n('quote') === 1 ? '' : 's'} and added ${n('prospect')} Local Prospect${n('prospect') === 1 ? '' : 's'}${r.assigned ? ` (${r.assigned.added} lead${r.assigned.added === 1 ? '' : 's'} added to ${r.assigned.customers} customer${r.assigned.customers === 1 ? '' : 's'}' /portal)` : ''}.`;
    const skipped = c.quote.duplicate + c.prospect.duplicate, bad = c.quote.error + c.prospect.error + c.untagged, waiting = c.quote.waiting;
    $('#up-out').innerHTML = `${head}${skipped ? ` ${skipped} already in the system.` : ''}${bad ? ` <span class="err">${bad} row${bad === 1 ? '' : 's'} to fix.</span>` : ''}${waiting ? ` Still sending ${waiting}…` : ''}</p>
      <div class="table-wrap"><table><thead><tr><th>Row</th><th>Tag</th><th>Name</th><th>Trade</th><th>Where</th><th>Result</th><th>${r.dry ? 'Would go to' : 'Went to'}</th></tr></thead><tbody>${r.results.map((x) => { const [cls, txt] = STATUS[x.status] || ['chip-neutral', x.status]; return `<tr><td>${esc(x.row)}</td><td>${esc(x.tag || '—')}</td><td>${esc(x.name || '—')}</td><td>${esc(x.trade || '—')}</td><td>${esc(x.place || '—')}</td><td><span class="chip ${cls}">${txt}</span>${x.error ? `<br><span class="small err">${esc(x.error)}</span>` : ''}</td><td class="small">${x.sentTo.length ? esc(x.sentTo.join(', ')) : x.status === 'error' || x.status === 'duplicate' ? '' : '<span class="muted">No paying customer fits yet</span>'}</td></tr>`; }).join('')}</tbody></table></div>`;
  };
  const post = (csv, dry, quotesOnly = false) => api('leads-upload', { method: 'POST', body: { csv, tag: $('#up-tag').value, source: $('#up-source').value, dry, quotesOnly } });
  const run = async (dry) => {
    const csv = await read();
    if (!csv.trim()) return toast('Choose a CSV file or paste rows first.', true);
    const r = await post(csv, dry);
    show(r);
    // Each request has about 10 seconds; quote requests that didn't fit are sent in more rounds.
    // Rows already sent come back as duplicates then, so only the waiting ones are updated.
    for (let round = 0; !dry && r.more && round < 20; round++) {
      const next = await post(csv, false, true);
      const byRow = new Map(next.results.map((x) => [x.row, x]));
      r.results = r.results.map((x) => (x.status === 'waiting' && byRow.has(x.row) ? byRow.get(x.row) : x));
      r.more = r.results.some((x) => x.status === 'waiting');
      r.counts = tally(r.results);
      show(r);
    }
    return { csv, r };
  };
  const tally = (rows) => {
    const c = { quote: { ok: 0, duplicate: 0, error: 0, waiting: 0 }, prospect: { ok: 0, duplicate: 0, error: 0, waiting: 0 }, untagged: 0 };
    for (const x of rows) { const k = x.tag === 'Inbound Quote' ? 'quote' : x.tag === 'Local Prospect' ? 'prospect' : ''; if (!k) c.untagged++; else c[k][['error', 'duplicate', 'waiting'].includes(x.status) ? x.status : 'ok']++; }
    return c;
  };
  const reset = () => { checked = ''; $('#up-send').disabled = true; };
  ['#up-file', '#up-csv', '#up-tag', '#up-source'].forEach((s) => $(s).addEventListener('input', reset));
  $('#up-file').addEventListener('change', reset);
  $('#up-check').addEventListener('click', async (e) => {
    e.preventDefault(); const btn = e.currentTarget; btn.disabled = true;
    try { const out = await run(true); if (out) { const c = out.r.counts; checked = c.quote.ok + c.prospect.ok ? out.csv : ''; $('#up-send').disabled = !checked; } }
    catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  });
  $('#up-send').addEventListener('click', async (e) => {
    e.preventDefault(); const btn = e.currentTarget;
    if (!checked || checked !== await read()) { reset(); return toast('Check the file again first.', true); }
    if (!confirm('Send these leads now? Inbound Quotes are emailed or texted to customers right away.')) return;
    btn.disabled = true;
    try { await run(false); toast('Leads sent.'); checked = ''; }
    catch (err) { toast(err.message, true); btn.disabled = false; }
  });
}

async function partnersPanel() {
  const d = await api('partners');
  const box = document.createElement('section'); box.className = 'panel'; box.id = 'partners';
  box.innerHTML = `<h2>Lead partners (inbound API)</h2>
    <p class="hint">Approved lead companies can send homeowner quote requests straight in. Each partner gets its own key. Every lead must include the person's consent (the exact words they agreed to and when), a lead id from the partner, and a 10-digit phone. Repeats are refused. Leads go to up to 3 matching customers, like your own form.</p>
    <details class="small"><summary>How partners send leads</summary><pre style="white-space:pre-wrap;font-size:12px">POST ${esc(d.endpoint)}
Authorization: Bearer THEIR_KEY
Content-Type: application/json

{ "lead_id": "abc123", "name": "Pat Example", "phone": "816-000-0000", "email": "pat@example.com",
  "city": "Olathe", "zip": "66061", "category": "fence", "description": "Replace 60 ft of wood fence",
  "budget": "1to5k", "start_date": "2027-03-01", "contact_method": "call",
  "consent": { "given": true, "text": "the exact words the person agreed to", "at": "2027-01-05T15:04:00Z", "ip": "...", "url": "page where they agreed" } }

Answers: 201 {id, sent_to} · 200 {duplicate: true} · 401 wrong key · 422 {error}</pre></details>
    <details class="small"><summary>Webhook for Inbound Quotes and Local Prospects (Zapier, Make, your own forms)</summary><pre style="white-space:pre-wrap;font-size:12px">POST ${esc(d.ingest)}
Authorization: Bearer THEIR_KEY
Content-Type: application/json

{ "source": "Spring flyer", "leads": [
  { "tag": "Inbound Quote", "name": "Pat Example", "phone": "816-000-0000", "city": "Olathe", "zip": "66061",
    "trade": "roofing", "details": "Hail damage on the back of the roof", "lead_id": "abc123",
    "consent": { "given": true, "text": "the exact words the person agreed to", "at": "2027-01-05T15:04:00Z" } },
  { "tag": "Local Prospect", "company": "Lee Property Management", "name": "Jordan Lee", "phone": "913-000-0000",
    "city": "Olathe", "state": "KS", "trade": "landscaping", "details": "Manages 12 rentals" } ] }

Up to 100 leads a call. Inbound Quotes go to up to 3 matching customers right away;
Local Prospects go into every matching customer's /portal lead list.
Answers: 200 {accepted, duplicates, errors, results} · 401 wrong key · 422 nothing usable</pre></details>
    <form class="row" id="pt-new" style="margin:10px 0"><input name="name" placeholder="Partner name" maxlength="100" style="max-width:260px" required><button class="btn btn-secondary">Create key</button></form>
    <div id="pt-key"></div>
    ${d.rows.length ? `<table><thead><tr><th>Partner</th><th>Key ends</th><th>Leads sent in</th><th>Status</th><th></th></tr></thead><tbody>${d.rows.map((p) => `<tr><td>${esc(p.name)}<br><span class="small muted">since ${esc(fmt(p.created))}</span></td><td><code>…${esc(p.keyHint)}</code></td><td>${esc(p.count || 0)}${p.lastAt ? ` · last ${esc(ago(p.lastAt))}` : ''}</td><td>${p.active ? '<span class="chip chip-good">On</span>' : '<span class="chip chip-neutral">Off</span>'}</td><td><button class="btn btn-secondary btn-sm" data-pt="${esc(p.id)}" data-on="${p.active ? '0' : '1'}">${p.active ? 'Turn off' : 'Turn on'}</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No partners yet.</p>'}`;
  main.appendChild(box);
  box.querySelector('#pt-new').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const r = await api('partners', { method: 'POST', body: { name: e.target.name.value } }); box.querySelector('#pt-key').innerHTML = `<div class="flash">Key for ${esc(e.target.name.value)} (copy it now, it is shown only once): <code style="user-select:all">${esc(r.key)}</code></div>`; e.target.reset(); }
    catch (err) { toast(err.message, true); }
  });
  box.querySelectorAll('[data-pt]').forEach((b) => b.addEventListener('click', async () => { try { await api('partners', { method: 'POST', body: { id: b.dataset.pt, active: b.dataset.on === '1' } }); box.remove(); partnersPanel(); } catch (err) { toast(err.message, true); } }));
}

/* ---------- weekly jobs email and lead alerts ---------- */
async function emails() {
  const [w, a] = await Promise.all([api('weekly'), api('lead-alerts')]);
  const rows = a.preview.rows;
  main.innerHTML = `
  <div class="page-head"><h1>Emails</h1></div>
  ${w.gmail ? '' : '<div class="flash flash-warn">Email sending is not set up yet. Add GMAIL_APP_PASSWORD in Netlify (see SETUP.md) before sending.</div>'}
  ${w.address ? '' : '<div class="flash flash-warn">Add your business mailing address as MAILING_ADDRESS in Netlify. The law (CAN-SPAM) asks for a postal address in emails like these. A P.O. box or a virtual mailbox is fine.</div>'}
  <section class="panel"><h2>Free weekly "KC jobs this week" email</h2>
    <p><strong>${w.subs.length}</strong> ${w.subs.length === 1 ? 'person' : 'people'} on the list. This week (starting ${esc(fmt(w.week + 'T12:00:00'))}): <strong>${w.sentThisWeek}</strong> sent.${w.log ? ` Last send ${esc(fmt(w.log.at, true))}.` : ''}</p>
    <p class="hint">Send it every Monday morning. Each person gets the jobs closing in the next two weeks, plus new ones in their trade if they picked one. It sends 20 at a time; press Send again until it says everyone has it. People can sign up on your <a href="/jobs.html" target="_blank" rel="noopener">Open jobs</a> page.</p>
    <div class="row"><button class="btn btn-primary" id="wk-send" ${w.subs.length && w.sentThisWeek < w.subs.length ? '' : 'disabled'}>Send this week's email${w.subs.length - w.sentThisWeek > 0 ? ` (${w.subs.length - w.sentThisWeek} left)` : ''}</button><button class="btn btn-secondary" id="wk-test">Send a test to myself</button></div>
    <details><summary>Preview: ${esc(w.preview.subject)}</summary><iframe title="Weekly email preview" id="wk-prev" style="width:100%;height:640px;border:1px solid #e2e8f0;border-radius:8px;margin-top:8px"></iframe></details>
    <details><summary>Who is on the list</summary>${w.subs.length ? `<div class="table-wrap"><table><thead><tr><th>Email</th><th>Trade</th><th>Joined</th><th></th></tr></thead><tbody>${w.subs.map((x) => `<tr><td>${esc(x.email)}</td><td>${esc(INDUSTRY[x.trade] || x.trade || 'All')}</td><td>${esc(fmt(x.created))}</td><td><button class="btn btn-secondary btn-sm" data-wk-remove="${esc(x.email)}">Remove</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nobody yet. Post your Open jobs page in Facebook groups; the signup box is at the top.</p>'}</details>
  </section>
  <section class="panel"><h2>Private lead alerts for customers</h2>
    <p class="hint">Paying customers get new private leads in their trade by email automatically every morning (Leads only and Starter: once a week; Professional and Enterprise: daily). Each lead goes to a customer only once. Customers with no trade set on their profile get nothing, so check their Main industry.</p>
    <p class="small">${a.log ? `Last automatic run ${esc(fmt(a.log.at, true))}: ${a.log.ok ? `${a.log.sent} sent` : `<span class="err">${esc(a.log.error)}</span>`}.` : 'Has not run yet.'}</p>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Customer</th><th>Plan</th><th>New leads waiting</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td><a href="#customer:${encodeURIComponent(r.email)}">${esc(r.business || r.email)}</a></td><td>${esc(PLAN[r.plan] || r.plan)}</td><td>${r.count}</td><td>${r.count ? `<button class="btn btn-secondary btn-sm" data-alert="${esc(r.email)}">Send now</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No paying customers yet. Once someone is on a plan, their leads show up here.</p>'}
  </section>`;
  $('#wk-prev').srcdoc = w.preview.html;
  $('#wk-test').addEventListener('click', async (e) => { e.target.disabled = true; try { await api('weekly-send', { method: 'POST', body: { test: true } }); toast('Test sent to your Gmail.'); } catch (err) { toast(err.message, true); } e.target.disabled = false; });
  $('#wk-send').addEventListener('click', async (e) => {
    if (!confirm(`Send this week's jobs email to ${w.subs.length - w.sentThisWeek} people?`)) return;
    e.target.disabled = true; e.target.textContent = 'Sending…';
    try { const r = await api('weekly-send', { method: 'POST', body: {} }); toast(`Sent ${r.sent}.${r.remaining ? ` ${r.remaining} left: press Send again.` : ' Everyone has it.'}${r.errors.length ? ` ${r.errors.length} failed.` : ''}`, r.errors.length > 0); emails(); }
    catch (err) { toast(err.message, true); emails(); }
  });
  main.querySelectorAll('[data-wk-remove]').forEach((b) => b.addEventListener('click', async () => { if (!confirm(`Remove ${b.dataset.wkRemove} from the weekly list?`)) return; try { await api('weekly-remove', { method: 'POST', body: { email: b.dataset.wkRemove } }); emails(); } catch (err) { toast(err.message, true); } }));
  main.querySelectorAll('[data-alert]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true; try { const r = await api('lead-alerts', { method: 'POST', body: { email: b.dataset.alert } }); const x = r.rows[0]; toast(x?.error || (x?.sent ? `Sent ${x.count} leads.` : 'Nothing new to send.'), !!x?.error); emails(); } catch (err) { toast(err.message, true); b.disabled = false; }
  }));
}

/* ---------- visitors ---------- */
async function visitors() {
  const d = await api('stats?days=30');
  const max = Math.max(1, ...d.days.map((x) => x.visits));
  const tot = (k) => d.days.reduce((n, x) => n + x[k], 0);
  const week = d.days.slice(-7).reduce((n, x) => n + x.visits, 0);
  const visits = tot('visits');
  const NAMES = { direct: 'Typed in or bookmark', google: 'Google', facebook: 'Facebook', instagram: 'Instagram', bing: 'Bing', referral: 'Customer referral link' };
  main.innerHTML = `
  <div class="page-head"><h1>Visitors</h1><p class="muted">Last 30 days. Private counts only: no cookies and nothing personal is saved.</p></div>
  <div class="stats">
    <div class="stat"><span>Visits</span><strong>${visits}</strong><small>${week} in the last 7 days</small></div>
    <div class="stat"><span>Pages viewed</span><strong>${tot('views')}</strong><small>${visits ? (tot('views') / visits).toFixed(1) : 0} per visit</small></div>
    <div class="stat"><span>Free searches</span><strong>${d.freeSearches}</strong><small>${visits ? ((d.freeSearches / visits) * 100).toFixed(1) : 0}% of visits</small></div>
    <div class="stat"><span>From referral links</span><strong>${d.refs}</strong><small>Visits from a customer's link</small></div>
  </div>
  <section class="panel"><h2>Visits per day</h2>
    <div class="bars" role="img" aria-label="Visits per day for the last 30 days">${d.days.map((x) => `<div class="bar" title="${esc(x.day)}: ${x.visits} visits, ${x.views} pages"><span style="height:${Math.round((x.visits / max) * 100)}%"></span></div>`).join('')}</div>
    <div class="row between small muted"><span>${esc(fmt(d.days[0].day + 'T18:00:00Z'))}</span><span>Today</span></div>
  </section>
  <div class="two-col">
    <section class="panel"><h2>Top pages</h2>${d.pages.length ? `<table class="table"><tbody>${d.pages.map(([p, n]) => `<tr><td><a href="${esc(p)}" target="_blank" rel="noopener">${esc(p === '/' ? 'Home page' : p)}</a></td><td class="num">${n}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No visits counted yet. Counting starts with this update.</p>'}</section>
    <aside class="panel"><h2>Where visitors came from</h2>${d.sources.length ? `<table class="table"><tbody>${d.sources.map(([s, n]) => `<tr><td>${esc(NAMES[s] || s)}</td><td class="num">${n}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nothing yet.</p>'}
    <p class="hint">Tip: add <code>?utm_source=flyer</code> (or facebook, church, etc.) to links you share, and they show up here by name.</p></aside>
  </div>`;
}

/* ---------- prospects: KC contractors to invite ---------- */
const PSTATUS = { '': 'Not contacted', contacted: 'Contacted', replied: 'Replied', 'not-a-fit': 'Not a fit', customer: 'Signed up' };
async function prospects(arg) {
  const meta = await api('prospects');
  const trade = arg && meta.trades.includes(arg) ? arg : '';
  main.innerHTML = `
  <div class="page-head"><div><h1>Prospects</h1><p class="muted">Contractors and service companies with a Kansas City, MO business license (city public record). Pick a trade, look up their website, and invite them.</p></div></div>
  <div class="row" style="flex-wrap:wrap;gap:10px;margin:0 0 14px">
    <label class="small">Trade <select id="p-trade"><option value="">Choose a trade</option>${meta.trades.map((t) => `<option value="${esc(t)}" ${t === trade ? 'selected' : ''}>${esc(INDUSTRY[t] || t)}</option>`).join('')}</select></label>
    <label class="small">Show <select id="p-show"><option value="todo">Not contacted yet</option><option value="all">Everyone</option>${Object.entries(PSTATUS).filter(([k]) => k).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
    <label class="small">Area <select id="p-area"><option value="kc">Kansas City area</option><option value="northland">Northland (north of the river)</option><option value="missouri">Missouri side, south of the river</option><option value="kansas">Kansas side</option><option value="all">Anywhere</option></select></label>
    <input id="p-q" type="search" placeholder="Search name or city" style="min-width:200px">
  </div>
  <p class="small muted">${meta.marked ? `So far: ${Object.entries(meta.byStatus).map(([k, n]) => `${n} ${esc((PSTATUS[k] || k).toLowerCase())}`).join(' · ')}` : 'Mark each business as you contact them, so you never reach out twice.'}</p>
  <div id="p-list">${trade ? '<p class="muted">Loading the city list…</p>' : '<div class="empty"><p>Choose a trade to see businesses.</p></div>'}</div>`;
  $('#p-trade').addEventListener('change', (e) => { location.hash = 'prospects:' + e.target.value; });
  if (!trade) return;
  const [d, pv] = await Promise.all([api('prospects?trade=' + encodeURIComponent(trade)), fetch('/api/preview?trade=' + encodeURIComponent(trade)).then((r) => r.ok ? r.json() : null).catch(() => null)]);
  const site = location.origin;
  const intro = (p) => `Hi,\n\nI'm Adam with Revantage KC. I help Kansas City ${(INDUSTRY[trade] || 'trade').toLowerCase()} companies find work: government bids that fit them and early private job leads from city records${pv?.leadCount ? ` (this month we found ${pv.leadCount} for ${(pv.trade || '').toLowerCase()} in the KC area)` : ''}.\n\nI'd be glad to run a free search for ${p.name}. It takes 2 minutes and there's no payment info:\n${site}/free-search.html?utm_source=prospects\n\nThanks,\nAdam\nRevantage KC`;
  const draw = () => {
    const show = $('#p-show').value, area = $('#p-area').value, q = $('#p-q').value.trim().toLowerCase();
    const rows = d.rows.filter((p) => (area === 'all' || (area === 'kc' ? p.kcArea : p.area === area)) && (show === 'all' || (show === 'todo' ? !p.mark && !p.customer : p.mark?.status === show)) && (!q || `${p.name} ${p.legal} ${p.city}`.toLowerCase().includes(q)));
    $('#p-list').innerHTML = `<p class="small muted">${rows.length} of ${d.rows.length} businesses · city list from ${esc(fmt(d.at))} <button class="btn btn-secondary btn-sm" id="p-fresh">Refresh</button></p>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Business</th><th>Where</th><th>Status</th><th></th></tr></thead><tbody>${rows.slice(0, 300).map((p) => `<tr>
      <td><strong>${esc(p.name)}</strong>${p.legal ? `<br><span class="small muted">${esc(p.legal)}</span>` : ''}<br><span class="small muted">${esc(p.type)}</span>${p.customer ? ' <span class="chip chip-good">Already a customer</span>' : ''}</td>
      <td class="small">${esc(p.address)}<br>${esc(p.city)}, ${esc(p.state)} ${esc(p.zip)}</td>
      <td><select data-pid="${esc(p.id)}" aria-label="Status for ${esc(p.name)}">${Object.entries(PSTATUS).map(([k, v]) => `<option value="${k}" ${(p.mark?.status || '') === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>${p.mark ? `<br><span class="small muted">${esc(fmt(p.mark.at))}</span>` : ''}</td>
      <td class="small"><a href="https://www.google.com/search?q=${encodeURIComponent(`"${p.name}" ${p.city} ${p.state}`)}" target="_blank" rel="noopener">Find website and phone</a><br><button class="btn btn-secondary btn-sm" data-pintro="${esc(p.id)}" style="margin-top:4px">Copy intro email</button></td></tr>`).join('')}</tbody></table></div>${rows.length > 300 ? '<p class="hint">Showing the first 300. Search or filter to see the rest.</p>' : ''}` : '<div class="empty"><p>Nobody matches. Try "Everyone".</p></div>'}`;
    $('#p-fresh').addEventListener('click', async (e) => { e.target.disabled = true; try { Object.assign(d, await api('prospects?fresh=1&trade=' + encodeURIComponent(trade))); draw(); toast('City list refreshed.'); } catch (err) { toast(err.message, true); e.target.disabled = false; } });
  };
  $('#p-list').addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-pid]'); if (!sel) return;
    const p = d.rows.find((x) => x.id === sel.dataset.pid);
    try { const r = await api('prospect', { method: 'POST', body: { id: p.id, name: p.name, trade, status: sel.value } }); p.mark = sel.value ? r.mark : null; toast(`${p.name}: ${PSTATUS[sel.value]}`); if ($('#p-show').value !== 'all') draw(); } catch (err) { toast(err.message, true); }
  });
  $('#p-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pintro]'); if (!b) return;
    const p = d.rows.find((x) => x.id === b.dataset.pintro);
    try { await navigator.clipboard.writeText(intro(p)); toast('Intro email copied. Paste it into Gmail or their website contact form.'); } catch { toast('Copy was blocked by the browser.', true); }
  });
  for (const id of ['#p-show', '#p-area']) $(id).addEventListener('change', draw);
  $('#p-q').addEventListener('input', draw);
  draw();
}

/* ---------- winners: who won the bids we sent ---------- */
/* ---------- Live Demo: the customer dashboard with sample leads, for sales calls ----------
   Shown in a frame from /portal?demo=live. Its data comes from /api/admin/demo (admin sign-in
   needed), and nothing in it is saved, emailed or texted. */
async function demo() {
  main.innerHTML = `<div class="row between"><h1 style="margin:0">Live Demo</h1><a class="btn btn-primary" id="demo-full" href="/portal?demo=live" target="_blank" rel="noopener">Open full screen ↗</a></div>
  <p class="hint" style="margin:8px 0 12px">The customer dashboard with sample Kansas City leads, for showing prospects. Type their business name, trade and city in the dark bar and press <strong>Customize for prospect</strong>. Click any lead to move it from New to Contacted, Quoted and Won, and watch the numbers change. Press <strong>⚡ Simulate incoming lead</strong> (or the N key) to show a new quote request arriving. Only signed-in admins can open it, and nothing in it is saved, emailed or texted.</p>
  <iframe class="demo-frame" id="demo-frame" src="/portal?demo=live" title="Live demo of the customer dashboard"></iframe>`;
  // Full screen opens the same prospect the frame is showing.
  $('#demo-full').addEventListener('click', (e) => { try { e.currentTarget.href = $('#demo-frame').contentWindow.location.href; } catch {} });
}

async function winners() {
  const d = await api('awards');
  main.innerHTML = `
  <div class="page-head"><div><h1>Winners</h1><p class="muted">When a bid you sent closes, record who won. Winners of government jobs often hire smaller local companies for part of the work, so each one is a chance to get your customers subcontracting jobs.</p></div></div>
  <div class="two-col">
  <section><h2>Closed bids: who won?</h2>
    <p class="sub">Most agencies post results on the same page as the bid (look for "bid tabulation", "results" or "award"). Board or council meeting agendas also list awards.</p>
    ${d.toCheck.length ? `<ul class="list">${d.toCheck.map((o) => `<li data-opp="${esc(o.id)}"><h3>${esc(o.title)}</h3>
      <p class="meta">${esc(o.agency)} · closed ${esc(fmt(o.deadline))} · sent to ${esc(o.customers.map((c) => c.business).join(', '))}</p>
      <div class="row" style="flex-wrap:wrap;gap:8px;margin-top:8px">${o.url ? `<a class="btn btn-secondary btn-sm" href="${esc(o.url)}" target="_blank" rel="noopener">Open the bid page</a>` : ''}<a class="btn btn-secondary btn-sm" href="https://www.google.com/search?q=${encodeURIComponent(`"${o.title}" ${o.agency} awarded`)}" target="_blank" rel="noopener">Search for the result</a>${o.source === 'SAM.gov' && d.sam ? '<button class="btn btn-secondary btn-sm" data-sam>Check SAM.gov</button>' : ''}</div>
      <form class="row" data-award style="flex-wrap:wrap;gap:8px;margin-top:8px"><input name="winner" placeholder="Company that won" required style="flex:2;min-width:180px"><input name="contact" placeholder="Their email or phone (optional)" style="flex:2;min-width:160px"><input name="amount" placeholder="Amount (optional)" style="flex:1;min-width:110px"><button class="btn btn-primary btn-sm">Save</button><button class="btn btn-secondary btn-sm" type="button" data-skip>No winner / skip</button></form></li>`).join('')}</ul>` : '<div class="empty"><p>Nothing to look up. Closed bids you sent customers show up here.</p></div>'}
  </section>
  <aside><h2>Recent winners</h2>
    ${d.recent.length ? `<ul class="list">${d.recent.map((a) => `<li><h3>${esc(a.winner)}</h3><p class="meta">Won ${esc(a.opp.title)}${a.amount ? ` (${esc(a.amount)})` : ''} · ${esc(a.opp.agency)}${a.contact ? ` · ${esc(a.contact)}` : ''}</p>
      ${a.intros.length ? `<p class="small" style="margin:6px 0 4px">Customers who fit this job (check with them first):</p>${a.intros.map((x, i) => `<button class="btn btn-secondary btn-sm" data-intro="${esc(a.oppId)}|${i}" style="margin:0 6px 6px 0">Copy intro: ${esc(x.business)}</button>`).join('')}` : '<p class="small muted">No paying customer fits this job yet.</p>'}
      <a class="small" style="display:block;margin-top:4px" href="https://www.google.com/search?q=${encodeURIComponent(`"${a.winner}" Kansas City contact`)}" target="_blank" rel="noopener">Find their contact info</a></li>`).join('')}</ul>
      <p class="hint">Paying customers also see winners that fit their trade in their reports and dashboard, with an offer to introduce them.</p>` : '<div class="empty"><p>No winners recorded yet.</p></div>'}
  </aside></div>`;
  const oppOf = (el) => el.closest('[data-opp]').dataset.opp;
  main.querySelectorAll('[data-award]').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = Object.fromEntries(new FormData(f));
    try { await api('award', { method: 'POST', body: { oppId: oppOf(f), ...fd } }); toast(`Saved: ${fd.winner} won.`); winners(); } catch (err) { toast(err.message, true); }
  }));
  main.querySelectorAll('[data-skip]').forEach((b) => b.addEventListener('click', async () => {
    try { await api('award', { method: 'POST', body: { oppId: oppOf(b), skip: true } }); toast('Skipped.'); winners(); } catch (err) { toast(err.message, true); }
  }));
  main.querySelectorAll('[data-sam]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = 'Checking…';
    try { const r = await api('award-lookup', { method: 'POST', body: { oppId: oppOf(b) } }); if (r.found) { toast(`Found: ${r.found.winner}`); winners(); } else { toast(r.message); b.textContent = 'Not posted yet'; } } catch (err) { toast(err.message, true); b.disabled = false; b.textContent = 'Check SAM.gov'; }
  }));
  main.querySelectorAll('[data-intro]').forEach((b) => b.addEventListener('click', async () => {
    const [oid, i] = b.dataset.intro.split('|'); const a = d.recent.find((x) => x.oppId === oid); const x = a.intros[Number(i)];
    try { await navigator.clipboard.writeText(`${a.contact && a.contact.includes('@') ? `To: ${a.contact}\n` : ''}Subject: ${x.subject}\n\n${x.text}`); toast('Intro email copied. Paste it into Gmail.'); } catch { toast('Copy was blocked by the browser.', true); }
  }));
}

/* ---------- client funnels: landing pages that send leads to a client's CRM ---------- */
async function clients() {
  const { rows } = await api('clients');
  main.innerHTML = `<div class="page-head"><div><h1>Clients</h1><p class="sub">A landing page for each client business. Every quote request and call tap goes to their CRM and shows up here and on their own numbers page.</p></div>
    <button class="btn btn-primary" id="cl-new">Add a client</button></div>
    <div id="cl-form"></div>
    ${rows.length ? `<div style="overflow-x:auto"><table class="table"><thead><tr><th>Client</th><th>Visits</th><th>Quote requests</th><th>Call taps</th><th>Reached CRM</th><th>Page</th></tr></thead><tbody>${rows.map((c) => `<tr>
      <td><a href="#client:${esc(c.slug)}"><strong>${esc(c.name)}</strong></a><br><span class="small muted">${esc(c.niche)} · ${esc(c.city)}${c.active ? '' : ' · <strong>Paused</strong>'}</span></td>
      <td>${c.stats.views}</td><td>${c.stats.leads}</td><td>${c.stats.calls}</td>
      <td>${c.webhook ? `${c.stats.crmOk}${c.stats.crmFail ? ` <span class="chip chip-bad">${c.stats.crmFail} failed</span>` : ''}` : '<span class="chip chip-neutral">No CRM</span>'}${c.email ? '' : ' <span class="chip chip-warn">No email</span>'}</td>
      <td><a href="${esc(c.page)}" target="_blank" rel="noopener">Open</a></td></tr>`).join('')}</tbody></table></div><p class="hint">Numbers are for the last 30 days.</p>`
      : '<div class="empty"><p>No clients yet. Press <strong>Add a client</strong> to make their landing page.</p></div>'}`;
  $('#cl-new').addEventListener('click', () => clientForm(null));
}

function clientForm(c) {
  const box = $('#cl-form');
  const v = c || { state: 'MO', services: [], badges: [], areas: [], active: true };
  box.innerHTML = `<section class="panel" style="margin:0 0 18px"><h2>${c ? 'Edit client' : 'New client'}</h2><form id="clf" class="form">
    <div class="grid-2"><div class="field"><label for="cf-name">Business name</label><input id="cf-name" name="name" required value="${esc(v.name || '')}"></div>
      <div class="field"><label for="cf-niche">Niche</label><input id="cf-niche" name="niche" required placeholder="Roofing" value="${esc(v.niche || '')}"></div></div>
    <div class="grid-3"><div class="field"><label for="cf-city">Target city</label><input id="cf-city" name="city" required value="${esc(v.city || '')}"></div>
      <div class="field"><label for="cf-state">State</label><select id="cf-state" name="state"><option ${v.state === 'MO' ? 'selected' : ''}>MO</option><option ${v.state === 'KS' ? 'selected' : ''}>KS</option></select></div>
      <div class="field"><label for="cf-phone">Their phone <span class="opt">for the call button</span></label><input id="cf-phone" name="phone" type="tel" value="${esc(v.phone || '')}"></div></div>
    <div class="field"><label for="cf-email">Client's email <span class="opt">each new lead is emailed here</span></label><input id="cf-email" name="email" type="email" placeholder="owner@theirbusiness.com" value="${esc(v.email || '')}"></div>
    <div class="field"><label for="cf-webhook">Their CRM webhook URL <span class="opt">optional</span></label><input id="cf-webhook" name="webhook" type="url" placeholder="https://..." value="${esc(v.webhook || '')}"><p class="hint">Only if they use a CRM: from their CRM, usually under Settings → Webhooks or Integrations. Leave it empty otherwise. Leads are still saved here and emailed to them.</p></div>
    <div class="grid-2"><div class="field"><label for="cf-track">Tracking number <span class="opt">optional, for missed-call texts</span></label><input id="cf-track" name="trackingNumber" type="tel" placeholder="(816) 555-0123" value="${esc(v.trackingNumber || '')}"><p class="hint">The Twilio number on their ads and Google profile. Leave empty to turn off missed-call texts.</p></div>
      <div class="field"><label for="cf-fwd">Ring this phone <span class="opt">optional</span></label><input id="cf-fwd" name="forwardTo" type="tel" placeholder="Their business phone" value="${esc(v.forwardTo || '')}"><p class="hint">Calls to the tracking number ring here. Empty: their business phone.</p></div></div>
    <div class="field"><label for="cf-headline">Headline <span class="opt">optional</span></label><input id="cf-headline" name="headline" maxlength="120" placeholder="${esc(v.city ? `${v.city}'s trusted ${String(v.niche || '').toLowerCase()} company` : "Lee's Summit's trusted roofing company")}" value="${esc(v.headline || '')}"></div>
    <div class="field"><label for="cf-intro">Short intro <span class="opt">optional</span></label><textarea id="cf-intro" name="intro" rows="2" maxlength="400">${esc(v.intro || '')}</textarea></div>
    <div class="grid-3"><div class="field"><label for="cf-services">Services <span class="opt">one per line</span></label><textarea id="cf-services" name="services" rows="5" placeholder="Roof replacement&#10;Storm damage repair&#10;Gutters">${esc(v.services.join('\n'))}</textarea></div>
      <div class="field"><label for="cf-badges">Trust badges <span class="opt">only what they confirmed</span></label><textarea id="cf-badges" name="badges" rows="5" placeholder="Licensed and insured&#10;Family owned since 2009&#10;Free estimates">${esc(v.badges.join('\n'))}</textarea></div>
      <div class="field"><label for="cf-areas">Areas served <span class="opt">optional</span></label><textarea id="cf-areas" name="areas" rows="5">${esc(v.areas.join('\n'))}</textarea></div></div>
    <label class="check"><input type="checkbox" name="active" ${v.active ? 'checked' : ''}><span>Page is live</span></label>
    <label class="check"><input type="checkbox" name="hidden" ${v.hidden ? 'checked' : ''}><span>Hidden test client: keep this page out of Google</span></label>
    <div class="row"><button class="btn btn-primary" type="submit">${c ? 'Save' : 'Create the page'}</button><button class="btn btn-secondary" type="button" id="cf-cancel">Cancel</button></div></form></section>`;
  $('#cf-name').focus();
  $('#cf-cancel').addEventListener('click', () => { box.innerHTML = ''; });
  $('#clf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const b = { ...fd, smsConsent: !!fd.smsConsent, active: !!fd.active, hidden: !!fd.hidden, ...(c ? { slug: c.slug } : { isNew: true }) };
    try { const r = await api('client', { method: 'POST', body: b }); toast(c ? 'Saved.' : `Page created at /c/${r.client.slug}/`); location.hash = `client:${r.client.slug}`; if (c) clientView(c.slug); }
    catch (err) { toast(err.message, true); }
  });
}

/* The lead page block: numbers, links, test and resend, recent leads.
   Shown on a customer's page (and for older lead pages without a customer). */
function leadPageBody(d) {
  const c = d.client, s = d.stats;
  const curl = `curl -sS -X POST ${d.site}/api/client-lead -H "content-type: application/json" -d '{"client_id":"${c.slug}","name":"Test Lead","phone":"816-555-0100","email":"test@example.com","tcpa_consent":true,"message":"Test from curl","source":"curl-test"}'`;
  d.curl = curl;
  return `
  <div class="grid-3" style="gap:12px;margin:0 0 18px">${[['Page visits', s.views], ['Quote requests', s.leads], ['Call taps', s.calls], ['Visitors who reached out', s.rate == null ? '–' : s.rate + '%'], ['Reached their CRM', `${s.crmOk}${s.crmFail ? ` (${s.crmFail} failed)` : ''}`], ['Time to reach CRM', s.avgMs == null ? '–' : (s.avgMs / 1000).toFixed(1) + ' sec']].map(([k, v]) => `<div class="panel"><p class="small muted" style="margin:0">${esc(k)}</p><p style="font-size:1.6rem;font-weight:800;margin:2px 0 0">${esc(v)}</p></div>`).join('')}</div>
  <section class="panel"><h2>Links</h2><dl class="kv">
    <dt>Their page</dt><dd><a href="${esc(d.page)}" target="_blank" rel="noopener">${esc(d.page)}</a> <button class="btn btn-secondary btn-sm" data-copy="page">Copy</button></dd>
    <dt>Their numbers page</dt><dd><code class="small">${esc(d.dashboard)}</code> <button class="btn btn-secondary btn-sm" data-copy="dash">Copy</button><br><span class="small muted">Private: send it only to the client.</span></dd>
    <dt>Missed-call texts</dt><dd>${c.trackingNumber ? `${d.twilio ? '<span class="chip chip-good">On</span>' : '<span class="chip chip-warn">Twilio keys missing</span>'} Calls to <strong>${esc(c.trackingNumber)}</strong> ring ${esc(c.forwardTo || c.phone || 'nobody (every call is texted back)')} for ${d.ringSeconds || 20} seconds. If nobody answers, the caller gets: "Hey, sorry we missed your call! How can we help with your project?"<br><span class="small muted">In Twilio, open this number. Set "A call comes in" to <code>${esc(d.site)}/api/twilio/voice</code> and "A message comes in" to <code>${esc(d.site)}/api/twilio/sms</code> (both HTTP POST).</span>` : '<span class="small muted">Off. Add a tracking number in Edit to turn it on.</span>'}${s.missed ? `<br><span class="small">${s.missed} missed call${s.missed === 1 ? '' : 's'} texted back in the last 30 days.</span>` : ''}</dd>
    <dt>Test command</dt><dd><code class="small" style="word-break:break-all">${esc(curl)}</code> <button class="btn btn-secondary btn-sm" data-copy="curl">Copy</button><br><span class="small muted">Sends a real test lead to their CRM and counts it here.</span></dd></dl>
    <div class="row" style="margin-top:10px">${c.webhook ? '<button class="btn btn-secondary" id="cl-test">Send a test lead to their CRM</button>' : ''}${c.webhook && s.crmFail ? '<button class="btn btn-secondary" id="cl-resend">Resend leads the CRM missed</button>' : ''}</div></section>
  <section><h2>Recent leads</h2>${d.leads.length ? `<div style="overflow-x:auto"><table class="table"><thead><tr><th>When</th><th>What</th><th>Name</th><th>Phone</th><th>Email</th><th>Source</th><th>Emailed</th><th>CRM</th></tr></thead><tbody>${d.leads.map((l) => `<tr><td class="small">${esc(fmt(l.at, true))}</td><td>${l.event === 'call' ? 'Tapped call' : esc(l.fields.service || 'Quote request')}${l.test ? ' <span class="chip chip-neutral">test</span>' : ''}${l.status && l.status !== 'new' ? ` <span class="chip ${l.status === 'won' ? 'chip-good' : l.status === 'lost' ? 'chip-bad' : 'chip-neutral'}" title="Set by the customer">${esc({ called: 'Called', quoted: 'Quoted', won: 'Won', lost: 'Lost' }[l.status] || l.status)}${l.amount ? ' ' + esc(l.amount) : ''}</span>` : ''}</td><td>${esc(l.fields.name || '')}${l.consent?.given ? `<br><span class="small muted" title="${esc(l.consent.text)}">✔ Agreed to calls/texts ${esc(new Date(l.consent.at).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'short', timeStyle: 'medium' }))}${l.consent.ip ? ` · IP ${esc(l.consent.ip)}` : ''}</span>` : ''}</td><td style="white-space:nowrap">${l.fields.phone ? `<a href="tel:${esc(String(l.fields.phone).replace(/[^\d+]/g, ''))}"><strong>${esc(l.fields.phone)}</strong></a>` : ''}</td><td>${esc(l.fields.email || '')}</td><td class="small">${esc(l.source)}</td><td>${l.event === 'call' ? '' : l.clientEmail?.ok ? '<span class="chip chip-good">Yes</span>' : l.clientEmail ? `<span class="chip ${l.clientEmail.skipped ? 'chip-neutral' : 'chip-bad'}" title="${esc(l.clientEmail.error || '')}">No</span><br><span class="small muted">${esc(l.clientEmail.error || '')}</span>` : ''}</td><td>${!c.webhook && !l.crm?.ok ? '<span class="small muted">No CRM</span>' : l.crm?.ok ? `<span class="chip chip-good">Sent</span> <span class="small muted">${(l.crm.ms / 1000).toFixed(1)}s</span>` : `<span class="chip chip-bad" title="${esc(l.crm?.error || '')}">Not sent</span><br><span class="small muted">${esc(l.crm?.error || '')}</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><p>No leads yet.</p></div>'}</section>`;
}
function wireLeadPage(d, reload) {
  const c = d.client, s = d.stats, curl = d.curl;
  const copy = async (t, msg) => { try { await navigator.clipboard.writeText(t); toast(msg); } catch { toast('Copy was blocked by the browser.', true); } };
  document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copy({ page: d.page, dash: d.dashboard, curl }[b.dataset.copy], 'Copied.')));
  $('#cl-test')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Sending…';
    try { const r = await api('client-test', { method: 'POST', body: { slug: c.slug } }); toast(r.crm.ok ? `Their CRM got it (${(r.crm.ms / 1000).toFixed(1)} sec).` : `Their CRM did not take it: ${r.crm.error}`, !r.crm.ok); reload(); }
    catch (err) { toast(err.message, true); e.target.disabled = false; e.target.textContent = 'Send a test lead to their CRM'; }
  });
  $('#cl-resend')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { const r = await api('client-resend', { method: 'POST', body: { slug: c.slug } }); toast(`${r.ok} sent${r.failed ? `, ${r.failed} still failing` : ''}.`, !!r.failed); reload(); }
    catch (err) { toast(err.message, true); e.target.disabled = false; }
  });
}

async function clientView(slug) {
  const d = await api('client?slug=' + encodeURIComponent(slug));
  const c = d.client;
  // Lead pages belong to a customer now: open the customer instead.
  if (c.customerEmail) { location.hash = 'customer:' + encodeURIComponent(c.customerEmail); return; }
  main.innerHTML = `<p><a href="#customers">← Customers</a></p><div class="flash flash-warn">This lead page was made before Customers and Clients were merged, so it has no customer. To manage it with a customer, add the customer, tick <strong>Lead page</strong>, then delete this one.</div>
  <div class="page-head"><div><h1>${esc(c.name)}</h1><p class="row"><span class="chip">${esc(c.niche)}</span><span class="chip">${esc(c.city)}, ${esc(c.state)}</span>${c.active ? '<span class="chip chip-good">Live</span>' : '<span class="chip chip-neutral">Paused</span>'}${c.email ? `<span class="chip">Leads emailed to ${esc(c.email)}</span>` : '<span class="chip chip-warn">No client email: leads are not emailed to them</span>'}${c.webhook ? '<span class="chip">CRM connected</span>' : ''}${c.hidden ? '<span class="chip chip-neutral">Hidden test</span>' : ''}</p></div>
    <div class="row"><a class="btn btn-secondary btn-sm" href="${esc(d.page)}" target="_blank" rel="noopener">Open their page</a><button class="btn btn-secondary btn-sm" id="cl-edit">Edit</button><button class="btn btn-secondary btn-sm" id="cl-del">Delete client</button></div></div>
  <div id="cl-form"></div>
  ${leadPageBody(d)}`;
  $('#cl-edit').addEventListener('click', () => clientForm(c));
  $('#cl-del').addEventListener('click', async () => {
    if (!confirm(`Delete ${c.name}?\n\nTheir page at /c/${c.slug}/ stops working, and their leads and numbers are deleted for good.`)) return;
    try { await api('client?slug=' + encodeURIComponent(c.slug), { method: 'DELETE' }); toast(`${c.name} deleted.`); location.hash = 'customers'; }
    catch (err) { toast(err.message, true); }
  });
  wireLeadPage(d, () => clientView(c.slug));
}
}
