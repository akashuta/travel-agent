import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking, updateBookingFields } from '../../src/db/queries.js';
import { createSheetsFake } from '../_fakes/index.js';
import { buildSheetSync } from '../../src/services/sheet-sync.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

describe('buildSheetSync', () => {
  it('updates the row found by bookingId', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    const sheets = createSheetsFake();
    sheets.findRowByBookingId.mockResolvedValueOnce({ rowNumber: 5, trigger: '' });
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    expect(sheets.findRowByBookingId).toHaveBeenCalledWith(booking.bookingId);
    expect(sheets.updateRow).toHaveBeenCalledWith(5, expect.objectContaining({ status: 'Pending' }));
    expect(sheets.appendRow).not.toHaveBeenCalled();
  });

  it('writes the persisted baggage choice to the row', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    updateBookingFields(db, booking.bookingId, { baggageOutbound: 'checked', baggageReturn: 'checked' });
    const sheets = createSheetsFake();
    sheets.findRowByBookingId.mockResolvedValueOnce({ rowNumber: 9, trigger: '' });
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
    sheets.findRowByBookingId.mockResolvedValueOnce({ rowNumber: 7, trigger: '' });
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
    sheets.findRowByBookingId.mockResolvedValueOnce({ rowNumber: 11, trigger: '' });
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    const fields = sheets.updateRow.mock.calls[0]?.[1] as { confirmedFlightDetails?: string };
    expect(fields.confirmedFlightDetails).toContain('Iberia');
    expect(fields.confirmedFlightDetails).toContain('LHR→LIS');
    expect(fields.confirmedFlightDetails).toContain('$84');
  });

  it('appends a new row (with bookingId) when no sheet row exists yet', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    const sheets = createSheetsFake();
    sheets.findRowByBookingId.mockResolvedValueOnce(null);
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    expect(sheets.updateRow).not.toHaveBeenCalled();
    expect(sheets.appendRow).toHaveBeenCalledTimes(1);
    expect(sheets.appendRow).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: booking.bookingId,
        employeeId: booking.employeeId,
        status: 'Pending',
      }),
    );
  });

  it('is a safe no-op when the booking does not exist', async () => {
    const { db } = freshTempDb();
    const sheets = createSheetsFake();
    const sync = buildSheetSync({ db, sheets, logger });

    await sync('missing');

    expect(sheets.findRowByBookingId).not.toHaveBeenCalled();
    expect(sheets.updateRow).not.toHaveBeenCalled();
    expect(sheets.appendRow).not.toHaveBeenCalled();
  });
});
