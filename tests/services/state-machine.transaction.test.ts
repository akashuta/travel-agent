import { afterEach, describe, expect, it } from 'vitest';
import {
  InvalidTransitionError,
  transition,
  type TransitionDeps,
} from '../../src/services/state-machine.js';
import { createTempDb, sampleBooking, type TempDb } from '../db/helpers.js';
import { getBookingById, insertBooking } from '../../src/db/queries.js';

const cleanups: TempDb[] = [];
const fresh = (): TempDb => {
  const t = createTempDb();
  cleanups.push(t);
  return t;
};

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.cleanup();
});

describe('transition() — transaction rollback', () => {
  it('rolls back the status update when appendAudit throws', async () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking({ status: 'Pending' }));

    const syncCalls: string[] = [];
    const deps: TransitionDeps = {
      db,
      appendAudit: () => {
        throw new Error('audit append failed');
      },
      emitSheetSync: async (bookingId: string) => {
        syncCalls.push(bookingId);
      },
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

    expect(syncCalls).toEqual([]);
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
