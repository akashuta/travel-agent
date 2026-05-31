import type { preHandlerAsyncHookHandler } from 'fastify';
import type { SqliteDatabase } from '../../db/connection.js';
import type { DevRouteHost } from '../dev-bookings.js';
import { getAuditLog, listEmployees } from '../../db/reporting.js';

export type AuditRoutesDeps = Readonly<{ db: SqliteDatabase; guard: preHandlerAsyncHookHandler }>;

export const registerAuditRoutes = (app: DevRouteHost, deps: AuditRoutesDeps): void => {
  const { db, guard } = deps;

  app.get('/api/audit-log', { preHandler: guard }, async (request, reply) => {
    const { bookingId } = request.query as { bookingId?: string };
    if (!bookingId) return reply.code(400).send({ error: 'bookingId is required' });
    return { entries: getAuditLog(db, bookingId) };
  });

  app.get('/api/employees', { preHandler: guard }, async () => ({ employees: listEmployees(db) }));
};
