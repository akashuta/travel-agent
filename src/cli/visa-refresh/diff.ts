import type { TransitRuleRow, VisaRuleRow } from '../../db/visa-rules.js';

export type Change<T> = Readonly<{ before: T; after: T }>;

export type Diff<T> = Readonly<{
  added: readonly T[];
  changed: readonly Change<T>[];
  removed: readonly T[];
}>;

const VISA_FIELDS: readonly (keyof VisaRuleRow)[] = [
  'requirement',
  'max_stay_days',
  'passport_validity_months',
  'return_ticket_required',
  'onward_travel_required',
  'source',
  'source_url',
  'notes',
];

const TRANSIT_FIELDS: readonly (keyof TransitRuleRow)[] = [
  'transit_visa_required',
  'airside_transit_allowed',
  'max_transit_hours',
  'source',
  'source_url',
  'notes',
];

const visaKey = (r: VisaRuleRow): string =>
  `${r.passport_country}|${r.destination_country}`;

const transitKey = (r: TransitRuleRow): string =>
  `${r.passport_country}|${r.transit_country}`;

const fieldsEqual = <T>(a: T, b: T, fields: readonly (keyof T)[]): boolean =>
  fields.every((f) => a[f] === b[f]);

const toMap = <T>(rows: readonly T[], keyOf: (r: T) => string): ReadonlyMap<string, T> =>
  new Map(rows.map((r) => [keyOf(r), r]));

const sortByKey = <T>(rows: readonly T[], keyOf: (r: T) => string): readonly T[] =>
  [...rows].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));

const computeDiff = <T extends { verified_by_human: 0 | 1 }>(
  live: readonly T[],
  next: readonly T[],
  keyOf: (r: T) => string,
  fields: readonly (keyof T)[],
): Diff<T> => {
  const liveMap = toMap(live, keyOf);
  const nextMap = toMap(next, keyOf);
  const added = next.filter((r) => !liveMap.has(keyOf(r)));
  const removed = live.filter(
    (r) => !nextMap.has(keyOf(r)) && r.verified_by_human === 0,
  );
  const changed = next.flatMap<Change<T>>((after) => {
    const before = liveMap.get(keyOf(after));
    if (!before) return [];
    return fieldsEqual(before, after, fields) ? [] : [{ before, after }];
  });
  return Object.freeze({
    added: sortByKey(added, keyOf),
    changed: [...changed].sort((a, b) =>
      keyOf(a.after).localeCompare(keyOf(b.after)),
    ),
    removed: sortByKey(removed, keyOf),
  });
};

export const diffVisaRules = (
  live: readonly VisaRuleRow[],
  next: readonly VisaRuleRow[],
): Diff<VisaRuleRow> => computeDiff(live, next, visaKey, VISA_FIELDS);

export const diffTransitRules = (
  live: readonly TransitRuleRow[],
  next: readonly TransitRuleRow[],
): Diff<TransitRuleRow> => computeDiff(live, next, transitKey, TRANSIT_FIELDS);
