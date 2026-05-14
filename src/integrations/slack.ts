import type { Logger } from '../utils/logger.js';
import type { SlackApp } from '../slack/app.js';
import {
  buildConfirmationBlocks,
  buildEscalationBlocks,
  buildOptionsBlocks,
  SLACK_ACTIONS,
  type ConfirmationContext,
  type FlightOptionBlock,
  type SlackBlock,
} from './slack-blocks.js';

export { buildSlackApp, type SlackApp } from '../slack/app.js';
export {
  registerActionHandlers,
  registerMessageHandler,
  wireGlobalErrorHandler,
  type SlackActionHandler,
  type SlackActionHandlers,
  type SlackActionContext,
  type SlackMessageContext,
  type SlackMessageHandler,
} from './slack-events.js';
export { SLACK_ACTIONS, type ConfirmationContext, type FlightOptionBlock };

export type SlackMessageRef = Readonly<{ channel: string; ts: string }>;

type SlackDeps = Readonly<{ app: SlackApp; logger: Logger }>;

export const openDm = async (deps: SlackDeps, userId: string): Promise<string> => {
  const res = await deps.app.client.conversations.open({ users: userId });
  const channel = res.channel?.id;
  if (!channel) {
    throw new Error(`conversations.open returned no channel for user ${userId}`);
  }
  return channel;
};

export const sendText = async (
  deps: SlackDeps,
  channel: string,
  text: string,
): Promise<SlackMessageRef> => {
  const res = await deps.app.client.chat.postMessage({ channel, text });
  if (!res.ts) throw new Error('chat.postMessage returned no ts');
  return Object.freeze({ channel, ts: res.ts });
};

export const sendBlocks = async (
  deps: SlackDeps,
  channel: string,
  blocks: readonly SlackBlock[],
  fallbackText: string,
  threadTs?: string,
): Promise<SlackMessageRef> => {
  type PostArgs = Parameters<typeof deps.app.client.chat.postMessage>[0];
  const args = {
    channel,
    text: fallbackText,
    blocks,
    ...(threadTs ? { thread_ts: threadTs } : {}),
  } as unknown as PostArgs;
  const res = await deps.app.client.chat.postMessage(args);
  if (!res.ts) throw new Error('chat.postMessage returned no ts');
  return Object.freeze({ channel, ts: res.ts });
};

export const sendConfirmationDm = async (
  deps: SlackDeps,
  userId: string,
  ctx: ConfirmationContext,
): Promise<SlackMessageRef> => {
  const channel = await openDm(deps, userId);
  const blocks = buildConfirmationBlocks(ctx);
  const fallback = `Trip confirmation needed for ${ctx.destination}`;
  return sendBlocks(deps, channel, blocks, fallback);
};

export const sendOptionsDm = async (
  deps: SlackDeps,
  userId: string,
  bookingId: string,
  recommendation: string,
  options: readonly FlightOptionBlock[],
  threadTs?: string,
): Promise<SlackMessageRef> => {
  const channel = await openDm(deps, userId);
  const blocks = buildOptionsBlocks(bookingId, recommendation, options);
  return sendBlocks(deps, channel, blocks, 'Flight options ready', threadTs);
};

export const sendEscalation = async (
  deps: SlackDeps,
  channelOrUser: string,
  bookingId: string,
  reason: string,
  context: string,
): Promise<SlackMessageRef> => {
  const isUser = channelOrUser.startsWith('U');
  const channel = isUser ? await openDm(deps, channelOrUser) : channelOrUser;
  const blocks = buildEscalationBlocks(bookingId, reason, context);
  return sendBlocks(deps, channel, blocks, `Coordinator action needed: ${reason}`);
};
