import { describe, expect, it } from 'vitest';
import { freshTempDb } from './helpers.js';
import { insertVisaRule, getVisaRule, type VisaRuleInput } from '../../src/db/visa-rules.js';
import { markVisaRuleVerified } from '../../src/db/visa-rules-verify.js';

const ruleInput = (overrides: Partial<VisaRuleInput> = {}): VisaRuleInput => ({
  passportCountry: 'UA',
  destinationCountry: 'TR',
  requirement: 'visa_free',
  maxStayDays: 90,
  passportValidityMonths: 6,
  returnTicketRequired: false,
  onwardTravelRequired: false,
  source: 'wikipedia',
  sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens',
  lastVerifiedAt: '2026-05-10T00:00:00.000Z',
  verifiedByHuman: false,
  notes: null,
  ...overrides,
});

describe('markVisaRuleVerified', () => {
  it('flips verified_by_human, updates source and last_verified_at', () => {
    const { db } = freshTempDb();
    insertVisaRule(db, ruleInput());
    const now = new Date('2026-05-18T13:00:00.000Z');
    markVisaRuleVerified(db, 'UA', 'TR', 'U42', now);
    const row = getVisaRule(db, 'UA', 'TR');
    expect(row?.verified_by_human).toBe(1);
    expect(row?.source).toBe('manual:U42');
    expect(row?.last_verified_at).toBe('2026-05-18T13:00:00.000Z');
  });

  it('throws when the row is missing', () => {
    const { db } = freshTempDb();
    expect(() =>
      markVisaRuleVerified(db, 'UA', 'TR', 'U42', new Date()),
    ).toThrow(/visa rule not found/);
  });

  it('is idempotent when already verified — updates source to latest verifier and bumps last_verified_at', () => {
    const { db } = freshTempDb();
    insertVisaRule(db, ruleInput({ source: 'manual:U1', verifiedByHuman: true }));
    const now = new Date('2026-05-18T14:00:00.000Z');
    markVisaRuleVerified(db, 'UA', 'TR', 'U99', now);
    const row = getVisaRule(db, 'UA', 'TR');
    expect(row?.verified_by_human).toBe(1);
    expect(row?.source).toBe('manual:U99');
    expect(row?.last_verified_at).toBe('2026-05-18T14:00:00.000Z');
  });

  it('does not touch other rows', () => {
    const { db } = freshTempDb();
    insertVisaRule(db, ruleInput());
    insertVisaRule(db, ruleInput({ destinationCountry: 'PL' }));
    markVisaRuleVerified(db, 'UA', 'TR', 'U1', new Date('2026-05-18T00:00:00.000Z'));
    const other = getVisaRule(db, 'UA', 'PL');
    expect(other?.verified_by_human).toBe(0);
    expect(other?.source).toBe('wikipedia');
  });
});
