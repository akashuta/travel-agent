export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export const BOOKING_STATUSES = [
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
] as const;

export type GroupKey =
  | 'awaiting-employee'
  | 'awaiting-coordinator'
  | 'needs-attention'
  | 'purchased'
  | 'planned';

export const STATUS_GROUPS: Record<GroupKey, readonly string[]> = {
  'awaiting-employee': ['Awaiting confirmation', 'Awaiting employee'],
  'awaiting-coordinator': [
    'PP approval pending',
    'Price flag — awaiting coordinator',
    'Visa escalation',
    'Awaiting purchase',
  ],
  'needs-attention': ['Escalated', 'Visa escalation', '+1 — manual handling'],
  purchased: ['Purchased'],
  planned: [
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
  ],
};

const DANGER = new Set(['Escalated', 'Visa escalation', '+1 — manual handling']);
const WARNING = new Set([
  'PP approval pending',
  'Price flag — awaiting coordinator',
  'Awaiting purchase',
]);
const INFO = new Set(['Awaiting confirmation', 'Awaiting employee']);

export const statusTone = (status: string): Tone => {
  if (status === 'Purchased') return 'success';
  if (DANGER.has(status)) return 'danger';
  if (WARNING.has(status)) return 'warning';
  if (INFO.has(status)) return 'info';
  return 'neutral';
};
