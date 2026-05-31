import type { SqliteDatabase } from '../db/connection.js';
import {
  getTransitRule,
  getVisaRule,
  type VisaRequirement,
} from '../db/visa-rules.js';

export type VisaConfidence = 'human-verified' | 'auto' | 'unknown';

export type VisaCheckOutcome = Readonly<{
  requirement: VisaRequirement;
  notes: string | null;
  source: string;
  sourceUrl: string | null;
  confidence: VisaConfidence;
  maxStayDays: number | null;
  passportValidityMonths: number | null;
  returnTicketRequired: boolean;
  onwardTravelRequired: boolean;
}>;

export type VisaChecker = Readonly<{
  checkVisa: (
    passportCountry: string,
    destinationCountry: string,
    transitCountries?: readonly string[],
  ) => Promise<VisaCheckOutcome>;
}>;

export type VisaCheckerDeps = Readonly<{
  db: SqliteDatabase;
}>;

const missingOutcome: VisaCheckOutcome = Object.freeze({
  requirement: 'visa_required',
  notes: 'no visa rule on record',
  source: 'unknown',
  sourceUrl: null,
  confidence: 'unknown',
  maxStayDays: null,
  passportValidityMonths: null,
  returnTicketRequired: false,
  onwardTravelRequired: false,
});

const baseOutcome = (
  db: SqliteDatabase,
  passport: string,
  destination: string,
): VisaCheckOutcome | null => {
  const row = getVisaRule(db, passport, destination);
  if (!row) return null;
  return Object.freeze({
    requirement: row.requirement,
    notes: row.notes,
    source: row.source,
    sourceUrl: row.source_url,
    confidence: row.verified_by_human === 1 ? 'human-verified' : 'auto',
    maxStayDays: row.max_stay_days,
    passportValidityMonths: row.passport_validity_months,
    returnTicketRequired: row.return_ticket_required === 1,
    onwardTravelRequired: row.onward_travel_required === 1,
  });
};

const blockingTransits = (
  db: SqliteDatabase,
  passport: string,
  transits: readonly string[],
): readonly string[] =>
  transits.reduce<readonly string[]>((acc, code) => {
    const row = getTransitRule(db, passport, code);
    return row && row.transit_visa_required === 1 ? [...acc, code] : acc;
  }, []);

const promoteForTransits = (
  outcome: VisaCheckOutcome,
  blocked: readonly string[],
): VisaCheckOutcome => {
  if (blocked.length === 0) return outcome;
  const transitNote = `transit visa required in ${blocked.join(', ')}`;
  const notes = outcome.notes ? `${outcome.notes} — ${transitNote}` : transitNote;
  return Object.freeze({ ...outcome, requirement: 'visa_required', notes });
};

export const buildVisaChecker = (deps: VisaCheckerDeps): VisaChecker => ({
  checkVisa: async (passport, destination, transits) => {
    const p = passport.toUpperCase();
    const d = destination.toUpperCase();
    const base = baseOutcome(deps.db, p, d) ?? missingOutcome;
    const blocked = blockingTransits(
      deps.db,
      p,
      (transits ?? []).map((c) => c.toUpperCase()),
    );
    return promoteForTransits(base, blocked);
  },
});
