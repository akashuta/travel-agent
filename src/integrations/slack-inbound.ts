import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { BookingState } from '../graph/state.js';
import type { ConfirmationAgent } from '../agents/confirmation/index.js';
import type { PresentationAgent } from '../agents/presentation/index.js';
import type { ComplianceAgent } from '../agents/compliance/index.js';
import type { PurchaseAgent } from '../agents/purchase/index.js';
import type { SlackPort } from './ports.js';
import type { ResumeBooking } from '../graph/resume.js';
import { getBookingById } from '../db/queries.js';
import { initialBookingState } from '../graph/state.js';
import { loadPersistedFlightOptions } from '../agents/search/shared.js';
import {
  buildEscalationEditView,
  parseEscalationEditView,
  buildCannotPurchaseView,
  parseCannotPurchaseView,
} from './slack-modal.js';
import { buildCoordinatorPurchaseOutcomeBlocks } from '../agents/purchase/blocks.js';
import { buildOptionPickedAckBlocks } from '../agents/presentation/blocks.js';
import type {
  SlackActionContext,
  SlackActionHandler,
  SlackActionHandlers,
  SlackViewHandler,
} from './slack-events.js';

export type InboundAgents = Readonly<{
  confirmation: Pick<ConfirmationAgent, 'applyConfirm' | 'applyDecline'>;
  presentation: Pick<PresentationAgent, 'applyOption' | 'applySelfBook' | 'send' | 'applyLuggageChange'>;
  compliance: Pick<
    ComplianceAgent,
    | 'handleCoordinatorPriceResponse'
    | 'handleCoordinatorVisaResponse'
    | 'handleCoordinatorEscalationResponse'
    | 'applyEscalationOverride'
  >;
  purchase: Pick<PurchaseAgent, 'detectPurchased' | 'detectCannotPurchase' | 'markReimbursed'>;
}>;

