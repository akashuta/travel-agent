import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import type { BookingState } from '../../graph/state.js';
import { QUEUE } from '../queue-names.js';
import { enqueue } from '../idempotency.js';
import { loadAndGuard } from './_shared.js';

export const makeReceiptReminderHandler = (deps: HandlerDeps): Processor<JobData> => {
  return async (job: Job<JobData>): Promise<void> => {
    const result = loadAndGuard(deps, job, ['Self-purchase — awaiting receipt']);
    if (result.kind !== 'ok') return;
    await deps.agents.receipt.reminder({ booking: result.booking } as BookingState);
    await enqueue(
      deps.queues[QUEUE.receiptEscalation],
      QUEUE.receiptEscalation,
      { bookingId: result.booking.bookingId, enqueuedAt: Date.now(), cause: QUEUE.receiptReminder },
      { delay: deps.env.RECEIPT_ESCALATION_DELAY_MS },
    );
  };
};
