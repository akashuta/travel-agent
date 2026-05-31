import { describe, expect, it, vi, onTestFinished } from 'vitest';
import pino from 'pino';
import {
  buildConfirmationAgent,
  type ConfirmationDeps,
} from '../../src/agents/confirmation/index.js';
import { LlmParseError } from '../../src/integrations/llm/intents.js';
import type { Booking } from '../../src/db/schema.js';
import type { BookingState, BookingStatus } from '../../src/graph/state.js';
import type {
  ParseAttemptAgent,
  ParseAttemptRow,
} from '../../src/db/parse-attempts.js';
import {
  createJobsFake,
  createLlmFake,
  createSlackFake,
} from '../_fakes/index.js';

const silentLogger = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const buildBooking = (overrides: Partial<Booking> = {}): Booking => ({
  bookingId: 'bk_1',
  employeeId: 'U_emp_1',
  status: 'Awaiting confirmation',
  departureCity: 'Kyiv',
  returnCity: null,
  departureAirports: ['KBP'],
  returnAirports: [],
  destination: 'Lisbon',
  dates: { from: '2026-06-01' },
  baggageOutbound: 'carry-on',
  baggageReturn: 'none',
  passportCountry: 'UA',
  travelingWithPlus1: false,
  ppApproved: 'yes',
  selfPurchase: false,
  flightOptions: [],
  selectedOption: null,
  visaStatus: null,
  escalationReason: null,
  receiptData: null,
  assignedCoordinator: null,
  createdAt: '2026-05-01T00:00:00.000Z',
  updatedAt: '2026-05-01T00:00:00.000Z',
  ...overrides,
});

const buildState = (booking: Booking): BookingState => ({
  booking,
  flightOptions: [],
  selectedOption: null,
  visaStatus: null,
  escalationReason: null,
  receiptData: null,
  recommendation: null,
  presentationSentAt: null,
  reConfirmCycleCount: 0,
  messages: [],
  currentAgent: 'confirmation.sendInitialDM',
  retryCount: 0,
  lastUpdated: '1970-01-01T00:00:00.000Z',
});

type Harness = Readonly<{
  deps: ConfirmationDeps;
  slack: ReturnType<typeof createSlackFake>;
  jobs: ReturnType<typeof createJobsFake>;
  llm: ReturnType<typeof createLlmFake>;
  transition: ReturnType<typeof vi.fn>;
  recordParseAttempt: ReturnType<typeof vi.fn>;
  countParseAttempts: ReturnType<typeof vi.fn>;
  findParseAttemptByHash: ReturnType<typeof vi.fn>;
}>;

const buildHarness = (opts: {
  transitionImpl?: (
    bookingId: string,
    from: BookingStatus,
    to: BookingStatus,
    reason?: string,
  ) => Promise<void>;
  countSequence?: readonly number[];
  findResult?: ParseAttemptRow | null;
  newIds?: readonly string[];
} = {}): Harness => {
  const transition = vi.fn<
    (
      bookingId: string,
      from: BookingStatus,
      to: BookingStatus,
      reason?: string,
    ) => Promise<void>
  >(opts.transitionImpl ?? (async () => undefined));
  const slack = createSlackFake();
  const jobs = createJobsFake();
  const llm = createLlmFake();
  const recordParseAttempt = vi.fn<
    (
      _db: unknown,
      entry: Readonly<{
        id: string;
        bookingId: string;
        agent: ParseAttemptAgent;
        rawInputHash: string;
        error: string | null;
        createdAt: string;
      }>,
    ) => ParseAttemptRow
  >((_db, entry) => ({
    id: entry.id,
    bookingId: entry.bookingId,
    agent: entry.agent,
    attempt: 1,
    rawInputHash: entry.rawInputHash,
    error: entry.error,
    createdAt: entry.createdAt,
  }));
  const countQueue: number[] = [...(opts.countSequence ?? [])];
  const countParseAttempts = vi.fn(() => countQueue.shift() ?? 0);
  const findParseAttemptByHash = vi.fn(() => opts.findResult ?? null);
  const idsQueue: string[] = [...(opts.newIds ?? ['pa_id_1', 'pa_id_2', 'pa_id_3'])];
  const newId = (): string => idsQueue.shift() ?? 'pa_id_fallback';
  const deps: ConfirmationDeps = {
    db: {} as ConfirmationDeps['db'],
    queries: {
      getBookingById: () => null,
      recordParseAttempt,
      countParseAttempts,
      findParseAttemptByHash,
    },
    slack,
    jobs,
    llm: { parseConfirmationIntent: llm.parseConfirmationIntent },
    stateMachine: { transition },
    ids: { newId },
    clock: { nowIso: () => '2026-05-14T10:00:00.000Z' },
    logger: silentLogger(),
  };
  onTestFinished(() => {
    vi.clearAllMocks();
  });
  return {
    deps,
    slack,
    jobs,
    llm,
    transition,
    recordParseAttempt,
    countParseAttempts,
    findParseAttemptByHash,
  };
};

