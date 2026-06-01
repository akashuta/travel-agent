import { describe, expect, it, vi, onTestFinished } from 'vitest';
import pino from 'pino';
import {
  buildPresentationAgent,
  type PresentationDeps,
} from '../../src/agents/presentation/index.js';
import { LlmParseError } from '../../src/integrations/llm/intents.js';
import type { Booking } from '../../src/db/schema.js';
import type {
  BookingState,
  BookingStatus,
  FlightOption,
  VisaCheckResult,
} from '../../src/graph/state.js';
import type {
  ParseAttemptAgent,
  ParseAttemptRow,
} from '../../src/db/parse-attempts.js';
import type {
  FlightSearchRow,
  FlightSummaryRow,
} from '../../src/db/flight-search.js';
import type { RefreshResult, SelectedRef } from '../../src/agents/search/refresh.js';
import {
  createJobsFake,
  createLlmFake,
  createSlackFake,
} from '../_fakes/index.js';
import {
  buildOptionPickedAckBlocks,
  buildEmployeeCancelledBlocks,
} from '../../src/agents/presentation/blocks.js';

const silentLogger = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const buildOption = (overrides: Partial<FlightOption> = {}): FlightOption => ({
  id: 'opt_1',
  carrier: 'LOT',
  priceUsd: 500,
  durationMinutes: 200,
  segments: 1,
  summary: 'LOT, KBP→LIS, 3h20m, non-stop, $500',
  ...overrides,
});

const buildSummaryRow = (overrides: Partial<FlightSummaryRow> = {}): FlightSummaryRow => ({
  id: 'opt_1',
  searchId: 'srch_1',
  rank: 1,
  airline: 'LOT',
  flightNumber: 'LO',
  departIata: 'KBP',
  arriveIata: 'LIS',
  departAt: '2026-06-01T08:00:00Z',
  arriveAt: '2026-06-01T11:20:00Z',
  segments: 1,
  baggageOutbound: 'carry-on',
  baggageReturn: 'none',
  priceUsd: 500,
  routeJson: JSON.stringify(['KBP', 'LIS']),
  rawSummaryJson: '{}',
  ...overrides,
});

const buildSearchRow = (overrides: Partial<FlightSearchRow> = {}): FlightSearchRow => ({
  id: 'srch_1',
  bookingId: 'bk_1',
  paramsJson: '[]',
  source: 'initial',
  createdAt: '2026-05-14T10:00:00.000Z',
  ...overrides,
});

