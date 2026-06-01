import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import type { BookingState } from '../../graph/state.js';
import { loadAndGuard } from './_shared.js';

export const makeEmployeeEscalationHandler = (deps: HandlerDeps): Processor<JobData> => {
  return async (job: Job<JobData>): Promise<void> => {
    const result = loadAndGuard(deps, job, ['Awaiting confirmation', 'Awaiting employee']);
    if (result.kind !== 'ok') return;
    const agent =
      result.booking.status === 'Awaiting employee' ? deps.agents.presentation : deps.agents.confirmation;
    await agent.escalateOnTimeout({ booking: result.booking } as BookingState);
  };
};
