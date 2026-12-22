// The order customers see leads in: the jobs they are most likely to win first.
//  1. Accepting bids: someone asked for bids or quotes.
//  2. How close the work is: underway or approved before planned, planned before early ideas.
//  3. The match score (trade, services, location, how new, size).
//  4. Who there is to call (phone and email before phone only), then newest.
import { hiringStatus } from './enrich.mjs';
import { contactRank } from './reach.mjs';

const READY = /under construction|broke ground|breaking ground|groundbreaking|construction (?:starts|started|begins|underway)|final plat|building permit|permit (?:issued|approved)|tenant finish|\bapproved\b|accepting bids|bids? due|\brfp\b|\brfq\b|invitation to bid|certificate of occupancy|being built|being torn down|repair order|must repair/i;
const PLANNED = /preliminary plat|site plan|development plan|rezon|planning commission|city council|special use|proposed|plans? (?:filed|submitted)|application|new project planned|subdivision planned|plat\b/i;
const EARLY = /concept|feasibility|study|campaign|fundrais|future phase|long[- ]range|master plan|bond (?:issue|election|vote)|considering|exploring/i;

// 2 = work is underway or approved, 1 = planned, 0 = early idea.
export function stageOf(l) {
  const text = `${l?.type || ''} ${l?.tip || ''} ${l?.detail || ''}`;
  if (READY.test(text)) return 2;
  if (EARLY.test(text) && !PLANNED.test(text)) return 0;
  return 1;
}

export const bidding = (l) => (hiringStatus(l).status === 'confirmed' ? 1 : 0);

// Sorts ranked rows ({ lead, score }) best first.
export function byLikelyWin(a, b) {
  return bidding(b.lead) - bidding(a.lead)
    || stageOf(b.lead) - stageOf(a.lead)
    || b.score - a.score
    || contactRank(b.lead) - contactRank(a.lead)
    || String(b.lead.date || '').localeCompare(String(a.lead.date || ''));
}

// "Your leads": people asking for a quote right now come first while they are new, then newest first.
const ASKING = new Set(['Inbound Quote']);
export function byAskingFirst(a, b) {
  const ask = (q) => (ASKING.has(q.tag) && q.status === 'new' ? 1 : 0);
  return ask(b) - ask(a) || String(b.at || '').localeCompare(String(a.at || ''));
}
