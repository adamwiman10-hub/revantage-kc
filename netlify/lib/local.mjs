// Local and state opportunities, pulled once a day from public bid pages:
//   - Bonfire RSS feeds (City of Kansas City MO, Jackson County MO, others)
//   - City of Lee's Summit open solicitations
//   - Unified Government of Wyandotte County / Kansas City KS active bids
//   - MoDOT highway lettings in Kansas City area counties
// Each source is fetched once per run with a plain identifying user agent.
// A source that fails keeps its previous listings until the next good run.
import { db } from './core.mjs';
import { guessNaics } from './guess.mjs';

const UA = 'RevantageKC/1.0 (bid listings for Kansas City small businesses; +https://revantagekc.netlify.app)';
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11, january: 0, february: 1, march: 2, april: 3, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const text = (s) => decode(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// Wall-clock time in Kansas City -> ISO string, handling daylight saving time.
export function central(y, mo, d, h = 0, mi = 0) {
  const guess = Date.UTC(y, mo, d, h + 6, mi); // assume CST
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', timeZoneName: 'short' }).formatToParts(new Date(guess)).find((p) => p.type === 'timeZoneName')?.value;
  return new Date(name === 'CDT' ? guess - 3600e3 : guess).toISOString();
}
const hour12 = (h, ap) => (+h % 12) + (/p/i.test(ap || '') ? 12 : 0);

async function get(url) {
  const host = new URL(url).host;
  let r;
  try { r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xml;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(15000), redirect: 'follow' }); }
  catch (e) { throw new Error(e.name === 'TimeoutError' ? `${host} took too long to answer` : `could not reach ${host}${e.cause?.code ? ` (${e.cause.code})` : ''}`); }
  if (!r.ok) throw new Error(`${host} answered ${r.status}`);
  return r.text();
}

const base = (src, f) => {
  return {
    id: `loc-${src.key}-${slug(f.ref || f.title)}`, source: src.name, level: src.level, agency: f.agency || src.name,
    title: f.title, solNumber: f.ref || '', type: 'Solicitation', posted: f.posted || null, deadline: f.deadline || null,
    naics: guessNaics(f.title) || guessNaics(f.summary), naicsGuessed: true, setAside: '', setAsideCode: '', city: f.city ?? src.city ?? '', state: src.state,
    url: f.url, summary: f.summary || '', valueMin: null, valueMax: null, meetingDate: null, insuranceMin: null, bonding: null,
  };
};

/* ---- Bonfire: official public RSS feed of open opportunities ---- */
export function parseBonfire(xml, src) {
  const out = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const tag = (n) => decode((item.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)) || [])[1] || '').trim();
    const rawTitle = tag('title'), desc = tag('description').replace(/^Description:\s*/, '');
    const ref = (rawTitle.match(/Reference #:\s*([^.]+?)(?:\.|\s+-\s)/) || [])[1]?.trim() || '';
    let title = (rawTitle.match(/Name:\s*([\s\S]+)$/) || [])[1]?.trim() || rawTitle;
    if (ref) title = title.replace(new RegExp(`^${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[-:]?\\s*`), '').trim() || title;
    const c = desc.match(/Project closes (\w{3}) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) (AM|PM)/i);
    const deadline = c ? central(+c[3], MONTHS[c[1].toLowerCase()], +c[2], hour12(c[4], c[6]), +c[5]) : null;
    const pub = tag('pubDate');
    out.push(base(src, { ref, title, summary: desc.replace(/\s*Project closes [^.]*\.?\s*$/, ''), deadline, posted: pub ? new Date(pub).toISOString() : null, url: tag('link') }));
  }
  return out;
}

