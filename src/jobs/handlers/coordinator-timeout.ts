import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import type { BookingState } from '../../graph/state.js';
import { loadAndGuard } from './_shared.js';

export const makeCoordinatorTimeoutHandler = (deps: HandlerDeps): Processor<JobData> => {
  return async (job: Job<JobData>): Promise<void> => {
    const result = loadAndGuard(deps, job, ['Price flag — awaiting coordinator', 'Escalated']);
    if (result.kind !== 'ok') return;
    await deps.agents.escalation.nudgeCoordinator({ booking: result.booking } as BookingState);
  };
};
