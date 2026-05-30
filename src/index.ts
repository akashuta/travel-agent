import 'dotenv/config';
import { loadEnv } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { applyLangSmithEnv, buildLlmClients } from './integrations/llm.js';
import { buildAgentNodes } from './agents/index.js';
import { buildGraph } from './graph/builder.js';
import { buildServer } from './server.js';
import { resolveSlackApp } from './slack/app.js';
import { DEFAULT_PORT } from './config/constants.js';
import type { BootHandles } from './lifecycle/boot-handles.js';
import { startScheduler } from './jobs/scheduler.js';
import { type QueriesShim, type StateMachineShim } from './jobs/types.js';
import { getDatabase, type SqliteDatabase } from './db/connection.js';
import { runMigrations, setupCheckpointer } from './db/migrate.js';
import * as realQueries from './db/queries.js';
import * as realStateMachine from './services/state-machine.js';
import { registerShutdown, type ShutdownStep } from './lifecycle/shutdown.js';

const SHUTDOWN_HARD_KILL_MS = 25_000;

const buildShutdownSteps = (handles: BootHandles): readonly ShutdownStep[] => [
  { name: 'fastify', run: async () => { await handles.fastify.close(); } },
  { name: 'slack', run: async () => { await handles.slack.stop(); } },
  {
    name: 'scheduler',
    run: async () => {
      if (handles.scheduler) await handles.scheduler.close();
    },
  },
  {
    name: 'db',
    run: async () => {
      if (handles.db) handles.db.close();
    },
  },
];

const PACKAGE_VERSION = '0.0.0';

const queriesAdapter: QueriesShim = Object.freeze({
  getBookingById: realQueries.getBookingById,
  appendAuditEntry: realQueries.appendAuditEntry,
  healthCheck: realQueries.healthCheck,
});

const sheetSyncNoop = async (_bookingId: string): Promise<void> => undefined;

const buildStateMachineAdapter = (
  db: SqliteDatabase,
  logger: Pick<import('pino').Logger, 'error'>,
): StateMachineShim =>
  Object.freeze({
    transition: async (bookingId, _from, to, reason) => {
      await realStateMachine.transition(
        {
          db,
          appendAudit: realQueries.appendAuditEntry,
          emitSheetSync: sheetSyncNoop,
          now: () => new Date(),
          logger,
        },
        bookingId,
        to,
        reason,
      );
    },
    canTransition: realStateMachine.canTransition,
  });

export const boot = async (): Promise<BootHandles> => {
  const env = loadEnv();
  applyLangSmithEnv(env);
  const logger = createLogger(env);
  logger.info({ event: 'boot-start', node_env: env.NODE_ENV }, 'travel-agent booting');

  const db = getDatabase(env.DB_PATH);
  runMigrations(db);
  await setupCheckpointer(db);
  logger.info({ event: 'db-ready', path: env.DB_PATH }, 'sqlite migrations applied');

  const llm = buildLlmClients(env);
  logger.info({ event: 'llm-ready', model: llm.chatAnthropic.model }, 'llm clients constructed');

  const agents = buildAgentNodes(logger);
  const graph = buildGraph({ agents });
  logger.info({ event: 'graph-ready', nodes: graph.nodes ? Object.keys(graph.nodes).length : 0 }, 'graph built');

  const fastify = buildServer({ logger, nodeEnv: env.NODE_ENV, version: PACKAGE_VERSION });
  await fastify.listen({ port: env.PORT ?? DEFAULT_PORT, host: '0.0.0.0' });
  logger.info({ event: 'http-listening', port: env.PORT }, 'fastify listening');

  const slack = resolveSlackApp(env, logger);
  if (env.SKIP_SLACK) {
    logger.warn({ event: 'slack-skipped' }, 'SKIP_SLACK=true — slack not constructed');
  } else {
    await slack.start();
    logger.info({ event: 'slack-started' }, 'slack socket-mode connected');
  }

  const scheduler = env.WORKERS_ENABLED
    ? await startScheduler({
        env,
        db,
        queries: queriesAdapter,
        stateMachine: buildStateMachineAdapter(db, logger),
        agents,
        logger,
      })
    : null;

  return Object.freeze({ fastify, slack, scheduler, db });
};

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const env = loadEnv();
  const mainLogger = createLogger(env);
  boot()
    .then((handles) => {
      registerShutdown({
        steps: buildShutdownSteps(handles),
        hardKillMs: SHUTDOWN_HARD_KILL_MS,
        logger: mainLogger,
      });
    })
    .catch((err: unknown) => {
      process.stderr.write(`boot failed: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
