import type { Job, JobsOptions, Queue } from 'bullmq';
import type { JobData } from './types.js';
import type { QueueName } from './queue-names.js';

export const jobIdFor = (bookingId: string, queue: QueueName | string, suffix?: string): string =>
  suffix ? `${queue}:${bookingId}:${suffix}` : `${queue}:${bookingId}`;

export const toBullJobId = (raw: string): string => raw.replaceAll(':', '-');

export type EnqueueOptions = JobsOptions & { readonly suffix?: string };

export const enqueue = async (
  queue: Queue<JobData>,
  queueName: QueueName | string,
  data: JobData,
  opts: EnqueueOptions = {},
): Promise<Job<JobData> | null> => {
  const { suffix, jobId: explicitJobId, ...rest } = opts;
  const jobId = explicitJobId ?? jobIdFor(data.bookingId, queueName, suffix);
  const job = await queue.add(queueName, data, { ...rest, jobId: toBullJobId(jobId) });
  return job ?? null;
};
