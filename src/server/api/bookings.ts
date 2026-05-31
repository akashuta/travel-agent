import { randomUUID } from 'node:crypto';
import type { preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import type { SqliteDatabase } from '../../db/connection.js';
import type { DevRouteHost, RunBooking } from '../dev-bookings.js';
import { getBookingById, insertBooking, updateBookingFields } from '../../db/queries.js';
import { listBookings, type BookingFilters } from '../../db/reporting.js';
import type { BookingStatus } from '../../services/state-machine.js';
import type { NewBooking } from '../../db/schema.js';

export type BookingRoutesDeps = Readonly<{
  db: SqliteDatabase;
  runBooking: RunBooking;
  guard: preHandlerAsyncHookHandler;
}>;

export const registerBookingRoutes = (app: DevRouteHost, deps: BookingRoutesDeps): void => {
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

  const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be an ISO date (YYYY-MM-DD)');
  const createSchema = z.object({
    employeeSlackId: z.string().min(1),
    departureCity: z.string().min(1),
    destination: z.string().min(1),
    dateFrom: isoDate,
    dateTo: isoDate.optional(),
    returnDate: isoDate.optional(),
    passportCountry: z.string().length(2),
    baggageOutbound: z.enum(['carry-on', 'checked', 'none']),
    baggageReturn: z.enum(['carry-on', 'checked', 'none']).default('none'),
    assignedCoordinator: z.string().optional(),
  });

  app.post('/api/bookings', { preHandler: guard }, async (request, reply) => {
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    }
    const b = parsed.data;
    const newBooking: NewBooking = {
      bookingId: randomUUID(),
      employeeId: b.employeeSlackId,
      status: 'Pending',
      departureCity: b.departureCity,
      returnCity: null,
      departureAirports: [],
      returnAirports: [],
      destination: b.destination,
      dates: {
        from: b.dateFrom,
        ...(b.dateTo ? { to: b.dateTo } : {}),
        ...(b.returnDate ? { return: b.returnDate } : {}),
      },
      baggageOutbound: b.baggageOutbound,
      baggageReturn: b.baggageReturn,
      passportCountry: b.passportCountry,
      travelingWithPlus1: false,
      ppApproved: 'yes',
      flightOptions: [],
      selectedOption: null,
      visaStatus: null,
      escalationReason: null,
      selfPurchase: false,
      receiptData: null,
      assignedCoordinator: b.assignedCoordinator ?? null,
    };
    const booking = insertBooking(db, newBooking);
    await deps.runBooking(booking);
    return reply.code(200).send({ bookingId: booking.bookingId, status: getBookingById(db, booking.bookingId)?.status ?? booking.status });
  });

  const patchSchema = z.object({
    assignedCoordinator: z.string().min(1),
  });

  app.patch('/api/bookings/:id', { preHandler: guard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = patchSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'no valid fields to update' });
    }
    if (!getBookingById(db, id)) return reply.code(404).send({ error: 'not found' });
    const booking = updateBookingFields(db, id, parsed.data);
    return { booking };
  });
};
