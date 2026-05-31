import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { SheetsPort } from '../integrations/ports.js';
import type { AgentWritableFields, BookingRowInput } from '../integrations/sheets-schema.js';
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

const rowFor = (booking: DbBooking): BookingRowInput => ({
  bookingId: booking.bookingId,
  employeeId: booking.employeeId,
  departureCity: booking.departureCity,
  destination: booking.destination,
  departureFrom: booking.dates.from,
  departureTo: booking.dates.to ?? '',
  returnDate: booking.dates.return ?? '',
  returnCity: booking.returnCity ?? '',
  departureAirportPref: booking.departureAirports[0] ?? '',
  returnAirportPref: booking.returnAirports[0] ?? '',
  passportCountry: booking.passportCountry,
  baggageOutbound: booking.baggageOutbound,
  baggageReturn: booking.baggageReturn,
  plus1: booking.travelingWithPlus1 ? 'yes' : 'no',
  ppApproved: booking.ppApproved,
  status: booking.status,
  escalationReason: booking.escalationReason ?? '',
  assignedCoordinator: booking.assignedCoordinator ?? '',
  ...(booking.selectedOption
    ? { confirmedFlightDetails: formatConfirmedFlight(booking.selectedOption) }
    : {}),
});

export const buildSheetSync =
  (deps: SheetSyncDeps) =>
  async (bookingId: string): Promise<void> => {
    const booking = getBookingById(deps.db, bookingId);
    if (!booking) {
      deps.logger.debug({ event: 'sheet-sync.no_booking', bookingId }, 'sheet-sync: booking not found');
      return;
    }
    const loc = await deps.sheets.findRowByBookingId(booking.bookingId);
    if (loc) {
      await deps.sheets.updateRow(loc.rowNumber, writableFor(booking));
      return;
    }
    await deps.sheets.appendRow(rowFor(booking));
    deps.logger.debug(
      { event: 'sheet-sync.appended', bookingId: booking.bookingId },
      'sheet-sync: appended a new sheet row',
    );
  };
