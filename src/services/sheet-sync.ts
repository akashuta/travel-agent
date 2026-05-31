import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { SheetsPort } from '../integrations/ports.js';
import type { AgentWritableFields } from '../integrations/sheets-schema.js';
import { getBookingById } from '../db/queries.js';

export type SheetSyncDeps = Readonly<{
  db: SqliteDatabase;
  sheets: SheetsPort;
  logger: Logger;
}>;

const writableFor = (
  status: string,
  escalationReason: string | null,
  baggageOutbound: string,
  baggageReturn: string,
): AgentWritableFields => {
  const base: AgentWritableFields = { status, baggageOutbound, baggageReturn };
  return escalationReason && escalationReason.length > 0 ? { ...base, escalationReason } : base;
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
    await deps.sheets.updateRow(
      loc.rowNumber,
      writableFor(
        booking.status,
        booking.escalationReason,
        booking.baggageOutbound,
        booking.baggageReturn,
      ),
    );
  };
