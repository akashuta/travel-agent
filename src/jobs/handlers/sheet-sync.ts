import { randomUUID } from 'node:crypto';
import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import { buildSheetIntake } from '../../services/sheet-intake.js';

export const makeSheetSyncHandler = (deps: HandlerDeps): Processor<JobData> => {
  const intake = buildSheetIntake({
    db: deps.db,
    sheets: deps.sheets,
    startBooking: deps.startBooking,
    ids: { newId: () => randomUUID() },
    logger: deps.logger,
  });
  return async (_job: Job<JobData>): Promise<void> => {
    deps.queries.healthCheck(deps.db);
    await intake().catch((err: unknown) => {
      deps.logger.error(
        { event: 'sheet-sync.intake_failed', err: err instanceof Error ? err.message : String(err) },
        'sheet-sync intake failed',
      );
    });
  };
};
