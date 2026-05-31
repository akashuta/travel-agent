import type { Worker } from 'bullmq';
import type { Env } from '../config/env.js';
import type { AgentNodes } from '../agents/index.js';
import type pino from 'pino';
import type { DbHandle, HandlerDeps, JobData, QueriesShim, Queues, StateMachineShim } from './types.js';
import type { SheetsPort } from '../integrations/ports.js';
import type { Booking } from '../db/schema.js';
import {
  createRedisConnection,
  closeRedisConnection,
  type RedisConnection,
} from './redis.js';
import { createQueues, closeQueues } from './queues.js';
import { createWorkers, closeWorkers } from './workers.js';
import { QUEUE } from './queue-names.js';
import { sheetSyncJobOptions, visaRefreshJobOptions } from './options.js';

export type SchedulerStartInput = Readonly<{
  env: Env;
  db: DbHandle;
  queries: QueriesShim;
  stateMachine: StateMachineShim;
  agents: AgentNodes;
  sheets: SheetsPort;
  startBooking: (booking: Booking) => Promise<void>;
  logger: pino.Logger;
  slackPost?: HandlerDeps['slackPost'];
  redisUrl?: string;
}>;

export type SchedulerHandle = Readonly<{
  conn: RedisConnection | null;
  queues: Queues;
  workers: readonly Worker<JobData>[];
  detach: () => void;
  close: () => Promise<void>;
}>;

const EMPTY_HANDLE = (): SchedulerHandle =>
  Object.freeze({
    conn: null,
    queues: Object.freeze({}) as unknown as Queues,
    workers: [],
    detach: () => undefined,
    close: async () => undefined,
  });

const upsertSheetSync = async (queues: Queues, env: Env): Promise<void> => {
  await queues[QUEUE.sheetSync].upsertJobScheduler(
    'sheet-sync',
    { every: env.SHEET_SYNC_INTERVAL_MS },
    {
      name: QUEUE.sheetSync,
      data: { bookingId: 'sheet-sync', enqueuedAt: Date.now() },
      opts: sheetSyncJobOptions(env),
    },
  );
};

const upsertVisaRefresh = async (queues: Queues, env: Env): Promise<void> => {
  await queues[QUEUE.visaRefresh].upsertJobScheduler(
    'visa-refresh',
    { pattern: env.VISA_REFRESH_CRON, tz: 'UTC' },
    {
      name: QUEUE.visaRefresh,
      data: { bookingId: 'visa-refresh', enqueuedAt: Date.now() },
      opts: visaRefreshJobOptions(env),
    },
  );
};

export const startScheduler = async (input: SchedulerStartInput): Promise<SchedulerHandle> => {
  if (!input.env.WORKERS_ENABLED) {
    input.logger.warn({ event: 'scheduler-disabled' }, 'WORKERS_ENABLED=false, scheduler skipped');
    return EMPTY_HANDLE();
  }
  const conn = createRedisConnection(input.redisUrl ?? input.env.REDIS_URL);
  const queues = createQueues(conn, input.env);
  const deps: HandlerDeps = {
    env: input.env,
    db: input.db,
    queries: input.queries,
    queues,
    stateMachine: input.stateMachine,
    agents: input.agents,
    sheets: input.sheets,
    startBooking: input.startBooking,
    logger: input.logger,
    slackPost: input.slackPost,
  };
  const { workers, detach } = createWorkers(conn, deps, queues);
  await upsertSheetSync(queues, input.env);
  await upsertVisaRefresh(queues, input.env);
  input.logger.info(
    { event: 'scheduler-started', queues: Object.keys(queues), workers: workers.length },
    'BullMQ scheduler started',
  );
  return Object.freeze({
    conn,
    queues,
    workers,
    detach,
    close: async () => {
      detach();
      await closeWorkers(workers);
      await closeQueues(queues);
      await closeRedisConnection(conn);
    },
  });
};

export const stopScheduler = async (handle: SchedulerHandle): Promise<void> => {
  await handle.close();
};
