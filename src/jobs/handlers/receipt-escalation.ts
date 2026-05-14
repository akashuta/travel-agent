import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import type { BookingState } from '../../graph/state.js';
import { loadAndGuard } from './_shared.js';

export const makeReceiptEscalationHandler = (deps: HandlerDeps): Processor<JobData> => {
  return async (job: Job<JobData>): Promise<void> => {
    const result = loadAndGuard(deps, job, ['Self-purchase — awaiting receipt']);
    if (result.kind !== 'ok') return;
    await deps.agents.receipt.escalation({ booking: result.booking } as BookingState);
  };
};