describe('confirmation.sendInitialDM', () => {
  it('sends DM with "preferred airport" copy and schedules reminder + escalation jobs', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.sendInitialDM(buildState(booking));

    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const [userId, blocks, fallback] = h.slack.sendEmployeeDm.mock.calls[0];
    expect(userId).toBe('U_emp_1');
    expect(fallback).toBe('Trip confirmation needed for Lisbon');
    const blocksText = JSON.stringify(blocks);
    expect(blocksText).toMatch(/preferred airport differs from the default/i);

    expect(h.jobs.schedule).toHaveBeenCalledTimes(2);
    expect(h.jobs.schedule).toHaveBeenNthCalledWith(
      1,
      'employee-reminder',
      'confirm:bk_1',
      24 * 60 * 60 * 1000,
      expect.objectContaining({ bookingId: 'bk_1', cause: 'confirmation-reminder' }),
    );
    expect(h.jobs.schedule).toHaveBeenNthCalledWith(
      2,
      'employee-escalation',
      'confirm:bk_1',
      48 * 60 * 60 * 1000,
      expect.objectContaining({ bookingId: 'bk_1', cause: 'confirmation-escalation' }),
    );

    expect(h.transition).not.toHaveBeenCalled();
    expect(result).toEqual({ currentAgent: 'confirmation.awaitReply' });
  });
});

describe('confirmation.handleReply', () => {
  it('confirm (English) → transition Searching, cancelByPrefix confirm:bk, parse-attempt error null', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.llm.parseConfirmationIntent.mockResolvedValueOnce({ kind: 'confirm' });
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'Yes, looks good',
      slackMessageTs: '1700000000.1',
    });

    expect(h.transition).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting confirmation',
      'Searching',
      'employee confirmed',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('confirm:bk_1');
    expect(h.recordParseAttempt).toHaveBeenCalledTimes(1);
    expect(h.recordParseAttempt.mock.calls[0][1]).toMatchObject({
      bookingId: 'bk_1',
      agent: 'confirmation',
      error: null,
    });
    expect(result).toEqual({ currentAgent: 'search.search' });
  });

  it('confirm (Russian fixture "Да, всё подходит") → same flow', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.llm.parseConfirmationIntent.mockResolvedValueOnce({ kind: 'confirm' });
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'Да, всё подходит',
      slackMessageTs: '1700000001.1',
    });

    expect(h.llm.parseConfirmationIntent).toHaveBeenCalledWith('Да, всё подходит');
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting confirmation',
      'Searching',
      'employee confirmed',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('confirm:bk_1');
    expect(result.currentAgent).toBe('search.search');
  });

  it('decline → transition Declined by employee + cancelByPrefix bookingId + coordinator DM', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.llm.parseConfirmationIntent.mockResolvedValueOnce({
      kind: 'decline',
      quotedReply: 'Sorry cannot make it',
    });
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'Sorry cannot make it',
      slackMessageTs: '1700000002.1',
    });

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting confirmation',
      'Declined by employee',
      'Sorry cannot make it',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('bk_1');
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('terminal');
  });

  it('modify → transition Escalated with joined fields + coordinator DM with quoted reply', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.llm.parseConfirmationIntent.mockResolvedValueOnce({
      kind: 'modify',
      fields: ['dates', 'plus1'],
      quotedReply: 'Different dates plz, and +1',
    });
    const agent = buildConfirmationAgent(h.deps);
    h.slack.getUserProfile.mockResolvedValueOnce({ realName: 'Jane Doe', displayName: null, title: 'Engineer' });

    const result = await agent.handleReply(buildState(booking), {
      text: 'Different dates plz, and +1',
      slackMessageTs: '1700000003.1',
    });

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting confirmation',
      'Escalated',
      'employee requested change: dates, plus1',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    const blocksJson = JSON.stringify(h.slack.sendCoordinatorDm.mock.calls[0][0]);
    expect(blocksJson).toContain('Different dates plz, and +1');
    expect(blocksJson).toContain('dates, plus1');
    expect(blocksJson).toContain('Jane Doe');
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('parse fails once → records error, no transition, delta for retry', async () => {
    const booking = buildBooking();
    const h = buildHarness({ countSequence: [1] });
    h.llm.parseConfirmationIntent.mockRejectedValueOnce(new LlmParseError('schema mismatch'));
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'gibberish',
      slackMessageTs: '1700000004.1',
    });

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.recordParseAttempt).toHaveBeenCalledTimes(1);
    expect(h.recordParseAttempt.mock.calls[0][1]).toMatchObject({
      bookingId: 'bk_1',
      agent: 'confirmation',
      error: 'schema mismatch',
    });
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({ currentAgent: 'confirmation.awaitReply' });
  });

  it('parse fails twice → transition Escalated + coordinator DM', async () => {
    const booking = buildBooking();
    const h = buildHarness({ countSequence: [2] });
    h.llm.parseConfirmationIntent.mockRejectedValueOnce(new LlmParseError('still bad'));
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'still gibberish',
      slackMessageTs: '1700000005.1',
    });

    expect(h.recordParseAttempt).toHaveBeenCalledTimes(1);
    expect(h.recordParseAttempt.mock.calls[0][1]).toMatchObject({
      agent: 'confirmation',
      error: 'still bad',
    });
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting confirmation',
      'Escalated',
      'reply could not be parsed',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('idempotent on same slackMessageTs: dedupe via findParseAttemptByHash → no side effects', async () => {
    const booking = buildBooking();
    const dupeRow: ParseAttemptRow = {
      id: 'pa_old',
      bookingId: 'bk_1',
      agent: 'confirmation',
      attempt: 1,
      rawInputHash: 'whatever',
      error: null,
      createdAt: '2026-05-14T09:00:00.000Z',
    };
    const h = buildHarness({ findResult: dupeRow });
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'Yes',
      slackMessageTs: '1700000006.1',
    });

    expect(h.llm.parseConfirmationIntent).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
    expect(h.recordParseAttempt).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('delta-on-reject: transition throws → re-throws + no slack/jobs side effects after', async () => {
    const booking = buildBooking();
    const boom = new Error('invalid transition');
    const h = buildHarness({
      transitionImpl: async () => {
        throw boom;
      },
    });
    h.llm.parseConfirmationIntent.mockResolvedValueOnce({ kind: 'confirm' });
    const agent = buildConfirmationAgent(h.deps);

    await expect(
      agent.handleReply(buildState(booking), {
        text: 'Yes',
        slackMessageTs: '1700000007.1',
      }),
    ).rejects.toBe(boom);
    expect(h.jobs.cancelByPrefix).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
  });
});

