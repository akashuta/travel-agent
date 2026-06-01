import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { Booking as DbBooking } from '../db/schema.js';
import type { SlackPort } from '../integrations/ports.js';
import { buildCoordinatorActions, buildEscalationBlocks } from '../integrations/slack-blocks.js';
import { sanitizeText } from '../utils/sanitize.js';

const noopDelta = (): Partial<BookingState> => ({});

const log = (logger: Logger, step: string, state: BookingState): void => {
  logger.info(
    { event: 'stub-called', agent: 'escalation', step, bookingId: state.booking?.bookingId ?? null },
    'escalation stub',
  );
};

export const toCoordinator =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'toCoordinator', state);
    return noopDelta();
  };

export const nudgeCoordinator =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'nudgeCoordinator', state);
    return noopDelta();
  };

export type EscalationDeps = Readonly<{
  slack: Pick<SlackPort, 'sendCoordinatorDm'>;
  db: SqliteDatabase;
  queries: Readonly<{ getBookingById: (db: SqliteDatabase, id: string) => DbBooking | null }>;
  logger: Logger;
}>;

export type EscalationAgent = Readonly<{
  toCoordinator: (state: BookingState) => Promise<Partial<BookingState>>;
  nudgeCoordinator: (state: BookingState) => Promise<Partial<BookingState>>;
}>;

const contextLine = (b: DbBooking): string => `Employee ${b.employeeId} · ${b.departureCity} → ${b.destination}`;

const buildToCoordinator =
  (deps: EscalationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const id = state.booking?.bookingId;
    if (!id) return noopDelta();
    const booking = deps.queries.getBookingById(deps.db, id);
    if (!booking || booking.status !== 'Escalated') {
      deps.logger.debug(
        { event: 'escalation.skip', bookingId: id, status: booking?.status ?? null },
        'escalation: booking not in Escalated state',
      );
      return noopDelta();
    }
    const rawReason =
      booking.escalationReason && booking.escalationReason.length > 0
        ? booking.escalationReason
        : 'requires coordinator attention';
    const reason = sanitizeText(rawReason, 240);
    await deps.slack.sendCoordinatorDm(
      [...buildEscalationBlocks(id, reason, contextLine(booking)), buildCoordinatorActions('escalation', id)],
      `Booking ${id} escalated: ${reason}`,
    );
    deps.logger.info({ event: 'escalation.notified', bookingId: id }, 'escalation: coordinator notified');
    return noopDelta();
  };

const buildNudge =
  (deps: EscalationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    deps.logger.debug(
      { event: 'escalation.nudge.noop', bookingId: state.booking?.bookingId ?? null },
      'escalation: nudge is a no-op',
    );
    return noopDelta();
  };

export const buildEscalationAgent = (deps: EscalationDeps): EscalationAgent =>
  Object.freeze({
    toCoordinator: buildToCoordinator(deps),
    nudgeCoordinator: buildNudge(deps),
  });
