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

const PACKAGE_VERSION = '0.0.0';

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

  return Object.freeze({ fastify, slack, scheduler: null, db: null });
};

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  boot().catch((err: unknown) => {
    process.stderr.write(`boot failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
