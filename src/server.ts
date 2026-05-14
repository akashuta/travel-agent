import Fastify from 'fastify';
import type { Logger } from './utils/logger.js';
import { HEALTH_ROUTE_PATH } from './config/constants.js';

export type ServerDeps = Readonly<{
  logger: Logger;
  nodeEnv: string;
  version: string;
}>;

type HealthPayload = Readonly<{
  status: 'ok';
  uptimeMs: number;
  version: string;
  env: string;
}>;

const healthPayload = (deps: ServerDeps): HealthPayload => ({
  status: 'ok',
  uptimeMs: Math.round(process.uptime() * 1000),
  version: deps.version,
  env: deps.nodeEnv,
});

export const buildServer = (deps: ServerDeps) => {
  const app = Fastify({ loggerInstance: deps.logger });
  app.get(HEALTH_ROUTE_PATH, async () => healthPayload(deps));
  return app;
};
