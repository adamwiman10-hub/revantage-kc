// Small progressive enhancements. Every page works without this file.
document.documentElement.classList.add('js');
for (const button of document.querySelectorAll('[data-menu]')) {
  const target = document.getElementById(button.dataset.menu);
  const set = (open) => { target.classList.toggle('open', open); button.setAttribute('aria-expanded', String(open)); button.textContent = open ? 'Close' : 'Menu'; };
  button.addEventListener('click', () => set(!target.classList.contains('open')));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && target.classList.contains('open')) { set(false); button.focus(); } });
}
document.addEventListener('submit', (e) => {
  const form = e.target;
  if (form.dataset.confirm && !window.confirm(form.dataset.confirm)) { e.preventDefault(); return; }
  if (form.method !== 'post' || (form.noValidate === false && !form.checkValidity())) return;
  if (form.dataset.sending) { e.preventDefault(); return; }
  form.dataset.sending = '1';
  if (form.dataset.busy) { const p = document.createElement('p'); p.className = 'hint'; p.setAttribute('role', 'status'); p.textContent = form.dataset.busy; form.append(p); }
  setTimeout(() => delete form.dataset.sending, 8000);
});
for (const b of document.querySelectorAll('[data-print]')) b.addEventListener('click', () => window.print());
window.addEventListener('pageshow', () => { for (const f of document.querySelectorAll('form[data-sending]')) delete f.dataset.sending; });
// Point the pricing buttons at the Stripe checkout links set in Netlify.
// Without them (or without JavaScript) the buttons fall back to the contact page.
const stripeButtons = document.querySelectorAll('[data-stripe]');
const phoneSlots = document.querySelectorAll('[data-phone]');
if (stripeButtons.length || phoneSlots.length) {
  fetch('/api/config').then((r) => r.ok ? r.json() : null).then((cfg) => {
    const ref = (() => { try { return sessionStorage.getItem('rkc_ref') || ''; } catch { return ''; } })();
    for (const a of stripeButtons) { const k = a.dataset.stripe; const link = cfg?.checkout?.[k] ? `/api/checkout?plan=${k}${ref ? `&ref=${ref}` : ''}` : cfg?.stripe?.[k]; if (link) a.href = link; }
    // Show the phone number wherever a slot exists, once it is set in Netlify.
    if (cfg?.phone) for (const el of phoneSlots) { const a = el.matches('a') ? el : el.querySelector('a'); if (a) { a.href = 'tel:' + cfg.phone.replace(/[^\d+]/g, ''); a.textContent = cfg.phone; } el.hidden = false; }
  }).catch(() => {});
}
// Fill in the contact form subject from a link like contact.html?subject=...
const subj = new URLSearchParams(location.search).get('subject');
const subjField = document.querySelector('form[name="contact"] [name="subject"]');
if (subj && subjField && !subjField.value) subjField.value = subj.slice(0, 150);
// Private visitor counts: page and source only. No cookies, nothing personal.
try {
  const q = new URLSearchParams(location.search);
  const ref = (q.get('ref') || '').toLowerCase();
  if (/^[0-9a-f]{8}$/.test(ref)) sessionStorage.setItem('rkc_ref', ref);
  const first = !sessionStorage.getItem('rkc_v');
  sessionStorage.setItem('rkc_v', '1');
  if (!/^\/(admin|r)\//.test(location.pathname) && navigator.webdriver !== true) {
    const body = JSON.stringify({ p: location.pathname, r: first ? (document.referrer ? new URL(document.referrer).hostname : '') : '', s: first ? (q.get('utm_source') || (ref ? 'referral' : '')) : '', v: first ? 1 : 0, ref: first && ref ? 1 : 0 });
    if (!navigator.sendBeacon?.('/api/hit', new Blob([body], { type: 'application/json' }))) fetch('/api/hit', { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' } }).catch(() => {});
  }
  // Referral: carry the code into any sign-up form on the site.
  const saved = sessionStorage.getItem('rkc_ref');
  if (saved) for (const f of document.querySelectorAll('form[method="post" i]')) { if (!f.querySelector('[name="ref"]')) { const i = document.createElement('input'); i.type = 'hidden'; i.name = 'ref'; i.value = saved; f.append(i); } }
} catch {}
