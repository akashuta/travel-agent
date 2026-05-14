import { describe, expect, it } from 'vitest';
import { buildBooking, buildHarness, makeJob } from '../_doubles.js';
import { makeEmployeeEscalationHandler } from '../../../src/jobs/handlers/employee-escalation.js';

describe('employee-escalation handler', () => {
  it('calls toCoordinator agent when employee still has not responded', async () => {
    const harness = buildHarness(buildBooking({ status: 'Awaiting confirmation' }));
    const handler = makeEmployeeEscalationHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls.map((c) => c.name)).toContain('escalation.toCoordinator');
  });

  it('skips when status has moved away from Awaiting confirmation', async () => {
    const harness = buildHarness(buildBooking({ status: 'Purchased' }));
    const handler = makeEmployeeEscalationHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls).toHaveLength(0);
  });
});