const buildBooking = (overrides: Partial<Booking> = {}): Booking => ({
  bookingId: 'bk_1',
  employeeId: 'U_emp_1',
  status: 'Awaiting employee',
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

const buildState = (
  booking: Booking,
  overrides: Partial<BookingState> = {},
): BookingState => ({
  booking,
  flightOptions: [buildOption()],
  selectedOption: null,
  visaStatus: null,
  escalationReason: null,
  receiptData: null,
  recommendation: 'Pick option 1 for the shortest non-stop.',
  presentationSentAt: null,
  reConfirmCycleCount: 0,
  messages: [],
  currentAgent: 'presentation.send',
  retryCount: 0,
  lastUpdated: '1970-01-01T00:00:00.000Z',
  ...overrides,
});

type Harness = Readonly<{
  deps: PresentationDeps;
  slack: ReturnType<typeof createSlackFake>;
  jobs: ReturnType<typeof createJobsFake>;
  llm: ReturnType<typeof createLlmFake>;
  transition: ReturnType<typeof vi.fn>;
  refresh: ReturnType<typeof vi.fn>;
  recordParseAttempt: ReturnType<typeof vi.fn>;
  countParseAttempts: ReturnType<typeof vi.fn>;
  findParseAttemptByHash: ReturnType<typeof vi.fn>;
  getLatestSearch: ReturnType<typeof vi.fn>;
  getSummariesForSearch: ReturnType<typeof vi.fn>;
  updateBookingFields: ReturnType<typeof vi.fn>;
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
  refreshResult?: RefreshResult;
  summaryRows?: readonly FlightSummaryRow[];
  searchRow?: FlightSearchRow | null;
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
  const refresh = vi.fn<
    (state: BookingState, selected: SelectedRef) => Promise<RefreshResult>
  >(async () => opts.refreshResult ?? { freshOption: buildOption(), priceChanged: false });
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
  const summaryRows: readonly FlightSummaryRow[] =
    opts.summaryRows ?? [buildSummaryRow()];
  const searchRow: FlightSearchRow | null =
    opts.searchRow === undefined ? buildSearchRow() : opts.searchRow;
  const getLatestSearch = vi.fn(() => searchRow);
  const getSummariesForSearch = vi.fn(() => summaryRows);
  const updateBookingFields = vi.fn();
  const idsQueue: string[] = [...(opts.newIds ?? ['pa_id_1', 'pa_id_2', 'pa_id_3'])];
  const newId = (): string => idsQueue.shift() ?? 'pa_id_fallback';
  const deps: PresentationDeps = {
    db: {} as PresentationDeps['db'],
    queries: {
      getBookingById: () => null,
      recordParseAttempt,
      countParseAttempts,
      findParseAttemptByHash,
      getLatestSearch,
      getSummariesForSearch,
      updateBookingFields,
    },
    slack,
    jobs,
    llm: { parseOptionChoice: llm.parseOptionChoice },
    search: { refresh },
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
    refresh,
    recordParseAttempt,
    countParseAttempts,
    findParseAttemptByHash,
    getLatestSearch,
    getSummariesForSearch,
    updateBookingFields,
  };
};

describe('presentation.send', () => {
  it('sends block-kit DM with recommendation + visa note + different-return-city warning, schedules jobs, returns presentationSentAt', async () => {
    const visa: VisaCheckResult = {
      required: true,
      source: 'sqlite',
      notes: 'apply at https://visa.example',
      status: 'e_visa',
    };
    const booking = buildBooking({ returnCity: 'Warsaw' });
    const h = buildHarness();
    const state = buildState(booking, { visaStatus: visa });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.send(state);

    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const [userId, blocks, fallback] = h.slack.sendEmployeeDm.mock.calls[0];
    expect(userId).toBe('U_emp_1');
    expect(fallback).toBe('Flight options ready for Lisbon');
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('Pick option 1 for the shortest non-stop.');
    expect(txt).toMatch(/e-visa required/);
    expect(txt).toContain('apply at https://visa.example');
    expect(txt).toContain('Return city differs from origin');
    expect(txt).toContain('Warsaw');

    expect(h.jobs.schedule).toHaveBeenCalledTimes(2);
    expect(h.jobs.schedule).toHaveBeenNthCalledWith(
      1,
      'employee-reminder',
      'present:bk_1',
      24 * 60 * 60 * 1000,
      expect.objectContaining({ bookingId: 'bk_1', cause: 'presentation-reminder' }),
    );
    expect(h.jobs.schedule).toHaveBeenNthCalledWith(
      2,
      'employee-escalation',
      'present:bk_1',
      48 * 60 * 60 * 1000,
      expect.objectContaining({ bookingId: 'bk_1', cause: 'presentation-escalation' }),
    );
    expect(h.transition).not.toHaveBeenCalled();
    expect(result).toEqual({
      presentationSentAt: '2026-05-14T10:00:00.000Z',
      currentAgent: 'presentation.awaitReply',
    });
  });
});

describe('presentation.handleReply option', () => {
  it('price stable → transition Awaiting purchase, cancel present prefix, delta has freshOption + purchase node', async () => {
    const booking = buildBooking();
    const fresh = buildOption({ priceUsd: 500 });
    const h = buildHarness({
      refreshResult: { freshOption: fresh, priceChanged: false },
    });
    h.llm.parseOptionChoice.mockResolvedValueOnce({ kind: 'option', optionId: 'opt_1' });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'Option 1',
      slackMessageTs: '1700000010.1',
    });

    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Awaiting purchase',
      'employee picked option opt_1',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('present:bk_1');
    expect(result).toEqual({
      selectedOption: fresh,
      currentAgent: 'purchase.notifyCoordinator',
    });
  });

  it('priceChanged + cycleCount < 2 → re-DM, increment counter, reschedule jobs, no transition', async () => {
    const booking = buildBooking();
    const fresh = buildOption({ priceUsd: 600 });
    const h = buildHarness({
      refreshResult: {
        freshOption: fresh,
        priceChanged: true,
        oldPriceUsd: 500,
        newPriceUsd: 600,
      },
    });
    h.llm.parseOptionChoice.mockResolvedValueOnce({ kind: 'option', optionId: 'opt_1' });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(
      buildState(booking, { reConfirmCycleCount: 0 }),
      { text: 'Option 1', slackMessageTs: '1700000011.1' },
    );

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const blocksTxt = JSON.stringify(h.slack.sendEmployeeDm.mock.calls[0][1]);
    expect(blocksTxt).toContain('$500');
    expect(blocksTxt).toContain('$600');
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('present:bk_1');
    expect(h.jobs.schedule).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      reConfirmCycleCount: 1,
      selectedOption: fresh,
      currentAgent: 'presentation.awaitReply',
    });
  });

  it('priceChanged + cycleCount >= 2 → transition Escalated price unstable, coordinator DM', async () => {
    const booking = buildBooking();
    const fresh = buildOption({ priceUsd: 700 });
    const h = buildHarness({
      refreshResult: {
        freshOption: fresh,
        priceChanged: true,
        oldPriceUsd: 500,
        newPriceUsd: 700,
      },
    });
    h.llm.parseOptionChoice.mockResolvedValueOnce({ kind: 'option', optionId: 'opt_1' });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(
      buildState(booking, { reConfirmCycleCount: 2 }),
      { text: 'Option 1', slackMessageTs: '1700000012.1' },
    );

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Escalated',
      'price unstable',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('present:bk_1');
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('freshOption=null → re-DM "option no longer available", no cycle increment, no transition', async () => {
    const booking = buildBooking();
    const h = buildHarness({
      refreshResult: { freshOption: null, priceChanged: true },
    });
    h.llm.parseOptionChoice.mockResolvedValueOnce({ kind: 'option', optionId: 'opt_1' });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(
      buildState(booking, { reConfirmCycleCount: 1 }),
      { text: 'Option 1', slackMessageTs: '1700000013.1' },
    );

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const blocksTxt = JSON.stringify(h.slack.sendEmployeeDm.mock.calls[0][1]);
    expect(blocksTxt).toContain('no longer available');
    expect(h.jobs.schedule).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ currentAgent: 'presentation.awaitReply' });
    expect(result).not.toHaveProperty('reConfirmCycleCount');
  });
});

