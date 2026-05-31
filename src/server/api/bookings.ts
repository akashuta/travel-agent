import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { SqliteDatabase } from '../../db/connection.js';
import type { RunBooking } from '../dev-bookings.js';
import { getBookingById } from '../../db/queries.js';
import { listBookings, type BookingFilters } from '../../db/reporting.js';
import type { BookingStatus } from '../../services/state-machine.js';

export type BookingRoutesDeps = Readonly<{
  db: SqliteDatabase;
  runBooking: RunBooking;
  guard: preHandlerAsyncHookHandler;
}>;

export const registerBookingRoutes = (app: FastifyInstance, deps: BookingRoutesDeps): void => {
  const { db, guard } = deps;

  app.get('/api/bookings', { preHandler: guard }, async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const filters: BookingFilters = {
      status: q.status as BookingStatus | undefined,
      employeeId: q.employeeId,
      from: q.from,
      to: q.to,
    };
    return { bookings: listBookings(db, filters) };
  });

  app.get('/api/bookings/:id', { preHandler: guard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const booking = getBookingById(db, id);
    if (!booking) return reply.code(404).send({ error: 'not found' });
    return { booking };
  });
};
