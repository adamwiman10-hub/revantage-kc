// Which trades an uploaded project lead needs.
// Researched leads are uploaded with one trade, usually "construction", but a new
// subdivision also needs roofing, concrete, HVAC, electrical and more. fitTrades()
// reads the project description and adds the trades that kind of project hires,
// so customers in those trades see it too. Only general "construction" Local
// Prospect uploads are widened; city records, quote requests and trade-specific
// uploads ("Roofing: ...") keep the trades they came with.

const CORE = ['construction', 'roofing', 'concrete', 'hvac', 'electrical'];
const KINDS = [
  [/subdivision|\bplat\b|single[- ]family|\blots\b|villa|duplex|townhome|home builder|\bhomes\b|parade of homes|model home/, [...CORE, 'excavation', 'landscaping', 'masonry', 'cabinets', 'cleaning', 'pest']],
  [/apartment|multifamily|multi-family|\bunits\b|senior living/, [...CORE, 'excavation', 'landscaping', 'masonry', 'cabinets', 'cleaning', 'pest', 'security']],
  [/school|\busd\b|district|college|university|campus|elementary/, [...CORE, 'security', 'cleaning', 'landscaping', 'masonry']],
  [/warehouse|industrial|distribution|logistics|manufactur|\bflex\b/, [...CORE, 'excavation', 'security', 'cleaning']],
  [/restaurant|retail|\bstore\b|shopping|grocery|coffee|\bbar\b|drive-thru|car wash|gas station|convenience/, [...CORE, 'cabinets', 'cleaning', 'security', 'pest']],
  [/medical|clinic|hospital|health|dental|veterinar|care center/, ['construction', 'hvac', 'electrical', 'cabinets', 'cleaning', 'security']],
  [/church|ministr|nonprofit|charit|shelter|habitat/, ['construction', 'roofing', 'hvac', 'electrical', 'cleaning']],
  [/city hall|fire station|police|library|\bpark\b|public works|county|transit|justice center/, [...CORE, 'security', 'cleaning', 'landscaping']],
  [/office|commercial|\bbank\b|hotel|mixed[- ]use/, ['construction', 'hvac', 'electrical', 'cabinets', 'cleaning', 'security']],
];

const widen = (l) => l?.uploaded && l.tag === 'Local Prospect' && (l.trades || []).length === 1 && l.trades[0] === 'construction';

export function fitTrades(l) {
  const base = l?.trades || [];
  if (!widen(l)) return base;
  const text = `${l.type || ''} ${l.tip || ''} ${l.title || ''}`.toLowerCase();
  const hit = KINDS.find(([re]) => re.test(text));
  return hit ? [...new Set([...base, ...hit[1]])] : base;
}

// The same project can be uploaded twice: a general lead and a trade copy
// ("Roofing: Owens Corning plant ..."). This key matches the two.
const TRADE_PREFIX = /^(roofing|hvac|plumbing(?: &| and)? hvac|electrical|concrete|landscaping|excavation|masonry|cleaning|cabinets|security|pest control)[^:]*:\s*/i;
export const projectKey = (l) => String(l?.type || '').replace(TRADE_PREFIX, '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
