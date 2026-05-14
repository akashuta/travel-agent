import { describe, expect, it } from 'vitest';
import { buildBooking, buildHarness, makeJob } from '../_doubles.js';
import { makeOfferRefreshHandler } from '../../../src/jobs/handlers/offer-refresh.js';

describe('offer-refresh handler', () => {
  it('runs search.searchFlights when booking exists', async () => {
    const harness = buildHarness(buildBooking({ status: 'Awaiting confirmation' }));
    const handler = makeOfferRefreshHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls.map((c) => c.name)).toContain('search.searchFlights');
  });

  it('skips when booking missing', async () => {
    const harness = buildHarness(null);
    const handler = makeOfferRefreshHandler(harness.deps);

    await handler(makeJob({ bookingId: 'missing', enqueuedAt: 1 }));

    expect(harness.state().agentCalls).toHaveLength(0);
  });
});
