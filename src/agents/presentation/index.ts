import type { Logger } from '../../utils/logger.js';
import type {
  BookingState,
  Booking as StateBooking,
} from '../../graph/state.js';
import type { Booking as DbBooking, BookingPatch, AuditEntry } from '../../db/schema.js';
import type { SqliteDatabase } from '../../db/connection.js';
import type {
  JobsPort,
  LlmPort,
  SlackPort,
} from '../../integrations/ports.js';
import type { BookingStatus } from '../../services/state-machine.js';
import type {
  ParseAttemptAgent,
  ParseAttemptRow,
} from '../../db/parse-attempts.js';
import type {
  getSummariesForSearch as GetSummariesForSearchFn,
  getLatestSearch as GetLatestSearchFn,
} from '../../db/flight-search.js';
import type { RefreshResult, SelectedRef } from '../search/refresh.js';
import type { SearchCoreResult } from '../search/core.js';
import type { FlightSearchSource } from '../../db/flight-search.js';
import type { BaggageType } from '../../graph/state.js';
import { QUEUE } from '../../jobs/queue-names.js';
import {
  buildSendBlocks,
  buildReminderBlocks,
  buildCoordinatorTimeoutBlocks,
} from './blocks.js';
import { buildHandleReply, type PresentationReply } from './handle-reply.js';
import { buildApplyOption, buildApplySelfBook } from './apply.js';
import { buildApplyLuggageChange } from './luggage.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';
import { NODE } from './node-names.js';

export type PresentationTransition = (
  bookingId: string,
  from: BookingStatus,
  to: BookingStatus,
  reason?: string,
) => Promise<void>;

export type PresentationQueries = Readonly<{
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
  getLatestSearch: typeof GetLatestSearchFn;
  getSummariesForSearch: typeof GetSummariesForSearchFn;
  updateBookingFields: (db: SqliteDatabase, id: string, patch: BookingPatch) => DbBooking;
}>;

export type PresentationSearch = Readonly<{
  refresh: (state: BookingState, selected: SelectedRef) => Promise<RefreshResult>;
  runCore: (booking: StateBooking, source: FlightSearchSource) => Promise<SearchCoreResult>;
}>;

export type PresentationDeps = Readonly<{
  db: SqliteDatabase;
  queries: PresentationQueries;
  slack: SlackPort;
  jobs: JobsPort;
  llm: Pick<LlmPort, 'parseOptionChoice'>;
  search: PresentationSearch;
  stateMachine: Readonly<{ transition: PresentationTransition }>;
  emitSheetSync?: (bookingId: string) => Promise<void>;
  appendAudit?: (entry: AuditEntry) => void;
  ids: Readonly<{ newId: () => string }>;
  clock: Readonly<{ nowIso: () => string }>;
  logger: Logger;
}>;

export type PresentationAgent = Readonly<{
  send: (state: BookingState) => Promise<Partial<BookingState>>;
  handleReply: (
    state: BookingState,
    reply: PresentationReply,
  ) => Promise<Partial<BookingState>>;
  applyOption: (
    state: BookingState,
    optionIndex: number,
  ) => Promise<Partial<BookingState>>;
  applySelfBook: (state: BookingState) => Promise<Partial<BookingState>>;
  applyLuggageChange: (
    state: BookingState,
    choice: BaggageType,
  ) => Promise<Partial<BookingState>>;
  reminderTick: (state: BookingState) => Promise<Partial<BookingState>>;
  escalateOnTimeout: (state: BookingState) => Promise<Partial<BookingState>>;
}>;

const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_DELAY_MS = DAY_MS;
const ESCALATION_DELAY_MS = 2 * DAY_MS;

export const presentationJobId = (bookingId: string): string => `present:${bookingId}`;

export const requireBooking = (state: BookingState): StateBooking => {
  if (!state.booking) {
    throw new Error('presentation: state.booking is null');
  }
  return state.booking;
};

export const rescheduleReminderJobs = async (
  deps: PresentationDeps,
  bookingId: string,
): Promise<void> => {
  const enqueuedAt = Date.now();
  const jobId = presentationJobId(bookingId);
  await deps.jobs.schedule(QUEUE.employeeReminder, jobId, REMINDER_DELAY_MS, {
    bookingId,
    enqueuedAt,
    cause: 'presentation-reminder',
  });
  await deps.jobs.schedule(QUEUE.employeeEscalation, jobId, ESCALATION_DELAY_MS, {
    bookingId,
    enqueuedAt,
    cause: 'presentation-escalation',
  });
};

const buildSend =
  (deps: PresentationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (state.flightOptions.length === 0) {
      throw new Error('presentation.send: flightOptions is empty');
    }
    const blocks = buildSendBlocks(b, state);
    const fallback = `Flight options ready for ${b.destination}`;
    await deps.slack.sendEmployeeDm(b.employeeId, blocks, fallback);
    await rescheduleReminderJobs(deps, b.bookingId);
    return {
      presentationSentAt: deps.clock.nowIso(),
      currentAgent: NODE.awaitReply,
    };
  };

const buildReminderTick =
  (deps: PresentationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Awaiting employee') return {};
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildReminderBlocks(b),
      `Reminder: pick a flight option for ${b.destination}`,
    );
    return {};
  };

const buildEscalateOnTimeout =
  (deps: PresentationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Awaiting employee') return {};
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Escalated',
      '48h timeout — no employee reply (presentation)',
    );
    const label = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      buildCoordinatorTimeoutBlocks(b, label),
      `Presentation timeout for booking ${b.bookingId}`,
    );
    return { currentAgent: NODE.escalated };
  };

export const buildPresentationAgent = (deps: PresentationDeps): PresentationAgent =>
  Object.freeze({
    send: buildSend(deps),
    handleReply: buildHandleReply(deps),
    applyOption: buildApplyOption(deps),
    applySelfBook: buildApplySelfBook(deps),
    applyLuggageChange: buildApplyLuggageChange(deps),
    reminderTick: buildReminderTick(deps),
    escalateOnTimeout: buildEscalateOnTimeout(deps),
  });

export type { PresentationReply } from './handle-reply.js';
