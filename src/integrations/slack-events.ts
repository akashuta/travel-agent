import type { Logger } from '../utils/logger.js';
import type { SlackApp } from '../slack/app.js';
import { SLACK_ACTIONS } from './slack-blocks.js';

const stringify = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export type SlackRespond = (message: Readonly<Record<string, unknown>>) => Promise<unknown>;

export type SlackActionContext = Readonly<{
  bookingId: string;
  userId: string;
  channel: string;
  ts: string;
  actionId: string;
  triggerId: string;
  respond?: SlackRespond;
}>;

export type SlackActionHandler = (ctx: SlackActionContext) => Promise<void>;

export type SlackActionHandlers = Readonly<{
  onConfirm?: SlackActionHandler;
  onChangeDetails?: SlackActionHandler;
  onNotAttending?: SlackActionHandler;
  onPickOption?: (ctx: SlackActionContext & { optionIndex: number }) => Promise<void>;
  onSelfPurchase?: SlackActionHandler;
  onNoneOfThese?: SlackActionHandler;
  onPriceApprove?: SlackActionHandler;
  onPriceDecline?: SlackActionHandler;
  onVisaApprove?: SlackActionHandler;
  onVisaDecline?: SlackActionHandler;
  onMarkPurchased?: SlackActionHandler;
  onMarkReimbursed?: SlackActionHandler;
  onCannotPurchase?: SlackActionHandler;
  onEscalationProceed?: SlackActionHandler;
  onEscalationCancel?: SlackActionHandler;
  onEscalationEdit?: SlackActionHandler;
  onLuggageChange?: (ctx: SlackActionContext & { withLuggage: boolean }) => Promise<void>;
}>;

type ActionPayloadShape = {
  user?: { id?: string };
  channel?: { id?: string };
  message?: { ts?: string };
  trigger_id?: string;
  actions?: ReadonlyArray<{ action_id?: string; value?: string }>;
};

const parseActionPayload = (body: ActionPayloadShape): SlackActionContext | null => {
  const userId = body.user?.id ?? '';
  const channel = body.channel?.id ?? '';
  const ts = body.message?.ts ?? '';
  const actionId = body.actions?.[0]?.action_id ?? '';
  const bookingId = body.actions?.[0]?.value ?? '';
  const triggerId = body.trigger_id ?? '';
  if (!userId || !channel || !actionId || !bookingId) return null;
  return { bookingId, userId, channel, ts, actionId, triggerId };
};

const optionIndex = (actionId: string): number | null => {
  const match = /^flight:option_(\d+)$/.exec(actionId);
  return match && match[1] ? Number.parseInt(match[1], 10) - 1 : null;
};

const dispatchOptionPick = async (
  handlers: SlackActionHandlers,
  ctx: SlackActionContext,
  idx: number,
): Promise<void> => {
  if (!handlers.onPickOption) return;
  await handlers.onPickOption({ ...ctx, optionIndex: idx });
};

