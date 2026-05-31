import type { Logger } from '../../utils/logger.js';
import type { BookingState, Booking as StateBooking } from '../../graph/state.js';
import type { Booking as DbBooking } from '../../db/schema.js';
import type { SqliteDatabase } from '../../db/connection.js';
import type { JobsPort, SlackPort, LlmPort } from '../../integrations/ports.js';
import type { BookingStatus } from '../../services/state-machine.js';
import type {
  ParseAttemptAgent,
  ParseAttemptRow,
} from '../../db/parse-attempts.js';
import { buildConfirmationBlocks } from '../../integrations/slack-blocks.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';
import { QUEUE } from '../../jobs/queue-names.js';
import { buildHandleReply, type ConfirmationReply } from './handle-reply.js';
import { buildApplyConfirm, buildApplyDecline } from './apply.js';
import { NODE } from './node-names.js';

export type ConfirmationTransition = (
  bookingId: string,
  from: BookingStatus,
  to: BookingStatus,
  reason?: string,
) => Promise<void>;

export type ConfirmationQueries = Readonly<{
  getBookingById: (db: SqliteDatabase, bookingId: string) => DbBooking | null;
  recordParseAttempt: (
    db: SqliteDatabase,
    entry: Readonly<{
      id: string;
      bookingId: string;
      agent: ParseAttemptAgent;
      rawInputHash: string;
      error: string | null;
      createdAt: string;
    }>,
  ) => ParseAttemptRow;
  countParseAttempts: (
    db: SqliteDatabase,
    bookingId: string,
    agent: ParseAttemptAgent,
  ) => number;
  findParseAttemptByHash: (
    db: SqliteDatabase,
    bookingId: string,
    agent: ParseAttemptAgent,
    rawInputHash: string,
  ) => ParseAttemptRow | null;
}>;

export type ConfirmationDeps = Readonly<{
  db: SqliteDatabase;
  queries: ConfirmationQueries;
  slack: SlackPort;
  jobs: JobsPort;
  llm: Pick<LlmPort, 'parseConfirmationIntent'>;
  stateMachine: Readonly<{ transition: ConfirmationTransition }>;
  ids: Readonly<{ newId: () => string }>;
  clock: Readonly<{ nowIso: () => string }>;
  logger: Logger;
}>;

export type ConfirmationAgent = Readonly<{
  sendInitialDM: (state: BookingState) => Promise<Partial<BookingState>>;
  handleReply: (
    state: BookingState,
    reply: ConfirmationReply,
  ) => Promise<Partial<BookingState>>;
  applyConfirm: (state: BookingState) => Promise<Partial<BookingState>>;
  applyDecline: (
    state: BookingState,
    quotedReply?: string,
  ) => Promise<Partial<BookingState>>;
  reminderTick: (state: BookingState) => Promise<Partial<BookingState>>;
  escalateOnTimeout: (state: BookingState) => Promise<Partial<BookingState>>;
}>;

const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_DELAY_MS = DAY_MS;
const ESCALATION_DELAY_MS = 2 * DAY_MS;

const requireBooking = (state: BookingState): StateBooking => {
  const booking = state.booking;
  if (!booking) {
    throw new Error('confirmation: state.booking is null');
  }
  return booking;
};

const confirmationContext = (b: StateBooking) => ({
  bookingId: b.bookingId,
  destination: b.destination,
  departureCity: b.departureCity,
  departureAirportPref: b.departureAirports[0] ?? null,
  returnCity: b.returnCity,
  dates: b.dates,
  baggageOutbound: b.baggageOutbound,
  baggageReturn: b.baggageReturn,
  travelingWithPlus1: b.travelingWithPlus1,
});

const reminderBlocks = (b: StateBooking): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Reminder:* please respond to your trip confirmation for booking \`${b.bookingId}\` (${b.destination}).`,
    },
  },
];

const coordinatorTimeoutBlocks = (
  b: StateBooking,
  label: string,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Confirmation timeout* — booking \`${b.bookingId}\` (${label}) did not respond within 48h. Escalated for manual handling.`,
    },
  },
];

const buildSendInitialDM =
  (deps: ConfirmationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    const blocks = buildConfirmationBlocks(confirmationContext(b));
    const fallback = `Trip confirmation needed for ${b.destination}`;
    await deps.slack.sendEmployeeDm(b.employeeId, blocks, fallback);
    const enqueuedAt = Date.now();
    const jobId = `confirm:${b.bookingId}`;
    await deps.jobs.schedule(QUEUE.employeeReminder, jobId, REMINDER_DELAY_MS, {
      bookingId: b.bookingId,
      enqueuedAt,
      cause: 'confirmation-reminder',
    });
    await deps.jobs.schedule(QUEUE.employeeEscalation, jobId, ESCALATION_DELAY_MS, {
      bookingId: b.bookingId,
      enqueuedAt,
      cause: 'confirmation-escalation',
    });
    return { currentAgent: NODE.awaitReply };
  };

const buildReminderTick =
  (deps: ConfirmationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Awaiting confirmation') {
      return {};
    }
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      reminderBlocks(b),
      `Reminder: confirm your trip for ${b.destination}`,
    );
    return {};
  };

const buildEscalateOnTimeout =
  (deps: ConfirmationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Awaiting confirmation') {
      return {};
    }
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Escalated',
      '48h timeout — no employee reply',
    );
    const label = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      coordinatorTimeoutBlocks(b, label),
      `Confirmation timeout for booking ${b.bookingId}`,
    );
    return { currentAgent: NODE.escalated };
  };

export const buildConfirmationAgent = (deps: ConfirmationDeps): ConfirmationAgent =>
  Object.freeze({
    sendInitialDM: buildSendInitialDM(deps),
    handleReply: buildHandleReply(deps),
    applyConfirm: buildApplyConfirm(deps),
    applyDecline: buildApplyDecline(deps),
    reminderTick: buildReminderTick(deps),
    escalateOnTimeout: buildEscalateOnTimeout(deps),
  });

export type { ConfirmationReply } from './handle-reply.js';