describe('presentation.handleReply non-option intents', () => {
  it('self_book → transition Self-purchase, cancel present prefix, ack DM, no receipt jobs scheduled here', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.llm.parseOptionChoice.mockResolvedValueOnce({ kind: 'self_book' });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: "I'll book myself",
      slackMessageTs: '1700000020.1',
    });

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Self-purchase — awaiting receipt',
      'employee opted self-purchase',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('present:bk_1');
    expect(h.jobs.schedule).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('purchase.requestReceipt');
  });

  it('none → transition Escalated with quoted free text, coordinator DM, cancel jobs', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.llm.parseOptionChoice.mockResolvedValueOnce({
      kind: 'none',
      freeText: 'all routes have long layovers',
    });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'all routes have long layovers',
      slackMessageTs: '1700000021.1',
    });

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Escalated',
      'employee rejected all options: all routes have long layovers',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('present:bk_1');
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('decline → transition Declined by employee, cancel all jobs by booking id, coordinator DM', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.llm.parseOptionChoice.mockResolvedValueOnce({
      kind: 'decline',
      quotedReply: 'Sorry cannot make the trip',
    });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'Sorry cannot make the trip',
      slackMessageTs: '1700000022.1',
    });

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Declined by employee',
      'Sorry cannot make the trip',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('bk_1');
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('terminal');
  });
});

