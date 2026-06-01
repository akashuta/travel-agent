import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import {
  openDm,
  registerActionHandlers,
  registerMessageHandler,
  sendConfirmationDm,
  sendEscalation,
  sendOptionsDm,
  wireGlobalErrorHandler,
  SLACK_ACTIONS,
  type SlackApp,
} from '../../src/integrations/slack.js';
import {
  buildConfirmationBlocks,
  buildOptionsBlocks,
} from '../../src/integrations/slack-blocks.js';

const silent = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

type FakeApp = {
  app: SlackApp;
  open: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
  action: ReturnType<typeof vi.fn>;
  message: ReturnType<typeof vi.fn>;
  errorFn: ReturnType<typeof vi.fn>;
};

const buildFakeApp = (
  init: { openChannel?: string; postTs?: string } = {},
): FakeApp => {
  const open = vi.fn(async (params: { users: string }) => ({
    channel: { id: init.openChannel ?? `D${params.users}` },
  }));
  const post = vi.fn(async (_args: Record<string, unknown>) => ({ ts: init.postTs ?? 't1' }));
  const action = vi.fn();
  const message = vi.fn();
  const errorFn = vi.fn();
  const app = {
    client: {
      conversations: { open },
      chat: { postMessage: post },
    },
    action,
    message,
    error: errorFn,
  } as unknown as SlackApp;
  return { app, open, post, action, message, errorFn };
};

const lastArg = <T>(fn: ReturnType<typeof vi.fn>, callIndex = -1): T => {
  const calls = fn.mock.calls;
  const idx = callIndex < 0 ? calls.length + callIndex : callIndex;
  return calls[idx]?.[0] as T;
};

const argAt = <T>(fn: ReturnType<typeof vi.fn>, callIndex: number, argIndex: number): T =>
  fn.mock.calls[callIndex]?.[argIndex] as T;

const baseCtx = {
  bookingId: 'bk_42',
  destination: 'Antalya',
  departureCity: 'Kyiv',
  departureAirportPref: 'KBP',
  returnCity: null,
  dates: { from: '2026-09-21', to: '2026-09-30' },
  baggageOutbound: 'carry-on',
  baggageReturn: 'checked',
  travelingWithPlus1: false,
};

describe('slack blocks', () => {
  it('confirmation includes the three action buttons', () => {
    const blocks = buildConfirmationBlocks(baseCtx);
    const actions = blocks.find((b) => (b as { type: string }).type === 'actions') as
      | { elements: ReadonlyArray<{ action_id: string }> }
      | undefined;
    const ids = actions?.elements.map((e) => e.action_id) ?? [];
    expect(ids).toEqual([
      SLACK_ACTIONS.confirmBooking,
      SLACK_ACTIONS.changeDetails,
      SLACK_ACTIONS.notAttending,
    ]);
  });

  it('options blocks include per-option buttons + self-purchase + none', () => {
    const opts = [
      { index: 0, carrier: 'BA', airportLine: 'Kyiv, Ukraine (KBP) → Antalya (AYT)', durationLabel: '4h', priceLabel: '$200', stopsLabel: '0', baggageLabel: 'carry-on', visaNote: null, operatingCarrierNote: null },
      { index: 1, carrier: 'PS', airportLine: 'Kyiv, Ukraine (KBP) → Antalya (AYT)', durationLabel: '5h', priceLabel: '$220', stopsLabel: '1', baggageLabel: 'carry-on', visaNote: null, operatingCarrierNote: null },
    ];
    const blocks = buildOptionsBlocks('bk_1', 'Pick option 1', opts);
    const actions = blocks.find((b) => (b as { type: string }).type === 'actions') as
      | { elements: ReadonlyArray<{ action_id: string }> }
      | undefined;
    const ids = actions?.elements.map((e) => e.action_id) ?? [];
    expect(ids).toEqual([
      SLACK_ACTIONS.pickOption(0),
      SLACK_ACTIONS.pickOption(1),
      SLACK_ACTIONS.selfPurchase,
      SLACK_ACTIONS.noneOfThese,
    ]);
  });

  it('renders the flight number on an option when present', () => {
    const opts = [
      { index: 0, carrier: 'BA', flightNumber: 'BA231', airportLine: 'KBP → AYT', durationLabel: '4h', priceLabel: '$200', stopsLabel: '0', baggageLabel: 'carry-on', visaNote: null, operatingCarrierNote: null },
    ];
    const blocks = buildOptionsBlocks('bk_1', 'rec', opts);
    expect(JSON.stringify(blocks)).toContain('BA231');
  });
});

