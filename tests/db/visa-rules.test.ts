import { describe, expect, it } from 'vitest';
import { freshTempDb as fresh } from './helpers.js';
import {
  getVisaRule,
  insertVisaRule,
  type VisaRuleInput,
} from '../../src/db/visa-rules.js';

const fullRule = (overrides: Partial<VisaRuleInput> = {}): VisaRuleInput => ({
  passportCountry: 'UA',
  destinationCountry: 'TR',
  requirement: 'visa_free',
  maxStayDays: 90,
  passportValidityMonths: 6,
  returnTicketRequired: true,
  onwardTravelRequired: false,
  source: 'wikipedia',
  sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens',
  lastVerifiedAt: '2026-05-18T12:00:00.000Z',
  verifiedByHuman: true,
  notes: 'Biometric passport required',
  ...overrides,
});

describe('visa_rules round-trip', () => {
  it('inserts and reads a fully populated row', () => {
    const { db } = fresh();
    const inserted = insertVisaRule(db, fullRule());
    const fetched = getVisaRule(db, 'UA', 'TR');
    expect(fetched).toEqual(inserted);
    expect(fetched?.requirement).toBe('visa_free');
    expect(fetched?.return_ticket_required).toBe(1);
    expect(fetched?.verified_by_human).toBe(1);
    expect(fetched?.max_stay_days).toBe(90);
    expect(fetched?.notes).toBe('Biometric passport required');
  });

  it('round-trips nullable columns as NULL', () => {
    const { db } = fresh();
    insertVisaRule(db, fullRule({
      destinationCountry: 'JP',
      maxStayDays: null,
      passportValidityMonths: null,
      sourceUrl: null,
      notes: null,
    }));
    const fetched = getVisaRule(db, 'UA', 'JP');
    expect(fetched?.max_stay_days).toBeNull();
    expect(fetched?.passport_validity_months).toBeNull();
    expect(fetched?.source_url).toBeNull();
    expect(fetched?.notes).toBeNull();
  });

  it('defaults verified_by_human to false when omitted', () => {
    const { db } = fresh();
    insertVisaRule(db, {
      passportCountry: 'PL',
      destinationCountry: 'DE',
      requirement: 'visa_free',
      maxStayDays: null,
      passportValidityMonths: null,
      returnTicketRequired: false,
      onwardTravelRequired: false,
      source: 'group_rule:schengen',
      sourceUrl: null,
      notes: null,
    });
    const fetched = getVisaRule(db, 'PL', 'DE');
    expect(fetched?.verified_by_human).toBe(0);
  });

  it('returns null for missing row', () => {
    const { db } = fresh();
    expect(getVisaRule(db, 'XX', 'YY')).toBeNull();
  });

  it('rejects duplicate PK', () => {
    const { db } = fresh();
    insertVisaRule(db, fullRule());
    expect(() => insertVisaRule(db, fullRule())).toThrow(/UNIQUE|PRIMARY KEY/i);
  });

  it('rejects invalid requirement enum', () => {
    const { db } = fresh();
    expect(() =>
      db.prepare(`INSERT INTO visa_rules
        (passport_country, destination_country, requirement, source)
        VALUES (?, ?, ?, ?)`).run('UA', 'TR', 'maybe', 'wikipedia'),
    ).toThrow(/CHECK/i);
  });

  it('rejects passport_country length != 2 via CHECK', () => {
    const { db } = fresh();
    expect(() =>
      db.prepare(`INSERT INTO visa_rules
        (passport_country, destination_country, requirement, source)
        VALUES (?, ?, ?, ?)`).run('UKR', 'TR', 'visa_free', 'wikipedia'),
    ).toThrow(/CHECK/i);
  });
});
