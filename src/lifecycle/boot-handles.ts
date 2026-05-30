import type { SlackHandle } from '../slack/app.js';
import type { RedisConnection } from '../jobs/redis.js';
import type { buildServer } from '../server.js';

export type FastifyHandle = ReturnType<typeof buildServer>;

export type DbHandle = Readonly<{
  close: () => void;
}>;

export type SchedulerHandle = Readonly<{
  close: () => Promise<void>;
}>;

export type BootHandles = Readonly<{
  fastify: FastifyHandle;
  slack: SlackHandle;
  scheduler: SchedulerHandle | null;
  db: DbHandle | null;
  jobsConnection: RedisConnection | null;
}>;
