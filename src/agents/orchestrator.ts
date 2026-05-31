import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';
import type { Booking } from '../db/schema.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { SheetsPort, SlackPort } from '../integrations/ports.js';
import type { BookingStatus } from '../services/state-machine.js';
import {
  BookingMissingError,
  TERMINAL_STATUSES,
  MANUAL_HANDLING_STATUSES,
} from '../services/state-machine.js';
import { ORCHESTRATOR_ROUTING } from '../graph/routing.js';
import { fetchPersonLabel } from '../integrations/person-label.js';

export { BookingMissingError };

/* eslint-disable no-restricted-syntax, functional/no-classes, functional/no-this-expressions */
export class OrchestratorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrchestratorError';
  }
}
/* eslint-enable no-restricted-syntax, functional/no-classes, functional/no-this-expressions */

export type OrchestratorQueries = Readonly<{
  getBookingById: (db: SqliteDatabase, bookingId: string) => Booking | null;
}>;

export type OrchestratorStateMachine = Readonly<{
  transition: (
    bookingId: string,
    from: BookingStatus,
    to: BookingStatus,
    reason?: string,
  ) => Promise<void>;
}>;

export type OrchestratorDeps = Readonly<{
  db: SqliteDatabase;
  queries: OrchestratorQueries;
  sheets: SheetsPort;
  slack: SlackPort;
  stateMachine: OrchestratorStateMachine;
  logger: Logger;
}>;

type RequiredField =
  | 'departureCity'
  | 'destination'
  | 'dates.from'
  | 'passportCountry'
  | 'baggageOutbound';

const missingField = (booking: Booking): RequiredField | null => {
  const checks: ReadonlyArray<readonly [RequiredField, unknown]> = [
    ['departureCity', booking.departureCity],
    ['destination', booking.destination],
    ['dates.from', booking.dates?.from],
    ['passportCountry', booking.passportCountry],
    ['baggageOutbound', booking.baggageOutbound],
  ];
  const found = checks.find(([, v]) => typeof v !== 'string' || v.length === 0);
  return found ? found[0] : null;
};

const isTerminal = (status: BookingStatus): boolean =>
  TERMINAL_STATUSES.has(status) || MANUAL_HANDLING_STATUSES.has(status);

const load = (deps: OrchestratorDeps, id: string, attemptedTo: BookingStatus): Booking => {
  const row = deps.queries.getBookingById(deps.db, id);
  if (!row) throw new BookingMissingError({ bookingId: id, attemptedTo });
  return row;
};

const plus1Blocks = (
  b: Booking,
  label: string,
): ReadonlyArray<Readonly<Record<string, unknown>>> => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*+1 manual handling* — booking \`${b.bookingId}\` (${label}) is travelling with +1. Please handle off-system.`,
    },
  },
];

const commit = async (
  deps: OrchestratorDeps,
  b: Booking,
  to: BookingStatus,
  reason: string,
  next: string,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(b.bookingId, b.status, to, reason);
  return { booking: load(deps, b.bookingId, to), currentAgent: next };
};

const readTriggerRow = async (
  deps: OrchestratorDeps,
  b: Booking,
): Promise<Awaited<ReturnType<OrchestratorDeps['sheets']['findRowByEmployeeId']>>> => {
  try {
    return await deps.sheets.findRowByEmployeeId(b.employeeId);
  } catch (err: unknown) {
    deps.logger.warn(
      { event: 'orchestrator.sheet_read_failed', bookingId: b.bookingId, err: err instanceof Error ? err.message : String(err) },
      'sheet read failed in orchestrator — treating as no trigger',
    );
    return null;
  }
};

const handleTrigger = async (
  deps: OrchestratorDeps,
  b: Booking,
): Promise<Partial<BookingState> | null> => {
  const loc = await readTriggerRow(deps, b);
  if (!loc || loc.trigger !== 'start') return null;
  const result = await commit(deps, b, 'Searching', 'manual trigger', 'search.search');
  await deps.sheets.clearTrigger(loc.rowNumber);
  return result;
};

const handlePlus1 = async (
  deps: OrchestratorDeps,
  b: Booking,
): Promise<Partial<BookingState> | null> => {
  if (!b.travelingWithPlus1 || isTerminal(b.status)) return null;
  const result = await commit(
    deps,
    b,
    '+1 — manual handling',
    'plus1 flag set',
    'plus1Handler.manualHandoff',
  );
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    plus1Blocks(b, label),
    `Booking ${b.bookingId}: +1 manual handling required`,
  );
  return result;
};

const handleRequiredFields = async (
  deps: OrchestratorDeps,
  b: Booking,
): Promise<Partial<BookingState> | null> => {
  const missing = missingField(b);
  if (!missing) return null;
  return commit(
    deps,
    b,
    'Escalated',
    `missing required field: ${missing}`,
    ORCHESTRATOR_ROUTING.Escalated,
  );
};

const handlePp = async (
  deps: OrchestratorDeps,
  b: Booking,
): Promise<Partial<BookingState> | null> => {
  if (b.ppApproved === 'yes') return null;
  if (b.status === 'PP approval pending' || isTerminal(b.status)) return null;
  return commit(
    deps,
    b,
    'PP approval pending',
    'awaiting PP approval',
    ORCHESTRATOR_ROUTING['PP approval pending'],
  );
};

const handlePending = async (
  deps: OrchestratorDeps,
  b: Booking,
): Promise<Partial<BookingState> | null> => {
  if (b.status !== 'Pending') return null;
  return commit(
    deps,
    b,
    'Awaiting confirmation',
    'auto-route from Pending',
    'confirmation.sendInitialDM',
  );
};

const handleRouting = (b: Booking): Partial<BookingState> => {
  const next = ORCHESTRATOR_ROUTING[b.status];
  if (!next) throw new OrchestratorError(`unknown status: ${b.status}`);
  return { booking: b, currentAgent: next };
};

const requireBookingId = (state: BookingState): string => {
  const id = state.booking?.bookingId;
  if (!id) throw new OrchestratorError('no bookingId in state');
  return id;
};

export const orchestrator =
  (deps: OrchestratorDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const id = requireBookingId(state);
    const b = load(deps, id, state.booking?.status ?? 'Pending');
    return (
      (await handleTrigger(deps, b)) ??
      (await handlePlus1(deps, b)) ??
      (await handleRequiredFields(deps, b)) ??
      (await handlePp(deps, b)) ??
      (await handlePending(deps, b)) ??
      handleRouting(b)
    );
  };
