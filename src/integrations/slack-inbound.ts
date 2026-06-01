import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { BookingState } from '../graph/state.js';
import type { ConfirmationAgent } from '../agents/confirmation/index.js';
import type { PresentationAgent } from '../agents/presentation/index.js';
import type { ComplianceAgent } from '../agents/compliance/index.js';
import type { PurchaseAgent } from '../agents/purchase/index.js';
import type { ResumeBooking } from '../graph/resume.js';
import { getBookingById } from '../db/queries.js';
import { initialBookingState } from '../graph/state.js';
import { loadPersistedFlightOptions } from '../agents/search/shared.js';
import type {
  SlackActionContext,
  SlackActionHandler,
  SlackActionHandlers,
} from './slack-events.js';

export type InboundAgents = Readonly<{
  confirmation: Pick<ConfirmationAgent, 'applyConfirm' | 'applyDecline'>;
  presentation: Pick<PresentationAgent, 'applyOption' | 'applySelfBook' | 'send' | 'applyLuggageChange'>;
  compliance: Pick<
    ComplianceAgent,
    'handleCoordinatorPriceResponse' | 'handleCoordinatorVisaResponse' | 'handleCoordinatorEscalationResponse'
  >;
  purchase: Pick<PurchaseAgent, 'detectPurchased' | 'markReimbursed'>;
}>;

export type InboundDeps = Readonly<{
  db: SqliteDatabase;
  agents: InboundAgents;
  resumeBooking: ResumeBooking;
  logger: Logger;
}>;

type Apply = (state: BookingState) => Promise<unknown>;

type Decide = (state: BookingState) => Promise<Partial<BookingState>>;

const PRESENT_AGENT = 'presentation.send';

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

  const afterDecision = async (
    bookingId: string,
    result: Partial<BookingState>,
  ): Promise<void> => {
    if (result.currentAgent !== PRESENT_AGENT) {
      await resumeBooking(bookingId);
      return;
    }
    const state = loadState(bookingId);
    const options = loadPersistedFlightOptions(db, bookingId);
    if (!state || options.length === 0) {
      logger.warn(
        { event: 'slack.inbound.approve_no_options', bookingId },
        'approve cleared compliance but no persisted options — parking',
      );
      await resumeBooking(bookingId);
      return;
    }
    await agents.presentation.send({ ...state, flightOptions: options });
  };

  const coordinatorDecision = async (
    ctx: SlackActionContext,
    decide: Decide,
  ): Promise<void> => {
    const state = loadState(ctx.bookingId);
    if (!state) {
      logger.warn(
        { event: 'slack.inbound.unknown_booking', actionId: ctx.actionId, bookingId: ctx.bookingId },
        'coordinator action for unknown booking — ignoring',
      );
      return;
    }
    const result = await decide(state);
    await afterDecision(ctx.bookingId, result);
  };

  const onLuggageChange = async (
    ctx: SlackActionContext & { withLuggage: boolean },
  ): Promise<void> => {
    const state = loadState(ctx.bookingId);
    if (!state) {
      logger.warn(
        { event: 'slack.inbound.unknown_booking', actionId: ctx.actionId, bookingId: ctx.bookingId },
        'luggage toggle for unknown booking — ignoring',
      );
      return;
    }
    await agents.presentation.applyLuggageChange(state, ctx.withLuggage ? 'checked' : 'none');
  };

  const deferred = (action: string): ((ctx: SlackActionContext) => Promise<void>) =>
    async (ctx) => {
      logger.info(
        { event: 'slack.inbound.deferred', action, bookingId: ctx.bookingId },
        'inbound action deferred to the free-text slice — no-op',
      );
    };

  const onPriceApprove: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.compliance.handleCoordinatorPriceResponse(s, 'approve'));
  const onPriceDecline: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.compliance.handleCoordinatorPriceResponse(s, 'decline'));
  const onVisaApprove: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.compliance.handleCoordinatorVisaResponse(s, 'approve'));
  const onVisaDecline: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.compliance.handleCoordinatorVisaResponse(s, 'decline'));
  const onMarkPurchased: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.purchase.detectPurchased(s));
  const onMarkReimbursed: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.purchase.markReimbursed(s));
  const onEscalationProceed: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.compliance.handleCoordinatorEscalationResponse(s, 'approve'));
  const onEscalationCancel: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.compliance.handleCoordinatorEscalationResponse(s, 'decline'));

  return Object.freeze({
    onConfirm: (ctx) => runAndResume(ctx, (s) => agents.confirmation.applyConfirm(s)),
    onNotAttending: (ctx) => runAndResume(ctx, (s) => agents.confirmation.applyDecline(s)),
    onPickOption: ({ optionIndex, ...ctx }) =>
      runAndResume(ctx, (s) => agents.presentation.applyOption(s, optionIndex)),
    onSelfPurchase: (ctx) => runAndResume(ctx, (s) => agents.presentation.applySelfBook(s)),
    onChangeDetails: deferred('change_details'),
    onNoneOfThese: deferred('none_of_these'),
    onPriceApprove,
    onPriceDecline,
    onVisaApprove,
    onVisaDecline,
    onMarkPurchased,
    onMarkReimbursed,
    onEscalationProceed,
    onEscalationCancel,
    onLuggageChange,
  });
};
