import { z } from 'zod';
import type { SqliteDatabase } from './connection.js';

export const VisaRequirementSchema = z.enum([
  'visa_free',
  'visa_on_arrival',
  'e_visa',
  'visa_required',
  'no_entry',
]);

export type VisaRequirement = z.infer<typeof VisaRequirementSchema>;

const Bool01 = z.union([z.literal(0), z.literal(1)]);

export const VisaRuleRowSchema = z.object({
  passport_country: z.string().length(2),
  destination_country: z.string().length(2),
  requirement: VisaRequirementSchema,
  max_stay_days: z.number().int().nullable(),
  passport_validity_months: z.number().int().nullable(),
  return_ticket_required: Bool01,
  onward_travel_required: Bool01,
  source: z.string().min(1),
  source_url: z.string().nullable(),
  last_verified_at: z.string().min(1),
  verified_by_human: Bool01,
  notes: z.string().nullable(),
});

export type VisaRuleRow = z.infer<typeof VisaRuleRowSchema>;

export type VisaRuleInput = Readonly<{
  passportCountry: string;
  destinationCountry: string;
  requirement: VisaRequirement;
  maxStayDays: number | null;
  passportValidityMonths: number | null;
  returnTicketRequired: boolean;
  onwardTravelRequired: boolean;
  source: string;
  sourceUrl: string | null;
  lastVerifiedAt?: string;
  verifiedByHuman?: boolean;
  notes: string | null;
}>;

export const TransitRuleRowSchema = z.object({
  passport_country: z.string().length(2),
  transit_country: z.string().length(2),
  transit_visa_required: Bool01,
  airside_transit_allowed: Bool01,
  max_transit_hours: z.number().int().nullable(),
  source: z.string().min(1),
  source_url: z.string().nullable(),
  last_verified_at: z.string().min(1),
  verified_by_human: Bool01,
  notes: z.string().nullable(),
});

export type TransitRuleRow = z.infer<typeof TransitRuleRowSchema>;

export type TransitRuleInput = Readonly<{
  passportCountry: string;
  transitCountry: string;
  transitVisaRequired: boolean;
  airsideTransitAllowed?: boolean;
  maxTransitHours: number | null;
  source: string;
  sourceUrl: string | null;
  lastVerifiedAt?: string;
  verifiedByHuman?: boolean;
  notes: string | null;
}>;

const boolToInt = (v: boolean): 0 | 1 => (v ? 1 : 0);

const SELECT_VISA = `
  SELECT passport_country, destination_country, requirement,
         max_stay_days, passport_validity_months,
         return_ticket_required, onward_travel_required,
         source, source_url, last_verified_at, verified_by_human, notes
  FROM visa_rules
`;

const SELECT_TRANSIT = `
  SELECT passport_country, transit_country, transit_visa_required,
         airside_transit_allowed, max_transit_hours,
         source, source_url, last_verified_at, verified_by_human, notes
  FROM transit_rules
`;

const buildInsert = (table: string, cols: readonly [string, unknown][]): string => {
  const names = cols.map(([k]) => k).join(', ');
  const placeholders = cols.map(([k]) => `@${k}`).join(', ');
  return `INSERT INTO ${table} (${names}) VALUES (${placeholders})`;
};

const visaCols = (input: VisaRuleInput): readonly [string, unknown][] => {
  const base: readonly [string, unknown][] = [
    ['passport_country', input.passportCountry],
    ['destination_country', input.destinationCountry],
    ['requirement', input.requirement],
    ['max_stay_days', input.maxStayDays],
    ['passport_validity_months', input.passportValidityMonths],
    ['return_ticket_required', boolToInt(input.returnTicketRequired)],
    ['onward_travel_required', boolToInt(input.onwardTravelRequired)],
    ['source', input.source],
    ['source_url', input.sourceUrl],
    ['notes', input.notes],
  ];
  const optional: readonly [string, unknown][] = [
    ...(input.lastVerifiedAt === undefined ? [] : [['last_verified_at', input.lastVerifiedAt] as [string, unknown]]),
    ...(input.verifiedByHuman === undefined ? [] : [['verified_by_human', boolToInt(input.verifiedByHuman)] as [string, unknown]]),
  ];
  return [...base, ...optional];
};

export const insertVisaRule = (db: SqliteDatabase, input: VisaRuleInput): VisaRuleRow => {
  const cols = visaCols(input);
  const sql = buildInsert('visa_rules', cols);
  const params = Object.fromEntries(cols);
  db.prepare(sql).run(params);
  return getVisaRule(db, input.passportCountry, input.destinationCountry) as VisaRuleRow;
};

export const getVisaRule = (
  db: SqliteDatabase,
  passportCountry: string,
  destinationCountry: string,
): VisaRuleRow | null => {
  const row = db
    .prepare(`${SELECT_VISA} WHERE passport_country = ? AND destination_country = ?`)
    .get(passportCountry, destinationCountry) as VisaRuleRow | undefined;
  return row ? VisaRuleRowSchema.parse(row) : null;
};

const transitCols = (input: TransitRuleInput): readonly [string, unknown][] => {
  const base: readonly [string, unknown][] = [
    ['passport_country', input.passportCountry],
    ['transit_country', input.transitCountry],
    ['transit_visa_required', boolToInt(input.transitVisaRequired)],
    ['max_transit_hours', input.maxTransitHours],
    ['source', input.source],
    ['source_url', input.sourceUrl],
    ['notes', input.notes],
  ];
  const optional: readonly [string, unknown][] = [
    ...(input.airsideTransitAllowed === undefined ? [] : [['airside_transit_allowed', boolToInt(input.airsideTransitAllowed)] as [string, unknown]]),
    ...(input.lastVerifiedAt === undefined ? [] : [['last_verified_at', input.lastVerifiedAt] as [string, unknown]]),
    ...(input.verifiedByHuman === undefined ? [] : [['verified_by_human', boolToInt(input.verifiedByHuman)] as [string, unknown]]),
  ];
  return [...base, ...optional];
};

export const insertTransitRule = (
  db: SqliteDatabase,
  input: TransitRuleInput,
): TransitRuleRow => {
  const cols = transitCols(input);
  const sql = buildInsert('transit_rules', cols);
  const params = Object.fromEntries(cols);
  db.prepare(sql).run(params);
  return getTransitRule(db, input.passportCountry, input.transitCountry) as TransitRuleRow;
};

export const getTransitRule = (
  db: SqliteDatabase,
  passportCountry: string,
  transitCountry: string,
): TransitRuleRow | null => {
  const row = db
    .prepare(`${SELECT_TRANSIT} WHERE passport_country = ? AND transit_country = ?`)
    .get(passportCountry, transitCountry) as TransitRuleRow | undefined;
  return row ? TransitRuleRowSchema.parse(row) : null;
};
