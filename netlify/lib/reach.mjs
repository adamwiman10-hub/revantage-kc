// "How to reach them" for a private lead: the most direct contact the public
// record allows. Builders and developers are businesses, so we point to them.
// Homeowners' phone numbers and emails are not public, and we don't look them
// up, so for those the advice is a postcard or a visit.
import { esc } from './core.mjs';

const google = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
const maps = (a) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`;
export const cityOf = (addr) => (String(addr || '').match(/,\s*([^,]+),\s*(MO|KS)\b/) || [])[1] || 'Kansas City';
export const stateOf = (addr) => (String(addr || '').match(/\b(MO|KS)\b/) || [])[1] || '';
const projectName = (l) => String(l.title || '').replace(/^New (subdivision|project)(: )?/i, '').trim();

// A city planner's phone from the city's records. Olathe lists some without an area code (913).
// Placeholders such as 999-9999 or 000-0000 are dropped.
export function plannerPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d.length === 7) d = `913${d}`;
  if (d.length !== 10 || /^[01]/.test(d) || /^[01]/.test(d.slice(3)) || /^(\d)\1{6}$/.test(d.slice(3)) || d.slice(3, 6) === '555') return '';
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

// Returns { parts: [[text, bold?]...], buttons: [{ label, url, primary }] }.
// Older saved leads have the builder only in the title ("New home being built: Clayton Properties Group Inc").
const BIZ = /\b(inc|llc|l\.l\.c|corp|co|company|homes|builders?|building|services|solutions|construction|contracting|contractors?|remodel(ing)?|roofing|plumbing|electric(al)?|hvac|mechanical|group|enterprises?|development|properties|exteriors?|restoration)\b/i;
export function companyOf(l) {
  if (l.company?.name) return l.company;
  const m = String(l.title || '').match(/^(New home being built|Commercial construction|Commercial remodel|Home addition or remodel)[^:]*:\s*(.+)$/i);
  return m && BIZ.test(m[2]) ? { name: m[2].trim(), role: 'builder', area: [cityOf(l.address), stateOf(l.address)].filter(Boolean).join(', ') } : null;
}

// How directly a lead can be reached: 3 a business phone; 2 a named business; 1 a city planner; 0 address only.
export const contactRank = (l) => (l.contact?.phone && l.contact?.email ? 4 : l.contact?.phone || l.company?.phone ? 3 : l.contact?.email ? 2.5 : companyOf(l) ? 2 : l.planner?.email || plannerPhone(l.planner?.phone) ? 1 : 0);

export function reachFor(l) {
  const where = [cityOf(l.address), stateOf(l.address)].filter(Boolean).join(' ');
  // A contact found by the enrichment job or checked by hand: call or email them directly.
  const k = l.contact;
  if (k && (k.phone || k.email)) {
    const who = k.name ? `${k.name}${k.title ? `, ${k.title},` : ''} at ${k.company || 'the company'}` : k.company || 'the company';
    const tel = k.phone ? `tel:+1${k.phone.replace(/\D/g, '').slice(-10)}` : '';
    return {
      parts: [[k.phone ? 'Call ' : 'Email '], [who, true], ...(k.phone ? [[' at '], [k.phone, true]] : []), ...(k.email ? [[k.phone ? ' or email ' : ' at '], [k.email, true]] : []), ['. Ask who hires subcontractors for this job and offer your work.']],
      buttons: [
        ...(k.phone ? [{ label: `Call ${k.phone}`, url: tel, primary: true }] : []),
        ...(k.email ? [{ label: 'Email now', url: `mailto:${k.email}?subject=${encodeURIComponent(`Your project: ${l.title || l.address || ''}`.slice(0, 120))}`, primary: !k.phone }] : []),
        ...(k.website ? [{ label: 'Their website', url: k.website }] : []),
      ],
    };
  }
  const co = companyOf(l);
  if (co) {
    const c = co;
    if (c.phone) {
      return {
        parts: [[`Call the ${c.role || 'builder'}: `], [c.name, true], [' at '], [c.phone, true], ['. Ask for the construction or purchasing manager and offer your work on this job.']],
        buttons: [{ label: `Call ${c.phone}`, url: `tel:${c.phone.replace(/[^\d+]/g, '')}`, primary: true },
          ...(c.website ? [{ label: 'Their website', url: c.website }] : [])],
      };
    }
    return {
      parts: [[`Contact the ${c.role || 'builder'}: `], [c.name.replace(/\.$/, ''), true], ['. Ask for the construction or purchasing manager and offer your work on this job.']],
      buttons: [{ label: 'Find their phone and website', url: google(`"${c.name}" ${c.area || where} phone`), primary: true }],
    };
  }
  if (l.planner) {
    const p = { ...l.planner, phone: plannerPhone(l.planner.phone) };
    const how = [p.email, p.phone].filter(Boolean).join(', ');
    const subject = `Developer for case ${l.ref || projectName(l)}`;
    return {
      parts: [['The city planner on this case is '], [p.name, true], [` (${[p.office, how].filter(Boolean).join(', ')}). Ask who the developer is for case ${l.ref || 'this project'}, then contact them before building starts.`]],
      buttons: [
        ...(p.email ? [{ label: 'Email the planner', url: `mailto:${p.email}?subject=${encodeURIComponent(subject)}`, primary: true }] : []),
        ...(p.phone ? [{ label: `Call ${p.phone}`, url: `tel:+1${p.phone.replace(/\D/g, '')}`, primary: !p.email }] : []),
        ...(projectName(l) ? [{ label: 'Find the developer', url: google(`"${projectName(l)}" ${where} developer`) }] : []),
      ],
    };
  }
  if (/development plans/i.test(l.source || '')) {
    return {
      parts: [["The city's case page shows the plans and usually names the developer or their engineer. "], ['Contact the developer', true], [' before construction starts.']],
      buttons: [
        ...(/^https?:\/\//i.test(l.caseUrl || '') ? [{ label: "Open the city's case page", url: l.caseUrl, primary: true }] : []),
        ...(projectName(l) ? [{ label: 'Find the developer', url: google(`"${projectName(l)}" ${where} developer`), primary: !/^https?:\/\//i.test(l.caseUrl || '') }] : []),
      ],
    };
  }
  if (/storm|weather/i.test(l.source || '')) {
    return {
      parts: [['Storm reports name a town, not a house. '], ['Drive the area', true], [' to spot damage, knock on doors, and post an offer in that town\'s local Facebook and Nextdoor groups.']],
      buttons: [{ label: 'Open the area in Google Maps', url: maps(l.address) }],
    };
  }
  const demo = /torn down|demolition/i.test(l.type || '');
  return {
    parts: [["The owner's phone and email aren't public. "], ['Mail a postcard', true], [' to this address or '], [demo ? 'stop by when the crew is there' : 'leave a door hanger', true], [demo ? " and ask who's building next." : '.']],
    buttons: [{ label: 'Open in Google Maps', url: maps(l.address) }],
  };
}

const C0 = { accent: '#0369a1', ink: '#0f172a' };
export function reachHtml(l, C = C0) {
  const r = reachFor(l);
  const accent = C.accent || C0.accent;
  return `<div style="margin:10px 0 0;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:10px 12px;font-size:14px;line-height:1.45">
