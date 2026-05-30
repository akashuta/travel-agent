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
import { buildMessageHandler } from '../../src/integrations/slack-inbound-messages.js';
import { createPortsFake } from '../_fakes/index.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

describe('inbound message e2e (real agents, fake ports)', () => {
  it('a "yes" DM on Awaiting confirmation confirms and advances the booking', async () => {
    const { db } = freshTempDb();
    const ports = createPortsFake();
    ports.llm.parseConfirmationIntent.mockResolvedValueOnce({ kind: 'confirm' });
    const realTransition = async (
      bookingId: string,
      _from: BookingStatus,
      to: BookingStatus,
      reason?: string,
    ): Promise<void> => {
      await smTransition(
        { db, appendAudit: appendAuditEntry, emitSheetSync: async () => undefined, now: () => new Date(), logger },
        bookingId, to, reason,
      );
    };
    const agents = buildAgentNodes(
      logger,
      assembleAgentDeps({
        db, ports, transition: realTransition, resolver: { resolve },
        ids: { newId: () => 'id-1' }, clock: { nowIso: () => '2026-01-01T00:00:00.000Z' }, logger,
      }),
    );
    const graph = buildGraph({ agents });
    const resumeBooking = buildResumeBooking({ db, graph });
    const slackFiles = { download: async () => ({ data: '', mimeType: '', bytes: 0 }) };
    const handler = buildMessageHandler({ db, agents, resumeBooking, slackFiles, logger });
    const booking = insertBooking(db, sampleBooking({ employeeId: 'U_e2e', status: 'Awaiting confirmation', ppApproved: 'yes' }));

    await handler({ userId: 'U_e2e', channel: 'D1', ts: '1.1', threadTs: null, text: 'yes, looks good', files: [] });

    expect(getBookingById(db, booking.bookingId)?.status).not.toBe('Awaiting confirmation');
    expect(ports.duffel.searchFlights).toHaveBeenCalled();
  });
});
