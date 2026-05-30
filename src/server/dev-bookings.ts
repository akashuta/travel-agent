import { randomUUID } from 'node:crypto';
import type { Server, IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { SqliteDatabase } from '../db/connection.js';
import type { Logger } from '../utils/logger.js';
import type { Booking } from '../graph/state.js';
import type { NewBooking } from '../db/schema.js';
import { insertBooking, getBookingById } from '../db/queries.js';

export type DevRouteHost = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>;

export type RunBooking = (booking: Booking) => Promise<void>;

export type DevBookingsDeps = Readonly<{
  db: SqliteDatabase;
  runBooking: RunBooking;
}>;

const bodySchema = z.object({
  employeeSlackId: z.string().min(1),
  departureCity: z.string().min(1),
  destination: z.string().min(1),
  dateFrom: z.string().min(1),
  dateTo: z.string().min(1).optional(),
  passportCountry: z.string().length(2),
  baggageOutbound: z.enum(['carry-on', 'checked', 'none']),
  baggageReturn: z.enum(['carry-on', 'checked', 'none']).default('none'),
});

type DevBookingBody = z.infer<typeof bodySchema>;

const toNewBooking = (body: DevBookingBody): NewBooking => ({
  bookingId: randomUUID(),
  employeeId: body.employeeSlackId,
  status: 'Pending',
  departureCity: body.departureCity,
  returnCity: null,
  departureAirports: [],
  returnAirports: [],
  destination: body.destination,
  dates: body.dateTo ? { from: body.dateFrom, to: body.dateTo } : { from: body.dateFrom },
  baggageOutbound: body.baggageOutbound,
  baggageReturn: body.baggageReturn,
  passportCountry: body.passportCountry,
  travelingWithPlus1: false,
  ppApproved: 'yes',
  flightOptions: [],
  selectedOption: null,
  visaStatus: null,
  escalationReason: null,
  selfPurchase: false,
  receiptData: null,
  assignedCoordinator: null,
});

export const registerDevBookings = (app: DevRouteHost, deps: DevBookingsDeps): void => {
  app.post('/dev/bookings', async (request, reply) => {
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    }
    const booking = insertBooking(deps.db, toNewBooking(parsed.data));
    await deps.runBooking(booking);
    const final = getBookingById(deps.db, booking.bookingId);
    return reply.code(200).send({ bookingId: booking.bookingId, status: final?.status ?? booking.status });
  });
};
