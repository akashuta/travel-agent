import { describe, expect, it } from 'vitest';
import { visaLabel, visaDetailLines } from '../../src/services/visa-label.js';
import type { VisaCheckResult } from '../../src/graph/state.js';

const result = (overrides: Partial<VisaCheckResult>): VisaCheckResult => ({
  required: true,
  source: 'sqlite',
  notes: null,
  ...overrides,
});

describe('visaLabel', () => {
  it('maps no_visa to "not required"', () => {
    expect(visaLabel(result({ status: 'no_visa' }))).toBe('not required');
  });

  it('maps e_visa to "e-Visa"', () => {
    expect(visaLabel(result({ status: 'e_visa' }))).toBe('e-Visa');
  });

  it('maps visa_on_arrival to "visa on arrival"', () => {
    expect(visaLabel(result({ status: 'visa_on_arrival' }))).toBe('visa on arrival');
  });

  it('maps full_visa to "required"', () => {
    expect(visaLabel(result({ status: 'full_visa' }))).toBe('required');
  });

  it('maps unknown to "unverified"', () => {
    expect(visaLabel(result({ status: 'unknown' }))).toBe('unverified');
  });

  it('maps a null visaStatus to "unverified"', () => {
    expect(visaLabel(null)).toBe('unverified');
  });

  it('maps a result with no status field to "unverified"', () => {
    expect(visaLabel(result({}))).toBe('unverified');
  });
});

describe('visaDetailLines', () => {
  it('renders max stay, passport validity, return-ticket and onward-travel when present', () => {
    const lines = visaDetailLines({
      maxStayDays: 90,
      passportValidityMonths: 6,
      returnTicketRequired: true,
      onwardTravelRequired: true,
    });
    const joined = lines.join('\n');
    expect(joined).toContain('90 days');
    expect(joined).toContain('6');
    expect(lines.some((l) => /return|onward ticket/i.test(l))).toBe(true);
    expect(lines.some((l) => /onward travel/i.test(l))).toBe(true);
  });

  it('omits null/false fields (no empty bullets)', () => {
    expect(visaDetailLines({ maxStayDays: null, returnTicketRequired: false })).toEqual([]);
    expect(visaDetailLines({})).toEqual([]);
  });
});
