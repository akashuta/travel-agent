import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { insertBooking } from '../../src/db/queries.js';
import { registerDashboardRoutes } from '../../src/server/api/dashboard.js';
import type { NewBooking } from '../../src/db/schema.js';
import { newTestApp } from './test-app.js';

const nb = (status: NewBooking['status']): NewBooking => ({
  bookingId: crypto.randomUUID(), employeeId: 'U1', status, departureCity: 'London',
  returnCity: null, departureAirports: [], returnAirports: [], destination: 'Lisbon',
  dates: { from: '2026-07-20' }, baggageOutbound: 'none', baggageReturn: 'none',
  passportCountry: 'GB', travelingWithPlus1: false, ppApproved: 'yes', flightOptions: [],
  selectedOption: null, visaStatus: null, escalationReason: null, selfPurchase: false,
  receiptData: null, assignedCoordinator: null,
});

describe('GET /api/dashboard/summary', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => { db = openDatabase(':memory:'); runMigrations(db); });

  it('returns rolled-up metrics', async () => {
    insertBooking(db, nb('Awaiting employee'));
    insertBooking(db, nb('Purchased'));
    const app = newTestApp();
    registerDashboardRoutes(app, { db, guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/dashboard/summary' });
    expect(res.statusCode).toBe(200);
    expect(res.json().summary.total).toBe(2);
    expect(res.json().summary.awaitingEmployee).toBe(1);
  });
});
