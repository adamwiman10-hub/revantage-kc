import test from 'node:test';
import assert from 'node:assert/strict';
import { stageOf, byLikelyWin, byAskingFirst } from '../netlify/lib/leadorder.mjs';

test('stage: underway or approved, planned, early', () => {
  assert.equal(stageOf({ type: 'Owens Corning plant', tip: 'Hunt Midwest broke ground in Dec 2026' }), 2);
  assert.equal(stageOf({ type: 'Twin Villas', tip: 'Preliminary plat for 116 lots, Planning Commission Dec 22' }), 1);
  assert.equal(stageOf({ type: 'Library facilities plan', tip: 'Long-range master plan; possible bond election in 2027' }), 0);
  assert.equal(stageOf({ type: 'Something' }), 1);
});

test('who to call: accepting bids, then closest to starting, then score', () => {
  const row = (id, lead, score) => ({ lead: { id, ...lead }, score });
  const rows = [
    row('early', { type: 'Concept study for a new campus' }, 95),
    row('planned', { type: 'Rezoning for apartments' }, 90),
    row('ready', { type: 'Apartments', tip: 'Final plat approved' }, 70),
    row('bids', { type: 'Invitation to bid: roof replacement' }, 60),
  ];
  assert.deepEqual(rows.sort(byLikelyWin).map((r) => r.lead.id), ['bids', 'ready', 'planned', 'early']);
});

test('your leads: new quote requests first, then newest', () => {
  const list = [
    { id: 'm2', tag: 'Local Prospect', status: 'new', at: '2026-12-22T10:00:00Z' },
    { id: 'q-old', tag: 'Inbound Quote', status: 'new', at: '2026-12-20T10:00:00Z' },
    { id: 'q-called', tag: 'Inbound Quote', status: 'called', at: '2026-12-22T11:00:00Z' },
    { id: 'm1', tag: 'Local Prospect', status: 'new', at: '2026-12-21T10:00:00Z' },
  ];
  assert.deepEqual(list.sort(byAskingFirst).map((q) => q.id), ['q-old', 'q-called', 'm2', 'm1']);
});
