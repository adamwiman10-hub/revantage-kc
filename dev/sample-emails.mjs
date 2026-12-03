// Builds the sample report emails. `node dev/sample-emails.mjs <dir>` writes previews;
// add `--site` to regenerate public/sample-*.html.
import fs from 'node:fs';
const out = process.argv[2];
const C = { navy:'#0f172a', accent:'#0369a1', ink:'#1e293b', mute:'#475569', line:'#e2e8f0', soft:'#f1f5f9', good:'#047857', goodBg:'#ecfdf5', warn:'#92400e', warnBg:'#fffbeb', bad:'#b91c1c' };
const F = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const money = (n) => n >= 1e6 ? `$${(n/1e6).toFixed(n%1e6?1:0)}M` : `$${Math.round(n/1000)}K`;
const range = (o) => o.vmin == null ? 'Not published' : o.vmax && o.vmax !== o.vmin ? `${money(o.vmin)} to ${money(o.vmax)}` : money(o.vmin);
const badge = (d) => { const [bg, fg] = d <= 7 ? ['#fef2f2', C.bad] : d <= 14 ? [C.warnBg, C.warn] : [C.soft, C.mute]; return `<span style="display:inline-block;background:${bg};color:${fg};font-size:12px;font-weight:700;padding:3px 9px;border-radius:999px">Due in ${d} days</span>`; };
const fit = (s) => s >= 80 ? ['Strong match', C.good, C.goodBg] : ['Good match', C.accent, '#eff6ff'];
const pill = (s) => { const [t, fg, bg] = fit(s); return `<span style="display:inline-block;background:${bg};color:${fg};font-size:12px;font-weight:700;padding:3px 9px;border-radius:999px;margin-right:6px">${t}</span>`; };
const btn = (t, primary = true) => `<a href="#" style="display:inline-block;${primary ? `background:${C.accent};color:#fff` : `background:#fff;color:${C.accent};border:1px solid ${C.accent}`};text-decoration:none;font-weight:600;font-size:14px;padding:10px 16px;border-radius:8px;margin:0 8px 8px 0">${t}</a>`;
const facts = (o) => `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:14px;margin:0 0 12px;border-collapse:collapse">${[['Buyer', o.buyer], ['Where', o.where], ['Due', o.due], ['Value', range(o)]].map(([k, v]) => `<tr><td style="padding:3px 0;color:${C.mute};width:70px;vertical-align:top">${k}</td><td style="padding:3px 0;color:${C.ink}">${v}</td></tr>`).join('')}</table>`;
const why = (o) => `<p style="margin:0 0 4px;font-size:13px;font-weight:700;color:${C.good}">Why it fits you</p><ul style="margin:0 0 12px;padding-left:18px;font-size:14px;color:${C.ink}">${o.why.map((w) => `<li style="margin:0 0 3px">${w}</li>`).join('')}</ul>`;
const flags = (o) => o.flags?.length ? `<div style="background:${C.warnBg};border-radius:8px;padding:10px 12px;margin:0 0 12px;font-size:14px;color:${C.warn}"><strong>Heads up:</strong> ${o.flags.join(' · ')}</div>` : '';
const breakdown = (o) => `<p style="margin:0 0 6px;font-size:13px;font-weight:700;color:${C.navy}">Score breakdown: ${o.score}/100</p><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:13px;margin:0 0 12px;border-collapse:collapse">${o.parts.map(([k, p, m]) => `<tr><td style="padding:2px 8px 2px 0;color:${C.mute};width:130px">${k}</td><td style="padding:2px 0"><div style="background:${C.soft};border-radius:4px;height:8px;width:100%"><div style="background:${p / m >= .7 ? C.good : p / m >= .4 ? '#d97706' : C.bad};height:8px;border-radius:4px;width:${Math.round(p / m * 100)}%"></div></div></td><td style="padding:2px 0 2px 8px;color:${C.ink};width:44px;text-align:right">${p}/${m}</td></tr>`).join('')}</table>`;
const elig = (o) => `<p style="margin:0 0 4px;font-size:13px;font-weight:700;color:${C.navy}">Can you bid?</p><ul style="list-style:none;margin:0 0 12px;padding:0;font-size:14px">${o.elig.map(([ok, t]) => `<li style="margin:0 0 4px;color:${C.ink}"><span style="color:${ok ? C.good : C.warn};font-weight:700">${ok ? '✓' : '!'}</span>&nbsp; ${t}</li>`).join('')}</ul>`;
const summary = (o) => `<p style="margin:0 0 12px;font-size:14px;color:${C.ink};background:${C.soft};padding:10px 12px;border-radius:8px"><strong>What they want:</strong> ${o.summary}</p>`;
const card = (o, plan) => { if (o.parts) o.score = o.parts.reduce((s, r) => s + r[1], 0); return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${C.line};border-radius:12px;margin:0 0 16px;border-collapse:separate"><tr><td style="padding:18px 20px">
<p style="margin:0 0 8px">${pill(o.score)}${badge(o.days)}</p>
<h2 style="margin:0 0 10px;font-size:18px;line-height:1.3;color:${C.navy}">${o.title}</h2>
${facts(o)}${plan !== 'starter' ? summary(o) : ''}${why(plan === 'starter' ? { why: o.why.slice(0, 2) } : o)}${plan !== 'starter' ? elig(o) + breakdown(o) : ''}${flags(o)}
${btn('See the full contract')}${plan !== 'starter' ? btn('Official notice', false) : ''}
</td></tr></table>`; };
const stat = (n, l) => `<td style="padding:12px 8px;text-align:center;width:33%"><div style="font-size:22px;font-weight:800;color:${C.navy}">${n}</div><div style="font-size:12px;color:${C.mute}">${l}</div></td>`;

function email({ plan, planName, kicker, who, biz, intro, opps, groups, extra = '', top = '' }) {
  const total = opps.reduce((s, o) => s + (o.vmax || o.vmin || 0), 0);
  const first = [...opps].sort((a, b) => a.days - b.days)[0];
  const body = groups ? groups.map(([g, list]) => `<p style="margin:22px 0 10px;font-size:13px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:${C.mute}">${g} · ${list.length}</p>${list.map((o) => card(o, plan)).join('')}`).join('') : opps.map((o) => card(o, plan)).join('');
  return `<div style="font-family:${F};max-width:640px;margin:0 auto;color:${C.ink};line-height:1.55">
<div style="background:${C.navy};color:#fff;padding:18px 22px;border-radius:12px 12px 0 0"><strong style="font-size:17px">Revantage <span style="color:#7dd3fc">KC</span></strong><span style="float:right;color:#cbd5e1;font-size:13px;line-height:26px">${kicker}</span></div>
<div style="padding:22px 4px 4px">
${top}
<p style="margin:0 0 6px;font-size:16px">Hi ${who},</p>
<p style="margin:0 0 18px;font-size:15px">${intro}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.soft};border-radius:12px;margin:0 0 20px"><tr>${stat(opps.length, 'new contracts')}${stat(first.dueShort, 'first one due')}${stat(total ? money(total) : '—', 'combined value')}</tr></table>
${body}
${extra}
<div style="border-top:1px solid ${C.line};margin:24px 0 0;padding:18px 0 0;font-size:15px">
<p style="margin:0 0 10px">Want help putting a bid together on any of these? Just reply to this email.</p>
<p style="margin:0;font-weight:700;color:${C.navy}">Adam</p><p style="margin:0;color:${C.mute};font-size:14px">Revantage KC · (816) 555-0100 · revantagekc@gmail.com</p>
</div>
<p style="margin:24px 0 0;font-size:12px;color:#64748b">You get this ${plan === 'starter' ? 'every Monday' : 'every weekday'} on the ${planName} plan for ${biz}. <a href="#" style="color:${C.accent}">Manage your plan</a> · <a href="#" style="color:${C.accent}">Update your business profile</a><br>Match notes are guidance, not eligibility rulings. Always confirm requirements in the official notice. Revantage KC is a private company, not a government agency.</p>
</div></div>`;
}
const P = (i, s, l, c, e, ib, x) => [['Industry', i, 30], ['Services', s, 20], ['Location', l, 20], ['Project size', 8, 10], ['Certifications', c, 10], ['Insurance, bonding', ib, 5], ['Experience', x, 5]];

/* ---------- Starter: cleaning company, weekly ---------- */
const starter = [
  { title: 'Custodial Services for Three Branch Libraries', buyer: 'Kansas City Public Library (sample)', where: 'Kansas City, MO', due: 'Fri, Dec 18 at 2:00 PM', dueShort: 'Dec 18', days: 9, vmin: 180000, vmax: 240000, score: 91, why: ['Nightly cleaning and floor care, the work you already do', 'Three branches within 12 miles of your office'], flags: [] },
  { title: 'Floor Care and Carpet Cleaning, Federal Office Building', buyer: 'General Services Administration (sample)', where: 'Kansas City, MO', due: 'Mon, Dec 28 at 11:00 AM', dueShort: 'Dec 28', days: 19, vmin: 95000, score: 84, why: ['Carpet extraction and floor stripping, listed in your services', 'Set aside for small businesses, which you are'], flags: [] },
  { title: 'Day Porter and Restroom Service, City Hall Annex', buyer: 'City of Overland Park (sample)', where: 'Overland Park, KS', due: 'Tue, Jan 5 at 10:00 AM', dueShort: 'Jan 5', days: 27, vmin: 60000, score: 78, why: ['Day porter and restroom service, close to your services', 'In Kansas, a state you serve'], flags: [] },
];
const deadlineList = (rows) => `<p style="margin:22px 0 8px;font-size:15px;font-weight:700;color:${C.navy}">Deadline list</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-collapse:collapse">${rows.map(([d, t, n]) => `<tr><td style="padding:8px 0;border-bottom:1px solid ${C.line};width:90px;font-weight:700;color:${C.navy}">${d}</td><td style="padding:8px 0;border-bottom:1px solid ${C.line}">${t}${n ? ` <span style="color:${C.mute}">(${n})</span>` : ''}</td></tr>`).join('')}</table>`;
const s1 = email({ plan: 'starter', planName: 'Starter', kicker: 'Weekly report · Dec 9', who: 'Dana', biz: 'Bright Floors LLC', intro: 'Here are this week\'s best contracts for Bright Floors. I checked each one by hand before sending it.', opps: starter,
  extra: deadlineList([['Dec 18', 'Custodial Services for Three Branch Libraries'], ['Dec 28', 'Floor Care and Carpet Cleaning, Federal Office Building'], ['Jan 5', 'Day Porter and Restroom Service, City Hall Annex'], ['Jan 8', 'School District Summer Deep Clean', 'sent last week']]) });

