import { describe, expect, it, vi } from 'vitest';
import {
  InvalidTransitionError,
  transition,
  type TransitionDeps,
} from '../../src/services/state-machine.js';
import { freshTempDb as fresh, sampleBooking } from '../db/helpers.js';
import { getBookingById, insertBooking } from '../../src/db/queries.js';

describe('transition() — transaction rollback', () => {
  it('rolls back the status update when appendAudit throws', async () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking({ status: 'Pending' }));

    const emitSheetSync = vi.fn<(bookingId: string) => Promise<void>>().mockResolvedValue();
    const deps: TransitionDeps = {
      db,
      appendAudit: () => {
        throw new Error('audit append failed');
      },
      emitSheetSync,
      now: () => new Date('2026-05-14T10:00:00.000Z'),
      logger: { error: () => undefined },
    };

    await expect(
      transition(deps, booking.bookingId, 'Awaiting confirmation'),
    ).rejects.toThrow(/audit append failed/);

    const after = getBookingById(db, booking.bookingId);
    expect(after?.status).toBe('Pending');

    const count = db
      .prepare('SELECT COUNT(*) as c FROM audit_log WHERE booking_id = ?')
      .get(booking.bookingId) as { c: number };
    expect(count.c).toBe(0);

    expect(emitSheetSync).not.toHaveBeenCalled();
  });

  it('does not throw InvalidTransitionError when the underlying failure is audit', async () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking({ status: 'Pending' }));
    const deps: TransitionDeps = {
      db,
      appendAudit: () => {
        throw new Error('boom');
      },
      emitSheetSync: async () => undefined,
      now: () => new Date(),
      logger: { error: () => undefined },
    };
    try {
      await transition(deps, booking.bookingId, 'Awaiting confirmation');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).not.toBeInstanceOf(InvalidTransitionError);
    }
  });
});
