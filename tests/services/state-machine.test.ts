import { describe, expect, it, vi } from 'vitest';
import {
  BOOKING_STATUSES,
  BookingMissingError,
  InvalidTransitionError,
  TRANSITIONS,
  canTransition,
  transition,
  type BookingStatus,
  type TransitionDeps,
} from '../../src/services/state-machine.js';
import { freshTempDb as fresh, sampleBooking, type TempDb } from '../db/helpers.js';
import { appendAuditEntry, getBookingById, insertBooking } from '../../src/db/queries.js';

const ALLOWED_EDGES: ReadonlyArray<readonly [BookingStatus, BookingStatus]> = [
  ['Pending', 'PP approval pending'],
  ['Pending', 'Awaiting confirmation'],
  ['Pending', 'Searching'],
  ['Pending', '+1 — manual handling'],
  ['Pending', 'Escalated'],
  ['PP approval pending', 'Awaiting confirmation'],
  ['Awaiting confirmation', 'Searching'],
  ['Awaiting confirmation', 'Declined by employee'],
  ['Awaiting confirmation', 'Escalated'],
  ['Searching', 'Price flag — awaiting coordinator'],
  ['Searching', 'Visa escalation'],
  ['Searching', 'Awaiting employee'],
  ['Searching', 'Escalated'],
  ['Price flag — awaiting coordinator', 'Visa escalation'],
  ['Price flag — awaiting coordinator', 'Awaiting employee'],
  ['Price flag — awaiting coordinator', 'Cancelled'],
  ['Price flag — awaiting coordinator', 'Escalated'],
  ['Visa escalation', 'Awaiting employee'],
  ['Visa escalation', 'Cancelled'],
  ['Visa escalation', 'Escalated'],
  ['Awaiting employee', 'Awaiting purchase'],
  ['Awaiting employee', 'Self-purchase — awaiting receipt'],
  ['Awaiting employee', 'Declined by employee'],
  ['Awaiting employee', 'Escalated'],
  ['Self-purchase — awaiting receipt', 'Self-purchased — awaiting reimbursement'],
  ['Self-purchase — awaiting receipt', 'Escalated'],
  ['Self-purchased — awaiting reimbursement', 'Purchased'],
  ['Awaiting purchase', 'Purchased'],
  ['Awaiting purchase', 'Escalated'],
  ['Escalated', 'Searching'],
  ['Escalated', 'Cancelled'],
];

const isAllowed = (from: BookingStatus, to: BookingStatus): boolean =>
  ALLOWED_EDGES.some(([f, t]) => f === from && t === to);

describe('BOOKING_STATUSES + TRANSITIONS map', () => {
  it('declares exactly 15 statuses', () => {
    expect(BOOKING_STATUSES).toHaveLength(15);
    expect(new Set(BOOKING_STATUSES).size).toBe(15);
  });

  it('has a TRANSITIONS entry for every status', () => {
    for (const s of BOOKING_STATUSES) {
      expect(TRANSITIONS.has(s)).toBe(true);
    }
  });
});

describe('canTransition matrix', () => {
  it.each(BOOKING_STATUSES.flatMap((from) =>
    BOOKING_STATUSES.map((to) => [from, to] as const),
  ))('(%s -> %s)', (from, to) => {
    expect(canTransition(from, to)).toBe(isAllowed(from, to));
  });

  it('allows Visa escalation -> Escalated for the 48h coordinator timeout (TBA-10)', () => {
    expect(canTransition('Visa escalation', 'Escalated')).toBe(true);
  });

  it('allows Awaiting purchase -> Escalated for coordinator cannot-purchase', () => {
    expect(canTransition('Awaiting purchase', 'Escalated')).toBe(true);
  });
});

const silentLogger = (): Pick<import('pino').Logger, 'error'> => ({
  error: () => undefined,
});

type SyncMock = ReturnType<typeof vi.fn<(bookingId: string) => Promise<void>>>;

const buildDeps = (db: TempDb['db']): {
  deps: TransitionDeps;
  emitSheetSync: SyncMock;
} => {
  const emitSheetSync = vi.fn<(bookingId: string) => Promise<void>>().mockResolvedValue();
  const deps: TransitionDeps = {
    db,
    appendAudit: appendAuditEntry,
    emitSheetSync,
    now: () => new Date('2026-05-14T10:00:00.000Z'),
    logger: silentLogger(),
  };
  return { deps, emitSheetSync };
};

