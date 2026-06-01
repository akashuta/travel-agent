import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking } from '../../src/db/queries.js';
import { insertSearch, insertSummaries } from '../../src/db/flight-search.js';
import type { BookingState } from '../../src/graph/state.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import {
  buildActionHandlers,
  buildEscalationEditSubmit,
  buildCannotPurchaseSubmit,
  type InboundAgents,
} from '../../src/integrations/slack-inbound.js';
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
      send: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
    },
    compliance: {
      handleCoordinatorPriceResponse: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
      handleCoordinatorVisaResponse: vi.fn(
        async (): Promise<Partial<BookingState>> => ({ currentAgent: 'presentation.send' }),
      ),
      handleCoordinatorEscalationResponse: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
      applyEscalationOverride: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
    },
    purchase: {
      detectPurchased: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
      detectCannotPurchase: vi.fn(async (): Promise<Partial<BookingState>> => ({ currentAgent: 'terminal' })),
      markReimbursed: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
    },
  }) satisfies InboundAgents & Record<string, unknown>;

const seedSearch = (db: SqliteDatabase, bookingId: string): void => {
  const search = insertSearch(db, {
    id: `search-${bookingId}`,
    bookingId,
    paramsJson: '[]',
    source: 'initial',
    createdAt: new Date().toISOString(),
  });
  insertSummaries(db, [
    {
      id: `summary-${bookingId}`,
      searchId: search.id,
      rank: 1,
      airline: 'Iberia',
      flightNumber: 'IB',
      departIata: 'TLV',
      arriveIata: 'BCN',
      departAt: '2026-07-01T08:00:00Z',
      arriveAt: '2026-07-01T12:00:00Z',
      segments: 1,
      baggageOutbound: 'none',
      baggageReturn: 'none',
      priceUsd: 420,
      routeJson: JSON.stringify(['TLV', 'BCN']),
      rawSummaryJson: JSON.stringify({
        offerId: 'off_1',
        origin: 'TLV',
        destination: 'BCN',
        carrierIata: 'IB',
        carrierName: 'Iberia',
        priceAmount: 420,
        priceCurrency: 'USD',
        durationMinutes: 240,
        stops: 0,
        segments: 1,
        outboundDeparture: '2026-07-01T08:00:00Z',
        outboundArrival: '2026-07-01T12:00:00Z',
      }),
    },
  ]);
};

const ctxFor = (bookingId: string, actionId: string): SlackActionContext => ({
  bookingId,
  userId: 'U_emp',
  channel: 'D_emp',
  ts: '1700000000.1',
  actionId,
  triggerId: 'T_trigger',
});

