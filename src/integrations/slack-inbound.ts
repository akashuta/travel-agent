import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { BookingState } from '../graph/state.js';
import type { ConfirmationAgent } from '../agents/confirmation/index.js';
import type { PresentationAgent } from '../agents/presentation/index.js';
import type { ResumeBooking } from '../graph/resume.js';
import { getBookingById } from '../db/queries.js';
import { initialBookingState } from '../graph/state.js';
import type {
  SlackActionContext,
  SlackActionHandlers,
} from './slack-events.js';

export type InboundAgents = Readonly<{
  confirmation: Pick<ConfirmationAgent, 'applyConfirm' | 'applyDecline'>;
  presentation: Pick<PresentationAgent, 'applyOption' | 'applySelfBook'>;
}>;

export type InboundDeps = Readonly<{
  db: SqliteDatabase;
  agents: InboundAgents;
  resumeBooking: ResumeBooking;
  logger: Logger;
}>;

type Apply = (state: BookingState) => Promise<unknown>;

export const buildActionHandlers = (deps: InboundDeps): SlackActionHandlers => {
  const { db, agents, resumeBooking, logger } = deps;

  const loadState = (bookingId: string): BookingState | null => {
    const booking = getBookingById(db, bookingId);
    return booking ? initialBookingState(booking) : null;
  };

  const runAndResume = async (
    ctx: SlackActionContext,
    apply: Apply,
  ): Promise<void> => {
    const state = loadState(ctx.bookingId);
    if (!state) {
      logger.warn(
        { event: 'slack.inbound.unknown_booking', actionId: ctx.actionId, bookingId: ctx.bookingId },
        'inbound action for unknown booking — ignoring',
      );
      return;
    }
    await apply(state);
    await resumeBooking(ctx.bookingId);
  };

  const deferred = (action: string): ((ctx: SlackActionContext) => Promise<void>) =>
    async (ctx) => {
      logger.info(
        { event: 'slack.inbound.deferred', action, bookingId: ctx.bookingId },
        'inbound action deferred to the free-text slice — no-op',
      );
    };

  return Object.freeze({
    onConfirm: (ctx) => runAndResume(ctx, (s) => agents.confirmation.applyConfirm(s)),
    onNotAttending: (ctx) => runAndResume(ctx, (s) => agents.confirmation.applyDecline(s)),
    onPickOption: ({ optionIndex, ...ctx }) =>
      runAndResume(ctx, (s) => agents.presentation.applyOption(s, optionIndex)),
    onSelfPurchase: (ctx) => runAndResume(ctx, (s) => agents.presentation.applySelfBook(s)),
    onChangeDetails: deferred('change_details'),
    onNoneOfThese: deferred('none_of_these'),
  });
};
