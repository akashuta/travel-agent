import Fastify from 'fastify';
import type { Logger } from './utils/logger.js';
import type { SqliteDatabase } from './db/connection.js';
import { HEALTH_ROUTE_PATH } from './config/constants.js';
import { registerDevBookings, type RunBooking } from './server/dev-bookings.js';

export type ServerDeps = Readonly<{
  logger: Logger;
  nodeEnv: string;
  version: string;
  db?: SqliteDatabase;
  runBooking?: RunBooking;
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
  if (deps.nodeEnv !== 'production' && deps.db && deps.runBooking) {
    registerDevBookings(app, { db: deps.db, runBooking: deps.runBooking });
  }
  return app;
};
