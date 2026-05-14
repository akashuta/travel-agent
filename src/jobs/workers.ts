import { Worker } from 'bullmq';
import type { HandlerDeps, JobData, Queues } from './types.js';
import { ALL_MAIN_QUEUES, QUEUE, type MainQueueName } from './queue-names.js';
import { HANDLER_FACTORIES } from './handlers/index.js';
import { withJobLogger } from './logging.js';
import { attachDlq, type DlqEntry } from './dlq.js';
import type { RedisConnection } from './redis.js';
import type { Queue } from 'bullmq';

export type WorkerBundle = Readonly<{
  workers: readonly Worker<JobData>[];
  detach: () => void;
}>;

export const createWorkers = (
  conn: RedisConnection,
  deps: HandlerDeps,
  queues: Queues,
): WorkerBundle => {
  const dlq = queues[QUEUE.deadLetter] as unknown as Queue<DlqEntry>;
  const built = ALL_MAIN_QUEUES.map((name: MainQueueName) => {
    const factory = HANDLER_FACTORIES[name];
    const queueLogger = withJobLogger(deps.logger, name);
    const handlerDeps: HandlerDeps = { ...deps, logger: queueLogger };
    const worker = new Worker<JobData>(name, factory(handlerDeps), {
      connection: conn,
      concurrency: 1,
    });
    const detach = attachDlq(worker, dlq, queueLogger);
    return { worker, detach };
  });
  return Object.freeze({
    workers: built.map((b) => b.worker),
    detach: () => built.forEach((b) => b.detach()),
  });
};

export const closeWorkers = async (workers: readonly Worker<JobData>[]): Promise<void> => {
  await Promise.all(workers.map((w) => w.close()));
};
