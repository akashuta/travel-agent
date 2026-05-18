import { describe, expect, it } from 'vitest';
import { freshTempDb, sampleBooking } from '../../db/helpers.js';
import { insertBooking } from '../../../src/db/queries.js';
import { insertVisaRule, type VisaRuleInput } from '../../../src/db/visa-rules.js';
import {
  buildCandidates,
  FALLBACK_PASSPORTS,
} from '../../../src/cli/visa-verify/candidates.js';

const seedBooking = (
  db: ReturnType<typeof freshTempDb>['db'],
  passportCountry: string,
  destination: string,
  bookingId: string,
): void => {
  insertBooking(db, sampleBooking({ bookingId, passportCountry, destination }));
};

const verifiedRule = (overrides: Partial<VisaRuleInput>): VisaRuleInput => ({
  passportCountry: 'UA',
  destinationCountry: 'TR',
  requirement: 'visa_free',
  maxStayDays: 90,
  passportValidityMonths: 6,
  returnTicketRequired: false,
  onwardTravelRequired: false,
  source: 'manual:U1',
  sourceUrl: null,
  lastVerifiedAt: '2026-05-18T00:00:00.000Z',
  verifiedByHuman: true,
  notes: null,
  ...overrides,
});

describe('buildCandidates — bookings-driven', () => {
  it('groups by (passport, destinationCountry) and sorts by count desc', () => {
    const { db } = freshTempDb();
    seedBooking(db, 'UA', 'Lisbon', 'b1');
    seedBooking(db, 'UA', 'Lisbon', 'b2');
    seedBooking(db, 'UA', 'Lisbon', 'b3');
    seedBooking(db, 'PL', 'Istanbul', 'b4');
    seedBooking(db, 'PL', 'Istanbul', 'b5');
    seedBooking(db, 'DE', 'Madrid', 'b6');

    const out = buildCandidates({ db, topN: 10, fallbackPassports: FALLBACK_PASSPORTS });
    expect(out.map((c) => `${c.passportCountry}->${c.destinationCountry}=${c.bookingCount}`)).toEqual([
      'UA->PT=3',
      'PL->TR=2',
      'DE->ES=1',
    ]);
  });

  it('skips bookings whose destination cannot be resolved to ISO2', () => {
    const { db } = freshTempDb();
    seedBooking(db, 'UA', 'Lisbon', 'b1');
    seedBooking(db, 'UA', 'Atlantis', 'b2');
    const out = buildCandidates({ db, topN: 10, fallbackPassports: FALLBACK_PASSPORTS });
    expect(out).toHaveLength(1);
    expect(out[0]?.destinationCountry).toBe('PT');
  });

  it('excludes pairs already T1-verified', () => {
    const { db } = freshTempDb();
    seedBooking(db, 'UA', 'Istanbul', 'b1');
    insertVisaRule(db, verifiedRule({ passportCountry: 'UA', destinationCountry: 'TR' }));
    const out = buildCandidates({ db, topN: 10, fallbackPassports: FALLBACK_PASSPORTS });
    expect(out).toHaveLength(0);
  });

  it('respects --top-n=3', () => {
    const { db } = freshTempDb();
    seedBooking(db, 'UA', 'Lisbon', 'b1');
    seedBooking(db, 'PL', 'Istanbul', 'b2');
    seedBooking(db, 'DE', 'Madrid', 'b3');
    seedBooking(db, 'TR', 'Berlin', 'b4');
    const out = buildCandidates({ db, topN: 3, fallbackPassports: FALLBACK_PASSPORTS });
    expect(out).toHaveLength(3);
  });

  it('attaches existingRow when present (auto-verified)', () => {
    const { db } = freshTempDb();
    seedBooking(db, 'UA', 'Istanbul', 'b1');
    insertVisaRule(db, verifiedRule({
      passportCountry: 'UA',
      destinationCountry: 'TR',
      verifiedByHuman: false,
      source: 'wikipedia',
    }));
    const out = buildCandidates({ db, topN: 10, fallbackPassports: FALLBACK_PASSPORTS });
    expect(out).toHaveLength(1);
    expect(out[0]?.existingRow?.source).toBe('wikipedia');
    expect(out[0]?.existingRow?.verified_by_human).toBe(0);
  });
});

describe('buildCandidates — fallback when bookings empty', () => {
  it('returns the cross-product minus self-pairs, sorted lexicographically', () => {
    const { db } = freshTempDb();
    const out = buildCandidates({
      db,
      topN: 10,
      fallbackPassports: ['UA', 'PL', 'DE'] as const,
    });
    expect(out.map((c) => `${c.passportCountry}->${c.destinationCountry}`)).toEqual([
      'DE->PL',
      'DE->UA',
      'PL->DE',
      'PL->UA',
      'UA->DE',
      'UA->PL',
    ]);
    expect(out.every((c) => c.bookingCount === 0)).toBe(true);
  });

  it('drops cross-product pairs that are already T1-verified', () => {
    const { db } = freshTempDb();
    insertVisaRule(db, verifiedRule({ passportCountry: 'UA', destinationCountry: 'PL' }));
    const out = buildCandidates({
      db,
      topN: 10,
      fallbackPassports: ['UA', 'PL'] as const,
    });
    expect(out.map((c) => `${c.passportCountry}->${c.destinationCountry}`)).toEqual(['PL->UA']);
  });

  it('respects --top-n in fallback mode', () => {
    const { db } = freshTempDb();
    const out = buildCandidates({
      db,
      topN: 2,
      fallbackPassports: ['UA', 'PL', 'DE'] as const,
    });
    expect(out).toHaveLength(2);
  });

  it('does NOT pad from fallback when bookings produced any candidates', () => {
    const { db } = freshTempDb();
    seedBooking(db, 'UA', 'Lisbon', 'b1');
    const out = buildCandidates({
      db,
      topN: 50,
      fallbackPassports: ['UA', 'PL', 'DE'] as const,
    });
    expect(out).toHaveLength(1);
    expect(out[0]?.passportCountry).toBe('UA');
    expect(out[0]?.destinationCountry).toBe('PT');
  });
});

describe('FALLBACK_PASSPORTS', () => {
  it('includes the spec-listed seed countries', () => {
    expect(FALLBACK_PASSPORTS).toEqual([
      'BY', 'DE', 'ES', 'FR', 'MX', 'NO', 'PL', 'PT', 'RS', 'TR', 'UA', 'US',
    ]);
  });
});
