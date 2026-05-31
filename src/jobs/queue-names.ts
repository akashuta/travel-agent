export const QUEUE = Object.freeze({
  employeeReminder: 'employee-reminder',
  employeeEscalation: 'employee-escalation',
  coordinatorTimeout: 'coordinator-timeout',
  receiptReminder: 'receipt-reminder',
  receiptEscalation: 'receipt-escalation',
  sheetSync: 'sheet-sync',
  offerRefresh: 'offer-refresh',
  visaRefresh: 'visa-refresh',
  deadLetter: 'dead-letter',
} as const);

export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];
export type MainQueueName = Exclude<QueueName, typeof QUEUE.deadLetter>;

export const DEAD_LETTER_QUEUE: typeof QUEUE.deadLetter = QUEUE.deadLetter;

export const ALL_MAIN_QUEUES: readonly MainQueueName[] = Object.freeze([
  QUEUE.employeeReminder,
  QUEUE.employeeEscalation,
  QUEUE.coordinatorTimeout,
  QUEUE.receiptReminder,
  QUEUE.receiptEscalation,
  QUEUE.sheetSync,
  QUEUE.offerRefresh,
  QUEUE.visaRefresh,
]);

export const ALL_QUEUES: readonly QueueName[] = Object.freeze([
  ...ALL_MAIN_QUEUES,
  DEAD_LETTER_QUEUE,
]);
