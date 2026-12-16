// Settings the owner can change in Admin without a Netlify deploy (saves credits).
// Saved in Netlify Blobs (settings:main). A saved value wins over the Netlify
// environment variable with the same name; an empty value goes back to Netlify's.
// Keys and passwords are NOT here: those stay in Netlify environment variables.
import { db } from './core.mjs';

export const SETTINGS = {
  CONTACT_RULES: { label: 'Only show leads that have a phone or email', type: 'bool', on: 'strict', off: 'off' },
  ENRICH_MONTHLY_BUDGET: { label: 'Monthly spending limit for paid lookups, in dollars', type: 'number', def: 10 },
  OWNER_LOOKUPS_PER_CUSTOMER: { label: '"Get owner\'s phone" clicks each customer gets per month', type: 'number', def: 30 },
  OWNER_AUTO: { label: 'Also look up property owners automatically every morning (costs more)', type: 'bool', on: 'yes', off: 'no' },
  SKIPTRACE_DAILY_MAX: { label: 'Most automatic owner lookups per day', type: 'number', def: 25 },
  OUTSCRAPER_TERMS_OK: { label: 'Outscraper license confirmed: I may show its results to paying customers', type: 'bool', on: 'yes', off: 'no' },
  OUTSCRAPER_PAID_OK: { label: 'Allow paid Outscraper use after the free domains each month', type: 'bool', on: 'yes', off: 'no' },
  OUTSCRAPER_MONTHLY_LIMIT: { label: 'Outscraper monthly spending limit, in dollars', type: 'number', def: 20 },
  GOOGLE_MONTHLY_CAP: { label: 'Stop Google lookups at this many a month, for each kind (Google gives 1,000 free of each)', type: 'number', def: 950 },
  GOOGLE_DAILY_PULL: { label: 'New commercial businesses the morning job pulls from Google each day (0 = off)', type: 'number', def: 25 },
  GOOGLE_DAILY_PULL_REQUESTS: { label: 'Most Google searches the morning pull may use each day (each returns up to 20 businesses)', type: 'number', def: 4 },
  APIFY_MONTHLY_LIMIT: { label: 'Apify (any-search import) monthly spending limit, in dollars ($5 is Apify\'s free monthly credit)', type: 'number', def: 5 },
  APIFY_COST_PER_1000: { label: 'Apify price per 1,000 places, in dollars (for the cost estimate)', type: 'number', def: 4 },
  GOOGLE_KEEP_HOURS: { label: 'Hours a Google phone is shown before it is refreshed', type: 'number', def: 24 },
  AUTO_FIRST_BATCH: { label: 'Leads put in a new customer\'s dashboard right after checkout', type: 'number', def: 15 },
  AUTO_LEADS_CAP_LEADS: { label: 'Most matched leads added per month: Leads only plan (0 = no limit)', type: 'number', def: 0 },
  AUTO_LEADS_CAP_STARTER: { label: 'Most matched leads added per month: Starter plan (0 = no limit)', type: 'number', def: 0 },
  AUTO_LEADS_CAP_PROFESSIONAL: { label: 'Most matched leads added per month: Professional plan (0 = no limit)', type: 'number', def: 0 },
  AUTO_LEADS_CAP_ENTERPRISE: { label: 'Most matched leads added per month: Enterprise plan (0 = no limit)', type: 'number', def: 0 },
};

const original = {}; // the Netlify values, before any saved setting
const applied = new Set();
let loadedAt = 0;

export async function applySettings({ force = false } = {}) {
  if (!force && Date.now() - loadedAt < 60e3) return;
  loadedAt = Date.now();
  const saved = (await db().get('settings:main').catch(() => null)) || {};
  for (const k of Object.keys(SETTINGS)) {
    if (!applied.has(k)) original[k] = process.env[k];
    const v = saved[k];
    if (v !== undefined && v !== null && v !== '') { process.env[k] = String(v); applied.add(k); }
    else if (applied.has(k)) { if (original[k] === undefined) delete process.env[k]; else process.env[k] = original[k]; applied.delete(k); }
  }
}

export async function settingsView() {
  await applySettings({ force: true });
  const saved = (await db().get('settings:main').catch(() => null)) || {};
  return Object.entries(SETTINGS).map(([key, s]) => {
    const now = process.env[key] ?? '';
    return { key, label: s.label, type: s.type, saved: saved[key] ?? '', netlify: original[key] ?? '',
      value: s.type === 'bool' ? new RegExp(`^(${s.on}|yes|true|1|on)$`, 'i').test(now) : (now === '' ? s.def : Number(now)) };
  });
}

export async function saveSettings(input = {}) {
  const store = db();
  const cur = (await store.get('settings:main')) || {};
  for (const [key, s] of Object.entries(SETTINGS)) {
    if (!(key in input)) continue;
    const v = input[key];
    if (v === '' || v === null) { delete cur[key]; continue; }
    if (s.type === 'bool') cur[key] = v === true || /^(true|yes|on|1)$/i.test(String(v)) ? s.on : s.off;
    else {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 100000) throw new Error(`${s.label}: enter a number from 0 to 100000.`);
      cur[key] = String(n);
    }
  }
  cur.updatedAt = new Date().toISOString();
  await store.set('settings:main', cur);
  return settingsView();
}
