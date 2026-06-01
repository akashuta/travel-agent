import pino from 'pino';
import { vi } from 'vitest';
import type { Booking, BookingStatus } from '../../src/graph/state.js';
import type { HandlerDeps, QueriesShim, StateMachineShim } from '../../src/jobs/types.js';
import type { Env } from '../../src/config/env.js';
import type { AgentNodes } from '../../src/agents/index.js';
import type { Queue } from 'bullmq';

export type EnqueueCall = Readonly<{
  queueName: string;
  bookingId: string;
  delay: number | undefined;
}>;

export type TransitionCall = Readonly<{
  bookingId: string;
  from: BookingStatus;
  to: BookingStatus;
}>;

export type AgentCall = Readonly<{ name: string }>;

export type FakeQueueState = Readonly<{
  enqueues: readonly EnqueueCall[];
  transitions: readonly TransitionCall[];
  agentCalls: readonly AgentCall[];
}>;

export type FakeHarness = Readonly<{
  deps: HandlerDeps;
  state: () => FakeQueueState;
}>;

const silentLogger = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const makeFakeQueue = (
  name: string,
  record: (call: EnqueueCall) => void,
): Queue =>
  ({
    name,
    add: async (
      _jobName: string,
      data: { bookingId: string },
      opts?: { delay?: number; jobId?: string },
    ) => {
      record({ queueName: name, bookingId: data.bookingId, delay: opts?.delay });
      return { id: opts?.jobId ?? `${name}:${data.bookingId}` };
    },
  }) as unknown as Queue;

export const buildFakeEnv = (overrides: Partial<Env> = {}): Env =>
  ({
    JOB_MAX_ATTEMPTS: 3,
    JOB_BACKOFF_BASE_MS: 60_000,
    SHEET_SYNC_INTERVAL_MS: 60_000,
    EMPLOYEE_REMINDER_DELAY_MS: 1_000,
    EMPLOYEE_ESCALATION_DELAY_MS: 2_000,
    COORDINATOR_TIMEOUT_DELAY_MS: 3_000,
    RECEIPT_REMINDER_DELAY_MS: 4_000,
    RECEIPT_ESCALATION_DELAY_MS: 5_000,
    WORKERS_ENABLED: true,
    VISA_INGEST_MODEL: 'claude-haiku-4-5',
    VISA_REFRESH_CRON: '0 4 * * *',
    ...overrides,
  }) as unknown as Env;

const noopAgent = async (): Promise<Record<string, never>> => ({});

const buildAgents = (record: (entry: AgentCall) => void): AgentNodes => {
  const named = (name: string) => async () => {
    record({ name });
    return {};
  };
  return {
    orchestrator: { handle: noopAgent },
    confirmation: {
      sendInitialDM: noopAgent,
      handleReply: noopAgent,
      reminderTick: named('confirmation.reminderTick'),
      escalateOnTimeout: named('confirmation.escalateOnTimeout'),
    },
    employeeOutreach: {
      initialDM: noopAgent,
      reminder: named('employee.reminder'),
      escalateAfterTimeout: named('employee.escalateAfterTimeout'),
    },
    escalation: {
      toCoordinator: named('escalation.toCoordinator'),
      nudgeCoordinator: named('escalation.nudgeCoordinator'),
    },
    receipt: {
      reminder: named('receipt.reminder'),
      escalation: named('receipt.escalation'),
      parseReceipt: noopAgent,
    },
    search: {
      search: named('search.search'),
      refresh: async () => ({ freshOption: null, priceChanged: false }),
    },
    compliance: {
      check: named('compliance.check'),
      handleCoordinatorPriceResponse: noopAgent,
      handleCoordinatorVisaResponse: noopAgent,
      handleCoordinatorEscalationResponse: noopAgent,
      applyEscalationOverride: noopAgent,
      priceTimeoutTick: noopAgent,
      visaTimeoutTick: noopAgent,
    },
    presentation: {
      send: named('presentation.send'),
      handleReply: noopAgent,
      reminderTick: named('presentation.reminderTick'),
      escalateOnTimeout: named('presentation.escalateOnTimeout'),
    },
    visa: { check: noopAgent, escalateIfRequired: noopAgent },
    purchase: {
      notifyCoordinator: noopAgent,
      detectPurchased: noopAgent,
      requestReceipt: noopAgent,
      parseReceipt: noopAgent,
      markReimbursed: noopAgent,
      receiptReminderTick: noopAgent,
      escalateOnReceiptTimeout: noopAgent,
    },
    plus1Handler: { manualHandoff: noopAgent },
  } satisfies AgentNodes;
};

type Recorder<T> = Readonly<{
  add: (entry: T) => void;
  snapshot: () => readonly T[];
}>;

const recorder = <T>(): Recorder<T> => {
  const fn = vi.fn<(entry: T) => void>();
  return {
    add: fn,
    snapshot: (): readonly T[] => fn.mock.calls.map(([entry]) => entry as T),
  };
};

export const buildHarness = (booking: Booking | null): FakeHarness => {
  const enq = recorder<EnqueueCall>();
  const trn = recorder<TransitionCall>();
  const agents = recorder<AgentCall>();

  const queries: QueriesShim = {
    getBookingById: () => booking,
    appendAuditEntry: (_db, entry) => ({
      id: 1,
      booking_id: entry.bookingId,
      employee_id: entry.employeeId,
      employee_name: entry.employeeName,
      step: entry.step,
      action: entry.action,
      details: entry.details === null ? null : JSON.stringify(entry.details),
      actor: entry.actor,
      timestamp: '2026-05-14T00:00:00.000Z',
    }),
    healthCheck: () => true,
  };

  const stateMachine: StateMachineShim = {
    transition: async (bookingId, from, to) => {
      trn.add({ bookingId, from, to });
    },
    canTransition: () => true,
  };

  const queueNames = [
    'employee-reminder',
    'employee-escalation',
    'coordinator-timeout',
    'receipt-reminder',
    'receipt-escalation',
    'sheet-sync',
    'offer-refresh',
    'dead-letter',
  ] as const;
  const queues = Object.freeze(
    Object.fromEntries(queueNames.map((n) => [n, makeFakeQueue(n, enq.add)])),
  ) as unknown as HandlerDeps['queues'];

  const deps: HandlerDeps = {
    env: buildFakeEnv(),
    db: {} as unknown as HandlerDeps['db'],
    queries,
    queues,
    stateMachine,
    agents: buildAgents(agents.add),
    logger: silentLogger(),
  };

  return {
    deps,
    state: () => ({
      enqueues: enq.snapshot(),
      transitions: trn.snapshot(),
      agentCalls: agents.snapshot(),
    }),
  };
};

export const buildBooking = (overrides: Partial<Booking> = {}): Booking => ({
  bookingId: 'bk_1',
  employeeId: 'emp_1',
  status: 'Awaiting confirmation',
  departureCity: 'Kyiv',
  returnCity: null,
  departureAirports: ['KBP'],
  returnAirports: [],
  destination: 'Tel Aviv',
  dates: { from: '2026-06-01' },
  baggageOutbound: 'carry-on',
  baggageReturn: 'none',
  passportCountry: 'UA',
  travelingWithPlus1: false,
  ppApproved: 'yes',
  selfPurchase: false,
  ...overrides,
});

export const makeJob = <T>(data: T, attemptsMade = 0, attempts = 3): import('bullmq').Job<T> =>
  ({
    id: 'fake-job',
    name: 'fake',
    data,
    attemptsMade,
    opts: { attempts },
  }) as unknown as import('bullmq').Job<T>;
