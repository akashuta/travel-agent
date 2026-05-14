import type { Logger } from '../utils/logger.js';
import type { SlackApp } from '../slack/app.js';
import { SLACK_ACTIONS } from './slack-blocks.js';

const stringify = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export type SlackActionContext = Readonly<{
  bookingId: string;
  userId: string;
  channel: string;
  ts: string;
  actionId: string;
}>;

export type SlackActionHandler = (ctx: SlackActionContext) => Promise<void>;

export type SlackActionHandlers = Readonly<{
  onConfirm?: SlackActionHandler;
  onChangeDetails?: SlackActionHandler;
  onNotAttending?: SlackActionHandler;
  onPickOption?: (ctx: SlackActionContext & { optionIndex: number }) => Promise<void>;
  onSelfPurchase?: SlackActionHandler;
  onNoneOfThese?: SlackActionHandler;
}>;

type ActionPayloadShape = {
  user?: { id?: string };
  channel?: { id?: string };
  message?: { ts?: string };
  actions?: ReadonlyArray<{ action_id?: string; value?: string }>;
};

const parseActionPayload = (body: ActionPayloadShape): SlackActionContext | null => {
  const userId = body.user?.id ?? '';
  const channel = body.channel?.id ?? '';
  const ts = body.message?.ts ?? '';
  const actionId = body.actions?.[0]?.action_id ?? '';
  const bookingId = body.actions?.[0]?.value ?? '';
  if (!userId || !channel || !actionId || !bookingId) return null;
  return { bookingId, userId, channel, ts, actionId };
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
  app.action(/.+/, async ({ ack, body }) => {
    await ack();
    const parsed = parseActionPayload(body as unknown as ActionPayloadShape);
    if (!parsed) {
      logger.warn({ event: 'slack.action.unparseable' }, 'unparseable slack action');
      return;
    }
    try {
      const idx = optionIndex(parsed.actionId);
      if (idx !== null) {
        await dispatchOptionPick(handlers, parsed, idx);
        return;
      }
      const map: Readonly<Record<string, SlackActionHandler | undefined>> = {
        [SLACK_ACTIONS.confirmBooking]: handlers.onConfirm,
        [SLACK_ACTIONS.changeDetails]: handlers.onChangeDetails,
        [SLACK_ACTIONS.notAttending]: handlers.onNotAttending,
        [SLACK_ACTIONS.selfPurchase]: handlers.onSelfPurchase,
        [SLACK_ACTIONS.noneOfThese]: handlers.onNoneOfThese,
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

export type SlackMessageContext = Readonly<{
  userId: string;
  channel: string;
  ts: string;
  threadTs: string | null;
  text: string;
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
};

const parseMessageEvent = (ev: MessageEventShape): SlackMessageContext | null => {
  if (ev.bot_id || ev.subtype) return null;
  const userId = ev.user ?? '';
  const channel = ev.channel ?? '';
  const ts = ev.ts ?? '';
  const text = ev.text ?? '';
  if (!userId || !channel || !ts || !text) return null;
  if (ev.channel_type && ev.channel_type !== 'im') return null;
  return Object.freeze({ userId, channel, ts, threadTs: ev.thread_ts ?? null, text });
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

export const wireGlobalErrorHandler = (app: SlackApp, logger: Logger): void => {
  app.error(async (err) => {
    logger.error({ event: 'slack.error', err: stringify(err) }, 'slack global error');
  });
};
