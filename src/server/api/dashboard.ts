import type { preHandlerAsyncHookHandler } from 'fastify';
import type { SqliteDatabase } from '../../db/connection.js';
import type { DevRouteHost } from '../dev-bookings.js';
import { countByStatus, listBookings } from '../../db/reporting.js';
import {
  buildDashboardSummary,
  AWAITING_EMPLOYEE_STATUSES,
  AWAITING_COORDINATOR_STATUSES,
} from '../../config/booking-metrics.js';

export type DashboardRoutesDeps = Readonly<{ db: SqliteDatabase; guard: preHandlerAsyncHookHandler }>;

export const registerDashboardRoutes = (app: DevRouteHost, deps: DashboardRoutesDeps): void => {
  const { db, guard } = deps;

  app.get('/api/dashboard/summary', { preHandler: guard }, async () => ({
    summary: buildDashboardSummary(countByStatus(db)),
  }));

  app.get('/api/dashboard/bookings-by-status', { preHandler: guard }, async () => ({
    byStatus: countByStatus(db),
  }));

  app.get('/api/dashboard/awaiting-action', { preHandler: guard }, async () => {
    const all = listBookings(db, {});
    const awaitingEmployee = all.filter((b) => AWAITING_EMPLOYEE_STATUSES.has(b.status));
    const awaitingCoordinator = all.filter((b) => AWAITING_COORDINATOR_STATUSES.has(b.status));
    return { awaitingEmployee, awaitingCoordinator };
  });
};