describe('presentation direct-intent (button clicks, no LLM)', () => {
  it('applyOption uses state.flightOptions[index] → refresh + transition Awaiting purchase, no LLM', async () => {
    const booking = buildBooking();
    const fresh = buildOption({ priceUsd: 500 });
    const h = buildHarness({ refreshResult: { freshOption: fresh, priceChanged: false } });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.applyOption(buildState(booking), 0);

    expect(h.llm.parseOptionChoice).not.toHaveBeenCalled();
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Awaiting purchase',
      'employee picked option opt_1',
    );
    expect(h.updateBookingFields).toHaveBeenCalledWith(h.deps.db, 'bk_1', {
      selectedOption: fresh,
    });
    expect(result).toEqual({
      selectedOption: fresh,
      currentAgent: 'purchase.notifyCoordinator',
    });
  });

  it('applyOption reconstructs flightOptions from the latest persisted search when state has none', async () => {
    const booking = buildBooking();
    const fresh = buildOption({ priceUsd: 500 });
    const h = buildHarness({ refreshResult: { freshOption: fresh, priceChanged: false } });
    const agent = buildPresentationAgent(h.deps);
    const stateWithoutOptions: BookingState = { ...buildState(booking), flightOptions: [] };

    const result = await agent.applyOption(stateWithoutOptions, 0);

    expect(h.getLatestSearch).toHaveBeenCalled();
    expect(h.getSummariesForSearch).toHaveBeenCalled();
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Awaiting purchase',
      'employee picked option opt_1',
    );
    expect(result.currentAgent).toBe('purchase.notifyCoordinator');
  });

  it('applyOption with an out-of-range index → no-op, no transition', async () => {
    const booking = buildBooking();
    const h = buildHarness({ summaryRows: [], searchRow: null });
    const agent = buildPresentationAgent(h.deps);
    const stateWithoutOptions: BookingState = { ...buildState(booking), flightOptions: [] };

    const result = await agent.applyOption(stateWithoutOptions, 5);

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('applySelfBook → transition Self-purchase, cancel present prefix, ack DM, no LLM', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.applySelfBook(buildState(booking));

    expect(h.llm.parseOptionChoice).not.toHaveBeenCalled();
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Self-purchase — awaiting receipt',
      'employee opted self-purchase',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('present:bk_1');
    expect(result.currentAgent).toBe('purchase.requestReceipt');
  });

  it('applyOption ignores a stale click after status left Awaiting employee', async () => {
    const booking = buildBooking({ status: 'Awaiting purchase' });
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.applyOption(buildState(booking), 0);

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('applySelfBook ignores a stale click after status left Awaiting employee', async () => {
    const booking = buildBooking({ status: 'Awaiting purchase' });
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.applySelfBook(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('presentation.handleReply parse failures + idempotency', () => {
  it('parse fails once → records error, returns retry delta, no transition', async () => {
    const booking = buildBooking();
    const h = buildHarness({ countSequence: [1] });
    h.llm.parseOptionChoice.mockRejectedValueOnce(new LlmParseError('schema mismatch'));
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'gibberish',
      slackMessageTs: '1700000030.1',
    });

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.recordParseAttempt).toHaveBeenCalledTimes(1);
    expect(h.recordParseAttempt.mock.calls[0][1]).toMatchObject({
      bookingId: 'bk_1',
      agent: 'presentation',
      error: 'schema mismatch',
    });
    expect(result).toEqual({ currentAgent: 'presentation.awaitReply' });
  });

  it('parse fails twice → transition Escalated unparseable', async () => {
    const booking = buildBooking();
    const h = buildHarness({ countSequence: [2] });
    h.llm.parseOptionChoice.mockRejectedValueOnce(new LlmParseError('still bad'));
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'still gibberish',
      slackMessageTs: '1700000031.1',
    });

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Escalated',
      'option choice could not be parsed',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('idempotent on same slackMessageTs → no LLM call, no transition, no side effects', async () => {
    const booking = buildBooking();
    const dupeRow: ParseAttemptRow = {
      id: 'pa_old',
      bookingId: 'bk_1',
      agent: 'presentation',
      attempt: 1,
      rawInputHash: 'whatever',
      error: null,
      createdAt: '2026-05-14T09:00:00.000Z',
    };
    const h = buildHarness({ findResult: dupeRow });
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'Option 1',
      slackMessageTs: '1700000032.1',
    });

    expect(h.llm.parseOptionChoice).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
    expect(h.recordParseAttempt).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('presentation.handleReply guards', () => {
  it('no flight options yet (race vs Compliance) → no-op, no LLM, no transition', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);
    const state: BookingState = { ...buildState(booking), flightOptions: [] };

    const result = await agent.handleReply(state, {
      text: 'Option 1',
      slackMessageTs: '1700000040.1',
    });

    expect(h.llm.parseOptionChoice).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('status drift (Searching) → no-op', async () => {
    const booking = buildBooking({ status: 'Searching' });
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.handleReply(buildState(booking), {
      text: 'Option 1',
      slackMessageTs: '1700000041.1',
    });

    expect(h.llm.parseOptionChoice).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('presentation.reminderTick', () => {
  it('no-op when status drifted', async () => {
    const booking = buildBooking({ status: 'Awaiting purchase' });
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.reminderTick(buildState(booking));

    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('sends reminder DM when status=Awaiting employee', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    await agent.reminderTick(buildState(booking));

    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(h.slack.sendEmployeeDm.mock.calls[0][0]).toBe('U_emp_1');
    expect(h.transition).not.toHaveBeenCalled();
  });
});

describe('presentation.escalateOnTimeout', () => {
  it('transitions Escalated when status still Awaiting employee, coordinator DM', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.escalateOnTimeout(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'Escalated',
      '48h timeout — no employee reply (presentation)',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('no-op when status drifted (Awaiting purchase)', async () => {
    const booking = buildBooking({ status: 'Awaiting purchase' });
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.escalateOnTimeout(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('presentation delta-on-reject', () => {
  it('transition throws on option pick → re-throws, no cancelByPrefix after, no purchase delta', async () => {
    const booking = buildBooking();
    const boom = new Error('invalid transition');
    const h = buildHarness({
      transitionImpl: async () => {
        throw boom;
      },
      refreshResult: { freshOption: buildOption(), priceChanged: false },
    });
    h.llm.parseOptionChoice.mockResolvedValueOnce({ kind: 'option', optionId: 'opt_1' });
    const agent = buildPresentationAgent(h.deps);

    await expect(
      agent.handleReply(buildState(booking), {
        text: 'Option 1',
        slackMessageTs: '1700000050.1',
      }),
    ).rejects.toBe(boom);
    expect(h.jobs.cancelByPrefix).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
  });
});

describe('feedback block builders', () => {
  it('option-picked ack names the carrier + price and carries no buttons', () => {
    const blocks = buildOptionPickedAckBlocks(buildBooking(), buildOption({ carrier: 'TAP', priceUsd: 500 }));
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('TAP');
    expect(txt).toContain('$500');
    expect(txt).toContain('travel coordinator');
    expect(blocks.some((bl) => (bl as { type?: string }).type === 'actions')).toBe(false);
  });

  it('cancelled notice includes the booking id and the reason', () => {
    const blocks = buildEmployeeCancelledBlocks(buildBooking(), 'coordinator declined price');
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('bk_1');
    expect(txt).toContain('coordinator declined price');
  });
});
