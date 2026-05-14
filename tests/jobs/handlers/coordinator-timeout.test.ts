import { describe, expect, it } from 'vitest';
import { buildBooking, buildHarness, makeJob } from '../_doubles.js';
import { makeCoordinatorTimeoutHandler } from '../../../src/jobs/handlers/coordinator-timeout.js';

describe('coordinator-timeout handler', () => {
  it('nudges coordinator when status is Price flag — awaiting coordinator', async () => {
    const harness = buildHarness(
      buildBooking({ status: 'Price flag — awaiting coordinator' }),
    );
    const handler = makeCoordinatorTimeoutHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls.map((c) => c.name)).toContain('escalation.nudgeCoordinator');
  });

  it('nudges coordinator when status is Escalated', async () => {
    const harness = buildHarness(buildBooking({ status: 'Escalated' }));
    const handler = makeCoordinatorTimeoutHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls.map((c) => c.name)).toContain('escalation.nudgeCoordinator');
  });

  it('skips when status has resolved', async () => {
    const harness = buildHarness(buildBooking({ status: 'Purchased' }));
    const handler = makeCoordinatorTimeoutHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls).toHaveLength(0);
  });
});
