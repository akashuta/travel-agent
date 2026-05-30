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
import { createPortsFake } from '../_fakes/index.js';
import { buildResumeBooking } from '../../src/graph/resume.js';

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

const buildHarness = () => {
  const { db } = freshTempDb();
  const ports = createPortsFake();
  const deps = assembleAgentDeps({
    db,
    ports,
    transition: realTransition(db),
    resolver: { resolve },
    ids: { newId: () => 'id-1' },
    clock: { nowIso: () => '2026-01-01T00:00:00.000Z' },
    logger,
  });
  const graph = buildGraph({ agents: buildAgentNodes(logger, deps) });
  return { db, ports, graph };
};

describe('buildResumeBooking', () => {
  it('re-enters the graph from the booking status and advances a Searching booking', async () => {
    const { db, ports, graph } = buildHarness();
    const booking = insertBooking(db, sampleBooking({ status: 'Searching', ppApproved: 'yes' }));
    const resume = buildResumeBooking({ db, graph });

    await resume(booking.bookingId);

    expect(ports.duffel.searchFlights).toHaveBeenCalled();
    expect(getBookingById(db, booking.bookingId)?.status).toBe('Escalated');
  });

  it('is a no-op (no throw) when the booking does not exist', async () => {
    const { graph, db } = buildHarness();
    const resume = buildResumeBooking({ db, graph });

    await expect(resume('does-not-exist')).resolves.toBeUndefined();
  });

  it('is no-op-safe for a terminal booking (no graph side effects)', async () => {
    const { db, ports, graph } = buildHarness();
    const booking = insertBooking(db, sampleBooking({ status: 'Purchased', ppApproved: 'yes' }));
    const resume = buildResumeBooking({ db, graph });

    await resume(booking.bookingId);

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Purchased');
    expect(ports.duffel.searchFlights).not.toHaveBeenCalled();
    expect(ports.slack.sendEmployeeDm).not.toHaveBeenCalled();
  });
});
