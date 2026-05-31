import { describe, expect, it } from 'vitest';
import {
  buildSlackBlocks,
  formatStdout,
  type RefreshReport,
} from '../../../src/cli/visa-refresh/format.js';
import type { VisaRuleRow } from '../../../src/db/visa-rules.js';

const row = (overrides: Partial<VisaRuleRow> = {}): VisaRuleRow => ({
  passport_country: 'UA',
  destination_country: 'TR',
  requirement: 'visa_free',
  max_stay_days: 90,
  passport_validity_months: null,
  return_ticket_required: 0,
  onward_travel_required: 0,
  source: 'wikipedia',
  source_url: null,
  last_verified_at: '2026-05-18T12:00:00.000Z',
  verified_by_human: 0,
  notes: null,
  ...overrides,
});

const emptyReport = (): RefreshReport => ({
  runId: 'refresh-test',
  mode: 'dry-run',
  visa: { added: [], changed: [], removed: [] },
  transit: { added: [], changed: [], removed: [] },
  totals: {
    rowsInserted: 0,
    rowsChanged: 0,
    rowsUnchanged: 0,
    rowsSkippedHumanVerified: 0,
    rowsQuarantined: 0,
    pagesSkipped: 0,
    zeroRowPassports: [],
    failedPassports: [],
    durationMs: 0,
  },
});

describe('formatStdout', () => {
  it('renders zeros when nothing changed', () => {
    const out = formatStdout(emptyReport());
    expect(out).toContain('runId=refresh-test');
    expect(out).toContain('mode=dry-run');
    expect(out).toContain('added=0');
    expect(out).toContain('changed=0');
    expect(out).toContain('quarantined=0');
  });

  it('groups by passport and sorts within', () => {
    const report: RefreshReport = {
      ...emptyReport(),
      mode: 'apply',
      visa: {
        added: [
          row({ passport_country: 'UA', destination_country: 'TR' }),
          row({ passport_country: 'UA', destination_country: 'GE' }),
          row({ passport_country: 'US', destination_country: 'DE' }),
        ],
        changed: [
          {
            before: row({ passport_country: 'UA', destination_country: 'DE', max_stay_days: 90 }),
            after: row({ passport_country: 'UA', destination_country: 'DE', max_stay_days: 30 }),
          },
        ],
        removed: [row({ passport_country: 'US', destination_country: 'BR' })],
      },
    };
    const out = formatStdout(report);
    expect(out).toMatch(/passport=UA[\s\S]*passport=US/);
    expect(out).toMatch(/\+ UA→GE[\s\S]*\+ UA→TR/);
    expect(out).toContain('~ UA→DE');
    expect(out).toContain('- US→BR');
    expect(out).toContain('max_stay_days: 90 → 30');
  });
});

describe('buildSlackBlocks', () => {
  it('returns at least one section block', () => {
    const blocks = buildSlackBlocks(emptyReport());
    expect(blocks.length).toBeGreaterThan(0);
    const text = JSON.stringify(blocks);
    expect(text.length).toBeLessThan(4000);
    expect(text).toContain('refresh-test');
  });

  it('stays under 4000 chars with very many changes by truncating', () => {
    const many = Array.from({ length: 500 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26) % 26);
      const b = String.fromCharCode(65 + (i % 26));
      return row({ passport_country: a + b, destination_country: 'DE' });
    });
    const report: RefreshReport = {
      ...emptyReport(),
      visa: { added: many, changed: [], removed: [] },
    };
    const blocks = buildSlackBlocks(report);
    expect(JSON.stringify(blocks).length).toBeLessThan(4000);
    expect(JSON.stringify(blocks)).toContain('more');
  });
});
