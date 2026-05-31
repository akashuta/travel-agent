import type { SqliteDatabase } from './connection.js';
import { decodeBooking, type AuditLogRow, type Booking, type BookingRow, type BookingStatus } from './schema.js';

const SELECT_BOOKING = `
  SELECT id, employee_id, status, departure_city, return_city, departure_airports,
         return_airports, destination, dates, baggage_outbound, baggage_return,
         passport_country, plus1, pp_approved, flight_options, selected_option,
         visa_status, escalation_reason, self_purchase, receipt_data,
         assigned_coordinator, created_at, updated_at
  FROM bookings
`;

export type BookingFilters = Readonly<{
  status?: BookingStatus;
  employeeId?: string;
  from?: string;
  to?: string;
}>;

type FilterEntry = Readonly<{ clause: string; key: string; value: unknown }>;

const buildFilterEntries = (filters: BookingFilters): readonly FilterEntry[] =>
  (
    [
      filters.status !== undefined
        ? { clause: 'status = @status', key: 'status', value: filters.status }
        : null,
      filters.employeeId !== undefined
        ? { clause: 'employee_id = @employeeId', key: 'employeeId', value: filters.employeeId }
        : null,
      filters.from !== undefined
        ? { clause: 'date(created_at) >= date(@from)', key: 'from', value: filters.from }
        : null,
      filters.to !== undefined
        ? { clause: 'date(created_at) <= date(@to)', key: 'to', value: filters.to }
        : null,
    ] as (FilterEntry | null)[]
  ).filter((e): e is FilterEntry => e !== null);

export const listBookings = (db: SqliteDatabase, filters: BookingFilters): readonly Booking[] => {
  const entries = buildFilterEntries(filters);
  const where = entries.length
    ? `WHERE ${entries.map((e) => e.clause).join(' AND ')}`
    : '';
  const params = entries.reduce<Record<string, unknown>>(
    (acc, e) => ({ ...acc, [e.key]: e.value }),
    {},
  );
  const rows = db
    .prepare(`${SELECT_BOOKING} ${where} ORDER BY updated_at DESC`)
    .all(params) as readonly BookingRow[];
  return rows.map(decodeBooking);
};

export const countByStatus = (db: SqliteDatabase): Readonly<Record<string, number>> => {
  const rows = db
    .prepare('SELECT status, COUNT(*) AS count FROM bookings GROUP BY status')
    .all() as readonly { status: string; count: number }[];
  return rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: r.count }), {});
};

export type EmployeeCount = Readonly<{ employeeId: string; count: number }>;

export const listEmployees = (db: SqliteDatabase): readonly EmployeeCount[] => {
  const rows = db
    .prepare(
      'SELECT employee_id AS employeeId, COUNT(*) AS count FROM bookings GROUP BY employee_id ORDER BY count DESC',
    )
    .all() as readonly EmployeeCount[];
  return rows;
};

export const getAuditLog = (db: SqliteDatabase, bookingId: string): readonly AuditLogRow[] =>
  db
    .prepare('SELECT * FROM audit_log WHERE booking_id = ? ORDER BY id ASC')
    .all(bookingId) as readonly AuditLogRow[];
