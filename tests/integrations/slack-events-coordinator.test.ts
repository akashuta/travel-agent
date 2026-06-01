import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { registerActionHandlers } from '../../src/integrations/slack-events.js';
import { SLACK_ACTIONS } from '../../src/integrations/slack-blocks.js';
import type { SlackApp } from '../../src/slack/app.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const capture = () => {
  const calls: ((a: {
    ack: () => Promise<void>;
    body: unknown;
    respond: (m: unknown) => Promise<void>;
  }) => Promise<void>)[] = [];
  const app = { action: (_re: RegExp, fn: (typeof calls)[number]) => calls.push(fn) } as unknown as SlackApp;
  return {
    app,
    fire: (body: unknown, respond: (m: unknown) => Promise<void> = async () => undefined) =>
      calls[0]!({ ack: async () => undefined, body, respond }),
  };
};

const bodyFor = (actionId: string) => ({
  user: { id: 'U_coord' }, channel: { id: 'C_coord' }, message: { ts: '1.1' },
  actions: [{ action_id: actionId, value: 'bk_1' }],
});

describe('registerActionHandlers — coordinator actions', () => {
  it('dispatches coord:price_approve to onPriceApprove', async () => {
    const onPriceApprove = vi.fn(async () => undefined);
    const { app, fire } = capture();
    registerActionHandlers(app, { onPriceApprove }, logger);
    await fire(bodyFor(SLACK_ACTIONS.priceApprove));
    expect(onPriceApprove).toHaveBeenCalledTimes(1);
    expect(onPriceApprove.mock.calls[0][0]).toMatchObject({ bookingId: 'bk_1', actionId: SLACK_ACTIONS.priceApprove });
  });

  it('dispatches coord:mark_reimbursed to onMarkReimbursed', async () => {
    const onMarkReimbursed = vi.fn(async () => undefined);
    const { app, fire } = capture();
    registerActionHandlers(app, { onMarkReimbursed }, logger);
    await fire(bodyFor(SLACK_ACTIONS.markReimbursed));
    expect(onMarkReimbursed).toHaveBeenCalledTimes(1);
  });

  it('dispatches coord:cannot_purchase to onCannotPurchase', async () => {
    const onCannotPurchase = vi.fn(async () => undefined);
    const { app, fire } = capture();
    registerActionHandlers(app, { onCannotPurchase }, logger);
    await fire(bodyFor(SLACK_ACTIONS.cannotPurchase));
    expect(onCannotPurchase).toHaveBeenCalledTimes(1);
    expect(onCannotPurchase.mock.calls[0][0]).toMatchObject({
      bookingId: 'bk_1',
      actionId: SLACK_ACTIONS.cannotPurchase,
    });
  });

  it('forwards bolt respond into the dispatched handler ctx', async () => {
    const respond = vi.fn(async () => undefined);
    const onCannotPurchase = vi.fn(async () => undefined);
    const { app, fire } = capture();
    registerActionHandlers(app, { onCannotPurchase }, logger);
    await fire(bodyFor(SLACK_ACTIONS.cannotPurchase), respond);
    expect(onCannotPurchase.mock.calls[0][0].respond).toBe(respond);
  });
});