export const registerActionHandlers = (
  app: SlackApp,
  handlers: SlackActionHandlers,
  logger: Logger,
): void => {
  app.action(/.+/, async ({ ack, body, respond }) => {
    await ack();
    const base = parseActionPayload(body as unknown as ActionPayloadShape);
    if (!base) {
      logger.warn({ event: 'slack.action.unparseable' }, 'unparseable slack action');
      return;
    }
    const parsed: SlackActionContext = { ...base, respond: respond as unknown as SlackRespond };
    try {
      const idx = optionIndex(parsed.actionId);
      if (idx !== null) {
        await dispatchOptionPick(handlers, parsed, idx);
        return;
      }
      if (
        parsed.actionId === SLACK_ACTIONS.bagWith ||
        parsed.actionId === SLACK_ACTIONS.bagWithout
      ) {
        if (handlers.onLuggageChange) {
          await handlers.onLuggageChange({
            ...parsed,
            withLuggage: parsed.actionId === SLACK_ACTIONS.bagWith,
          });
        }
        return;
      }
      const map: Readonly<Record<string, SlackActionHandler | undefined>> = {
        [SLACK_ACTIONS.confirmBooking]: handlers.onConfirm,
        [SLACK_ACTIONS.changeDetails]: handlers.onChangeDetails,
        [SLACK_ACTIONS.notAttending]: handlers.onNotAttending,
        [SLACK_ACTIONS.selfPurchase]: handlers.onSelfPurchase,
        [SLACK_ACTIONS.noneOfThese]: handlers.onNoneOfThese,
        [SLACK_ACTIONS.priceApprove]: handlers.onPriceApprove,
        [SLACK_ACTIONS.priceDecline]: handlers.onPriceDecline,
        [SLACK_ACTIONS.visaApprove]: handlers.onVisaApprove,
        [SLACK_ACTIONS.visaDecline]: handlers.onVisaDecline,
        [SLACK_ACTIONS.markPurchased]: handlers.onMarkPurchased,
        [SLACK_ACTIONS.markReimbursed]: handlers.onMarkReimbursed,
        [SLACK_ACTIONS.cannotPurchase]: handlers.onCannotPurchase,
        [SLACK_ACTIONS.escalationProceed]: handlers.onEscalationProceed,
        [SLACK_ACTIONS.escalationCancel]: handlers.onEscalationCancel,
        [SLACK_ACTIONS.escalationEdit]: handlers.onEscalationEdit,
      };
      const fn = map[parsed.actionId];
      if (fn) await fn(parsed);
    } catch (err) {
      logger.error(
        { event: 'slack.action.error', actionId: parsed.actionId, err: stringify(err) },
        'slack action handler threw',
      );
    }
  });
};

export type SlackFileRef = Readonly<{
  urlPrivate: string;
  mimeType: string;
  bytes: number;
}>;

export type SlackMessageContext = Readonly<{
  userId: string;
  channel: string;
  ts: string;
  threadTs: string | null;
  text: string;
  files: readonly SlackFileRef[];
}>;

export type SlackMessageHandler = (ctx: SlackMessageContext) => Promise<void>;

type MessageEventShape = {
  user?: string;
  channel?: string;
  channel_type?: string;
  ts?: string;
  thread_ts?: string;
  text?: string;
  subtype?: string;
  bot_id?: string;
  files?: ReadonlyArray<{ url_private?: string; mimetype?: string; size?: number }>;
};

const parseFiles = (
  files: MessageEventShape['files'],
): readonly SlackFileRef[] =>
  (files ?? []).flatMap((f) =>
    f.url_private
      ? [{ urlPrivate: f.url_private, mimeType: f.mimetype ?? '', bytes: f.size ?? 0 }]
      : [],
  );

const parseMessageEvent = (ev: MessageEventShape): SlackMessageContext | null => {
  if (ev.bot_id) return null;
  if (ev.subtype && ev.subtype !== 'file_share') return null;
  const userId = ev.user ?? '';
  const channel = ev.channel ?? '';
  const ts = ev.ts ?? '';
  const text = ev.text ?? '';
  const files = parseFiles(ev.files);
  if (!userId || !channel || !ts) return null;
  if (!text && files.length === 0) return null;
  if (ev.channel_type && ev.channel_type !== 'im') return null;
  return Object.freeze({ userId, channel, ts, threadTs: ev.thread_ts ?? null, text, files });
};

export const registerMessageHandler = (
  app: SlackApp,
  handler: SlackMessageHandler,
  logger: Logger,
): void => {
  app.message(async ({ event }) => {
    const parsed = parseMessageEvent(event as unknown as MessageEventShape);
    if (!parsed) return;
    try {
      await handler(parsed);
    } catch (err) {
      logger.error(
        { event: 'slack.message.error', err: stringify(err), userId: parsed.userId },
        'slack message handler threw',
      );
    }
  });
};

export type SlackViewHandler = (view: unknown) => Promise<void>;

export const registerViewSubmitHandler = (
  app: SlackApp,
  callbackId: string,
  handler: SlackViewHandler,
  logger: Logger,
): void => {
  app.view(callbackId, async ({ ack, view }) => {
    await ack();
    try {
      await handler(view);
    } catch (err) {
      logger.error(
        { event: 'slack.view.error', callbackId, err: stringify(err) },
        'slack view submission handler threw',
      );
    }
  });
};

export const wireGlobalErrorHandler = (app: SlackApp, logger: Logger): void => {
  app.error(async (err) => {
    logger.error({ event: 'slack.error', err: stringify(err) }, 'slack global error');
  });
};
