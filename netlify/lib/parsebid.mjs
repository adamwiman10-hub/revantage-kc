// Reads a pasted bid alert email (MissouriBUYS, QuestCDN, Public Purchase,
// BidNet, a city's notice, a forwarded message...) and pulls out what it can
// for the "Add a listing" form. Everything it returns is a suggestion that the
// admin checks before saving.
import { central } from './local.mjs';
import { guessNaics } from './guess.mjs';

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const KC_CITIES = {
  KS: ['Overland Park', 'Olathe', 'Lenexa', 'Shawnee', 'Leawood', 'Merriam', 'Prairie Village', 'Mission', 'Roeland Park', 'Gardner', 'Edgerton', 'Spring Hill', 'De Soto', 'Bonner Springs', 'Edwardsville', 'Basehor', 'Lansing', 'Leavenworth', 'Tonganoxie', 'Fairway', 'Westwood', 'Lawrence', 'Paola', 'Ottawa'],
  MO: ["Lee's Summit", 'Independence', 'Blue Springs', 'Liberty', 'Gladstone', 'Raytown', 'Grandview', 'Belton', 'Raymore', 'Kearney', 'Smithville', 'Parkville', 'Riverside', 'North Kansas City', 'Grain Valley', 'Oak Grove', 'Harrisonville', 'Peculiar', 'Pleasant Hill', 'Excelsior Springs', 'Platte City', 'Sugar Creek', 'Jefferson City'],
};

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const hour = (h, ap) => (+h % 12) + (/p/i.test(ap || '') ? 12 : 0);

// Turns the pasted text into plain lines. Accepts plain text or HTML.
function plain(input) {
  let s = String(input || '').slice(0, 60000);
  if (/<(p|div|br|td|table|html)\b/i.test(s)) {
    s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, t) => `${t.replace(/<[^>]+>/g, '')} ${href} `)
      .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<\/t[dh]>/gi, '  ').replace(/<[^>]+>/g, '');
  }
  return s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n /g, '\n').trim();
}

// Finds one date (and time, if given) in a piece of text. Returns an ISO string in Kansas City time.
export function findDate(s) {
  s = String(s || '');
  let y, mo, d, rest;
  let m = s.match(/\b([A-Z][a-z]{2,8})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(.{0,40})/);
  if (m && MONTHS[m[1].slice(0, 4).toLowerCase()] != null) [y, mo, d, rest] = [+m[3], MONTHS[m[1].slice(0, 4).toLowerCase()], +m[2], m[4]];
  else if (m && MONTHS[m[1].slice(0, 3).toLowerCase()] != null) [y, mo, d, rest] = [+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2], m[4]];
  else if ((m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})(.{0,40})/))) [y, mo, d, rest] = [+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[1] - 1, +m[2], m[4]];
  else if ((m = s.match(/\b(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?(.{0,40})/))) [y, mo, d, rest] = [+m[1], +m[2] - 1, +m[3], m[4] ? `${m[4]}:${m[5]} ${m[6] || ''}` : m[6]];
  else return null;
  if (mo < 0 || mo > 11 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  // A time before the date also counts: "by 2:00 p.m. on December 18, 2026"
  const before = s.slice(Math.max(0, s.indexOf(m[0]) - 40), s.indexOf(m[0]));
  const t = String(rest).match(/(\d{1,2})(?::(\d{2}))? ?([ap])\.? ?m\b/i) || before.match(/(\d{1,2})(?::(\d{2}))? ?([ap])\.? ?m\b/i)
    || String(rest).match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  const h = t ? (t[3] ? hour(t[1], t[3]) : +t[1]) : 17;
  return central(y, mo, d, h, t && t[2] ? +t[2] : 0);
}

// Value of a "Label: value" line, trying each label in order.
function labeled(lines, labels) {
  for (const label of labels) {
    const re = new RegExp(`^\\s*(?:${label})\\s*(?:[:#\\-–]|\\.\\s)\\s*(.*)$`, 'i');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (!m) continue;
      const v = clean(m[1]) || clean(lines[i + 1]); // value can sit on the next line
      if (v) return v;
    }
  }
  return '';
}

