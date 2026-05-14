import type pino from 'pino';
import type { SqliteDatabase } from '../db/connection.js';
import type { AuditEntry, AuditLogRow } from '../db/schema.js';

/**
 * Canonical booking-status union. Single source of truth for every
 * `bookings.status` value in the system. String-literal union (not enum) so
 * values round-trip through SQLite TEXT columns without conversion and stay
 * JSON-safe. The em-dashes in `+1 — manual handling` and
 * `Price flag — awaiting coordinator` are U+2014.
 */
export type BookingStatus =
  | 'Pending'
  | 'PP approval pending'
  | 'Awaiting confirmation'
  | 'Searching'
  | '+1 — manual handling'
  | 'Price flag — awaiting coordinator'
  | 'Visa escalation'
  | 'Awaiting employee'
  | 'Self-purchase — awaiting receipt'
  | 'Self-purchased — awaiting reimbursement'
  | 'Awaiting purchase'
  | 'Declined by employee'
  | 'Purchased'
  | 'Cancelled'
  | 'Escalated';

export const BOOKING_STATUSES: readonly BookingStatus[] = [
  'Pending',
  'PP approval pending',
  'Awaiting confirmation',
  'Searching',
  '+1 — manual handling',
  'Price flag — awaiting coordinator',
  'Visa escalation',
  'Awaiting employee',
  'Self-purchase — awaiting receipt',
  'Self-purchased — awaiting reimbursement',
  'Awaiting purchase',
  'Declined by employee',
  'Purchased',
  'Cancelled',
  'Escalated',
];

export const TERMINAL_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'Purchased',
  'Cancelled',
  'Declined by employee',
]);

/**
 * `+1 — manual handling` is treated as terminal-pending in the validated
 * `transition()` path. Distinct from `TERMINAL_STATUSES`; the eventual
 * coordinator-driven escape route lives in a future `forceTransition` module.
 */
export const MANUAL_HANDLING_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  '+1 — manual handling',
]);

const EDGES: ReadonlyArray<readonly [BookingStatus, BookingStatus]> = [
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
  ['Awaiting employee', 'Awaiting purchase'],
  ['Awaiting employee', 'Self-purchase — awaiting receipt'],
  ['Awaiting employee', 'Declined by employee'],
  ['Awaiting employee', 'Escalated'],
  ['Self-purchase — awaiting receipt', 'Self-purchased — awaiting reimbursement'],
  ['Self-purchase — awaiting receipt', 'Escalated'],
  ['Self-purchased — awaiting reimbursement', 'Purchased'],
  ['Awaiting purchase', 'Purchased'],
  ['Escalated', 'Searching'],
  ['Escalated', 'Cancelled'],
];

const buildTransitions = (): ReadonlyMap<BookingStatus, ReadonlySet<BookingStatus>> => {
  const grouped = BOOKING_STATUSES.reduce<ReadonlyMap<BookingStatus, readonly BookingStatus[]>>(
    (acc, status) => new Map([...acc, [status, []]]),
    new Map(),
  );
  const populated = EDGES.reduce<ReadonlyMap<BookingStatus, readonly BookingStatus[]>>(
    (acc, [from, to]) => new Map([...acc, [from, [...(acc.get(from) ?? []), to]]]),
    grouped,
  );
  return new Map([...populated].map(([k, v]) => [k, new Set(v)]));
};

export const TRANSITIONS: ReadonlyMap<BookingStatus, ReadonlySet<BookingStatus>> =
  buildTransitions();

export const TIMEOUTS: ReadonlyMap<
  BookingStatus,
  { readonly reminderMs?: number; readonly escalationMs: number; readonly onEscalation: BookingStatus }
> = new Map([
  [
    'Awaiting confirmation',
    { reminderMs: 24 * 60 * 60 * 1000, escalationMs: 48 * 60 * 60 * 1000, onEscalation: 'Escalated' as BookingStatus },
  ],
  [
    'Price flag — awaiting coordinator',
    { escalationMs: 48 * 60 * 60 * 1000, onEscalation: 'Escalated' as BookingStatus },
  ],
  [
    'Awaiting employee',
    { reminderMs: 24 * 60 * 60 * 1000, escalationMs: 48 * 60 * 60 * 1000, onEscalation: 'Escalated' as BookingStatus },
  ],
  [
    'Self-purchase — awaiting receipt',
    { reminderMs: 48 * 60 * 60 * 1000, escalationMs: 96 * 60 * 60 * 1000, onEscalation: 'Escalated' as BookingStatus },
  ],
]);

export const canTransition = (from: BookingStatus, to: BookingStatus): boolean =>
  TRANSITIONS.get(from)?.has(to) ?? false;

export type TransitionDeps = Readonly<{
  db: SqliteDatabase;
  appendAudit: (db: SqliteDatabase, entry: AuditEntry) => AuditLogRow;
  emitSheetSync: (bookingId: string) => Promise<void>;
  now: () => Date;
  logger: Pick<pino.Logger, 'error'>;
}>;

type BookingStatusRow = { readonly status: BookingStatus; readonly employee_id: string };

/**
 * Single permitted `class` in this module: `Error` subclasses must extend
 * `Error` to preserve `instanceof` semantics and stack capture. Documented
 * exception to the FP-only rule in CLAUDE.md.
 */
/* eslint-disable no-restricted-syntax, functional/no-classes, functional/no-this-expressions */
export class InvalidTransitionError extends Error {
  readonly from: BookingStatus | null;
  readonly to: BookingStatus;
  readonly bookingId: string;
  constructor(args: { from: BookingStatus | null; to: BookingStatus; bookingId: string }) {
    super(`Invalid transition for booking ${args.bookingId}: ${args.from ?? 'null'} → ${args.to}`);
    this.name = 'InvalidTransitionError';
    this.from = args.from;
    this.to = args.to;
    this.bookingId = args.bookingId;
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
      throw new InvalidTransitionError({ from: null, to: newStatus, bookingId });
    }
    if (!canTransition(row.status, newStatus)) {
      throw new InvalidTransitionError({ from: row.status, to: newStatus, bookingId });
    }
    const at = deps.now().toISOString();
    const info = deps.db
      .prepare('UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?')
      .run(newStatus, at, bookingId);
    if (info.changes !== 1) {
      throw new InvalidTransitionError({ from: row.status, to: newStatus, bookingId });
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
    deps.logger.error({ event: 'sheet-sync-failed', bookingId, err: msg }, 'sheet-sync emit failed after committed transition');
  });
};
