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
