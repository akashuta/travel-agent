import Fastify from 'fastify';
import fastifyCors from '@fastify/cors';
import type { Logger } from './utils/logger.js';
import type { SqliteDatabase } from './db/connection.js';
import { HEALTH_ROUTE_PATH } from './config/constants.js';
import { registerDevBookings, type RunBooking } from './server/dev-bookings.js';
import type { Auth } from './integrations/auth.js';
import type { SlackPort } from './integrations/ports.js';
import type { SheetsClient } from './integrations/sheets.js';
import { requireSession } from './server/auth-guard.js';
import { registerBookingRoutes } from './server/api/bookings.js';
import { registerDashboardRoutes } from './server/api/dashboard.js';
import { registerAuditRoutes } from './server/api/audit.js';
import { registerConfigRoutes } from './server/api/config.js';
import { registerAirportsRoutes } from './server/api/airports.js';
import { registerSlackUsersRoutes } from './server/api/slack-users.js';
import { mountAuthHandler } from './server/auth-mount.js';

export type ServerDeps = Readonly<{
  logger: Logger;
  nodeEnv: string;
  version: string;
  db?: SqliteDatabase;
  runBooking?: RunBooking;
  auth?: Auth;
  webOrigin?: string;
  sheetsClient?: SheetsClient;
  slackPort?: SlackPort;
}>;

type HealthPayload = Readonly<{ status: 'ok'; uptimeMs: number; version: string; env: string }>;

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
  if (deps.auth && deps.db && deps.runBooking) {
    if (deps.webOrigin) app.register(fastifyCors, { origin: deps.webOrigin, credentials: true });
    mountAuthHandler(app, deps.auth);
    const guard = requireSession(deps.auth);
    registerBookingRoutes(app, { db: deps.db, runBooking: deps.runBooking, guard });
    registerDashboardRoutes(app, { db: deps.db, guard });
    registerAuditRoutes(app, { db: deps.db, guard });
    registerConfigRoutes(app, { db: deps.db, guard, sheetsClient: deps.sheetsClient });
    registerAirportsRoutes(app, { guard });
    registerSlackUsersRoutes(app, { guard, slackPort: deps.slackPort });
  }
  return app;
};
