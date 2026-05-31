import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { registerBookingRoutes } from '../../src/server/api/bookings.js';
import { newTestApp } from './test-app.js';

const valid = {
  employeeSlackId: 'U1', departureCity: 'London', destination: 'Lisbon',
  dateFrom: '2026-07-20', passportCountry: 'GB', baggageOutbound: 'none',
};

describe('POST /api/bookings', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => { db = openDatabase(':memory:'); runMigrations(db); });

  it('400s on invalid body', async () => {
    const app = newTestApp();
    registerBookingRoutes(app, { db, runBooking: async () => undefined, guard: async () => undefined });
    const res = await app.inject({ method: 'POST', url: '/api/bookings', payload: { departureCity: 'X' } });
    expect(res.statusCode).toBe(400);
  });

  it('creates a booking and invokes runBooking', async () => {
    const runBooking = vi.fn(async () => undefined);
    const app = newTestApp();
    registerBookingRoutes(app, { db, runBooking, guard: async () => undefined });
    const res = await app.inject({ method: 'POST', url: '/api/bookings', payload: valid });
    expect(res.statusCode).toBe(200);
    expect(res.json().bookingId).toBeTruthy();
    expect(runBooking).toHaveBeenCalledOnce();
  });

  it('400s on non-ISO dateFrom', async () => {
    const app = newTestApp();
    registerBookingRoutes(app, { db, runBooking: async () => undefined, guard: async () => undefined });
    const res = await app.inject({ method: 'POST', url: '/api/bookings', payload: { ...valid, dateFrom: '23.06.2026' } });
    expect(res.statusCode).toBe(400);
  });

  it('400s on non-ISO dateTo', async () => {
    const app = newTestApp();
    registerBookingRoutes(app, { db, runBooking: async () => undefined, guard: async () => undefined });
    const res = await app.inject({ method: 'POST', url: '/api/bookings', payload: { ...valid, dateTo: '20.07.2026' } });
    expect(res.statusCode).toBe(400);
  });
});
