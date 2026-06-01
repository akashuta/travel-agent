import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import type { BookingState } from '../../graph/state.js';
import { QUEUE } from '../queue-names.js';
import { enqueue } from '../idempotency.js';
import { loadAndGuard } from './_shared.js';

export const makeEmployeeReminderHandler = (deps: HandlerDeps): Processor<JobData> => {
  return async (job: Job<JobData>): Promise<void> => {
    const result = loadAndGuard(deps, job, ['Awaiting confirmation', 'Awaiting employee']);
    if (result.kind !== 'ok') return;
    const agent =
      result.booking.status === 'Awaiting employee' ? deps.agents.presentation : deps.agents.confirmation;
    await agent.reminderTick({ booking: result.booking } as BookingState);
    await enqueue(
      deps.queues[QUEUE.employeeEscalation],
      QUEUE.employeeEscalation,
      { bookingId: result.booking.bookingId, enqueuedAt: Date.now(), cause: QUEUE.employeeReminder },
      { delay: deps.env.EMPLOYEE_ESCALATION_DELAY_MS },
    );
  };
};
