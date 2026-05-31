import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { appendAuditEntry, insertBooking } from '../../src/db/queries.js';
import { registerAuditRoutes } from '../../src/server/api/audit.js';
import type { NewBooking } from '../../src/db/schema.js';
import { newTestApp } from './test-app.js';

const nb = (bookingId: string): NewBooking => ({
  bookingId, employeeId: 'U1', status: 'Pending', departureCity: 'London', returnCity: null,
  departureAirports: [], returnAirports: [], destination: 'Lisbon', dates: { from: '2026-07-20' },
  baggageOutbound: 'none', baggageReturn: 'none', passportCountry: 'GB', travelingWithPlus1: false,
  ppApproved: 'yes', flightOptions: [], selectedOption: null, visaStatus: null,
  escalationReason: null, selfPurchase: false, receiptData: null, assignedCoordinator: null,
});

describe('audit routes', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => { db = openDatabase(':memory:'); runMigrations(db); });

  it('returns audit entries for a booking', async () => {
    insertBooking(db, nb('b1'));
    appendAuditEntry(db, { bookingId: 'b1', employeeId: 'U1', employeeName: 'A', step: 's', action: 'a', details: null, actor: 'system' });
    const app = newTestApp();
    registerAuditRoutes(app, { db, guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/audit-log?bookingId=b1' });
    expect(res.statusCode).toBe(200);
    expect(res.json().entries.length).toBe(1);
  });

  it('400s without bookingId', async () => {
    const app = newTestApp();
    registerAuditRoutes(app, { db, guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/audit-log' });
    expect(res.statusCode).toBe(400);
  });
});
