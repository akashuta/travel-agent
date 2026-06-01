/**
 * Pure data + queries for the booking-status state machine. No side
 * effects, no SQLite, no logger — just the graph and the predicates over
 * it. The effectful `transition()` gate lives in
 * `src/services/state-machine.ts`.
 *
 * The em-dashes in `+1 — manual handling` and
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

export const EDGES: ReadonlyArray<readonly [BookingStatus, BookingStatus]> = [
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
  {
    readonly reminderMs?: number;
    readonly escalationMs: number;
    readonly onEscalation: BookingStatus;
  }
> = new Map([
  [
    'Awaiting confirmation',
    { reminderMs: 24 * 60 * 60 * 1000, escalationMs: 48 * 60 * 60 * 1000, onEscalation: 'Escalated' },
  ],
  [
    'Price flag — awaiting coordinator',
    { escalationMs: 48 * 60 * 60 * 1000, onEscalation: 'Escalated' },
  ],
  [
    'Awaiting employee',
    { reminderMs: 24 * 60 * 60 * 1000, escalationMs: 48 * 60 * 60 * 1000, onEscalation: 'Escalated' },
  ],
  [
    'Self-purchase — awaiting receipt',
    { reminderMs: 48 * 60 * 60 * 1000, escalationMs: 96 * 60 * 60 * 1000, onEscalation: 'Escalated' },
  ],
]);

export const canTransition = (from: BookingStatus, to: BookingStatus): boolean =>
  TRANSITIONS.get(from)?.has(to) ?? false;
