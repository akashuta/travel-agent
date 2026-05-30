import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import { insertBooking, getBookingById, appendAuditEntry } from '../../src/db/queries.js';
import { insertSearch, insertSummaries } from '../../src/db/flight-search.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { resolve } from '../../src/services/airport-resolver.js';
import { buildAgentNodes } from '../../src/agents/index.js';
import { buildGraph } from '../../src/graph/builder.js';
import { type BookingStatus } from '../../src/graph/state.js';
import { assembleAgentDeps } from '../../src/integrations/wire-agents.js';
import { buildResumeBooking } from '../../src/graph/resume.js';
import { buildActionHandlers } from '../../src/integrations/slack-inbound.js';
import type { SlackActionContext } from '../../src/integrations/slack-events.js';
import { createPortsFake } from '../_fakes/index.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const realTransition =
  (db: SqliteDatabase) =>
  async (id: string, _from: BookingStatus, to: BookingStatus, reason?: string): Promise<void> => {
    await smTransition(
      { db, appendAudit: appendAuditEntry, emitSheetSync: async () => undefined, now: () => new Date(), logger },
      id,
      to,
      reason,
    );
  };

const summary = {
  offerId: 'off_1', origin: 'KBP', destination: 'LIS', carrierIata: 'LO', carrierName: 'LOT',
  priceAmount: 500, priceCurrency: 'USD', durationMinutes: 200, segments: 1, stops: 0,
  outboundDeparture: '2026-07-01T08:00:00Z', outboundArrival: '2026-07-01T11:20:00Z',
};

const seedSearch = (db: SqliteDatabase, bookingId: string): void => {
  const search = insertSearch(db, {
    id: `search-${bookingId}`,
    bookingId,
    paramsJson: '[]',
    source: 'initial',
    createdAt: '2026-05-14T10:00:00.000Z',
  });
  insertSummaries(db, [
    {
      id: `summary-${bookingId}`,
      searchId: search.id,
      rank: 1,
      airline: 'LOT',
      flightNumber: 'LO',
      departIata: 'KBP',
      arriveIata: 'LIS',
      departAt: summary.outboundDeparture,
      arriveAt: summary.outboundArrival,
      segments: 1,
      baggageOutbound: 'carry-on',
      baggageReturn: 'none',
      priceUsd: 500,
      routeJson: JSON.stringify(['KBP', 'LIS']),
      rawSummaryJson: JSON.stringify(summary),
    },
  ]);
};

const harness = () => {
  const { db } = freshTempDb();
  const ports = createPortsFake();
  const agents = buildAgentNodes(
    logger,
    assembleAgentDeps({
      db, ports, transition: realTransition(db), resolver: { resolve },
      ids: { newId: () => 'id-1' }, clock: { nowIso: () => '2026-01-01T00:00:00.000Z' }, logger,
    }),
  );
  const graph = buildGraph({ agents });
  const handlers = buildActionHandlers({
    db, agents, resumeBooking: buildResumeBooking({ db, graph }), logger,
  });
  return { db, ports, handlers };
};

const ctx = (bookingId: string, actionId: string): SlackActionContext => ({
  bookingId, userId: 'U', channel: 'C', ts: '1.1', actionId,
});

describe('coordinator decisions e2e (real agents, fake ports)', () => {
  it('visa approve sends the options DM and lands on Awaiting employee', async () => {
    const { db, ports, handlers } = harness();
    const booking = insertBooking(db, sampleBooking({ status: 'Visa escalation', ppApproved: 'yes' }));
    seedSearch(db, booking.bookingId);

    await handlers.onVisaApprove?.(ctx(booking.bookingId, 'coord:visa_approve'));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Awaiting employee');
    expect(ports.slack.sendEmployeeDm).toHaveBeenCalled();
  });

  it('mark purchased moves Awaiting purchase → Purchased', async () => {
    const { db, handlers } = harness();
    const booking = insertBooking(db, sampleBooking({ status: 'Awaiting purchase', ppApproved: 'yes' }));

    await handlers.onMarkPurchased?.(ctx(booking.bookingId, 'coord:mark_purchased'));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Purchased');
  });
});
