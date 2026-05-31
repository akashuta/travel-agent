import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { insertBooking } from '../../src/db/queries.js';
import type { NewBooking } from '../../src/db/schema.js';
import { listBookings, countByStatus, listEmployees } from '../../src/db/reporting.js';

const newBooking = (over: Partial<NewBooking>): NewBooking => ({
  bookingId: over.bookingId ?? crypto.randomUUID(),
  employeeId: over.employeeId ?? 'U1',
  status: over.status ?? 'Pending',
  departureCity: 'London', returnCity: null, departureAirports: [], returnAirports: [],
  destination: 'Lisbon', dates: { from: '2026-07-20' },
  baggageOutbound: 'none', baggageReturn: 'none', passportCountry: 'GB',
  travelingWithPlus1: false, ppApproved: 'yes', flightOptions: [], selectedOption: null,
  visaStatus: null, escalationReason: null, selfPurchase: false, receiptData: null,
  assignedCoordinator: null, ...over,
});

describe('reporting', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    insertBooking(db, newBooking({ employeeId: 'U1', status: 'Awaiting employee' }));
    insertBooking(db, newBooking({ employeeId: 'U1', status: 'Purchased' }));
    insertBooking(db, newBooking({ employeeId: 'U2', status: 'Awaiting employee' }));
  });

  it('lists all bookings, newest first', () => {
    expect(listBookings(db, {}).length).toBe(3);
  });
  it('filters by status', () => {
    expect(listBookings(db, { status: 'Awaiting employee' }).length).toBe(2);
  });
  it('filters by employeeId', () => {
    expect(listBookings(db, { employeeId: 'U2' }).length).toBe(1);
  });
  it('counts by status', () => {
    const counts = countByStatus(db);
    expect(counts['Awaiting employee']).toBe(2);
    expect(counts['Purchased']).toBe(1);
  });
  it('lists distinct employees with counts', () => {
    const emps = listEmployees(db);
    expect(emps.find((e) => e.employeeId === 'U1')?.count).toBe(2);
    expect(emps.length).toBe(2);
  });
  it('filters by created_at date range', () => {
    expect(listBookings(db, { from: '2999-01-01' }).length).toBe(0);
    expect(listBookings(db, { to: '2999-12-31' }).length).toBe(3);
  });
});
