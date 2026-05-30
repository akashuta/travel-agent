import type { Job, Queue, Worker } from 'bullmq';
import type pino from 'pino';
import type { JobData } from './types.js';
import { toBullJobId } from './idempotency.js';

export type DlqEntry = Readonly<{
  originalQueue: string;
  originalJobId: string;
  bookingId: string;
  enqueuedAt: number;
  reason: string;
  failedAt: number;
}>;

const exhausted = (job: Job<JobData>): boolean => {
  const max = job.opts.attempts ?? 1;
  return job.attemptsMade >= max;
};

export const attachDlq = (
  worker: Worker<JobData>,
  dlq: Queue<DlqEntry>,
  logger: pino.Logger,
): (() => void) => {
  const listener = (job: Job<JobData> | undefined, err: Error): void => {
    if (!job || !exhausted(job)) return;
    const entry: DlqEntry = {
      originalQueue: worker.name,
      originalJobId: String(job.id ?? 'unknown'),
      bookingId: job.data.bookingId,
      enqueuedAt: job.data.enqueuedAt,
      reason: err.message,
      failedAt: Date.now(),
    };
    void dlq.add('dead-letter', entry, { jobId: toBullJobId(`${worker.name}:${entry.originalJobId}`) })
      .catch((dlqErr: Error) => {
        logger.error(
          { event: 'dlq-write-failed', queue: worker.name, err: dlqErr.message },
          'failed to write dead-letter entry',
        );
      });
  };
  worker.on('failed', listener);
  return () => worker.off('failed', listener);
};
