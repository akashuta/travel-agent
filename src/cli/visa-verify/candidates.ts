import type { SqliteDatabase } from '../../db/connection.js';
import { getVisaRule, type VisaRuleRow } from '../../db/visa-rules.js';
import { resolveDestinationCountry } from './destination.js';

export const FALLBACK_PASSPORTS: readonly string[] = [
  'BY', 'DE', 'ES', 'FR', 'MX', 'NO', 'PL', 'PT', 'RS', 'TR', 'UA', 'US',
];

export type Candidate = Readonly<{
  passportCountry: string;
  destinationCountry: string;
  bookingCount: number;
  existingRow: VisaRuleRow | null;
}>;

export type CandidateDeps = Readonly<{
  db: SqliteDatabase;
  topN: number;
  fallbackPassports: readonly string[];
}>;

type BookingDestRow = { readonly passport_country: string; readonly destination: string };

const groupKey = (passport: string, destination: string): string => `${passport}|${destination}`;

const countBookings = (
  rows: readonly BookingDestRow[],
): ReadonlyMap<string, { readonly passport: string; readonly dest: string; readonly count: number }> =>
  rows.reduce((acc, row) => {
    const dest = resolveDestinationCountry(row.destination);
    if (!dest) return acc;
    const key = groupKey(row.passport_country, dest);
    const prev = acc.get(key);
    const next = { passport: row.passport_country, dest, count: (prev?.count ?? 0) + 1 };
    return new Map(acc).set(key, next);
  }, new Map<string, { passport: string; dest: string; count: number }>());

const isT1Verified = (row: VisaRuleRow | null): boolean =>
  row !== null && row.verified_by_human === 1;

const toCandidate = (
  db: SqliteDatabase,
  passport: string,
  dest: string,
  count: number,
): Candidate => ({
  passportCountry: passport,
  destinationCountry: dest,
  bookingCount: count,
  existingRow: getVisaRule(db, passport, dest),
});

type BookingsResult = Readonly<{ hasResolvable: boolean; candidates: readonly Candidate[] }>;

const fromBookings = (deps: CandidateDeps): BookingsResult => {
  const rows = deps.db
    .prepare('SELECT passport_country, destination FROM bookings')
    .all() as readonly BookingDestRow[];
  const grouped = countBookings(rows);
  const hasResolvable = grouped.size > 0;
  const candidates = Array.from(grouped.values())
    .map((g) => toCandidate(deps.db, g.passport, g.dest, g.count))
    .filter((c) => !isT1Verified(c.existingRow));
  const sorted = [...candidates].sort((a, b) => {
    if (b.bookingCount !== a.bookingCount) return b.bookingCount - a.bookingCount;
    if (a.passportCountry !== b.passportCountry) {
      return a.passportCountry.localeCompare(b.passportCountry);
    }
    return a.destinationCountry.localeCompare(b.destinationCountry);
  });
  return { hasResolvable, candidates: sorted.slice(0, deps.topN) };
};

const crossProduct = (codes: readonly string[]): readonly { p: string; d: string }[] =>
  codes.flatMap((p) => codes.filter((d) => d !== p).map((d) => ({ p, d })));

const fromFallback = (deps: CandidateDeps): readonly Candidate[] => {
  const sortedSeeds = [...deps.fallbackPassports].sort((a, b) => a.localeCompare(b));
  const pairs = crossProduct(sortedSeeds);
  const candidates = pairs
    .map(({ p, d }) => toCandidate(deps.db, p, d, 0))
    .filter((c) => !isT1Verified(c.existingRow));
  const sorted = [...candidates].sort((a, b) => {
    if (a.passportCountry !== b.passportCountry) {
      return a.passportCountry.localeCompare(b.passportCountry);
    }
    return a.destinationCountry.localeCompare(b.destinationCountry);
  });
  return sorted.slice(0, deps.topN);
};

export const buildCandidates = (deps: CandidateDeps): readonly Candidate[] => {
  const fromBk = fromBookings(deps);
  if (fromBk.hasResolvable) return fromBk.candidates;
  return fromFallback(deps);
};