/* ---------- Professional: roofer, daily ---------- */
const pro = [
  { title: 'Roof Replacement at Two Elementary Schools', buyer: 'Blue Valley School District (sample)', where: 'Overland Park, KS', due: 'Thu, Dec 17 at 2:00 PM', dueShort: 'Dec 17', days: 6, vmin: 850000, vmax: 1100000, score: 89,
    summary: 'Tear off and replace about 62,000 sq ft of built-up roofing with TPO on two schools. Work must happen June 1 to August 7 while school is out. 10-year manufacturer warranty required.',
    why: ['Commercial TPO roof replacement, your main service', 'Project size fits your $250K to $1.5M range', 'You have done school district work before'],
    elig: [[true, 'Open to all businesses, no certification needed'], [true, 'Your bonding capacity ($2M) covers this job'], [false, 'Mandatory site visit Mon, Dec 14 at 9:00 AM. You must attend to bid']],
    parts: P(30, 20, 16, 10, 5, 5, 5).map((r, i) => i === 3 ? ['Project size', 10, 10] : r), flags: ['Due in 6 days', 'Site visit is required'] },
  { title: 'Roof Repairs, Job Order Contract (on call, 2 years)', buyer: 'U.S. Army Corps of Engineers, Kansas City District (sample)', where: 'Kansas City, MO', due: 'Wed, Dec 30 at 3:00 PM', dueShort: 'Dec 30', days: 19, vmin: 400000, score: 82,
    summary: 'On-call roof repairs and small replacements at federal buildings across the metro, ordered as needed over two years. Minimum guaranteed order of $25,000.',
    why: ['Roof repair work across the metro', 'Set aside for small businesses, which you are'],
    elig: [[true, 'Small business set-aside: you qualify'], [true, 'Your SAM.gov registration is active'], [false, 'Requires $2M general liability. Your profile shows $1M']],
    parts: P(30, 13, 20, 10, 10, 1, 3).map((r, i) => i === 3 ? ['Project size', 8, 10] : r), flags: ['Needs $2M liability coverage'] },
];
const reminders = `<div style="border:1px solid ${C.line};border-left:4px solid ${C.bad};border-radius:8px;padding:14px 16px;margin:0 0 20px"><p style="margin:0 0 6px;font-size:14px;font-weight:700;color:${C.navy}">Deadline reminders</p><ul style="margin:0;padding-left:18px;font-size:14px"><li style="margin:0 0 3px"><strong>Due in 2 days:</strong> Gutter and Downspout Replacement, Johnson County Parks <span style="color:${C.mute}">(sent Dec 2)</span></li><li><strong>Due in 5 days:</strong> Metal Roof Coating, KCI Maintenance Hangar <span style="color:${C.mute}">(sent Dec 4)</span></li></ul></div>`;
const ask = `<p style="margin:0 0 16px;font-size:14px;color:${C.ink};background:#eff6ff;padding:12px 14px;border-radius:8px"><strong>Question about a solicitation?</strong> Reply with the contract name and your question. I'll dig through the documents and get back to you within one business day.</p>`;
const s2 = email({ plan: 'pro', planName: 'Professional', kicker: 'Daily alert · Fri, Dec 11', who: 'Kim', biz: 'Heartland Roofing', intro: 'Two new roofing contracts were posted since yesterday that fit Heartland well. The school job is a strong one, but the site visit is Monday.', opps: pro, top: reminders, extra: ask });

