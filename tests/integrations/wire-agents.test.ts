import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import { insertBooking, getBookingById, appendAuditEntry } from '../../src/db/queries.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { resolve } from '../../src/services/airport-resolver.js';
import { buildAgentNodes } from '../../src/agents/index.js';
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

const buildDeps = (db: SqliteDatabase) =>
  assembleAgentDeps({
    db,
    ports: createPortsFake(),
    transition: realTransition(db),
    resolver: { resolve },
    ids: { newId: () => 'id-1' },
    clock: { nowIso: () => '2026-01-01T00:00:00.000Z' },
    logger,
  });

describe('assembleAgentDeps', () => {
  it('wires a real orchestrator that transitions Pending -> Awaiting confirmation', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    const agents = buildAgentNodes(logger, buildDeps(db));

    const out = await agents.orchestrator.handle(initialBookingState(booking));

    expect(out.currentAgent).toBe('confirmation.sendInitialDM');
    expect(getBookingById(db, booking.bookingId)?.status).toBe('Awaiting confirmation');
  });

  it('threads one shared search.refresh into presentation and purchase deps', () => {
    const { db } = freshTempDb();
    const deps = buildDeps(db);

    expect(typeof deps.presentation?.search.refresh).toBe('function');
    expect(deps.purchase?.search.refresh).toBe(deps.presentation?.search.refresh);
  });
});
