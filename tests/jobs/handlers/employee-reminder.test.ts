import { describe, expect, it } from 'vitest';
import { buildBooking, buildHarness, makeJob } from '../_doubles.js';
import { makeEmployeeReminderHandler } from '../../../src/jobs/handlers/employee-reminder.js';

describe('employee-reminder handler', () => {
  it('nudges via confirmation.reminderTick and enqueues escalation when Awaiting confirmation', async () => {
    const harness = buildHarness(buildBooking({ status: 'Awaiting confirmation' }));
    const handler = makeEmployeeReminderHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    const state = harness.state();
    expect(state.agentCalls.map((c) => c.name)).toContain('confirmation.reminderTick');
    expect(state.enqueues.map((e) => e.queueName)).toContain('employee-escalation');
    const escalation = state.enqueues.find((e) => e.queueName === 'employee-escalation');
    expect(escalation?.delay).toBe(2_000);
  });

  it('nudges via presentation.reminderTick when Awaiting employee', async () => {
    const harness = buildHarness(buildBooking({ status: 'Awaiting employee' }));
    const handler = makeEmployeeReminderHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls.map((c) => c.name)).toContain('presentation.reminderTick');
  });

  it('skips work when booking is missing', async () => {
    const harness = buildHarness(null);
    const handler = makeEmployeeReminderHandler(harness.deps);

    await handler(makeJob({ bookingId: 'missing', enqueuedAt: 1 }));

    expect(harness.state().agentCalls).toHaveLength(0);
    expect(harness.state().enqueues).toHaveLength(0);
  });

  it('skips work and logs when status has moved on', async () => {
    const harness = buildHarness(buildBooking({ status: 'Purchased' }));
    const handler = makeEmployeeReminderHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls).toHaveLength(0);
    expect(harness.state().enqueues).toHaveLength(0);
  });
});