describe('transition() happy path', () => {
  it('updates status, writes audit row, calls emitSheetSync once', async () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking({ status: 'Pending' }));
    const { deps, emitSheetSync } = buildDeps(db);

    await transition(deps, booking.bookingId, 'Awaiting confirmation', 'employee replied yes');

    const after = getBookingById(db, booking.bookingId);
    expect(after?.status).toBe('Awaiting confirmation');

    const auditRows = db
      .prepare('SELECT * FROM audit_log WHERE booking_id = ?')
      .all(booking.bookingId) as ReadonlyArray<{ details: string; step: string; action: string }>;
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.step).toBe('state-machine');
    expect(auditRows[0]?.action).toBe('transition');
    const details = JSON.parse(auditRows[0]?.details ?? 'null') as {
      from: string;
      to: string;
      reason: string | null;
      at: string;
    };
    expect(details.from).toBe('Pending');
    expect(details.to).toBe('Awaiting confirmation');
    expect(details.reason).toBe('employee replied yes');
    expect(details.at).toBe('2026-05-14T10:00:00.000Z');

    expect(emitSheetSync).toHaveBeenCalledOnce();
    expect(emitSheetSync).toHaveBeenCalledWith(booking.bookingId);
  });
});

describe('transition() invalid edge', () => {
  it('rejects, leaves status untouched, writes no audit, skips sheet-sync', async () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking({ status: 'Pending' }));
    const { deps, emitSheetSync } = buildDeps(db);

    await expect(
      transition(deps, booking.bookingId, 'Purchased'),
    ).rejects.toBeInstanceOf(InvalidTransitionError);

    const after = getBookingById(db, booking.bookingId);
    expect(after?.status).toBe('Pending');

    const count = db
      .prepare('SELECT COUNT(*) as c FROM audit_log WHERE booking_id = ?')
      .get(booking.bookingId) as { c: number };
    expect(count.c).toBe(0);

    expect(emitSheetSync).not.toHaveBeenCalled();
  });

  it('rejects with BookingMissingError when the booking row does not exist', async () => {
    const { db } = fresh();
    const { deps } = buildDeps(db);
    try {
      await transition(deps, 'nope', 'Awaiting confirmation');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(BookingMissingError);
      expect(err).not.toBeInstanceOf(InvalidTransitionError);
      const e = err as BookingMissingError;
      expect(e.bookingId).toBe('nope');
      expect(e.attemptedTo).toBe('Awaiting confirmation');
    }
  });

  it('sheet-sync failure does NOT roll back the status change', async () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking({ status: 'Pending' }));
    const errorSpy = vi.fn();
    const deps: TransitionDeps = {
      db,
      appendAudit: appendAuditEntry,
      emitSheetSync: async () => {
        throw new Error('sheets down');
      },
      now: () => new Date('2026-05-14T10:00:00.000Z'),
      logger: { error: errorSpy as unknown as import('pino').Logger['error'] },
    };

    await transition(deps, booking.bookingId, 'Awaiting confirmation');

    const after = getBookingById(db, booking.bookingId);
    expect(after?.status).toBe('Awaiting confirmation');
    expect(errorSpy).toHaveBeenCalledOnce();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'sheet-sync-failed', bookingId: booking.bookingId }),
      expect.any(String),
    );
  });
});

describe('transition() persists escalation_reason', () => {
  it('writes the reason onto the booking row when moving to Escalated', async () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking({ status: 'Pending' }));
    const { deps } = buildDeps(db);

    await transition(deps, booking.bookingId, 'Escalated', 'duffel error: departure_date invalid');

    const row = db
      .prepare('SELECT escalation_reason FROM bookings WHERE id = ?')
      .get(booking.bookingId) as { escalation_reason: string | null };
    expect(row.escalation_reason).toBe('duffel error: departure_date invalid');
  });

  it('leaves escalation_reason null on non-escalation transitions', async () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking({ status: 'Pending' }));
    const { deps } = buildDeps(db);

    await transition(deps, booking.bookingId, 'Awaiting confirmation', 'employee replied yes');

    const row = db
      .prepare('SELECT escalation_reason FROM bookings WHERE id = ?')
      .get(booking.bookingId) as { escalation_reason: string | null };
    expect(row.escalation_reason).toBeNull();
  });
});