/* ---- Lee's Summit: list of open solicitations ---- */
const longDate = (s) => {
  const m = String(s).match(/(\w+) (\d{1,2}), (\d{4})(?: (\d{1,2}):(\d{2}) ?(AM|PM))?/i);
  return m && MONTHS[m[1].toLowerCase()] != null ? central(+m[3], MONTHS[m[1].toLowerCase()], +m[2], m[4] ? hour12(m[4], m[6]) : 17, m[5] ? +m[5] : 0) : null;
};
export function parseLeesSummit(html, src) {
  const out = [];
  for (const [, a] of html.matchAll(/<article class="edn_article[^"]*cols-solicitation[\s\S]*?>([\s\S]*?)<\/article>/g)) {
    const link = a.match(/<h2 class="edn_articleTitle"><a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const full = text(link[2]);
    const ref = (full.match(/^((?:RFP|RFQ|BID|IFB)\s*[\d-]+|[\d]{4}-\d{3})/i) || [])[1] || '';
    const posted = (a.match(/Posted:<\/strong>&nbsp;([^<]+)/) || [])[1];
    const closes = (a.match(/Closes:<\/strong>&nbsp;([^<]+)/) || [])[1];
    out.push(base(src, { ref, title: ref ? full.slice(ref.length).replace(/^[\s:-]+/, '') || full : full, posted: posted && longDate(decode(posted)), deadline: closes && longDate(decode(closes)), url: decode(link[1]) }));
  }
  return out;
}

/* ---- Wyandotte County / KCK: active bids table ---- */
export function parseWyco(html, src) {
  html = html.replace(/<\/?font\b[^>]*>/gi, ''); // the page sometimes wraps every cell in <font> tags
  const times = Object.fromEntries([...html.matchAll(/BidArray\[(\d+)\]\[0\] = "([^"]+)";\s*BidArray\[\1\]\[1\] = "([^"]+)"/g)].map((m) => [m[2], m[3]]));
  const out = [];
  for (const m of html.matchAll(/<tr>\s*<td align="left">([A-Z]\d{4,6})<\/td>([\s\S]*?)<\/tr>/g)) {
    const [, ref, rest] = m;
    const title = text((rest.match(/<a [^>]*Bid_Display[^>]*>([\s\S]*?)<\/a>/i) || [])[1]);
    const cells = [...rest.matchAll(/<td align="left">([\s\S]*?)<\/td>/g)].map((x) => text(x[1]));
    const dept = cells[0] || '';
    const t = (times[ref] || cells[1] || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2}):\d{2} (AM|PM))?/);
    const deadline = t ? central(+t[3], +t[1] - 1, +t[2], t[4] ? hour12(t[4], t[6]) : 17, t[5] ? +t[5] : 0) : null;
    const abstract = text((rest.match(/Abstract:<br>([\s\S]*?)<\/div>/) || [])[1]);
    const boiler = /provide all (labor|the necessary resources)|necessary to .* in accordance with the scope/i.test(abstract);
    if (title) out.push(base(src, { ref, title, agency: dept ? `${src.name} (${dept})` : src.name, deadline, summary: boiler ? '' : abstract, url: `https://purchasing.wycokck.org/eProcurement/Bid_Display.aspx?id=${encodeURIComponent(ref)}` }));
  }
  return out;
}

/* ---- IonWave (Johnson County KS, Olathe Schools, ...): public list of open bids ---- */
export function parseIonwave(html, src) {
  const out = [];
  for (const [, row] of html.matchAll(/<tr class="rg(?:Alt)?Row"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const c = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => text(x[1]));
    // columns: view icon, bid number, title, type, organization, issue date, close date/time
    const [, num, title, type, org, issued, closes] = c;
    if (!title) continue;
    const ref = String(num || '').replace(/\s+Addendum\s*\d*$/i, '').trim();
    const d = (s) => { const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2})(?::\d{2})? ?(AM|PM))?/i); return m ? central(+m[3], +m[1] - 1, +m[2], m[4] ? hour12(m[4], m[6]) : 17, m[5] ? +m[5] : 0) : null; };
    const o = base(src, { ref, title, posted: d(issued), deadline: d(closes), url: `https://${src.org}.ionwave.net/SourcingEvents.aspx?SourceType=1`, summary: type ? `${type}${org && org !== 'Purchasing' && org !== 'Procurement' ? `, ${org}` : ''}` : '' });
    o.type = type || 'Solicitation';
    out.push(o);
  }
  return out;
}