<span style="display:block;font-size:11px;font-weight:800;letter-spacing:.04em;color:${accent};text-transform:uppercase;margin:0 0 3px">How to reach them</span>${r.parts.map(([t, b]) => b ? `<strong style="color:#0c4a6e">${esc(t)}</strong>` : esc(t)).join('')}
${l.contact?.verified ? `<span style="display:block;margin:4px 0 0;font-size:12px;color:#475569">✔ ${esc(l.contact.verified)}${l.contact.verifiedAt ? `, checked ${esc(new Date(l.contact.verifiedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}` : ''}${l.contact.listing ? ' · Google Maps' : ''}</span>` : ''}
${r.buttons.length ? `<div style="margin:8px 0 0">${r.buttons.map((x) => `<a href="${esc(x.url)}" style="display:inline-block;margin:0 6px 6px 0;padding:7px 12px;border-radius:7px;font-size:13px;font-weight:700;text-decoration:none;${x.primary ? `background:${accent};color:#ffffff` : `background:#ffffff;color:${accent};border:1px solid ${accent}`}">${esc(x.label)}</a>`).join('')}</div>` : ''}</div>`;
}
export function reachText(l) {
  const r = reachFor(l);
  return `How to reach them: ${r.parts.map(([t]) => t).join('')}${l.contact?.verified ? ` (${l.contact.verified})` : ''}${r.buttons.length ? ` ${r.buttons.map((x) => `${x.label}: ${x.url}`).join(' | ')}` : ''}`;
}
