import { describe, expect, it } from 'vitest';
import { summaryToFlightOption } from '../../../src/agents/search/shared.js';
import { summary } from './_harness.js';

describe('summaryToFlightOption', () => {
  it('carries flight times + IATA + baggage flags from the DuffelOptionSummary', () => {
    const option = summaryToFlightOption(
      'opt-1',
      summary({
        outboundDeparture: '2026-06-10T09:00:00Z',
        outboundArrival: '2026-06-10T17:25:00Z',
        origin: 'KBP',
        destination: 'LIS',
        carryOnIncluded: true,
        checkedBagsIncluded: true,
      }),
    );

    expect(option).toMatchObject({
      id: 'opt-1',
      departAt: '2026-06-10T09:00:00Z',
      arriveAt: '2026-06-10T17:25:00Z',
      departIata: 'KBP',
      arriveIata: 'LIS',
      carryOnIncluded: true,
      checkedBagsIncluded: true,
    });
  });

  it('reflects no-baggage offers as both flags false', () => {
    const option = summaryToFlightOption(
      'opt-2',
      summary({ carryOnIncluded: false, checkedBagsIncluded: false }),
    );

    expect(option.carryOnIncluded).toBe(false);
    expect(option.checkedBagsIncluded).toBe(false);
  });
});
