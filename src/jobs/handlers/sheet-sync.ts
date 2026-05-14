import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';

export const makeSheetSyncHandler = (deps: HandlerDeps): Processor<JobData> => {
  return async (_job: Job<JobData>): Promise<void> => {
    const dbOk = deps.queries.healthCheck(deps.db);
    deps.logger.info(
      { event: 'sheet-sync.tick', db_ok: dbOk },
      'sheet-sync stub — would sync',
    );
  };
};
