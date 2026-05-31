import type { BookingStatus } from '../services/state-machine.js';

export const PLANNED_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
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
  'Escalated',
]);

export const AWAITING_EMPLOYEE_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'Awaiting confirmation',
  'Awaiting employee',
]);

export const AWAITING_COORDINATOR_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'PP approval pending',
  'Price flag — awaiting coordinator',
  'Visa escalation',
  'Awaiting purchase',
]);

export const NEEDS_ATTENTION_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'Escalated',
  'Visa escalation',
  '+1 — manual handling',
]);

export type DashboardSummary = Readonly<{
  total: number;
  byStatus: Readonly<Record<string, number>>;
  planned: number;
  awaitingEmployee: number;
  awaitingCoordinator: number;
  needsAttention: number;
  purchased: number;
}>;

const sumOf = (counts: Readonly<Record<string, number>>, set: ReadonlySet<BookingStatus>): number =>
  Object.entries(counts).reduce((acc, [s, n]) => (set.has(s as BookingStatus) ? acc + n : acc), 0);

export const buildDashboardSummary = (counts: Readonly<Record<string, number>>): DashboardSummary => ({
  total: Object.values(counts).reduce((a, n) => a + n, 0),
  byStatus: counts,
  planned: sumOf(counts, PLANNED_STATUSES),
  awaitingEmployee: sumOf(counts, AWAITING_EMPLOYEE_STATUSES),
  awaitingCoordinator: sumOf(counts, AWAITING_COORDINATOR_STATUSES),
  needsAttention: sumOf(counts, NEEDS_ATTENTION_STATUSES),
  purchased: counts['Purchased'] ?? 0,
});
