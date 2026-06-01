import { describe, it, expect } from 'vitest';
import type { ComplianceDeps } from '../../src/agents/compliance/index.js';
import { transitCountries } from '../../src/agents/compliance/transit.js';

const depsWith = (summary: unknown): ComplianceDeps =>
  ({
    db: {},
    queries: {
      getLatestSearch: () => ({ id: 's1' }),
      getSummariesForSearch: () => [{ rawSummaryJson: JSON.stringify(summary) }],
    },
  }) as unknown as ComplianceDeps;

describe('transitCountries', () => {
  it('returns layover countries (arrival of non-final segments), upper-cased, excl. passport+destination', () => {
    const deps = depsWith({
      outboundSegments: [{ arriveCountry: 'es' }, { arriveCountry: 'PT' }],
      returnSegments: [{ arriveCountry: 'FR' }, { arriveCountry: 'UA' }],
    });
    expect(transitCountries(deps, 'b1', ['UA', 'PT'])).toEqual(['ES', 'FR']);
  });

  it('is empty for direct flights (single segment each way)', () => {
    const deps = depsWith({ outboundSegments: [{ arriveCountry: 'PT' }], returnSegments: [] });
    expect(transitCountries(deps, 'b1', ['UA', 'PT'])).toEqual([]);
  });

  it('is empty when there is no search', () => {
    const deps = {
      db: {},
      queries: { getLatestSearch: () => null, getSummariesForSearch: () => [] },
    } as unknown as ComplianceDeps;
    expect(transitCountries(deps, 'b1', [])).toEqual([]);
  });
});
