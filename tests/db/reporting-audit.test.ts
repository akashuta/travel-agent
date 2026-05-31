import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { appendAuditEntry, insertBooking } from '../../src/db/queries.js';
import type { NewBooking } from '../../src/db/schema.js';
import { getAuditLog } from '../../src/db/reporting.js';

const newBooking = (bookingId: string, employeeId: string): NewBooking => ({
  bookingId,
  employeeId,
  status: 'Pending',
  departureCity: 'London', returnCity: null, departureAirports: [], returnAirports: [],
  destination: 'Lisbon', dates: { from: '2026-07-20' },
  baggageOutbound: 'none', baggageReturn: 'none', passportCountry: 'GB',
  travelingWithPlus1: false, ppApproved: 'yes', flightOptions: [], selectedOption: null,
  visaStatus: null, escalationReason: null, selfPurchase: false, receiptData: null,
  assignedCoordinator: null,
});

describe('getAuditLog', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    insertBooking(db, newBooking('b1', 'U1'));
    insertBooking(db, newBooking('b2', 'U2'));
    appendAuditEntry(db, { bookingId: 'b1', employeeId: 'U1', employeeName: 'A', step: 'orchestrator', action: 'Pending->Searching', details: null, actor: 'system' });
    appendAuditEntry(db, { bookingId: 'b1', employeeId: 'U1', employeeName: 'A', step: 'search', action: 'searched', details: null, actor: 'system' });
    appendAuditEntry(db, { bookingId: 'b2', employeeId: 'U2', employeeName: 'B', step: 'orchestrator', action: 'x', details: null, actor: 'system' });
  });

  it('returns entries for one booking in insertion order', () => {
    const rows = getAuditLog(db, 'b1');
    expect(rows.map((r) => r.action)).toEqual(['Pending->Searching', 'searched']);
  });
});