/* ---- KCATA (RideKC): list of bids, newest first; many listed ones are already closed ---- */
const loose = (s) => { // "December 18, 2026 at 2:00 p.m." or "Dec 8, 2025 2:00 pm"
  const m = String(s || '').replace(/&nbsp;/g, ' ').match(/([A-Z][a-z]{2,8})\.? (\d{1,2}),? (\d{4})(?:,? (?:at )?(\d{1,2}):(\d{2}) ?([ap])\.?m)?/i);
  const mo = m ? (MONTHS[m[1].toLowerCase()] ?? MONTHS[m[1].slice(0, 3).toLowerCase()]) : null;
  return m && mo != null ? { y: +m[3], mo, d: +m[2], h: m[4] ? hour12(m[4], m[6]) : 17, mi: m[5] ? +m[5] : 0 } : null;
};
export function parseKcata(html, src, now = Date.now()) {
  const out = [];
  for (const [, href, body] of html.matchAll(/<a href="(\/kcata\/business-procurement\/open-bids\/[^"]+)">\s*<div class="info[^"]*">([\s\S]*?)<\/div>\s*<\/a>/g)) {
    const title = text((body.match(/class="heading[^"]*">([\s\S]*?)<\/p>/) || [])[1]);
    if (!title) continue;
    const details = decode((body.match(/class="text[^"]*">([\s\S]*)/) || [])[1] || '').replace(/<br\s*\/?>/g, '\n');
    const field = (re) => text((details.match(re) || [])[1] || '');
    const opened = loose((body.match(/Opening Date:?\s*([^<]+)/) || [])[1]);
    const close = loose(field(/Closing Date[^:<]*:?\s*(?:<\/strong>)?([^\n]+)/i));
    if (close && opened && close.y < opened.y) close.y = opened.y; // typo'd year on the listing
    const deadline = close ? central(close.y, close.mo, close.d, close.h, close.mi) : null;
    const posted = opened ? central(opened.y, opened.mo, opened.d, 9, 0) : null;
    if (deadline ? new Date(deadline).getTime() < now - 86400e3 : !posted || new Date(posted).getTime() < now - 60 * 86400e3) continue;
    const ref = field(/Bid#\s*(?:<\/strong>)?\s*([^\n]+)/i);
    const type = field(/Opportunity Type:\s*(?:<\/strong>)?\s*([^\n]+)/i);
    const o = base(src, { ref, title, posted, deadline, url: `https://ridekc.org${href}`, summary: [type, field(/Project Initiation:\s*(?:<\/strong>)?\s*([^\n]+)/i) && `Work starts ${field(/Project Initiation:\s*(?:<\/strong>)?\s*([^\n]+)/i).replace(/^Est\.\s*/, 'about ')}`].filter(Boolean).join('. ') });
    if (type) o.type = type;
    out.push(o);
  }
  return out;
}

/* ---- CivicPlus "Bid Postings" pages (Bids.aspx), used by many small cities and counties ---- */
export function parseCivic(html, src, now = Date.now()) {
  const out = [];
  let category = '';
  for (const m of html.matchAll(/<div class="bidsHeader[^"]*">\s*<span>([\s\S]*?)<\/span>|<div class="listItemsRow bid[^"]*">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/g)) {
    if (m[1] != null) { category = text(m[1]); continue; }
    const row = m[2];
    const link = row.match(/<a href="([^"]*bids\.aspx\?bidID=(\d+))"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const spans = [...row.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((x) => text(x[1]));
    const status = spans[spans.indexOf('Closes:') + 1] || '';
    if (/closed|awarded|cancel/i.test(status)) continue;
    const when = spans.find((s) => /^\d{1,2}\/\d{1,2}\/\d{4}/.test(s)) || '';
    const d = when.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2}) ?(AM|PM))?/i);
    const desc = text((row.match(/<br>\s*<span>([\s\S]*?)\[<a/) || [])[1]).replace(/\.{3}$/, '…');
    const bidNo = (row.match(/Bid No\.?:?\s*<\/(?:strong|span)>\s*(?:<span>)?([^<]+)/i) || [])[1];
    const o = base(src, { ref: bidNo ? text(bidNo) : '', title: text(link[3]), summary: [category && `Category: ${category}`, desc].filter(Boolean).join('. '),
      deadline: d ? central(+d[3], +d[1] - 1, +d[2], d[4] ? hour12(d[4], d[6]) : 17, d[5] ? +d[5] : 0) : null,
      url: new URL(link[1].replace(/&amp;/g, '&'), src.url).href });
    o.id = `loc-${src.key}-${link[2]}`;
    // "Open" with no closing date and an old year in the title or number is a stale posting
    const years = `${o.title} ${o.solNumber}`.match(/\b20\d\d\b/g) || [];
    if (!o.deadline && years.length && Math.max(...years.map(Number)) < new Date(now).getFullYear()) continue;
    out.push(o);
  }
  return out;
}

