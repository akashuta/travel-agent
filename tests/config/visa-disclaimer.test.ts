import { describe, expect, it } from 'vitest';
import {
  VISA_DISCLAIMER_EN,
  VISA_DISCLAIMER_RU,
  disclaimerLine,
  needsDisclaimer,
  tierOf,
} from '../../src/config/visa-disclaimer.js';
import type { VisaCheckOutcome } from '../../src/integrations/sherpa.js';

const outcome = (overrides: Partial<VisaCheckOutcome>): VisaCheckOutcome =>
  Object.freeze({
    requirement: 'visa_free',
    notes: null,
    source: 'wikipedia',
    sourceUrl: null,
    confidence: 'auto',
    ...overrides,
  });

const REQUIREMENTS = [
  'visa_free',
  'visa_on_arrival',
  'e_visa',
  'visa_required',
  'no_entry',
] as const;

describe('tierOf', () => {
  it.each(['visa_free', 'visa_on_arrival', 'e_visa'] as const)(
    'human-verified × %s → T1',
    (req) => {
      expect(tierOf(outcome({ requirement: req, confidence: 'human-verified' }))).toBe('T1');
    },
  );

  it.each(['visa_required', 'no_entry'] as const)(
    'human-verified × %s → T3 (dangerous category always escalates)',
    (req) => {
      expect(tierOf(outcome({ requirement: req, confidence: 'human-verified' }))).toBe('T3');
    },
  );

  it.each(['visa_free', 'visa_on_arrival', 'e_visa'] as const)(
    'auto × %s → T2',
    (req) => {
      expect(tierOf(outcome({ requirement: req, confidence: 'auto' }))).toBe('T2');
    },
  );

  it.each(['visa_required', 'no_entry'] as const)('auto × %s → T3', (req) => {
    expect(tierOf(outcome({ requirement: req, confidence: 'auto' }))).toBe('T3');
  });

  it.each(REQUIREMENTS)('unknown × %s → T3', (req) => {
    expect(tierOf(outcome({ requirement: req, confidence: 'unknown' }))).toBe('T3');
  });
});

describe('needsDisclaimer', () => {
  it('returns false only for human-verified', () => {
    expect(needsDisclaimer(outcome({ confidence: 'human-verified' }))).toBe(false);
    expect(needsDisclaimer(outcome({ confidence: 'auto' }))).toBe(true);
    expect(needsDisclaimer(outcome({ confidence: 'unknown' }))).toBe(true);
  });
});

describe('disclaimerLine', () => {
  it('includes both EN and RU strings', () => {
    const line = disclaimerLine();
    expect(line).toContain(VISA_DISCLAIMER_EN);
    expect(line).toContain(VISA_DISCLAIMER_RU);
  });

  it('places EN before RU separated by a newline', () => {
    expect(disclaimerLine()).toBe(`${VISA_DISCLAIMER_EN}\n${VISA_DISCLAIMER_RU}`);
  });
});
