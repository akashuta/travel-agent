import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { SheetsPort } from '../integrations/ports.js';
import type { BookingRow } from '../integrations/sheets-schema.js';
import type { Booking, BaggageType, NewBooking } from '../db/schema.js';
import { insertBooking, listBookingsByEmployee } from '../db/queries.js';
import { TERMINAL_STATUSES } from '../services/state-machine.js';

const BAGGAGE = new Set<BaggageType>(['carry-on', 'checked', 'none']);

const asBaggage = (raw: string, fallback: BaggageType): BaggageType =>
  BAGGAGE.has(raw as BaggageType) ? (raw as BaggageType) : fallback;

export const sheetRowToNewBooking = (
  newId: () => string,
  row: BookingRow,
): NewBooking | null => {
  const required = [
    row.employeeId,
    row.departureCity,
    row.destination,
    row.departureFrom,
    row.passportCountry,
    row.baggageOutbound,
  ];
  if (required.some((v) => v.length === 0)) return null;
  if (row.passportCountry.length !== 2) return null;
  if (!BAGGAGE.has(row.baggageOutbound as BaggageType)) return null;
  return {
    bookingId: newId(),
    employeeId: row.employeeId,
    status: 'Pending',
    departureCity: row.departureCity,
    returnCity: row.returnCity.length > 0 ? row.returnCity : null,
    departureAirports: row.departureAirportPref.length > 0 ? [row.departureAirportPref] : [],
    returnAirports: row.returnAirportPref.length > 0 ? [row.returnAirportPref] : [],
    destination: row.destination,
    dates: {
      from: row.departureFrom,
      ...(row.departureTo.length > 0 ? { to: row.departureTo } : {}),
      ...(row.returnDate.length > 0 ? { return: row.returnDate } : {}),
    },
    baggageOutbound: row.baggageOutbound as BaggageType,
    baggageReturn: asBaggage(row.baggageReturn, 'none'),
    passportCountry: row.passportCountry,
    travelingWithPlus1: row.plus1,
    ppApproved: row.ppApproved,
    flightOptions: [],
    selectedOption: null,
    visaStatus: null,
    escalationReason: null,
    selfPurchase: false,
    receiptData: null,
    assignedCoordinator: row.assignedCoordinator.length > 0 ? row.assignedCoordinator : null,
  };
};

export type SheetIntakeDeps = Readonly<{
  db: SqliteDatabase;
  sheets: SheetsPort;
  startBooking: (booking: Booking) => Promise<void>;
  ids: Readonly<{ newId: () => string }>;
  logger: Logger;
}>;

const hasActiveBooking = (deps: SheetIntakeDeps, employeeId: string): boolean =>
  listBookingsByEmployee(deps.db, employeeId).some((b) => !TERMINAL_STATUSES.has(b.status));

export const buildSheetIntake =
  (deps: SheetIntakeDeps) =>
  async (): Promise<void> => {
    const rows = await deps.sheets.readAllRows();
    const triggered = rows.filter((r) => r.trigger.trim().toLowerCase() === 'start');
    await triggered.reduce<Promise<void>>(async (prev, row) => {
      await prev;
      if (hasActiveBooking(deps, row.employeeId)) {
        deps.logger.info(
          { event: 'sheet-intake.skip_active', employeeId: row.employeeId },
          'intake skipped: active booking exists',
        );
        return;
      }
      const newBooking = sheetRowToNewBooking(deps.ids.newId, row);
      if (!newBooking) {
        deps.logger.warn(
          { event: 'sheet-intake.invalid_row', rowNumber: row.rowNumber, employeeId: row.employeeId },
          'intake skipped: row failed validation',
        );
        return;
      }
      const booking = insertBooking(deps.db, newBooking);
      await deps.sheets.updateRow(row.rowNumber, { bookingId: booking.bookingId });
      await deps.sheets.clearTrigger(row.rowNumber);
      await deps.startBooking(booking);
      deps.logger.info(
        { event: 'sheet-intake.created', bookingId: booking.bookingId, employeeId: booking.employeeId },
        'intake: booking created and started',
      );
    }, Promise.resolve());
  };