/* ---- MoDOT: current highway letting, Kansas City area counties only ---- */
const KC_COUNTIES = ['JACKSON', 'CLAY', 'PLATTE', 'CASS', 'RAY', 'LAFAYETTE', 'JOHNSON', 'CLINTON', 'BATES'];
export function parseModot(html, src, counties = KC_COUNTIES) {
  const code = (html.match(/Call for (\d{2})(\d{2})(\d{2})/) || []);
  const deadline = code.length ? central(2000 + +code[1], +code[2] - 1, +code[3], 11, 0) : null; // bids due 11:00 a.m. local time
  const want = new Set(counties.map((c) => c.toUpperCase()));
  const out = [];
  for (const m of html.matchAll(/<td>\s*([A-Z]\d{2})\s*<input[\s\S]*?<\/td>\s*<td class="text-left">([\s\S]*?)<\/td>/g)) {
    const call = m[1];
    const jobs = [...m[2].matchAll(/<span>([\s\S]*?)<\/span>/g)].flatMap((x) => text(x[1]).split(/\s+(?=\(\d+\): Job )/));
    const parsed = jobs.map((j) => j.match(/^\(\d+\): Job (\S+) Route (.+?) ([A-Z][A-Z .,'-]+?) County\. (.*)$/)).filter(Boolean);
    const inArea = parsed.filter((p) => p[3].split(/,\s*/).some((c) => want.has(c.trim())));
    if (!inArea.length) continue;
    const first = inArea[0];
    const county = first[3].split(/,\s*/).map((c) => c[0] + c.slice(1).toLowerCase()).join(' and ');
    const what = first[4].replace(/,? the total length of improvement being [\d.]+ miles?\.?$/i, '').replace(/\.$/, '');
    out.push(base(src, {
      ref: `Call ${call} (${parsed.map((p) => p[1]).join(', ')})`,
      title: `${what} (Route ${first[2]}, ${county} County)${parsed.length > 1 ? ` and ${parsed.length - 1} more job${parsed.length > 2 ? 's' : ''}` : ''}`,
      city: '', summary: parsed.map((p) => `${p[4].replace(/\.$/, '')} (Job ${p[1]}, Route ${p[2]}, ${p[3][0] + p[3].slice(1).toLowerCase()} County).`).join(' '), deadline,
      url: 'https://modotweb.modot.mo.gov/BidLettingPlansRoom/Letting',
    }));
    out.at(-1).id = `loc-${src.key}-${code.slice(1).join('')}-${call.toLowerCase()}`;
  }
  return out;
}

/* ---- the list of sources ---- */
export function sources() {
  const list = [
    { key: 'kcmo', name: 'City of Kansas City, Missouri', level: 'City', city: 'Kansas City', state: 'MO', kind: 'bonfire', org: 'kcmo' },
    { key: 'jackson', name: 'Jackson County, Missouri', level: 'County', city: 'Kansas City', state: 'MO', kind: 'bonfire', org: 'jacksongov' },
    { key: 'olathe', name: 'City of Olathe', level: 'City', city: 'Olathe', state: 'KS', kind: 'bonfire', org: 'olatheks' },
    { key: 'jocogov', name: 'Johnson County, Kansas', level: 'County', city: 'Olathe', state: 'KS', kind: 'ionwave', org: 'jocogov' },
    { key: 'nkcschools', name: 'North Kansas City Schools', level: 'School district', city: 'Kansas City', state: 'MO', kind: 'ionwave', org: 'nkcschools' },
    { key: 'olatheschools', name: 'Olathe Public Schools', level: 'School district', city: 'Olathe', state: 'KS', kind: 'ionwave', org: 'olatheschools' },
    { key: 'kcata', name: 'Kansas City Area Transportation Authority (KCATA)', level: 'Transit', city: 'Kansas City', state: 'MO', kind: 'kcata', url: 'https://ridekc.org/kcata/business-procurement/open-bids/' },
    { key: 'casscounty', name: 'Cass County, Missouri', level: 'County', city: 'Harrisonville', state: 'MO', kind: 'civic', url: 'https://www.casscounty.com/Bids.aspx' },
    { key: 'claycounty', name: 'Clay County, Missouri', level: 'County', city: 'Liberty', state: 'MO', kind: 'civic', url: 'https://www.claycountymo.gov/Bids.aspx' },
    { key: 'shawnee', name: 'City of Shawnee', level: 'City', city: 'Shawnee', state: 'KS', kind: 'civic', url: 'https://www.cityofshawnee.org/Bids.aspx' },
    { key: 'bonnersprings', name: 'City of Bonner Springs', level: 'City', city: 'Bonner Springs', state: 'KS', kind: 'civic', url: 'https://www.bonnersprings.org/Bids.aspx' },
    { key: 'edwardsville', name: 'City of Edwardsville', level: 'City', city: 'Edwardsville', state: 'KS', kind: 'civic', url: 'https://www.edwardsvilleks.org/Bids.aspx' },
    { key: 'desoto', name: 'City of De Soto', level: 'City', city: 'De Soto', state: 'KS', kind: 'civic', url: 'https://www.desotoks.us/Bids.aspx' },
    { key: 'lansing', name: 'City of Lansing', level: 'City', city: 'Lansing', state: 'KS', kind: 'civic', url: 'https://www.lansingks.org/Bids.aspx' },
    { key: 'basehor', name: 'City of Basehor', level: 'City', city: 'Basehor', state: 'KS', kind: 'civic', url: 'https://www.cityofbasehor.org/Bids.aspx' },
    { key: 'roelandpark', name: 'City of Roeland Park', level: 'City', city: 'Roeland Park', state: 'KS', kind: 'civic', url: 'https://www.roelandpark.org/Bids.aspx' },
    { key: 'leessummit', name: "City of Lee's Summit", level: 'City', city: "Lee's Summit", state: 'MO', kind: 'leessummit', url: 'https://cityofls.net/procurement-contract-services/solicitation-information' },
    { key: 'wyco', name: 'Unified Government of Wyandotte County/Kansas City, KS', level: 'County', city: 'Kansas City', state: 'KS', kind: 'wyco', url: 'https://purchasing.wycokck.org/eProcurement/Bid_Download.aspx' },
    { key: 'modot', name: 'Missouri Department of Transportation', level: 'State', city: '', state: 'MO', kind: 'modot', url: 'https://modotweb.modot.mo.gov/BidLettingPlansRoom/Letting' },
  ];
  // More Bonfire agencies: BONFIRE_EXTRA="olatheks|City of Olathe|Olathe|KS|City; ..."
  for (const e of String(process.env.BONFIRE_EXTRA || '').split(';').map((s) => s.trim()).filter(Boolean)) {
    const [org, name, city, state, level] = e.split('|').map((s) => s.trim());
    if (/^[a-z0-9-]{2,40}$/.test(org || '') && name) list.push({ key: `bf-${org}`, name, level: level || 'City', city: city || '', state: (state || 'MO').toUpperCase(), kind: 'bonfire', org });
  }
  // More CivicPlus sites: CIVIC_EXTRA="https://www.example.gov/Bids.aspx|Name|City|ST|Level; ..."
  for (const e of String(process.env.CIVIC_EXTRA || '').split(';').map((s) => s.trim()).filter(Boolean)) {
    const [url, name, city, state, level] = e.split('|').map((s) => s.trim());
    if (/^https:\/\/[a-z0-9.-]+\/bids\.aspx$/i.test(url || '') && name) list.push({ key: `cp-${slug(new URL(url).host.replace(/^www\./, ''))}`, name, level: level || 'City', city: city || '', state: (state || 'MO').toUpperCase(), kind: 'civic', url });
  }
  // More IonWave agencies: IONWAVE_EXTRA="org|Name|City|ST|Level; ..."
  for (const e of String(process.env.IONWAVE_EXTRA || '').split(';').map((s) => s.trim()).filter(Boolean)) {
    const [org, name, city, state, level] = e.split('|').map((s) => s.trim());
    if (/^[a-z0-9-]{2,40}$/.test(org || '') && name) list.push({ key: `iw-${org}`, name, level: level || 'City', city: city || '', state: (state || 'KS').toUpperCase(), kind: 'ionwave', org });
  }
  return list;
}

async function pull(src) {
  if (src.kind === 'bonfire') return parseBonfire(await get(`https://${src.org}.bonfirehub.com/opportunities/rss`), src);
  if (src.kind === 'ionwave') return parseIonwave(await get(`https://${src.org}.ionwave.net/SourcingEvents.aspx?SourceType=1`), src);
  if (src.kind === 'kcata') return parseKcata(await get(src.url), src);
  if (src.kind === 'civic') return parseCivic(await get(src.url), src);
  if (src.kind === 'leessummit') return parseLeesSummit(await get(src.url), src);
  if (src.kind === 'wyco') return parseWyco(await get(src.url), src);
  if (src.kind === 'modot') return parseModot(await get(src.url), src, process.env.MODOT_COUNTIES ? process.env.MODOT_COUNTIES.split(',').map((s) => s.trim()) : undefined);
  return [];
}

const srcUrl = (s) => s.url || (s.kind === 'ionwave' ? `https://${s.org}.ionwave.net/SourcingEvents.aspx?SourceType=1` : `https://${s.org}.bonfirehub.com/portal/`);

export async function refreshLocal() {
  const store = db();
  const cache = (await store.get('opps:local')) || { items: [], sources: {} };
  const now = Date.now(), at = new Date().toISOString();
  const items = [], status = {};
  const list = sources();
  const results = await Promise.allSettled(list.map(pull));
  list.forEach((src, i) => {
    const r = results[i];
    if (r.status === 'fulfilled') {
      items.push(...r.value);
      status[src.key] = { name: src.name, url: srcUrl(src), ok: true, count: r.value.length, at };
    } else {
      const kept = cache.items.filter((o) => o.id.startsWith(`loc-${src.key}-`));
      items.push(...kept);
      status[src.key] = { name: src.name, url: srcUrl(src), ok: false, count: kept.length, error: String(r.reason?.message || r.reason).slice(0, 200), at, lastOk: cache.sources?.[src.key]?.ok ? cache.sources[src.key].at : cache.sources?.[src.key]?.lastOk || null };
    }
  });
  const seen = new Set();
  const open = items.filter((o) => (!o.deadline || new Date(o.deadline).getTime() >= now - 86400e3) && !seen.has(o.id) && seen.add(o.id));
  await store.set('opps:local', { items: open, fetchedAt: at, sources: status });
  return { count: open.length, sources: status };
}