const TITLE = ['bid title', 'solicitation title', 'project title', 'project name', 'event name', 'event title', 'opportunity title', 'opportunity', 'title', 'project', 'description of work', 'name'];
const NUMBER = ['bid number', 'bid no\\.?', 'bid #', 'solicitation number', 'solicitation no\\.?', 'solicitation #', 'solicitation id', 'rfp number', 'rfp no\\.?', 'rfp #', 'rfq number', 'rfq #', 'ifb number', 'ifb #', 'event id', 'event number', 'reference number', 'reference #', 'reference no\\.?', 'project number', 'project no\\.?', 'project id', 'contract number'];
const AGENCY = ['agency', 'issuing agency', 'organization', 'issuing organization', 'entity', 'buyer', 'buying organization', 'owner', 'purchasing agency', 'department', 'issued by', 'posted by'];
const DUE = ['bids? due(?: date)?(?: and time)?', 'due date(?: and time| ?& ?time| ?/ ?time)?', 'due', 'closing date(?: and time| ?& ?time)?', 'close date(?: and time)?', 'closes', 'closing', 'response deadline', 'submission deadline', 'proposal due(?: date)?', 'proposals due', 'responses due', 'deadline', 'bid opening(?: date)?', 'opening date', 'end date'];
const MEETING = ['mandatory pre-?bid(?: meeting| conference)?', 'pre-?bid(?: meeting| conference)?', 'pre-?proposal(?: meeting| conference)?', 'site visit', 'walk-?through'];
const SUMMARY = ['description', 'scope of work', 'scope', 'summary', 'project description', 'bid description', 'solicitation description', 'details'];

