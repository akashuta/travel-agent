import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking, updateBookingFields } from '../../src/db/queries.js';
import { createSheetsFake } from '../_fakes/index.js';
import { buildSheetSync } from '../../src/services/sheet-sync.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

describe('buildSheetSync', () => {
  it('writes the status to the employee row when the row exists', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    const sheets = createSheetsFake();
    sheets.findRowByEmployeeId.mockResolvedValueOnce({ rowNumber: 5, trigger: '' });
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    expect(sheets.findRowByEmployeeId).toHaveBeenCalledWith(booking.employeeId);
    expect(sheets.updateRow).toHaveBeenCalledWith(5, expect.objectContaining({ status: 'Pending' }));
  });

  it('writes the persisted baggage choice to the row', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    updateBookingFields(db, booking.bookingId, { baggageOutbound: 'checked', baggageReturn: 'checked' });
    const sheets = createSheetsFake();
    sheets.findRowByEmployeeId.mockResolvedValueOnce({ rowNumber: 9, trigger: '' });
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    expect(sheets.updateRow).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ baggageOutbound: 'checked', baggageReturn: 'checked' }),
    );
  });

  it('includes escalationReason when the booking has one persisted', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    updateBookingFields(db, booking.bookingId, { escalationReason: 'visa unverifiable' });
    const sheets = createSheetsFake();
    sheets.findRowByEmployeeId.mockResolvedValueOnce({ rowNumber: 7, trigger: '' });
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    expect(sheets.updateRow).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ status: expect.any(String), escalationReason: 'visa unverifiable' }),
    );
  });

  it('writes confirmedFlightDetails from the selected option', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    updateBookingFields(db, booking.bookingId, {
      selectedOption: {
        id: 'o1', carrier: 'Iberia', priceUsd: 84, durationMinutes: 160, segments: 1,
        summary: 'Iberia LHR→LIS', departAt: '2026-08-15T14:42:00Z', arriveAt: '2026-08-15T17:22:00Z',
        departIata: 'LHR', arriveIata: 'LIS', carryOnIncluded: false, checkedBagsIncluded: false,
      },
    });
    const sheets = createSheetsFake();
    sheets.findRowByEmployeeId.mockResolvedValueOnce({ rowNumber: 11, trigger: '' });
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    const fields = sheets.updateRow.mock.calls[0]?.[1] as { confirmedFlightDetails?: string };
    expect(fields.confirmedFlightDetails).toContain('Iberia');
    expect(fields.confirmedFlightDetails).toContain('LHR→LIS');
    expect(fields.confirmedFlightDetails).toContain('$84');
  });

  it('is a safe no-op when the booking has no sheet row', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    const sheets = createSheetsFake();
    sheets.findRowByEmployeeId.mockResolvedValueOnce(null);
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    expect(sheets.updateRow).not.toHaveBeenCalled();
  });

  it('is a safe no-op when the booking does not exist', async () => {
    const { db } = freshTempDb();
    const sheets = createSheetsFake();
    const sync = buildSheetSync({ db, sheets, logger });

    await sync('missing');

    expect(sheets.findRowByEmployeeId).not.toHaveBeenCalled();
    expect(sheets.updateRow).not.toHaveBeenCalled();
  });
});
