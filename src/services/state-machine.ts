import type pino from 'pino';
import type { SqliteDatabase } from '../db/connection.js';
import type { AuditEntry, AuditLogRow } from '../db/schema.js';
import {
  BOOKING_STATUSES,
  EDGES,
  MANUAL_HANDLING_STATUSES,
  TERMINAL_STATUSES,
  TIMEOUTS,
  TRANSITIONS,
  canTransition,
  type BookingStatus,
} from './state-machine.transitions.js';

export {
  BOOKING_STATUSES,
  EDGES,
  MANUAL_HANDLING_STATUSES,
  TERMINAL_STATUSES,
  TIMEOUTS,
  TRANSITIONS,
  canTransition,
  type BookingStatus,
};

export type TransitionDeps = Readonly<{
  db: SqliteDatabase;
  appendAudit: (db: SqliteDatabase, entry: AuditEntry) => AuditLogRow;
  emitSheetSync: (bookingId: string) => Promise<void>;
  now: () => Date;
  logger: Pick<pino.Logger, 'error'>;
}>;

type BookingStatusRow = { readonly status: BookingStatus; readonly employee_id: string };

/**
 * `Error` subclasses are the single permitted exception to CLAUDE.md's
 * "no `class`" rule — `Error` semantics (`instanceof`, stack capture)
 * require extending `Error`. Two distinct subclasses live in this file:
 * `InvalidTransitionError` (validation rejected a (from, to) pair) and
 * `BookingMissingError` (the booking row no longer exists). Callers that
 * want to retry vs. give up can branch on which one fired.
 */
/* eslint-disable no-restricted-syntax, functional/no-classes, functional/no-this-expressions */
export class InvalidTransitionError extends Error {
  readonly from: BookingStatus;
  readonly to: BookingStatus;
  readonly bookingId: string;
  constructor(args: { from: BookingStatus; to: BookingStatus; bookingId: string }) {
    super(`Invalid transition for booking ${args.bookingId}: ${args.from} → ${args.to}`);
    this.name = 'InvalidTransitionError';
    this.from = args.from;
    this.to = args.to;
    this.bookingId = args.bookingId;
  }
}

export class BookingMissingError extends Error {
  readonly bookingId: string;
  readonly attemptedTo: BookingStatus;
  constructor(args: { bookingId: string; attemptedTo: BookingStatus }) {
    super(`Booking ${args.bookingId} not found while attempting transition to ${args.attemptedTo}`);
    this.name = 'BookingMissingError';
    this.bookingId = args.bookingId;
    this.attemptedTo = args.attemptedTo;
  }
}
/* eslint-enable no-restricted-syntax, functional/no-classes, functional/no-this-expressions */

const runTxn = (
  deps: TransitionDeps,
  bookingId: string,
  newStatus: BookingStatus,
  reason: string | null,
): void => {
  const tx = deps.db.transaction(() => {
    const row = deps.db
      .prepare('SELECT status, employee_id FROM bookings WHERE id = ?')
      .get(bookingId) as BookingStatusRow | undefined;
    if (!row) {
      throw new BookingMissingError({ bookingId, attemptedTo: newStatus });
    }
    if (!canTransition(row.status, newStatus)) {
      throw new InvalidTransitionError({ from: row.status, to: newStatus, bookingId });
    }
    const at = deps.now().toISOString();
    const info =
      newStatus === 'Escalated' && reason !== null
        ? deps.db
            .prepare('UPDATE bookings SET status = ?, updated_at = ?, escalation_reason = ? WHERE id = ?')
            .run(newStatus, at, reason, bookingId)
        : deps.db
            .prepare('UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?')
            .run(newStatus, at, bookingId);
    if (info.changes !== 1) {
      throw new BookingMissingError({ bookingId, attemptedTo: newStatus });
    }
    deps.appendAudit(deps.db, {
      bookingId,
      employeeId: row.employee_id,
      employeeName: row.employee_id,
      step: 'state-machine',
      action: 'transition',
      details: { from: row.status, to: newStatus, reason, at },
      actor: 'system',
    });
  });
  tx();
};

export const transition = async (
  deps: TransitionDeps,
  bookingId: string,
  newStatus: BookingStatus,
  reason?: string,
): Promise<void> => {
  runTxn(deps, bookingId, newStatus, reason ?? null);
  await deps.emitSheetSync(bookingId).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    deps.logger.error(
      { event: 'sheet-sync-failed', bookingId, err: msg },
      'sheet-sync emit failed after committed transition',
    );
  });
};