/* ---------- Enterprise: concrete contractor, several states ---------- */
const ent = {
  MO: [{ title: 'Sidewalk and ADA Ramp Reconstruction, Phase 4', buyer: 'City of Kansas City, Public Works (sample)', where: 'Kansas City, MO', due: 'Tue, Dec 22 at 2:00 PM', dueShort: 'Dec 22', days: 11, vmin: 1400000, vmax: 1800000, score: 93,
    summary: 'Remove and replace about 38,000 sq ft of sidewalk and 160 ADA curb ramps across the Northeast and Westside areas. 120 working days.',
    why: ['Concrete flatwork and ADA ramps, your main services', 'You are certified as a city MBE, and this bid has a 15% MBE goal'],
    elig: [[true, 'MBE goal: your certification counts toward it'], [true, 'Bonding capacity ($5M) covers this job'], [true, 'Insurance meets the $2M minimum']],
    parts: P(30, 20, 20, 10, 10, 5, 5).map((r, i) => i === 3 ? ['Project size', 10, 10] : r), flags: [] }],
  KS: [{ title: 'Parking Lot Replacement, Lots 7 and 9', buyer: 'University of Kansas Medical Center (sample)', where: 'Kansas City, KS', due: 'Wed, Jan 6 at 2:00 PM', dueShort: 'Jan 6', days: 26, vmin: 650000, score: 86,
    summary: 'Mill and replace asphalt on two staff lots (about 410 spaces), new concrete curbs and drainage inlets. Work phased so one lot stays open.',
    why: ['Asphalt paving and concrete curbs', 'Fits your $250K to $3M range'], elig: [[true, 'Open to all businesses'], [false, 'Prevailing wage rates apply. Check your payroll setup']],
    parts: P(30, 20, 16, 10, 10, 3, 5).map((r, i) => i === 3 ? ['Project size', 10, 10] : r), flags: ['Prevailing wage job'] }],
  NE: [{ title: 'Runway Apron Concrete Repair', buyer: 'Omaha Airport Authority (sample)', where: 'Omaha, NE', due: 'Fri, Jan 15 at 10:00 AM', dueShort: 'Jan 15', days: 35, vmin: 2200000, score: 80,
    summary: 'Full-depth panel replacement on the cargo apron, about 9,000 sq yd of 15-inch concrete. FAA specs apply. Night work only.',
    why: ['Heavy concrete paving, which you have done for MoDOT', 'In Nebraska, one of your service states'], elig: [[true, 'Open to all businesses'], [false, 'FAA airport specs (P-501). Confirm your crew has done this before']],
    parts: P(30, 13, 14, 8, 10, 5, 5).map((r, i) => i === 3 ? ['Project size', 8, 10] : r), flags: ['Night work only'] }],
};
const teamBar = `<div style="background:${C.soft};border-radius:8px;padding:10px 14px;margin:0 0 18px;font-size:13px;color:${C.mute}">Sent to 4 people at Summit Concrete: Marcus, Jen (estimating), Tom (field ops), Lisa (office). <a href="#" style="color:${C.accent}">Add or remove people</a></div>`;
const entExtra = `<div style="text-align:center;margin:8px 0 16px">${btn('Download this report (PDF)')}${btn('Share link with your team', false)}</div><p style="margin:0 0 16px;font-size:14px;background:#eff6ff;padding:12px 14px;border-radius:8px"><strong>Priority support:</strong> Call or text me directly at (816) 555-0100. Enterprise questions are answered the same business day.</p>`;
const allE = [...ent.MO, ...ent.KS, ...ent.NE];
const s3 = email({ plan: 'ent', planName: 'Enterprise', kicker: 'Daily alert · Fri, Dec 11', who: 'Marcus', biz: 'Summit Concrete', intro: 'Three new contracts in your four states today. The Kansas City sidewalk job is the one I would look at first: it fits your MBE certification and the bid goal.', opps: allE, top: teamBar, groups: [['Missouri', ent.MO], ['Kansas', ent.KS], ['Nebraska', ent.NE]], extra: entExtra });

