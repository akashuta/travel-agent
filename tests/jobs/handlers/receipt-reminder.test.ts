import { describe, expect, it } from 'vitest';
import { buildBooking, buildHarness, makeJob } from '../_doubles.js';
import { makeReceiptReminderHandler } from '../../../src/jobs/handlers/receipt-reminder.js';

describe('receipt-reminder handler', () => {
  it('reminds employee and schedules receipt-escalation', async () => {
    const harness = buildHarness(buildBooking({ status: 'Self-purchase — awaiting receipt' }));
    const handler = makeReceiptReminderHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    const state = harness.state();
    expect(state.agentCalls.map((c) => c.name)).toContain('receipt.reminder');
    const next = state.enqueues.find((e) => e.queueName === 'receipt-escalation');
    expect(next?.delay).toBe(5_000);
  });

  it('skips when status is no longer awaiting receipt', async () => {
    const harness = buildHarness(buildBooking({ status: 'Self-purchased — awaiting reimbursement' }));
    const handler = makeReceiptReminderHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls).toHaveLength(0);
    expect(harness.state().enqueues).toHaveLength(0);
  });
});
