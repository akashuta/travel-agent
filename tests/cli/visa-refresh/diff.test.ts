import { describe, expect, it } from 'vitest';
import {
  diffTransitRules,
  diffVisaRules,
} from '../../../src/cli/visa-refresh/diff.js';
import type {
  TransitRuleRow,
  VisaRuleRow,
} from '../../../src/db/visa-rules.js';

const visa = (overrides: Partial<VisaRuleRow> = {}): VisaRuleRow => ({
  passport_country: 'UA',
  destination_country: 'TR',
  requirement: 'visa_free',
  max_stay_days: 90,
  passport_validity_months: 6,
  return_ticket_required: 0,
  onward_travel_required: 0,
  source: 'wikipedia',
  source_url: 'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens',
  last_verified_at: '2026-05-18T12:00:00.000Z',
  verified_by_human: 0,
  notes: null,
  ...overrides,
});

const transit = (overrides: Partial<TransitRuleRow> = {}): TransitRuleRow => ({
  passport_country: 'UA',
  transit_country: 'DE',
  transit_visa_required: 0,
  airside_transit_allowed: 1,
  max_transit_hours: 24,
  source: 'wikipedia',
  source_url: null,
  last_verified_at: '2026-05-18T12:00:00.000Z',
  verified_by_human: 0,
  notes: null,
  ...overrides,
});

describe('diffVisaRules', () => {
  it('empty live, empty next -> empty diff', () => {
    const d = diffVisaRules([], []);
    expect(d).toEqual({ added: [], changed: [], removed: [] });
  });

  it('empty live, N next -> added', () => {
    const next = [visa({ destination_country: 'DE' }), visa({ destination_country: 'TR' })];
    const d = diffVisaRules([], next);
    expect(d.added).toHaveLength(2);
    expect(d.changed).toEqual([]);
    expect(d.removed).toEqual([]);
  });

  it('identical -> no diff', () => {
    const rows = [visa({ destination_country: 'DE' })];
    const d = diffVisaRules(rows, rows);
    expect(d).toEqual({ added: [], changed: [], removed: [] });
  });

  it('one field changed -> in changed with before/after', () => {
    const before = visa({ destination_country: 'DE', max_stay_days: 90 });
    const after = visa({ destination_country: 'DE', max_stay_days: 30 });
    const d = diffVisaRules([before], [after]);
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0]?.before.max_stay_days).toBe(90);
    expect(d.changed[0]?.after.max_stay_days).toBe(30);
  });

  it('only last_verified_at differs -> NOT changed', () => {
    const before = visa({ destination_country: 'DE', last_verified_at: '2026-01-01T00:00:00.000Z' });
    const after = visa({ destination_country: 'DE', last_verified_at: '2026-06-01T00:00:00.000Z' });
    const d = diffVisaRules([before], [after]);
    expect(d.changed).toEqual([]);
  });

  it('live row missing in next and verified_by_human=0 -> removed', () => {
    const live = [visa({ destination_country: 'DE' })];
    const d = diffVisaRules(live, []);
    expect(d.removed).toHaveLength(1);
    expect(d.removed[0]?.destination_country).toBe('DE');
  });

  it('live row missing in next but verified_by_human=1 -> NOT removed', () => {
    const live = [visa({ destination_country: 'DE', verified_by_human: 1, source: 'manual:U1' })];
    const d = diffVisaRules(live, []);
    expect(d.removed).toEqual([]);
  });

  it('result is sorted by (passport, destination)', () => {
    const live: readonly VisaRuleRow[] = [];
    const next = [
      visa({ passport_country: 'US', destination_country: 'TR' }),
      visa({ passport_country: 'DE', destination_country: 'TR' }),
      visa({ passport_country: 'US', destination_country: 'DE' }),
    ];
    const d = diffVisaRules(live, next);
    expect(d.added.map((r) => `${r.passport_country}|${r.destination_country}`)).toEqual([
      'DE|TR',
      'US|DE',
      'US|TR',
    ]);
  });
});

describe('diffTransitRules', () => {
  it('handles add / change / remove the same way', () => {
    const liveRow = transit({ transit_country: 'DE', max_transit_hours: 24 });
    const nextRow = transit({ transit_country: 'DE', max_transit_hours: 12 });
    const newRow = transit({ transit_country: 'FR' });
    const goneVerified = transit({ transit_country: 'PL', verified_by_human: 1 });
    const goneAuto = transit({ transit_country: 'TR' });
    const d = diffTransitRules([liveRow, goneVerified, goneAuto], [nextRow, newRow]);
    expect(d.added.map((r) => r.transit_country)).toEqual(['FR']);
    expect(d.changed.map((c) => c.after.transit_country)).toEqual(['DE']);
    expect(d.removed.map((r) => r.transit_country)).toEqual(['TR']);
  });
});
