import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import { insertBooking, getBookingById, appendAuditEntry } from '../../src/db/queries.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { resolve } from '../../src/services/airport-resolver.js';
import { buildAgentNodes } from '../../src/agents/index.js';
import { buildGraph } from '../../src/graph/builder.js';
import { initialBookingState, type BookingStatus } from '../../src/graph/state.js';
import { assembleAgentDeps } from '../../src/integrations/wire-agents.js';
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

describe('wired graph e2e (real agents, fake ports)', () => {
  it('drives a Pending booking to Awaiting confirmation and DMs the employee', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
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

    await graph.invoke(initialBookingState(booking));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Awaiting confirmation');
    expect(ports.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
  });
});
