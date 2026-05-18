import type { SqliteDatabase } from './connection.js';
import type { VisaRuleRow } from './visa-rules.js';
import type { NormalizedRow } from '../services/visa-ingest/types.js';

export type UpsertKind = 'inserted' | 'changed' | 'unchanged';

const AUTO_SOURCE = 'wikipedia';

const boolToInt = (v: boolean): 0 | 1 => (v ? 1 : 0);

const INSERT_SQL = `
  INSERT INTO visa_rules
    (passport_country, destination_country, requirement,
     max_stay_days, passport_validity_months,
     return_ticket_required, onward_travel_required,
     source, source_url, last_verified_at, verified_by_human, notes)
  VALUES
    (@passport_country, @destination_country, @requirement,
     @max_stay_days, @passport_validity_months,
     @return_ticket_required, @onward_travel_required,
     @source, @source_url, @last_verified_at, 0, @notes)
`;

const UPDATE_FULL_SQL = `
  UPDATE visa_rules
     SET requirement = @requirement,
         max_stay_days = @max_stay_days,
         passport_validity_months = @passport_validity_months,
         return_ticket_required = @return_ticket_required,
         onward_travel_required = @onward_travel_required,
         source = @source,
         source_url = @source_url,
         last_verified_at = @last_verified_at,
         notes = @notes
   WHERE passport_country = @passport_country
     AND destination_country = @destination_country
`;

const UPDATE_TOUCH_SQL = `
  UPDATE visa_rules
     SET last_verified_at = @last_verified_at
   WHERE passport_country = @passport_country
     AND destination_country = @destination_country
`;

const sameData = (existing: VisaRuleRow, row: NormalizedRow): boolean =>
  existing.requirement === row.requirement &&
  existing.max_stay_days === row.maxStayDays &&
  existing.passport_validity_months === row.passportValidityMonths &&
  existing.return_ticket_required === boolToInt(row.returnTicketRequired) &&
  existing.onward_travel_required === boolToInt(row.onwardTravelRequired) &&
  existing.source === AUTO_SOURCE &&
  existing.source_url === row.sourceUrl &&
  existing.notes === row.notes;

const params = (row: NormalizedRow, nowIso: string): Readonly<Record<string, unknown>> => ({
  passport_country: row.passportCountry,
  destination_country: row.destinationCountry,
  requirement: row.requirement,
  max_stay_days: row.maxStayDays,
  passport_validity_months: row.passportValidityMonths,
  return_ticket_required: boolToInt(row.returnTicketRequired),
  onward_travel_required: boolToInt(row.onwardTravelRequired),
  source: AUTO_SOURCE,
  source_url: row.sourceUrl,
  last_verified_at: nowIso,
  notes: row.notes,
});

export const upsertVisaRuleAutomated = (
  db: SqliteDatabase,
  existing: VisaRuleRow | null,
  row: NormalizedRow,
  now: Date,
): UpsertKind => {
  const p = params(row, now.toISOString());
  if (!existing) {
    db.prepare(INSERT_SQL).run(p);
    return 'inserted';
  }
  if (sameData(existing, row)) {
    db.prepare(UPDATE_TOUCH_SQL).run({
      passport_country: row.passportCountry,
      destination_country: row.destinationCountry,
      last_verified_at: now.toISOString(),
    });
    return 'unchanged';
  }
  db.prepare(UPDATE_FULL_SQL).run(p);
  return 'changed';
};
