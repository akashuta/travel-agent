import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import { insertBooking, getBookingById, appendAuditEntry } from '../../src/db/queries.js';
import { insertSearch, insertSummaries } from '../../src/db/flight-search.js';
import { insertVisaRule } from '../../src/db/visa-rules.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { resolve } from '../../src/services/airport-resolver.js';
import { buildAgentNodes } from '../../src/agents/index.js';
import { buildGraph } from '../../src/graph/builder.js';
import { type BookingStatus, initialBookingState } from '../../src/graph/state.js';
import { assembleAgentDeps } from '../../src/integrations/wire-agents.js';
import { buildResumeBooking } from '../../src/graph/resume.js';
import { buildActionHandlers } from '../../src/integrations/slack-inbound.js';
import type { SlackActionContext } from '../../src/integrations/slack-events.js';
import { buildVisaChecker } from '../../src/integrations/sherpa.js';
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

const seedVisaRequiredRule = (db: SqliteDatabase): void => {
  insertVisaRule(db, {
    passportCountry: 'UA',
    destinationCountry: 'PT',
    requirement: 'visa_required',
    maxStayDays: null,
    passportValidityMonths: null,
    returnTicketRequired: false,
    onwardTravelRequired: false,
    source: 'wikipedia',
    sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements',
    verifiedByHuman: true,
    notes: 'full visa required per Wikipedia',
  });
};

const harness = () => {
  const { db } = freshTempDb();
  const ports = Object.freeze({ ...createPortsFake(), sherpa: buildVisaChecker({ db }) });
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
  return { db, ports, agents, handlers };
};

const ctx = (bookingId: string, actionId: string): SlackActionContext => ({
  bookingId, userId: 'U', channel: 'C', ts: '1.1', actionId,
});

const stateFor = (db: SqliteDatabase, bookingId: string) => {
  const booking = getBookingById(db, bookingId);
  if (!booking) throw new Error(`booking ${bookingId} missing`);
  return initialBookingState(booking);
};

describe('visa-required e2e matrix (real agents + real visa checker, fake slack)', () => {
  it('visa_required escalates, then coordinator approve lands on Awaiting employee', async () => {
    const { db, ports, agents, handlers } = harness();
    seedVisaRequiredRule(db);
    const booking = insertBooking(
      db,
      sampleBooking({ status: 'Searching', passportCountry: 'UA', destination: 'Lisbon', ppApproved: 'yes' }),
    );
    seedSearch(db, booking.bookingId);

    await agents.compliance.check(stateFor(db, booking.bookingId));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Visa escalation');
    expect(ports.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    const card = ports.slack.sendCoordinatorDm.mock.calls[0][0];
    expect(JSON.stringify(card)).toContain('Visa required');
    expect(ports.slack.sendEmployeeDm).not.toHaveBeenCalled();

    await handlers.onVisaApprove?.(ctx(booking.bookingId, 'coord:visa_approve'));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Awaiting employee');
    expect(ports.slack.sendEmployeeDm).toHaveBeenCalled();
  });

  it('coordinator decline from Visa escalation cancels the booking and DMs the coordinator', async () => {
    const { db, ports, handlers } = harness();
    const booking = insertBooking(
      db,
      sampleBooking({ status: 'Visa escalation', passportCountry: 'UA', destination: 'Lisbon', ppApproved: 'yes' }),
    );

    await handlers.onVisaDecline?.(ctx(booking.bookingId, 'coord:visa_decline'));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Cancelled');
    expect(ports.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    const card = ports.slack.sendCoordinatorDm.mock.calls[0][0];
    expect(JSON.stringify(card)).toContain('cancelled');
    expect(ports.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const dm = JSON.stringify(ports.slack.sendEmployeeDm.mock.calls[0][1]);
    expect(dm).toContain('cancelled');
    expect(dm).toContain('coordinator declined visa');
  });

  it('visa timeout from Visa escalation escalates and DMs the coordinator', async () => {
    const { db, ports, agents } = harness();
    const booking = insertBooking(
      db,
      sampleBooking({ status: 'Visa escalation', passportCountry: 'UA', destination: 'Lisbon', ppApproved: 'yes' }),
    );

    await agents.compliance.visaTimeoutTick(stateFor(db, booking.bookingId));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Escalated');
    expect(ports.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    const card = ports.slack.sendCoordinatorDm.mock.calls[0][0];
    expect(JSON.stringify(card)).toContain('Coordinator timeout (visa)');
    expect(ports.slack.sendEmployeeDm).not.toHaveBeenCalled();
  });

  it('unknown visa requirement (no seeded rule) escalates with a coordinator DM and no employee DM', async () => {
    const { db, ports, agents } = harness();
    const booking = insertBooking(
      db,
      sampleBooking({ status: 'Searching', passportCountry: 'UA', destination: 'Lisbon', ppApproved: 'yes' }),
    );
    seedSearch(db, booking.bookingId);

    await agents.compliance.check(stateFor(db, booking.bookingId));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Escalated');
    expect(ports.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    const card = ports.slack.sendCoordinatorDm.mock.calls[0][0];
    expect(JSON.stringify(card)).toContain('could not be verified');
    expect(ports.slack.sendEmployeeDm).not.toHaveBeenCalled();
  });
});
