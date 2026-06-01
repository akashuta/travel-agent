// Seed the transit_rules table from data/transit-rules-seed.json (idempotent upsert).
//
// Usage:
//   node scripts/seed-transit-rules.mjs            # uses ./data/travel.sqlite
//   DB_PATH=/path/to/db.sqlite node scripts/seed-transit-rules.mjs
//
// Rows are auto-derived (verified_by_human = 0) from known airport-transit-visa
// frameworks (US no-transit-zone, Schengen ATV, UK DATV, Canada, Gulf/CN airside)
// plus real transit notes extracted from visa_rules. Safe to re-run; existing
// (passport_country, transit_country) pairs are replaced.

import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.DB_PATH ? resolve(process.env.DB_PATH) : join(repoRoot, 'data', 'travel.sqlite');
const seedPath = join(repoRoot, 'scripts', 'transit-rules-seed.json');

const rows = JSON.parse(readFileSync(seedPath, 'utf8'));
const db = new Database(dbPath);

const hasTable = db
  .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='transit_rules'")
  .get();
if (!hasTable) {
  console.error(
    `transit_rules table not found in ${dbPath}. Run the app once (migrations) or apply migration 0004 first.`,
  );
  process.exit(1);
}

const now = new Date().toISOString();
const upsert = db.prepare(
  `INSERT INTO transit_rules
     (passport_country, transit_country, transit_visa_required, airside_transit_allowed,
      max_transit_hours, source, source_url, last_verified_at, verified_by_human, notes)
   VALUES
     (@passport_country, @transit_country, @transit_visa_required, @airside_transit_allowed,
      @max_transit_hours, @source, NULL, @last_verified_at, 0, @notes)
   ON CONFLICT(passport_country, transit_country) DO UPDATE SET
     transit_visa_required   = excluded.transit_visa_required,
     airside_transit_allowed = excluded.airside_transit_allowed,
     max_transit_hours       = excluded.max_transit_hours,
     source                  = excluded.source,
     last_verified_at        = excluded.last_verified_at,
     notes                   = excluded.notes`,
);

const runAll = db.transaction((items) => {
  for (const r of items) {
    upsert.run({
      passport_country: String(r.passport_country).toUpperCase(),
      transit_country: String(r.transit_country).toUpperCase(),
      transit_visa_required: r.transit_visa_required ? 1 : 0,
      airside_transit_allowed: r.airside_transit_allowed ? 1 : 0,
      max_transit_hours: Number.isInteger(r.max_transit_hours) ? r.max_transit_hours : null,
      source: r.source || 'framework:airside-default',
      last_verified_at: now,
      notes: r.notes || null,
    });
  }
});

runAll(rows);

const total = db.prepare('SELECT COUNT(*) c FROM transit_rules').get().c;
const required = db.prepare('SELECT COUNT(*) c FROM transit_rules WHERE transit_visa_required = 1').get().c;
console.log(`Seeded transit_rules into ${dbPath}`);
console.log(`  rows in file: ${rows.length}`);
console.log(`  total in table: ${total} (transit_visa_required=1: ${required})`);
db.close();