describe('slack client helpers', () => {
  it('openDm calls conversations.open and returns channel id', async () => {
    const { app, open } = buildFakeApp({ openChannel: 'D123' });
    const channel = await openDm({ app, logger: silent() }, 'U42');
    expect(open).toHaveBeenCalledWith({ users: 'U42' });
    expect(channel).toBe('D123');
  });

  it('sendConfirmationDm opens dm then posts with blocks', async () => {
    const { app, post, open } = buildFakeApp();
    const ref = await sendConfirmationDm({ app, logger: silent() }, 'U42', baseCtx);
    expect(open).toHaveBeenCalledWith({ users: 'U42' });
    expect(post).toHaveBeenCalledTimes(1);
    const sent = lastArg<Record<string, unknown>>(post);
    expect(sent.channel).toBe('DU42');
    expect(sent.text).toContain('Antalya');
    expect(Array.isArray(sent.blocks)).toBe(true);
    expect(ref.ts).toBe('t1');
  });

  it('sendOptionsDm threads when threadTs supplied', async () => {
    const { app, post } = buildFakeApp();
    await sendOptionsDm(
      { app, logger: silent() },
      'U7',
      'bk_1',
      'Recommendation text',
      [
        { index: 0, carrier: 'BA', airportLine: 'A → B', durationLabel: '4h', priceLabel: '$1', stopsLabel: '0', baggageLabel: 'none', visaNote: null, operatingCarrierNote: null },
      ],
      'thread-99',
    );
    expect(lastArg<Record<string, unknown>>(post).thread_ts).toBe('thread-99');
  });

  it('sendEscalation uses channel id directly when not a user', async () => {
    const { app, post, open } = buildFakeApp();
    await sendEscalation({ app, logger: silent() }, 'C_coord', 'bk_1', 'Price flag', 'context');
    expect(open).not.toHaveBeenCalled();
    expect(lastArg<Record<string, unknown>>(post).channel).toBe('C_coord');
  });

  it('sendEscalation opens DM when given a user id (U…)', async () => {
    const { app, open } = buildFakeApp();
    await sendEscalation({ app, logger: silent() }, 'U_coord', 'bk_1', 'Price flag', 'context');
    expect(open).toHaveBeenCalledWith({ users: 'U_coord' });
  });
});

type ActionDispatch = (args: { ack: () => Promise<void>; body: unknown }) => Promise<void>;
type MessageDispatch = (args: { event: unknown }) => Promise<void>;

describe('slack action dispatcher', () => {
  it('routes confirm / decline / pick option to the right handlers', async () => {
    const { app, action } = buildFakeApp();
    const onConfirm = vi.fn(async () => undefined);
    const onNotAttending = vi.fn(async () => undefined);
    const onPickOption = vi.fn(async () => undefined);

    registerActionHandlers(app, { onConfirm, onNotAttending, onPickOption }, silent());
    expect(action).toHaveBeenCalledTimes(1);
    const dispatcher = argAt<ActionDispatch>(action, 0, 1);

    const ack = vi.fn(async () => undefined);
    await dispatcher({
      ack,
      body: {
        user: { id: 'U1' },
        channel: { id: 'D1' },
        message: { ts: 't1' },
        actions: [{ action_id: SLACK_ACTIONS.confirmBooking, value: 'bk_1' }],
      },
    });
    await dispatcher({
      ack,
      body: {
        user: { id: 'U1' },
        channel: { id: 'D1' },
        message: { ts: 't2' },
        actions: [{ action_id: SLACK_ACTIONS.notAttending, value: 'bk_1' }],
      },
    });
    await dispatcher({
      ack,
      body: {
        user: { id: 'U1' },
        channel: { id: 'D1' },
        message: { ts: 't3' },
        actions: [{ action_id: SLACK_ACTIONS.pickOption(1), value: 'bk_1' }],
      },
    });

    expect(ack).toHaveBeenCalledTimes(3);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onNotAttending).toHaveBeenCalledTimes(1);
    expect(onPickOption).toHaveBeenCalledTimes(1);
    expect(onPickOption.mock.calls[0]?.[0]).toMatchObject({ optionIndex: 1, bookingId: 'bk_1' });
  });

  it('ignores unparseable actions', async () => {
    const { app, action } = buildFakeApp();
    const onConfirm = vi.fn(async () => undefined);
    registerActionHandlers(app, { onConfirm }, silent());
    const dispatcher = argAt<ActionDispatch>(action, 0, 1);
    const ack = vi.fn(async () => undefined);
    await dispatcher({ ack, body: {} });
    expect(ack).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('slack message dispatcher', () => {
  it('forwards parsed DM message to the handler', async () => {
    const { app, message } = buildFakeApp();
    const handler = vi.fn(async () => undefined);
    registerMessageHandler(app, handler, silent());
    expect(message).toHaveBeenCalledTimes(1);
    const dispatcher = argAt<MessageDispatch>(message, 0, 0);
    await dispatcher({
      event: { user: 'U1', channel: 'D1', ts: 't1', channel_type: 'im', text: 'hello' },
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0]).toMatchObject({
      userId: 'U1',
      channel: 'D1',
      ts: 't1',
      threadTs: null,
      text: 'hello',
    });
  });

  it('ignores bot messages, subtype edits, and non-DM channels', async () => {
    const { app, message } = buildFakeApp();
    const handler = vi.fn(async () => undefined);
    registerMessageHandler(app, handler, silent());
    const dispatcher = argAt<MessageDispatch>(message, 0, 0);
    await dispatcher({ event: { user: 'U1', channel: 'D1', ts: 't1', text: 'x', bot_id: 'B' } });
    await dispatcher({ event: { user: 'U1', channel: 'D1', ts: 't1', text: 'x', subtype: 'message_changed' } });
    await dispatcher({ event: { user: 'U1', channel: 'C1', ts: 't1', text: 'x', channel_type: 'channel' } });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('wireGlobalErrorHandler', () => {
  it('registers a handler that logs without throwing', async () => {
    const { app, errorFn } = buildFakeApp();
    wireGlobalErrorHandler(app, silent());
    expect(errorFn).toHaveBeenCalledTimes(1);
    const handler = argAt<(err: unknown) => Promise<void>>(errorFn, 0, 0);
    await expect(handler(new Error('boom'))).resolves.toBeUndefined();
  });
});
