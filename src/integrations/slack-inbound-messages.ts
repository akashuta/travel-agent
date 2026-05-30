import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { BookingState } from '../graph/state.js';
import type { ConfirmationAgent } from '../agents/confirmation/index.js';
import type { PresentationAgent } from '../agents/presentation/index.js';
import type { PurchaseAgent, ParseReceiptInput } from '../agents/purchase/index.js';
import type { ResumeBooking } from '../graph/resume.js';
import type { SlackFiles } from './slack-files.js';
import type { SlackMessageContext, SlackMessageHandler } from './slack-events.js';
import { getBookingById, listBookingsByEmployee } from '../db/queries.js';
import { initialBookingState } from '../graph/state.js';
import { loadPersistedFlightOptions } from '../agents/search/shared.js';

export type MessageHandlerAgents = Readonly<{
  confirmation: Pick<ConfirmationAgent, 'handleReply'>;
  presentation: Pick<PresentationAgent, 'handleReply'>;
  purchase: Pick<PurchaseAgent, 'parseReceipt'>;
}>;

export type MessageHandlerDeps = Readonly<{
  db: SqliteDatabase;
  agents: MessageHandlerAgents;
  resumeBooking: ResumeBooking;
  slackFiles: SlackFiles;
  logger: Logger;
}>;

const REPLY_STATUSES: ReadonlySet<string> = new Set([
  'Awaiting confirmation',
  'Awaiting employee',
  'Self-purchase — awaiting receipt',
]);

const pickBooking = (db: SqliteDatabase, employeeId: string) =>
  listBookingsByEmployee(db, employeeId).find((b) => REPLY_STATUSES.has(b.status)) ?? null;

const buildReceiptInput = async (
  deps: MessageHandlerDeps,
  ctx: SlackMessageContext,
): Promise<ParseReceiptInput> => {
  const file = ctx.files[0];
  if (!file) return { kind: 'text', text: ctx.text, slackMessageTs: ctx.ts };
  const { data } = await deps.slackFiles.download(file.urlPrivate);
  return { kind: 'image', data, mimeType: file.mimeType, bytes: file.bytes, slackMessageTs: ctx.ts };
};

export const buildMessageHandler = (deps: MessageHandlerDeps): SlackMessageHandler => {
  const { db, agents, resumeBooking, logger } = deps;
  return async (ctx: SlackMessageContext): Promise<void> => {
    const found = pickBooking(db, ctx.userId);
    if (!found) {
      logger.info(
        { event: 'slack.message.no_booking', userId: ctx.userId },
        'inbound DM with no reply-expecting booking — ignoring',
      );
      return;
    }
    const reload = getBookingById(db, found.bookingId);
    if (!reload) return;
    const baseState = initialBookingState(reload);
    const reply = { text: ctx.text, slackMessageTs: ctx.ts };
    if (reload.status === 'Awaiting confirmation') {
      await agents.confirmation.handleReply(baseState, reply);
    } else if (reload.status === 'Awaiting employee') {
      const state: BookingState = {
        ...baseState,
        flightOptions: loadPersistedFlightOptions(db, reload.bookingId),
      };
      await agents.presentation.handleReply(state, reply);
    } else {
      await agents.purchase.parseReceipt(baseState, await buildReceiptInput(deps, ctx));
    }
    await resumeBooking(reload.bookingId);
  };
};