const harness = (status: string = 'Awaiting confirmation') => {
  const { db } = freshTempDb();
  const booking = insertBooking(db, sampleBooking({ status: status as never, ppApproved: 'yes' }));
  const agents = buildAgentsFake();
  const resumeBooking = vi.fn(async (): Promise<void> => undefined);
  const openView = vi.fn(async (): Promise<void> => undefined);
  const sendEmployeeDm = vi.fn(async () => ({ channel: 'D', ts: '1.1' }));
  const slack = { sendEmployeeDm };
  const handlers = buildActionHandlers({ db, agents, resumeBooking, openView, slack, logger });
  return { db, booking, agents, resumeBooking, openView, slack, handlers };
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

  const stablePick = (bookingId: string): Partial<BookingState> => ({
    selectedOption: {
      id: `summary-${bookingId}`,
      carrier: 'Iberia',
      priceUsd: 420,
      durationMinutes: 240,
      segments: 1,
      summary: 'Iberia TLV→BCN',
      departAt: null,
      arriveAt: null,
      departIata: 'TLV',
      arriveIata: 'BCN',
      carryOnIncluded: false,
      checkedBagsIncluded: false,
    },
    currentAgent: 'purchase.notifyCoordinator',
  });

  it('onPickOption on a stable pick replaces the original message with the ack', async () => {
    const { db, booking, agents, handlers } = harness();
    seedSearch(db, booking.bookingId);
    agents.presentation.applyOption.mockResolvedValueOnce(stablePick(booking.bookingId));
    const respond = vi.fn(async () => undefined);
    await handlers.onPickOption?.({
      ...ctxFor(booking.bookingId, 'flight:option_1'),
      optionIndex: 0,
      respond,
    });
    expect(respond).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(respond.mock.calls[0][0]);
    expect(sent).toContain('replace_original');
    expect(sent).toContain('Iberia');
  });

  it('onPickOption on a stable pick falls back to sendEmployeeDm when respond is absent', async () => {
    const { db, booking, agents, slack, handlers } = harness();
    seedSearch(db, booking.bookingId);
    agents.presentation.applyOption.mockResolvedValueOnce(stablePick(booking.bookingId));
    await handlers.onPickOption?.({ ...ctxFor(booking.bookingId, 'flight:option_1'), optionIndex: 0 });
    expect(slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(slack.sendEmployeeDm.mock.calls[0][1])).toContain('Iberia');
  });

  it('onPickOption on a non-stable result does NOT replace and does NOT DM', async () => {
    const { booking, agents, slack, handlers } = harness();
    agents.presentation.applyOption.mockResolvedValueOnce({ currentAgent: 'presentation.awaitReply' });
    const respond = vi.fn(async () => undefined);
    await handlers.onPickOption?.({
      ...ctxFor(booking.bookingId, 'flight:option_1'),
      optionIndex: 0,
      respond,
    });
    expect(respond).not.toHaveBeenCalled();
    expect(slack.sendEmployeeDm).not.toHaveBeenCalled();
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

describe('buildActionHandlers — coordinator decisions', () => {
  it('onPriceDecline → handleCoordinatorPriceResponse(decline) + resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    await handlers.onPriceDecline?.(ctxFor(booking.bookingId, 'coord:price_decline'));
    expect(agents.compliance.handleCoordinatorPriceResponse.mock.calls[0][1]).toBe('decline');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onMarkPurchased → detectPurchased + resume + replaces the coordinator card', async () => {
    const { booking, agents, resumeBooking, handlers } = harness('Awaiting purchase');
    const respond = vi.fn(async () => undefined);
    await handlers.onMarkPurchased?.({ ...ctxFor(booking.bookingId, 'coord:mark_purchased'), respond });
    expect(agents.purchase.detectPurchased).toHaveBeenCalledTimes(1);
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
    expect(respond).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(respond.mock.calls[0][0]);
    expect(sent).toContain('replace_original');
    expect(sent).toContain('Marked purchased');
  });

  it('onMarkReimbursed → markReimbursed + resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    await handlers.onMarkReimbursed?.(ctxFor(booking.bookingId, 'coord:mark_reimbursed'));
    expect(agents.purchase.markReimbursed).toHaveBeenCalledTimes(1);
    expect(resumeBooking).toHaveBeenCalledTimes(1);
  });

  it('onCannotPurchase → detectCannotPurchase(default reason) + resume + replaces the coordinator card', async () => {
    const { booking, agents, resumeBooking, openView, handlers } = harness('Awaiting purchase');
    const respond = vi.fn(async () => undefined);
    await handlers.onCannotPurchase?.({
      ...ctxFor(booking.bookingId, 'coord:cannot_purchase'),
      respond,
    });
    expect(agents.purchase.detectCannotPurchase).toHaveBeenCalledTimes(1);
    expect(agents.purchase.detectCannotPurchase.mock.calls[0][1]).toBe('coordinator could not complete purchase');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
    expect(respond).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(respond.mock.calls[0][0]);
    expect(sent).toContain('replace_original');
    expect(sent).toContain('Marked cannot-purchase');
    expect(openView).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(openView.mock.calls[0][1])).toContain('cannot_purchase_modal');
  });

  it('onVisaApprove returning presentation.send → calls presentation.send, NOT plain resume', async () => {
    const { db, booking, agents, resumeBooking, handlers } = harness();
    seedSearch(db, booking.bookingId);
    await handlers.onVisaApprove?.(ctxFor(booking.bookingId, 'coord:visa_approve'));
    expect(agents.compliance.handleCoordinatorVisaResponse.mock.calls[0][1]).toBe('approve');
    expect(agents.presentation.send).toHaveBeenCalledTimes(1);
    expect(resumeBooking).not.toHaveBeenCalled();
  });

  it('onVisaDecline → handleCoordinatorVisaResponse(decline) + resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    agents.compliance.handleCoordinatorVisaResponse.mockResolvedValueOnce({ currentAgent: 'terminal' });
    await handlers.onVisaDecline?.(ctxFor(booking.bookingId, 'coord:visa_decline'));
    expect(agents.compliance.handleCoordinatorVisaResponse.mock.calls[0][1]).toBe('decline');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onEscalationProceed → handleCoordinatorEscalationResponse(approve) + resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    await handlers.onEscalationProceed?.(ctxFor(booking.bookingId, 'coord:escalation_proceed'));
    expect(agents.compliance.handleCoordinatorEscalationResponse.mock.calls[0][1]).toBe('approve');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onEscalationCancel → handleCoordinatorEscalationResponse(decline) + resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    agents.compliance.handleCoordinatorEscalationResponse.mockResolvedValueOnce({ currentAgent: 'terminal' });
    await handlers.onEscalationCancel?.(ctxFor(booking.bookingId, 'coord:escalation_cancel'));
    expect(agents.compliance.handleCoordinatorEscalationResponse.mock.calls[0][1]).toBe('decline');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onEscalationEdit opens the edit modal carrying the trigger id', async () => {
    const { booking, openView, handlers } = harness();
    await handlers.onEscalationEdit?.(ctxFor(booking.bookingId, 'coord:escalation_edit'));
    expect(openView).toHaveBeenCalledTimes(1);
    expect(openView.mock.calls[0][0]).toBe('T_trigger');
  });

  it('escalation edit submit applies the override then resumes', async () => {
    const { db, booking, agents, resumeBooking } = harness();
    const submit = buildEscalationEditSubmit({ db, agents, resumeBooking, logger });
    await submit({
      private_metadata: booking.bookingId,
      state: { values: { departureCity: { val: { value: 'Berlin' } } } },
    });
    expect(agents.compliance.applyEscalationOverride).toHaveBeenCalledTimes(1);
    expect(agents.compliance.applyEscalationOverride.mock.calls[0][1]).toMatchObject({ departureCity: 'Berlin' });
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });
});

describe('buildCannotPurchaseSubmit', () => {
  it('runs detectCannotPurchase with the typed reason then resumes', async () => {
    const { db, booking, agents, resumeBooking, slack } = harness('Awaiting purchase');
    const submit = buildCannotPurchaseSubmit({ db, agents, resumeBooking, slack, logger });
    await submit({
      private_metadata: booking.bookingId,
      state: { values: { reason: { val: { value: 'card declined' } } } },
    });
    expect(agents.purchase.detectCannotPurchase).toHaveBeenCalledTimes(1);
    expect(agents.purchase.detectCannotPurchase.mock.calls[0][1]).toBe('card declined');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });
});