describe('confirmation.reminderTick', () => {
  it('no-op when status drifted (status=Searching)', async () => {
    const booking = buildBooking({ status: 'Searching' });
    const h = buildHarness();
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.reminderTick(buildState(booking));

    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('sends reminder DM when status=Awaiting confirmation', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const agent = buildConfirmationAgent(h.deps);

    await agent.reminderTick(buildState(booking));

    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(h.slack.sendEmployeeDm.mock.calls[0][0]).toBe('U_emp_1');
    expect(h.transition).not.toHaveBeenCalled();
  });
});

describe('confirmation direct-intent (button clicks, no LLM)', () => {
  it('applyConfirm → transition Searching, cancel confirm prefix, no LLM call, search node', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.applyConfirm(buildState(booking));

    expect(h.llm.parseConfirmationIntent).not.toHaveBeenCalled();
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting confirmation',
      'Searching',
      'employee confirmed',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('confirm:bk_1');
    expect(result).toEqual({ currentAgent: 'search.search' });
  });

  it('applyConfirm is a no-op when status drifted past Awaiting confirmation (e.g. Escalated)', async () => {
    const booking = buildBooking({ status: 'Escalated' });
    const h = buildHarness();
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.applyConfirm(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.jobs.cancelByPrefix).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('applyDecline is a no-op when status drifted past Awaiting confirmation (e.g. Searching)', async () => {
    const booking = buildBooking({ status: 'Searching' });
    const h = buildHarness();
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.applyDecline(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('applyDecline → transition Declined by employee, cancel all booking jobs, coordinator DM, no LLM', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.applyDecline(buildState(booking));

    expect(h.llm.parseConfirmationIntent).not.toHaveBeenCalled();
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting confirmation',
      'Declined by employee',
      expect.any(String),
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('bk_1');
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('terminal');
  });
});

describe('confirmation.escalateOnTimeout', () => {
  it('transitions to Escalated when status still Awaiting confirmation, sends coordinator DM', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.escalateOnTimeout(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting confirmation',
      'Escalated',
      '48h timeout — no employee reply',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('no-op when status drifted (status=Searching)', async () => {
    const booking = buildBooking({ status: 'Searching' });
    const h = buildHarness();
    const agent = buildConfirmationAgent(h.deps);

    const result = await agent.escalateOnTimeout(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});
