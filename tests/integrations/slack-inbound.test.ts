import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking } from '../../src/db/queries.js';
import type { BookingState } from '../../src/graph/state.js';
import { buildActionHandlers, type InboundAgents } from '../../src/integrations/slack-inbound.js';
import type { SlackActionContext } from '../../src/integrations/slack-events.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const buildAgentsFake = () =>
  ({
    confirmation: {
      applyConfirm: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
      applyDecline: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
    },
    presentation: {
      applyOption: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
      applySelfBook: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
    },
  }) satisfies InboundAgents & Record<string, unknown>;

const ctxFor = (bookingId: string, actionId: string): SlackActionContext => ({
  bookingId,
  userId: 'U_emp',
  channel: 'D_emp',
  ts: '1700000000.1',
  actionId,
});

const harness = () => {
  const { db } = freshTempDb();
  const booking = insertBooking(db, sampleBooking({ status: 'Awaiting confirmation', ppApproved: 'yes' }));
  const agents = buildAgentsFake();
  const resumeBooking = vi.fn(async (): Promise<void> => undefined);
  const handlers = buildActionHandlers({ db, agents, resumeBooking, logger });
  return { db, booking, agents, resumeBooking, handlers };
};

describe('buildActionHandlers', () => {
  it('onConfirm loads the booking, applies confirm, then resumes once', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();

    await handlers.onConfirm?.(ctxFor(booking.bookingId, 'booking:confirm'));

    expect(agents.confirmation.applyConfirm).toHaveBeenCalledTimes(1);
    const passedState = agents.confirmation.applyConfirm.mock.calls[0][0] as BookingState;
    expect(passedState.booking?.bookingId).toBe(booking.bookingId);
    expect(agents.confirmation.applyDecline).not.toHaveBeenCalled();
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onNotAttending applies decline, then resumes', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();

    await handlers.onNotAttending?.(ctxFor(booking.bookingId, 'booking:not_attending'));

    expect(agents.confirmation.applyDecline).toHaveBeenCalledTimes(1);
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onPickOption forwards the zero-based option index, then resumes', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();

    await handlers.onPickOption?.({ ...ctxFor(booking.bookingId, 'flight:option_2'), optionIndex: 1 });

    expect(agents.presentation.applyOption).toHaveBeenCalledTimes(1);
    expect(agents.presentation.applyOption.mock.calls[0][1]).toBe(1);
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onSelfPurchase applies self-book, then resumes', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();

    await handlers.onSelfPurchase?.(ctxFor(booking.bookingId, 'flight:self_purchase'));

    expect(agents.presentation.applySelfBook).toHaveBeenCalledTimes(1);
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onChangeDetails / onNoneOfThese are deferred no-ops (no apply, no resume)', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();

    await handlers.onChangeDetails?.(ctxFor(booking.bookingId, 'booking:change_details'));
    await handlers.onNoneOfThese?.(ctxFor(booking.bookingId, 'flight:none'));

    expect(agents.confirmation.applyConfirm).not.toHaveBeenCalled();
    expect(agents.confirmation.applyDecline).not.toHaveBeenCalled();
    expect(agents.presentation.applyOption).not.toHaveBeenCalled();
    expect(agents.presentation.applySelfBook).not.toHaveBeenCalled();
    expect(resumeBooking).not.toHaveBeenCalled();
  });

  it('missing booking → safe no-op (no apply, no resume)', async () => {
    const { agents, resumeBooking, handlers } = harness();

    await handlers.onConfirm?.(ctxFor('does-not-exist', 'booking:confirm'));

    expect(agents.confirmation.applyConfirm).not.toHaveBeenCalled();
    expect(resumeBooking).not.toHaveBeenCalled();
  });
});
