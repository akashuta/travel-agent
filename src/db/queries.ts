import type { SqliteDatabase } from './connection.js';
import {
  decodeBooking,
  encodeBookingInsert,
  type AuditEntry,
  type AuditLogRow,
  type Booking,
  type BookingPatch,
  type BookingRow,
  type BookingStatus,
  type NewBooking,
} from './schema.js';

const PATCH_FIELD_MAP: Readonly<Record<keyof BookingPatch, string>> = {
  employeeId: 'employee_id',
  departureCity: 'departure_city',
  returnCity: 'return_city',
  departureAirports: 'departure_airports',
  returnAirports: 'return_airports',
  destination: 'destination',
  dates: 'dates',
  baggageOutbound: 'baggage_outbound',
  baggageReturn: 'baggage_return',
  passportCountry: 'passport_country',
  travelingWithPlus1: 'plus1',
  ppApproved: 'pp_approved',
  flightOptions: 'flight_options',
  selectedOption: 'selected_option',
  visaStatus: 'visa_status',
  escalationReason: 'escalation_reason',
  selfPurchase: 'self_purchase',
  receiptData: 'receipt_data',
  assignedCoordinator: 'assigned_coordinator',
};

const JSON_PATCH_FIELDS = new Set<keyof BookingPatch>([
  'departureAirports',
  'returnAirports',
  'dates',
  'flightOptions',
  'selectedOption',
  'visaStatus',
  'receiptData',
]);

const BOOL_PATCH_FIELDS = new Set<keyof BookingPatch>([
  'travelingWithPlus1',
  'selfPurchase',
]);

const SELECT_BOOKING = `
  SELECT id, employee_id, status, departure_city, return_city, departure_airports,
         return_airports, destination, dates, baggage_outbound, baggage_return,
         passport_country, plus1, pp_approved, flight_options, selected_option,
         visa_status, escalation_reason, self_purchase, receipt_data,
         assigned_coordinator, created_at, updated_at
  FROM bookings
`;

const encodePatchValue = (key: keyof BookingPatch, value: unknown): unknown => {
  if (value === null || value === undefined) return value;
  if (BOOL_PATCH_FIELDS.has(key)) return value === true ? 1 : 0;
  if (JSON_PATCH_FIELDS.has(key)) return JSON.stringify(value);
  return value;
};

export const insertBooking = (db: SqliteDatabase, input: NewBooking): Booking => {
  const row = encodeBookingInsert(input);
  const cols = Object.keys(row);
  const placeholders = cols.map((c) => `@${c}`).join(', ');
  const sql = `INSERT INTO bookings (${cols.join(', ')}) VALUES (${placeholders})`;
  const tx = db.transaction(() => {
    db.prepare(sql).run(row);
    return db.prepare(`${SELECT_BOOKING} WHERE id = ?`).get(input.bookingId) as BookingRow;
  });
  return decodeBooking(tx());
};

export const updateBookingFields = (
  db: SqliteDatabase,
  id: string,
  patch: BookingPatch,
): Booking => {
  const entries = Object.entries(patch) as readonly [keyof BookingPatch, unknown][];
  if (entries.length === 0) {
    throw new Error('updateBookingFields requires a non-empty patch');
  }
  const sets = entries.map(([k]) => `${PATCH_FIELD_MAP[k]} = @${PATCH_FIELD_MAP[k]}`);
  const params = entries.reduce<Record<string, unknown>>(
    (acc, [k, v]) => ({ ...acc, [PATCH_FIELD_MAP[k]]: encodePatchValue(k, v) }),
    { id },
  );
  const sql = `
    UPDATE bookings
    SET ${sets.join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = @id
  `;
  const tx = db.transaction(() => {
    const info = db.prepare(sql).run(params);
    if (info.changes === 0) throw new Error(`Booking ${id} not found`);
    return db.prepare(`${SELECT_BOOKING} WHERE id = ?`).get(id) as BookingRow;
  });
  return decodeBooking(tx());
};

export const getBookingById = (db: SqliteDatabase, id: string): Booking | null => {
  const row = db.prepare(`${SELECT_BOOKING} WHERE id = ?`).get(id) as BookingRow | undefined;
  return row ? decodeBooking(row) : null;
};

export const listBookingsByStatus = (
  db: SqliteDatabase,
  status: BookingStatus,
): readonly Booking[] => {
  const rows = db
    .prepare(`${SELECT_BOOKING} WHERE status = ? ORDER BY updated_at DESC`)
    .all(status) as readonly BookingRow[];
  return rows.map(decodeBooking);
};

export const listBookingsByEmployee = (
  db: SqliteDatabase,
  employeeId: string,
): readonly Booking[] => {
  const rows = db
    .prepare(`${SELECT_BOOKING} WHERE employee_id = ? ORDER BY created_at DESC`)
    .all(employeeId) as readonly BookingRow[];
  return rows.map(decodeBooking);
};

export const appendAuditEntry = (db: SqliteDatabase, entry: AuditEntry): AuditLogRow => {
  const sql = `
    INSERT INTO audit_log (booking_id, employee_id, employee_name, step, action, details, actor)
    VALUES (@booking_id, @employee_id, @employee_name, @step, @action, @details, @actor)
  `;
  const params = {
    booking_id: entry.bookingId,
    employee_id: entry.employeeId,
    employee_name: entry.employeeName,
    step: entry.step,
    action: entry.action,
    details: entry.details === null || entry.details === undefined
      ? null
      : JSON.stringify(entry.details),
    actor: entry.actor,
  };
  const info = db.prepare(sql).run(params);
  return db
    .prepare('SELECT * FROM audit_log WHERE id = ?')
    .get(info.lastInsertRowid) as AuditLogRow;
};

export const getConfig = (db: SqliteDatabase, key: string): unknown => {
  const row = db.prepare('SELECT value FROM config WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? JSON.parse(row.value) : null;
};

export const setConfig = (db: SqliteDatabase, key: string, value: unknown): void => {
  const sql = `
    INSERT INTO config (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `;
  db.prepare(sql).run(key, JSON.stringify(value));
};

export const healthCheck = (db: SqliteDatabase): true => {
  db.prepare('SELECT 1').get();
  return true;
};

export {
  countParseAttempts,
  findParseAttemptByHash,
  recordParseAttempt,
  type ParseAttemptAgent,
  type ParseAttemptRow,
} from './parse-attempts.js';

export {
  getLatestSearch,
  getSummariesForSearch,
  insertSearch,
  insertSummaries,
  type FlightSearchRow,
  type FlightSearchSource,
  type FlightSummaryRow,
} from './flight-search.js';
