import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import { insertBooking, getBookingById, appendAuditEntry } from '../../src/db/queries.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { resolve } from '../../src/services/airport-resolver.js';
import { buildAgentNodes } from '../../src/agents/index.js';
import { buildGraph } from '../../src/graph/builder.js';
import type { BookingStatus } from '../../src/graph/state.js';
import { assembleAgentDeps } from '../../src/integrations/wire-agents.js';
import { buildResumeBooking } from '../../src/graph/resume.js';
import { buildActionHandlers } from '../../src/integrations/slack-inbound.js';
import type { SlackActionContext } from '../../src/integrations/slack-events.js';
import { createPortsFake } from '../_fakes/index.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const realTransition =
  (db: SqliteDatabase) =>
  async (bookingId: string, _from: BookingStatus, to: BookingStatus, reason?: string): Promise<void> => {
    await smTransition(
      { db, appendAudit: appendAuditEntry, emitSheetSync: async () => undefined, now: () => new Date(), logger },
      bookingId,
      to,
      reason,
    );
  };

const harness = () => {
  const { db } = freshTempDb();
  const ports = createPortsFake();
  const agents = buildAgentNodes(
    logger,
    assembleAgentDeps({
      db,
      ports,
      transition: realTransition(db),
      resolver: { resolve },
      ids: { newId: () => 'id-1' },
      clock: { nowIso: () => '2026-01-01T00:00:00.000Z' },
      logger,
    }),
  );
  const graph = buildGraph({ agents });
  const resumeBooking = buildResumeBooking({ db, graph });
  const handlers = buildActionHandlers({ db, agents, resumeBooking, logger });
  return { db, ports, handlers };
};

const ctx = (bookingId: string, actionId: string): SlackActionContext => ({
  bookingId,
  userId: 'U_emp',
  channel: 'D_emp',
  ts: '1700000000.1',
  actionId,
});

describe('inbound button click → resume (e2e: real agents, fake ports)', () => {
  it('Confirm drives Awaiting confirmation → Searching → (no flights) Escalated and cancels confirm jobs', async () => {
    const { db, ports, handlers } = harness();
    const booking = insertBooking(db, sampleBooking({ status: 'Awaiting confirmation', ppApproved: 'yes' }));

    await handlers.onConfirm?.(ctx(booking.bookingId, 'booking:confirm'));

    expect(ports.jobs.cancelByPrefix).toHaveBeenCalledWith(`confirm:${booking.bookingId}`);
    expect(ports.duffel.searchFlights).toHaveBeenCalled();
    expect(getBookingById(db, booking.bookingId)?.status).toBe('Escalated');
  });

  it('Not attending drives the booking to Declined by employee and notifies the coordinator', async () => {
    const { db, ports, handlers } = harness();
    const booking = insertBooking(db, sampleBooking({ status: 'Awaiting confirmation', ppApproved: 'yes' }));

    await handlers.onNotAttending?.(ctx(booking.bookingId, 'booking:not_attending'));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Declined by employee');
    expect(ports.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
  });
});
