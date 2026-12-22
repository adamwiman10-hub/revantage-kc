import test from 'node:test';
import assert from 'node:assert/strict';
import { fitTrades, projectKey } from '../netlify/lib/tradefit.mjs';
import { leadsFor } from '../netlify/lib/emails.mjs';

const up = (o) => ({ uploaded: true, tag: 'Local Prospect', trades: ['construction'], ...o });

test('general construction uploads reach the trades the project needs', () => {
  const sub = up({ id: 'a', type: 'Sunflower Twin Villas: 116 lots / 232 duplex units', tip: 'Preliminary plat for 116 lots' });
  const t = fitTrades(sub);
  for (const x of ['construction', 'roofing', 'concrete', 'hvac', 'electrical', 'landscaping', 'cleaning']) assert.ok(t.includes(x), x);
  assert.equal(t[0], 'construction');
  assert.ok(t.indexOf('roofing') < 3, 'roofing counts as a main trade for a subdivision');
  assert.equal(leadsFor({ industry: 'roofing' }, [sub]).length, 1);
  assert.equal(leadsFor({ industry: 'facilities' }, [sub]).length, 1, 'facilities customers get cleaning leads');
});

test('city records, quote requests and trade copies keep their own trades', () => {
  assert.deepEqual(fitTrades({ trades: ['construction'], type: 'New home being built' }), ['construction']);
  assert.deepEqual(fitTrades(up({ tag: 'Inbound Quote', type: 'New subdivision' })), ['construction']);
  assert.deepEqual(fitTrades(up({ trades: ['roofing'], type: 'Roofing: new apartments' })), ['roofing']);
  assert.deepEqual(fitTrades(up({ type: 'Something unclear' })), ['construction']);
});

test('one card per project when a trade copy exists', () => {
  const gen = up({ id: 'g', type: 'Owens Corning plant: Hunt Midwest Logistics VII', tip: 'industrial building' });
  const roof = up({ id: 'r', trades: ['roofing'], type: 'Roofing: Owens Corning plant: Hunt Midwest Logistics VII', tip: 'Roofing angle' });
  assert.equal(projectKey(gen), projectKey(roof));
  assert.deepEqual(leadsFor({ industry: 'roofing' }, [gen, roof]).map((l) => l.id), ['r']);
  assert.deepEqual(leadsFor({ industry: 'construction' }, [gen, roof]).map((l) => l.id), ['g']);
  assert.deepEqual(leadsFor({ industry: 'hvac' }, [gen, roof]).map((l) => l.id), ['g']);
});
