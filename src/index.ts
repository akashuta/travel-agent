import 'dotenv/config';
import { loadEnv } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { applyLangSmithEnv, buildLlmClients } from './integrations/llm.js';
import { buildAgentNodes } from './agents/index.js';
import { buildGraph } from './graph/builder.js';
import { buildServer } from './server.js';
import { buildSlackApp } from './slack/app.js';
import { DEFAULT_PORT } from './config/constants.js';
import type { BootHandles } from './lifecycle/boot-handles.js';
import { startScheduler } from './jobs/scheduler.js';
import { noopStateMachine, type DbHandle, type QueriesShim } from './jobs/types.js';

const PACKAGE_VERSION = '0.0.0';

const placeholderDb: DbHandle = Object.freeze({ close: () => undefined });

const placeholderQueries: QueriesShim = Object.freeze({
  getBookingById: () => null,
  appendAuditEntry: () => undefined,
  healthCheck: () => ({ ok: true }),
});

export const boot = async (): Promise<BootHandles> => {
  const env = loadEnv();
  applyLangSmithEnv(env);
  const logger = createLogger(env);
  logger.info({ event: 'boot-start', node_env: env.NODE_ENV }, 'travel-agent booting');

  const llm = buildLlmClients(env);
  logger.info({ event: 'llm-ready', model: llm.chatAnthropic.model }, 'llm clients constructed');

  const agents = buildAgentNodes(logger);
  const graph = buildGraph({ agents });
  logger.info({ event: 'graph-ready', nodes: graph.nodes ? Object.keys(graph.nodes).length : 0 }, 'graph built');

  const fastify = buildServer({ logger, nodeEnv: env.NODE_ENV, version: PACKAGE_VERSION });
  await fastify.listen({ port: env.PORT ?? DEFAULT_PORT, host: '0.0.0.0' });
  logger.info({ event: 'http-listening', port: env.PORT }, 'fastify listening');

  const slack = buildSlackApp(env, logger);
  if (!env.SKIP_SLACK) {
    await slack.start();
    logger.info({ event: 'slack-started' }, 'slack socket-mode connected');
  } else {
    logger.warn({ event: 'slack-skipped' }, 'SKIP_SLACK=true — slack not started');
  }

  const scheduler = env.WORKERS_ENABLED
    ? await startScheduler({
        env,
        db: placeholderDb,
        queries: placeholderQueries,
        stateMachine: noopStateMachine,
        agents,
        logger,
      })
    : null;

  return Object.freeze({ fastify, slack, scheduler, db: null });
};

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  boot().catch((err: unknown) => {
    process.stderr.write(`boot failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
