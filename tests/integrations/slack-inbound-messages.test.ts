import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking } from '../../src/db/queries.js';
import type { BookingState } from '../../src/graph/state.js';
import type { SlackMessageContext } from '../../src/integrations/slack-events.js';
import {
  buildMessageHandler,
  type MessageHandlerAgents,
} from '../../src/integrations/slack-inbound-messages.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const agentsFake = () =>
  ({
    confirmation: { handleReply: vi.fn(async (): Promise<Partial<BookingState>> => ({})) },
    presentation: { handleReply: vi.fn(async (): Promise<Partial<BookingState>> => ({})) },
    purchase: { parseReceipt: vi.fn(async (): Promise<Partial<BookingState>> => ({})) },
  }) satisfies MessageHandlerAgents;

const ctx = (over: Partial<SlackMessageContext> = {}): SlackMessageContext => ({
  userId: 'U_emp',
  channel: 'D1',
  ts: '1700000000.1',
  threadTs: null,
  text: 'hello',
  files: [],
  ...over,
});

const harness = (status: string) => {
  const { db } = freshTempDb();
  const booking = insertBooking(db, sampleBooking({ employeeId: 'U_emp', status, ppApproved: 'yes' }));
  const agents = agentsFake();
  const resumeBooking = vi.fn(async () => undefined);
  const slackFiles = { download: vi.fn(async () => ({ data: 'YmFzZTY0', mimeType: 'image/png', bytes: 3 })) };
  const handler = buildMessageHandler({ db, agents, resumeBooking, slackFiles, logger });
  return { db, booking, agents, resumeBooking, slackFiles, handler };
};

describe('buildMessageHandler', () => {
  it('routes Awaiting confirmation -> confirmation.handleReply, then resumes', async () => {
    const { booking, agents, resumeBooking, handler } = harness('Awaiting confirmation');
    await handler(ctx({ text: 'yes' }));
    expect(agents.confirmation.handleReply).toHaveBeenCalledTimes(1);
    expect(agents.confirmation.handleReply.mock.calls[0][1]).toEqual({ text: 'yes', slackMessageTs: '1700000000.1' });
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('routes Awaiting employee -> presentation.handleReply, then resumes', async () => {
    const { agents, resumeBooking, handler } = harness('Awaiting employee');
    await handler(ctx({ text: 'option 2' }));
    expect(agents.presentation.handleReply).toHaveBeenCalledTimes(1);
    expect(resumeBooking).toHaveBeenCalledTimes(1);
  });

  it('routes a text DM in Self-purchase -> parseReceipt(text)', async () => {
    const { agents, handler } = harness('Self-purchase — awaiting receipt');
    await handler(ctx({ text: 'Iberia $480 on 2026-05-12' }));
    expect(agents.purchase.parseReceipt).toHaveBeenCalledTimes(1);
    expect(agents.purchase.parseReceipt.mock.calls[0][1]).toEqual({ kind: 'text', text: 'Iberia $480 on 2026-05-12', slackMessageTs: '1700000000.1' });
  });

  it('routes a file DM in Self-purchase -> download + parseReceipt(image)', async () => {
    const { agents, slackFiles, handler } = harness('Self-purchase — awaiting receipt');
    await handler(ctx({ text: '', files: [{ urlPrivate: 'https://files.slack.com/r.png', mimeType: 'image/png', bytes: 3 }] }));
    expect(slackFiles.download).toHaveBeenCalledWith('https://files.slack.com/r.png');
    expect(agents.purchase.parseReceipt).toHaveBeenCalledWith(
      expect.anything(),
      { kind: 'image', data: 'YmFzZTY0', mimeType: 'image/png', bytes: 3, slackMessageTs: '1700000000.1' },
    );
  });

  it('ignores a DM from an employee with no reply-expecting booking', async () => {
    const { agents, resumeBooking, handler } = harness('Purchased');
    await handler(ctx({ text: 'hi' }));
    expect(agents.confirmation.handleReply).not.toHaveBeenCalled();
    expect(agents.presentation.handleReply).not.toHaveBeenCalled();
    expect(agents.purchase.parseReceipt).not.toHaveBeenCalled();
    expect(resumeBooking).not.toHaveBeenCalled();
  });

  it('routes to the most-recently-updated booking when several reply-expecting bookings match', async () => {
    const { db } = freshTempDb();
    const a = insertBooking(db, sampleBooking({ employeeId: 'U_emp', status: 'Awaiting confirmation', ppApproved: 'yes' }));
    const b = insertBooking(db, sampleBooking({ employeeId: 'U_emp', status: 'Awaiting employee', ppApproved: 'yes' }));
    db.prepare('UPDATE bookings SET updated_at = ? WHERE id = ?').run('2026-06-01T00:00:00.000Z', b.bookingId);
    db.prepare('UPDATE bookings SET updated_at = ? WHERE id = ?').run('2026-06-02T00:00:00.000Z', a.bookingId);
    const agents = agentsFake();
    const resumeBooking = vi.fn(async () => undefined);
    const slackFiles = { download: vi.fn(async () => ({ data: 'x', mimeType: 'image/png', bytes: 1 })) };
    const handler = buildMessageHandler({ db, agents, resumeBooking, slackFiles, logger });

    await handler(ctx({ text: 'yes' }));

    expect(agents.confirmation.handleReply).toHaveBeenCalledTimes(1);
    expect(agents.presentation.handleReply).not.toHaveBeenCalled();
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(a.bookingId);
  });

  it('logs and does not crash (no parseReceipt, no resume) when the receipt download fails', async () => {
    const { agents, resumeBooking, slackFiles, handler } = harness('Self-purchase — awaiting receipt');
    slackFiles.download.mockRejectedValueOnce(new Error('403 forbidden'));

    await handler(ctx({ text: '', files: [{ urlPrivate: 'https://files.slack.com/r.png', mimeType: 'image/png', bytes: 3 }] }));

    expect(agents.purchase.parseReceipt).not.toHaveBeenCalled();
    expect(resumeBooking).not.toHaveBeenCalled();
  });
});