export function parseBidText(input) {
  const text = plain(input);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const out = {};

  // Title: a labeled title, else the subject line, cleaned of alert-service wording
  const subject = (text.match(/^\s*Subject:\s*(.+)$/im) || [])[1] || '';
  let title = labeled(lines, TITLE) || subject;
  title = title.replace(/^((re|fwd?|fw)\s*:\s*|\[external\]\s*)+/i, '')
    .replace(/^(new |updated )?(bid|solicitation|opportunity|rfp|rfq|ifb|event)( notification| notice| alert| posted| available)?s?\s*[:\-–]\s*/i, '')
    .replace(/^(public purchase|bidnet direct|questcdn|missouribuys|bonfire|ionwave|planetbids)\s*[:\-–]\s*/i, '')
    .replace(/^(notice to bidders|invitation (to|for) bids?|request for (proposals?|qualifications|bids|quotes?)|advertisement for bids)\s*(for|[:\-–])\s*/i, '');
  out.title = clean(title).slice(0, 300);

  out.solNumber = labeled(lines, NUMBER).split(/\s{2,}/)[0].slice(0, 100)
    || (text.match(/\b((?:RFP|RFQ|IFB|ITB|RFI|BID)(?:[\s#:-]+|(?=\d))[A-Z0-9-]*\d[\w-]*)\b/) || [])[1] || '';

  // Agency: labeled, else a phrase that names a government body
  let agency = labeled(lines, AGENCY);
  if (!agency || agency.length > 120) {
    agency = (text.match(/\b(Unified Government of Wyandotte County\/Kansas City,? Kansas|City of [A-Z][a-z.']+(?: [A-Z][a-z.']+){0,3}(?:,? (?:Missouri|Kansas|MO|KS)\b)?|[A-Z][a-z]+ County(?:,? (?:Missouri|Kansas|MO|KS))?|County of [A-Z][a-z]+|[A-Z][A-Za-z.' ]{2,40}? (?:School District|Public Schools|Community College|University)|(?:Missouri|Kansas) Department of [A-Z][A-Za-z ]{3,40}|State of (?:Missouri|Kansas)|Kansas City Area Transportation Authority|Port KC)\b/) || [])[1] || '';
  }
  out.agency = clean(agency).replace(/[.,]$/, '').slice(0, 200);
  out.level = /school|USD/i.test(out.agency) ? 'School district' : /college|university/i.test(out.agency) ? 'University' : /county|unified government/i.test(out.agency) ? 'County' : /state of|department of/i.test(out.agency) ? 'State' : /city of|^city|town of/i.test(out.agency) ? 'City' : 'Other local';

  // Dates: labeled lines first, else any sentence that says when bids are due
  const dueLine = labeled(lines, DUE);
  out.deadline = findDate(dueLine);
  const flat = text.replace(/\n/g, ' ');
  const near = (re, before = 30, after = 170) => { for (const m of flat.matchAll(re)) { const d = findDate(flat.slice(Math.max(0, m.index - before), m.index + after)); if (d) return { d, ctx: flat.slice(Math.max(0, m.index - 40), m.index + after) }; } return null; };
  if (!out.deadline) out.deadline = near(/\b(due|received (by .{0,40})?until|accepted until|no later than|submitted by|deadline|closes|closing|bid opening)\b/gi)?.d || null;
  const MAND = /(?<!non-?\s?)\b(mandatory|required)\b/i;
  const meetLine = labeled(lines, MEETING);
  if (meetLine) out.meetingDate = MAND.test(meetLine) ? findDate(meetLine) : null;
  else { const m = near(/pre-?(bid|proposal) (meeting|conference)|site visit|walk-?through/gi, 40, 120); out.meetingDate = m && MAND.test(m.ctx) ? m.d : null; }

  // Place
  const all = Object.entries(KC_CITIES).flatMap(([st, list]) => list.map((c) => [c, st]));
  const fromAgency = out.agency.match(/City of ([A-Za-z.' ]+?)(?:,|$| Missouri| Kansas| MO| KS)/);
  let city = fromAgency ? clean(fromAgency[1]) : '';
  let state = (out.agency.match(/\b(Missouri|MO)\b/) && 'MO') || (out.agency.match(/\b(Kansas|KS)\b/) && !/Kansas City(?!,? K)/.test(out.agency) && 'KS') || '';
  if (/Unified Government|Kansas City,? K(ansa)?s/i.test(out.agency + text.slice(0, 2000))) { city ||= 'Kansas City'; state ||= 'KS'; }
  if (!city) { const hit = all.find(([c]) => new RegExp(`\\b${c.replace(/'/g, "'?")}\\b`, 'i').test(`${out.agency} ${out.title} ${labeled(lines, ['location', 'project location', 'city', 'place of performance'])}`)); if (hit) [city, state] = [hit[0], state || hit[1]]; }
  if (city && !state) state = (all.find(([c]) => c.toLowerCase() === city.toLowerCase()) || [])[1] || '';
  if (!city && /Kansas City/i.test(out.agency)) { city = 'Kansas City'; state ||= /Missouri|MO\b/.test(text) ? 'MO' : ''; }
  if (/Jackson County|Clay County|Platte County|Cass County/i.test(out.agency)) state ||= 'MO';
  if (/Johnson County|Wyandotte County|Leavenworth County|Miami County/i.test(out.agency)) state ||= 'KS';
  out.city = city; out.state = state;

  // Link: the most bid-like web address that isn't an unsubscribe or account link
  const urls = [...new Set((text.match(/https?:\/\/[^\s<>"')\]]+/g) || []).map((u) => u.replace(/[.,;]+$/, '')))]
    .filter((u) => !/unsubscribe|optout|opt-out|privacy|preferences|login|signin|sign-in|password|facebook|twitter|linkedin|youtube|instagram|mailto|\.(png|jpe?g|gif)(\?|$)/i.test(u));
  out.url = urls.find((u) => /bid|solicit|opportunit|project|rfp|rfq|event|tender|notice|procure/i.test(u)) || urls[0] || '';

  // Money, insurance, bonding, set-asides
  const money = (s) => { const m = String(s).match(/\$\s?([\d,]+(?:\.\d+)?)\s*(million|m\b|k\b)?/i); if (!m) return ''; let n = parseFloat(m[1].replace(/,/g, '')); if (/^m/i.test(m[2] || '')) n *= 1e6; if (/^k/i.test(m[2] || '')) n *= 1e3; return String(Math.round(n)); };
  const est = text.replace(/\n/g, ' ').match(/(?:estimate[ds]?|estimated (?:cost|value)|budget|engineer'?s estimate|project value|contract value|not to exceed)[^.$]{0,40}(\$\s?[\d,]+(?:\.\d+)?\s*(?:million|m\b|k\b)?)(?:\s*(?:-|to|and)\s*(\$\s?[\d,]+(?:\.\d+)?\s*(?:million|m\b|k\b)?))?/i);
  if (est) { out.valueMin = money(est[1]); out.valueMax = est[2] ? money(est[2]) : ''; }
  const ins = text.replace(/\n/g, ' ').match(/(\$\s?[\d,]{7,}|\$\s?\d+(?:\.\d+)? ?million)[^.]{0,60}(general )?liability|liability[^.]{0,60}?(\$\s?[\d,]{7,}|\$\s?\d+(?:\.\d+)? ?million)/i);
  if (ins) out.insuranceMin = money(ins[1] || ins[3]);
  out.bonding = /\b(bid|performance|payment) bond\b|bid security|bonding (is )?required/i.test(text) ? 'yes' : '';
  const sa = text.match(/\b(8\(a\)|HUBZone|SDVOSB|service-disabled veteran|WOSB|women-owned small business|small business set-?aside|total small business|MBE|WBE|DBE)\b/i);
  if (sa) {
    out.setAside = clean(sa[0]);
    out.setAsideCode = { '8(a)': '8A', hubzone: 'HZC', sdvosb: 'SDVOSBC', 'service-disabled veteran': 'SDVOSBC', wosb: 'WOSB', 'women-owned small business': 'WOSB', mbe: 'MBE', wbe: 'WBE', dbe: 'DBE' }[sa[0].toLowerCase()] || 'SBA';
  }

  // Description, then industry
  let summary = labeled(lines, SUMMARY);
  if (!summary || summary.length < 40) {
    summary = lines.find((l) => l.length > 80 && !/^(from|to|sent|date|subject|cc):/i.test(l) && !/unsubscribe|you are receiving|this email|privacy/i.test(l)) || summary;
  }
  out.summary = clean(summary).slice(0, 1500);
  out.naics = (text.match(/\bNAICS(?: code)?s?\s*[:#]?\s*(\d{6})\b/i) || [])[1] || guessNaics(out.title) || guessNaics(out.summary) || '';

  // The buyer's contact: the first email and phone in the notice that aren't the alert service's own.
  const flatC = text.replace(/\n/g, ' ');
  const em = (flatC.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).find((e) => !/no-?reply|donotreply|unsubscribe|notification|alerts?@|questcdn|publicpurchase|bidnet|demandstar|missouribuys|bonfire|periscope|mail\.(?:google|yahoo)/i.test(e));
  if (em) out.contactEmail = em.toLowerCase();
  const ph = flatC.match(/(?:phone|tel|call|contact)[^0-9(]{0,20}(\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4})/i) || flatC.match(/\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/);
  if (ph) out.contactPhone = (ph[1] || ph[0]).trim();
  const nm = flatC.match(/(?:[Cc]ontact|[Bb]uyer|[Pp]urchasing [Aa]gent|[Pp]rocurement [Oo]fficer|[Qq]uestions? (?:to|should be directed to))\s*[:\-]?\s*([A-Z][a-z]+(?: [A-Z]\.)? [A-Z][a-zA-Z'-]+)/);
  if (nm && (out.contactEmail || out.contactPhone)) out.contactName = nm[1];
  out.found = ['title', 'agency', 'solNumber', 'deadline', 'city', 'url', 'naics'].filter((k) => out[k]);
  return out;
}
