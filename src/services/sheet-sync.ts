import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { SheetsPort } from '../integrations/ports.js';
import type { AgentWritableFields } from '../integrations/sheets-schema.js';
import type { Booking as DbBooking } from '../db/schema.js';
import type { FlightOption } from '../graph/state.js';
import { getBookingById } from '../db/queries.js';

export type SheetSyncDeps = Readonly<{
  db: SqliteDatabase;
  sheets: SheetsPort;
  logger: Logger;
}>;

const hhmm = (iso: string | null): string => (iso ? (iso.match(/T(\d{2}:\d{2})/)?.[1] ?? '') : '');

const formatConfirmedFlight = (opt: FlightOption): string => {
  const route = opt.departIata && opt.arriveIata ? `${opt.departIata}→${opt.arriveIata}` : opt.summary;
  const dep = hhmm(opt.departAt);
  const arr = hhmm(opt.arriveAt);
  const times = dep && arr ? ` · ${dep}→${arr}` : '';
  return `${opt.carrier} · ${route}${times} · $${Math.round(opt.priceUsd)}`;
};

const writableFor = (booking: DbBooking): AgentWritableFields => {
  const base: AgentWritableFields = {
    status: booking.status,
    baggageOutbound: booking.baggageOutbound,
    baggageReturn: booking.baggageReturn,
  };
  const withEsc =
    booking.escalationReason && booking.escalationReason.length > 0
      ? { ...base, escalationReason: booking.escalationReason }
      : base;
  return booking.selectedOption
    ? { ...withEsc, confirmedFlightDetails: formatConfirmedFlight(booking.selectedOption) }
    : withEsc;
};

export const buildSheetSync =
  (deps: SheetSyncDeps) =>
  async (bookingId: string): Promise<void> => {
    const booking = getBookingById(deps.db, bookingId);
    if (!booking) {
      deps.logger.debug({ event: 'sheet-sync.no_booking', bookingId }, 'sheet-sync: booking not found');
      return;
    }
    const loc = await deps.sheets.findRowByEmployeeId(booking.employeeId);
    if (!loc) {
      deps.logger.debug(
        { event: 'sheet-sync.no_row', bookingId, employeeId: booking.employeeId },
        'sheet-sync: no sheet row for employee',
      );
      return;
    }
    await deps.sheets.updateRow(loc.rowNumber, writableFor(booking));
  };
