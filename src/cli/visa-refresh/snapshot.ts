import {
  TransitRuleRowSchema,
  VisaRuleRowSchema,
  type TransitRuleRow,
  type VisaRuleRow,
} from '../../db/visa-rules.js';
import { openDatabase, type SqliteDatabase } from '../../db/connection.js';
import { runMigrations } from '../../db/migrate.js';

const SELECT_VISA = `
  SELECT passport_country, destination_country, requirement,
         max_stay_days, passport_validity_months,
         return_ticket_required, onward_travel_required,
         source, source_url, last_verified_at, verified_by_human, notes
  FROM visa_rules
  ORDER BY passport_country, destination_country
`;

const SELECT_TRANSIT = `
  SELECT passport_country, transit_country, transit_visa_required,
         airside_transit_allowed, max_transit_hours,
         source, source_url, last_verified_at, verified_by_human, notes
  FROM transit_rules
  ORDER BY passport_country, transit_country
`;

const INSERT_VISA = `
  INSERT INTO visa_rules
    (passport_country, destination_country, requirement,
     max_stay_days, passport_validity_months,
     return_ticket_required, onward_travel_required,
     source, source_url, last_verified_at, verified_by_human, notes)
  VALUES
    (@passport_country, @destination_country, @requirement,
     @max_stay_days, @passport_validity_months,
     @return_ticket_required, @onward_travel_required,
     @source, @source_url, @last_verified_at, @verified_by_human, @notes)
`;

const INSERT_TRANSIT = `
  INSERT INTO transit_rules
    (passport_country, transit_country, transit_visa_required,
     airside_transit_allowed, max_transit_hours,
     source, source_url, last_verified_at, verified_by_human, notes)
  VALUES
    (@passport_country, @transit_country, @transit_visa_required,
     @airside_transit_allowed, @max_transit_hours,
     @source, @source_url, @last_verified_at, @verified_by_human, @notes)
`;

export const listLiveVisaRules = (db: SqliteDatabase): readonly VisaRuleRow[] => {
  const rows = db.prepare(SELECT_VISA).all() as readonly VisaRuleRow[];
  return rows.map((r) => VisaRuleRowSchema.parse(r));
};

export const listLiveTransitRules = (
  db: SqliteDatabase,
): readonly TransitRuleRow[] => {
  const rows = db.prepare(SELECT_TRANSIT).all() as readonly TransitRuleRow[];
  return rows.map((r) => TransitRuleRowSchema.parse(r));
};

const copyCountryMeta = (live: SqliteDatabase, scratch: SqliteDatabase): void => {
  const rows = live.prepare('SELECT iso2, name, region FROM country_meta').all();
  const stmt = scratch.prepare(
    'INSERT OR IGNORE INTO country_meta (iso2, name, region) VALUES (?, ?, ?)',
  );
  const tx = scratch.transaction((batch: readonly { iso2: string; name: string; region: string }[]) => {
    batch.forEach((r) => stmt.run(r.iso2, r.name, r.region));
  });
  tx(rows as readonly { iso2: string; name: string; region: string }[]);
};

const copyVisaRules = (live: SqliteDatabase, scratch: SqliteDatabase): void => {
  const rows = listLiveVisaRules(live);
  const stmt = scratch.prepare(INSERT_VISA);
  const tx = scratch.transaction((batch: readonly VisaRuleRow[]) => {
    batch.forEach((r) => stmt.run(r));
  });
  tx(rows);
};

const copyTransitRules = (live: SqliteDatabase, scratch: SqliteDatabase): void => {
  const rows = listLiveTransitRules(live);
  const stmt = scratch.prepare(INSERT_TRANSIT);
  const tx = scratch.transaction((batch: readonly TransitRuleRow[]) => {
    batch.forEach((r) => stmt.run(r));
  });
  tx(rows);
};

const copyIngestPages = (live: SqliteDatabase, scratch: SqliteDatabase): void => {
  const rows = live
    .prepare('SELECT passport_iso2, source_url, etag, content_hash, last_run_at FROM visa_ingest_pages')
    .all() as readonly { passport_iso2: string; source_url: string; etag: string | null; content_hash: string; last_run_at: string }[];
  const stmt = scratch.prepare(
    'INSERT INTO visa_ingest_pages (passport_iso2, source_url, etag, content_hash, last_run_at) VALUES (?, ?, ?, ?, ?)',
  );
  const tx = scratch.transaction((batch: typeof rows) => {
    batch.forEach((r) => stmt.run(r.passport_iso2, r.source_url, r.etag, r.content_hash, r.last_run_at));
  });
  tx(rows);
};

export const cloneToScratch = (live: SqliteDatabase): SqliteDatabase => {
  const scratch = openDatabase(':memory:');
  runMigrations(scratch);
  copyCountryMeta(live, scratch);
  copyVisaRules(live, scratch);
  copyTransitRules(live, scratch);
  copyIngestPages(live, scratch);
  return scratch;
};
