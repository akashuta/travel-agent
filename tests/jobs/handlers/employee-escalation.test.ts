import { describe, expect, it } from 'vitest';
import { buildBooking, buildHarness, makeJob } from '../_doubles.js';
import { makeEmployeeEscalationHandler } from '../../../src/jobs/handlers/employee-escalation.js';

describe('employee-escalation handler', () => {
  it('escalates via confirmation.escalateOnTimeout when Awaiting confirmation', async () => {
    const harness = buildHarness(buildBooking({ status: 'Awaiting confirmation' }));
    const handler = makeEmployeeEscalationHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls.map((c) => c.name)).toContain('confirmation.escalateOnTimeout');
  });

  it('escalates via presentation.escalateOnTimeout when Awaiting employee', async () => {
    const harness = buildHarness(buildBooking({ status: 'Awaiting employee' }));
    const handler = makeEmployeeEscalationHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls.map((c) => c.name)).toContain('presentation.escalateOnTimeout');
  });

  it('skips when status has moved away from an awaiting state', async () => {
    const harness = buildHarness(buildBooking({ status: 'Purchased' }));
    const handler = makeEmployeeEscalationHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls).toHaveLength(0);
  });
});