const subj = { starter: 'Your weekly contracts: 3 for Bright Floors, first due Dec 18', pro: '2 new roofing contracts for Heartland, school job due Dec 17', ent: '3 new contracts in MO, KS and NE for Summit Concrete' };
for (const [k, h] of [['1-starter', s1], ['2-professional', s2], ['3-enterprise', s3]]) {
  const s = subj[k.split('-')[1].slice(0, k.includes('prof') ? 3 : k.includes('ent') ? 3 : 7)] || '';
  fs.writeFileSync(`${out}/${k}.html`, `<!doctype html><meta charset=utf-8><body style="background:#e2e8f0;margin:0;padding:24px;font-family:${F}"><div style="max-width:680px;margin:0 auto 14px;font-size:13px;color:#334155;background:#fff;border-radius:10px;padding:10px 16px"><b>Subject:</b> ${s}<br><b>From:</b> Adam at Revantage KC</div><div style="max-width:680px;margin:0 auto;background:#fff;border-radius:12px;padding:20px">${h}</div>`);
}

/* ---- public sample pages on the website ---- */
if (process.argv[3] === '--site') {
  const site = '/home/user/revantage-kc/public';
  const tpl = fs.readFileSync(`${site}/pricing.html`, 'utf8');
  const pub = (h) => h.replace(/ · \(816\) 555-0100/g, '').replace(/Call or text me directly at \(816\) 555-0100\. /, 'Reply any time. ')
    .replace(/<a href="#" style="/g, '<span style="cursor:default;').replace(/(<span style="cursor:default;[^>]*>[^<]*)<\/a>/g, '$1</span>');
  const plans = [['starter', 'Starter', '$49', 'every Monday', s1, subj.starter], ['professional', 'Professional', '$99', 'every weekday', s2, subj.pro], ['enterprise', 'Enterprise', '$249', 'every weekday', s3, subj.ent]];
  for (const [k, name, price, when, h, sj] of plans) {
    const others = plans.filter((p) => p[0] !== k).map((p) => `<a href="sample-${p[0]}.html">${p[1]} sample</a>`).join(' · ');
    const main = `<main id="main">
<section class="band"><div class="wrap"><h1>Sample ${name} report</h1><p>What a ${name} subscriber (${price} a month) receives ${when}. The business and contracts below are made up to show the format.</p></div></section>
<section class="section"><div class="wrap">
<div class="sample-frame"><div class="sample-meta"><b>Subject:</b> ${sj}<br><b>From:</b> Adam at Revantage KC</div><div class="sample-mail">${pub(h)}</div></div>
<p class="cta-row" style="justify-content:center"><a class="btn btn-primary" href="pricing.html">Choose a plan</a><a class="btn btn-secondary" href="free-search.html">Get a free search with real contracts</a></p>
<p style="text-align:center">See the ${others}</p>
</div></section></main>`;
    const page = tpl.replace(/<title>[^<]*<\/title>/, `<title>Sample ${name} report | Revantage KC</title>`)
      .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="See exactly what a Revantage KC ${name} subscriber receives: government contracts matched to their business, checked by a person.">`)
      .replace(/ aria-current="page"/, '').replace(/<main id="main">[\s\S]*<\/main>/, main);
    fs.writeFileSync(`${site}/sample-${k}.html`, page);
  }
}
