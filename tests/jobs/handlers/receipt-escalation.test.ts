import { describe, expect, it } from 'vitest';
import { buildBooking, buildHarness, makeJob } from '../_doubles.js';
import { makeReceiptEscalationHandler } from '../../../src/jobs/handlers/receipt-escalation.js';

describe('receipt-escalation handler', () => {
  it('escalates when employee still owes a receipt', async () => {
    const harness = buildHarness(buildBooking({ status: 'Self-purchase — awaiting receipt' }));
    const handler = makeReceiptEscalationHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls.map((c) => c.name)).toContain('receipt.escalation');
  });

  it('skips when receipt has arrived', async () => {
    const harness = buildHarness(buildBooking({ status: 'Self-purchased — awaiting reimbursement' }));
    const handler = makeReceiptEscalationHandler(harness.deps);

    await handler(makeJob({ bookingId: 'bk_1', enqueuedAt: 1 }));

    expect(harness.state().agentCalls).toHaveLength(0);
  });
});
