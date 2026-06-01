import { describe, it, expect, vi } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking, getBookingById } from '../../src/db/queries.js';
import { initialBookingState } from '../../src/graph/state.js';
import { buildEscalationAgent } from '../../src/agents/escalation.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const sendCoordinatorDm = () => vi.fn(async () => ({ channel: 'C1', ts: '1' }));

describe('buildEscalationAgent.toCoordinator', () => {
  it('notifies the coordinator with the persisted reason when status is Escalated', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(
      db,
      sampleBooking({ status: 'Escalated', escalationReason: 'duffel error: bad date' }),
    );
    const slack = { sendCoordinatorDm: sendCoordinatorDm() };
    const agent = buildEscalationAgent({ slack, db, queries: { getBookingById }, logger });

    await agent.toCoordinator(initialBookingState(booking));

    expect(slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    const fallback = slack.sendCoordinatorDm.mock.calls[0]?.[1] as string;
    expect(fallback).toContain(booking.bookingId);
    expect(fallback).toContain('duffel error: bad date');
  });

  it('is a no-op when the booking is no longer Escalated (status drift)', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ status: 'Searching' }));
    const slack = { sendCoordinatorDm: sendCoordinatorDm() };
    const agent = buildEscalationAgent({ slack, db, queries: { getBookingById }, logger });

    await agent.toCoordinator(initialBookingState(booking));

    expect(slack.sendCoordinatorDm).not.toHaveBeenCalled();
  });
});
