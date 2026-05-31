import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { insertBooking } from '../../src/db/queries.js';
import { registerBookingRoutes } from '../../src/server/api/bookings.js';
import type { NewBooking } from '../../src/db/schema.js';
import { newTestApp } from './test-app.js';

const passGuard = async () => undefined;
const nb = (over: Partial<NewBooking>): NewBooking => ({
  bookingId: over.bookingId ?? crypto.randomUUID(), employeeId: 'U1', status: 'Pending',
  departureCity: 'London', returnCity: null, departureAirports: [], returnAirports: [],
  destination: 'Lisbon', dates: { from: '2026-07-20' }, baggageOutbound: 'none',
  baggageReturn: 'none', passportCountry: 'GB', travelingWithPlus1: false, ppApproved: 'yes',
  flightOptions: [], selectedOption: null, visaStatus: null, escalationReason: null,
  selfPurchase: false, receiptData: null, assignedCoordinator: null, ...over,
});

const build = (db: ReturnType<typeof openDatabase>) => {
  const app = newTestApp();
  registerBookingRoutes(app, { db, runBooking: async () => undefined, guard: passGuard });
  return app;
};

describe('GET /api/bookings', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => { db = openDatabase(':memory:'); runMigrations(db); });

  it('lists bookings', async () => {
    insertBooking(db, nb({}));
    const res = await build(db).inject({ method: 'GET', url: '/api/bookings' });
    expect(res.statusCode).toBe(200);
    expect(res.json().bookings.length).toBe(1);
  });

  it('404s an unknown booking', async () => {
    const res = await build(db).inject({ method: 'GET', url: '/api/bookings/nope' });
    expect(res.statusCode).toBe(404);
  });
});
