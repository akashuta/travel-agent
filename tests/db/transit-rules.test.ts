import { describe, expect, it } from 'vitest';
import { freshTempDb as fresh } from './helpers.js';
import {
  getTransitRule,
  insertTransitRule,
  type TransitRuleInput,
} from '../../src/db/visa-rules.js';

const fullTransit = (overrides: Partial<TransitRuleInput> = {}): TransitRuleInput => ({
  passportCountry: 'UA',
  transitCountry: 'GB',
  transitVisaRequired: true,
  airsideTransitAllowed: true,
  maxTransitHours: 24,
  source: 'wikipedia',
  sourceUrl: 'https://en.wikipedia.org/wiki/Direct_Airside_Transit_Visa',
  lastVerifiedAt: '2026-05-18T12:00:00.000Z',
  verifiedByHuman: false,
  notes: 'DATV not required for UA holders of US/Schengen visa',
  ...overrides,
});

describe('transit_rules round-trip', () => {
  it('inserts and reads a fully populated row', () => {
    const { db } = fresh();
    const inserted = insertTransitRule(db, fullTransit());
    const fetched = getTransitRule(db, 'UA', 'GB');
    expect(fetched).toEqual(inserted);
    expect(fetched?.transit_visa_required).toBe(1);
    expect(fetched?.airside_transit_allowed).toBe(1);
    expect(fetched?.max_transit_hours).toBe(24);
  });

  it('round-trips NULL max_transit_hours', () => {
    const { db } = fresh();
    insertTransitRule(db, fullTransit({ transitCountry: 'DE', maxTransitHours: null }));
    const fetched = getTransitRule(db, 'UA', 'DE');
    expect(fetched?.max_transit_hours).toBeNull();
  });

  it('defaults airside_transit_allowed to 1 when omitted', () => {
    const { db } = fresh();
    insertTransitRule(db, {
      passportCountry: 'BY',
      transitCountry: 'TR',
      transitVisaRequired: false,
      maxTransitHours: 24,
      source: 'manual:U123',
      sourceUrl: null,
      notes: null,
    });
    const fetched = getTransitRule(db, 'BY', 'TR');
    expect(fetched?.airside_transit_allowed).toBe(1);
  });

  it('returns null for missing row', () => {
    const { db } = fresh();
    expect(getTransitRule(db, 'XX', 'YY')).toBeNull();
  });

  it('rejects duplicate PK', () => {
    const { db } = fresh();
    insertTransitRule(db, fullTransit());
    expect(() => insertTransitRule(db, fullTransit())).toThrow(/UNIQUE|PRIMARY KEY/i);
  });

  it('rejects passport_country length != 2 via CHECK', () => {
    const { db } = fresh();
    expect(() =>
      db.prepare(`INSERT INTO transit_rules
        (passport_country, transit_country, transit_visa_required, source)
        VALUES (?, ?, ?, ?)`).run('UKR', 'GB', 1, 'wikipedia'),
    ).toThrow(/CHECK/i);
  });
});
