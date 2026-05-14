import { Queue } from 'bullmq';
import type { Env } from '../config/env.js';
import type { RedisConnection } from './redis.js';
import type { JobData, Queues } from './types.js';
import { ALL_QUEUES, QUEUE, type QueueName } from './queue-names.js';
import { defaultJobOptions } from './options.js';

export const createQueues = (conn: RedisConnection, env: Env): Queues => {
  const opts = defaultJobOptions(env);
  const entries = ALL_QUEUES.map(
    (name): readonly [QueueName, Queue<JobData>] => [
      name,
      new Queue<JobData>(name, {
        connection: conn,
        defaultJobOptions: name === QUEUE.deadLetter ? {} : opts,
      }),
    ],
  );
  return Object.freeze(Object.fromEntries(entries) as Record<QueueName, Queue<JobData>>);
};

export const closeQueues = async (queues: Queues): Promise<void> => {
  await Promise.all(Object.values(queues).map((q) => q.close()));
};