export type InboundDeps = Readonly<{
  db: SqliteDatabase;
  agents: InboundAgents;
  resumeBooking: ResumeBooking;
  openView?: (triggerId: string, view: unknown) => Promise<void>;
  slack?: Pick<SlackPort, 'sendEmployeeDm'>;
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

  const STABLE_PICK_AGENT = 'purchase.notifyCoordinator';

  const ackPick = async (
    ctx: SlackActionContext,
    blocks: readonly Readonly<Record<string, unknown>>[],
  ): Promise<void> => {
    if (ctx.respond) {
      try {
        await ctx.respond({ replace_original: true, blocks });
        return;
      } catch (err) {
        logger.warn(
          { event: 'slack.inbound.respond_failed', bookingId: ctx.bookingId, err: String(err) },
          'pick ack respond failed — falling back to DM',
        );
      }
    }
    if (deps.slack) {
      await deps.slack.sendEmployeeDm(ctx.userId, blocks, `Booking ${ctx.bookingId}: selection received`);
    }
  };

  const runPick = async (
    ctx: SlackActionContext & { optionIndex: number },
  ): Promise<void> => {
    const state = loadState(ctx.bookingId);
    if (!state) {
      logger.warn(
        { event: 'slack.inbound.unknown_booking', actionId: ctx.actionId, bookingId: ctx.bookingId },
        'pick for unknown booking — ignoring',
      );
      return;
    }
    const result = await agents.presentation.applyOption(state, ctx.optionIndex);
    await resumeBooking(ctx.bookingId);
    if (result.currentAgent !== STABLE_PICK_AGENT || !result.selectedOption) return;
    const booking = getBookingById(db, ctx.bookingId);
    if (!booking) return;
    await ackPick(ctx, buildOptionPickedAckBlocks(booking, result.selectedOption));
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
  const onMarkPurchased: SlackActionHandler = async (ctx) => {
    await coordinatorDecision(ctx, (s) => agents.purchase.detectPurchased(s));
    const booking = getBookingById(db, ctx.bookingId);
    if (booking && ctx.respond) {
      await ctx.respond({
        replace_original: true,
        blocks: buildCoordinatorPurchaseOutcomeBlocks(booking, { kind: 'purchased' }),
      });
    }
  };
  const onMarkReimbursed: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.purchase.markReimbursed(s));
  const onEscalationProceed: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.compliance.handleCoordinatorEscalationResponse(s, 'approve'));
  const onEscalationCancel: SlackActionHandler = (ctx) =>
    coordinatorDecision(ctx, (s) => agents.compliance.handleCoordinatorEscalationResponse(s, 'decline'));
  const onEscalationEdit: SlackActionHandler = async (ctx) => {
    const booking = getBookingById(db, ctx.bookingId);
    if (!booking || !deps.openView) {
      logger.info(
        { event: 'slack.inbound.escalation_edit_skip', bookingId: ctx.bookingId },
        'escalation edit: missing booking or view opener',
      );
      return;
    }
    await deps.openView(ctx.triggerId, buildEscalationEditView(booking));
  };

  const onCannotPurchase: SlackActionHandler = async (ctx) => {
    const state = loadState(ctx.bookingId);
    if (!state) {
      logger.warn(
        { event: 'slack.inbound.unknown_booking', actionId: ctx.actionId, bookingId: ctx.bookingId },
        'cannot-purchase for unknown booking — ignoring',
      );
      return;
    }
    const reason = 'coordinator could not complete purchase';
    await agents.purchase.detectCannotPurchase(state, reason);
    await resumeBooking(ctx.bookingId);
    const booking = getBookingById(db, ctx.bookingId);
    if (booking && ctx.respond) {
      await ctx.respond({
        replace_original: true,
        blocks: buildCoordinatorPurchaseOutcomeBlocks(booking, { kind: 'cannot-purchase', reason }),
      });
    }
    if (deps.openView && ctx.triggerId) {
      await deps.openView(ctx.triggerId, buildCannotPurchaseView(ctx.bookingId));
    }
  };

  return Object.freeze({
    onConfirm: (ctx) => runAndResume(ctx, (s) => agents.confirmation.applyConfirm(s)),
    onNotAttending: (ctx) => runAndResume(ctx, (s) => agents.confirmation.applyDecline(s)),
    onPickOption: (ctx) => runPick(ctx),
    onSelfPurchase: (ctx) => runAndResume(ctx, (s) => agents.presentation.applySelfBook(s)),
    onChangeDetails: deferred('change_details'),
    onNoneOfThese: deferred('none_of_these'),
    onPriceApprove,
    onPriceDecline,
    onVisaApprove,
    onVisaDecline,
    onMarkPurchased,
    onMarkReimbursed,
    onCannotPurchase,
    onEscalationProceed,
    onEscalationCancel,
    onEscalationEdit,
    onLuggageChange,
  });
};

export const buildEscalationEditSubmit =
  (deps: InboundDeps): SlackViewHandler =>
  async (view: unknown): Promise<void> => {
    const parsed = parseEscalationEditView(view as Parameters<typeof parseEscalationEditView>[0]);
    const booking = getBookingById(deps.db, parsed.bookingId);
    if (!booking) {
      deps.logger.warn(
        { event: 'slack.view.unknown_booking', bookingId: parsed.bookingId },
        'escalation edit submit for unknown booking — ignoring',
      );
      return;
    }
    await deps.agents.compliance.applyEscalationOverride(initialBookingState(booking), parsed.fields);
    await deps.resumeBooking(parsed.bookingId);
  };

export const buildCannotPurchaseSubmit =
  (deps: InboundDeps): SlackViewHandler =>
  async (view: unknown): Promise<void> => {
    const parsed = parseCannotPurchaseView(view as Parameters<typeof parseCannotPurchaseView>[0]);
    const booking = getBookingById(deps.db, parsed.bookingId);
    if (!booking) {
      deps.logger.warn(
        { event: 'slack.view.unknown_booking', bookingId: parsed.bookingId },
        'cannot-purchase submit for unknown booking — ignoring',
      );
      return;
    }
    await deps.agents.purchase.detectCannotPurchase(initialBookingState(booking), parsed.reason);
    await deps.resumeBooking(parsed.bookingId);
  };
