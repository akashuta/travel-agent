import { describe, expect, it, vi, onTestFinished } from 'vitest';
import pino from 'pino';
import {
  buildPurchaseAgent,
  type ParseReceiptInput,
  type PurchaseDeps,
} from '../../src/agents/purchase/index.js';
import { LlmParseError } from '../../src/integrations/llm/intents.js';
import type { Booking } from '../../src/db/schema.js';
import type {
  BookingState,
  BookingStatus,
  FlightOption,
  ReceiptData,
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
  createGmailFake,
  createJobsFake,
  createLlmFake,
  createSlackFake,
} from '../_fakes/index.js';
import {
  buildEmployeeNotPurchasedBlocks,
  buildCoordinatorPurchaseOutcomeBlocks,
} from '../../src/agents/purchase/blocks.js';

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
  status: 'Awaiting purchase',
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
  selectedOption: buildOption(),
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
  selectedOption: buildOption(),
  visaStatus: null,
  escalationReason: null,
  receiptData: null,
  recommendation: null,
  presentationSentAt: null,
  reConfirmCycleCount: 0,
  messages: [],
  currentAgent: 'purchase.notifyCoordinator',
  retryCount: 0,
  lastUpdated: '1970-01-01T00:00:00.000Z',
  ...overrides,
});

type Harness = Readonly<{
  deps: PurchaseDeps;
  slack: ReturnType<typeof createSlackFake>;
  gmail: ReturnType<typeof createGmailFake>;
  jobs: ReturnType<typeof createJobsFake>;
  llm: ReturnType<typeof createLlmFake>;
  transition: ReturnType<typeof vi.fn>;
  refresh: ReturnType<typeof vi.fn>;
  recordParseAttempt: ReturnType<typeof vi.fn>;
  countParseAttempts: ReturnType<typeof vi.fn>;
  findParseAttemptByHash: ReturnType<typeof vi.fn>;
  getLatestSearch: ReturnType<typeof vi.fn>;
  getSummariesForSearch: ReturnType<typeof vi.fn>;
  appendAudit: ReturnType<typeof vi.fn>;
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
  const gmail = createGmailFake();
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
  const idsQueue: string[] = [...(opts.newIds ?? ['pa_id_1', 'pa_id_2', 'pa_id_3'])];
  const newId = (): string => idsQueue.shift() ?? 'pa_id_fallback';
  const appendAudit = vi.fn();
  const deps: PurchaseDeps = {
    db: {} as PurchaseDeps['db'],
    queries: {
      getBookingById: () => null,
      recordParseAttempt,
      countParseAttempts,
      findParseAttemptByHash,
      getLatestSearch,
      getSummariesForSearch,
    },
    slack,
    gmail,
    jobs,
    llm: { extractReceipt: llm.extractReceipt },
    search: { refresh },
    stateMachine: { transition },
    appendAudit,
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
    gmail,
    jobs,
    llm,
    transition,
    refresh,
    recordParseAttempt,
    countParseAttempts,
    findParseAttemptByHash,
    getLatestSearch,
    getSummariesForSearch,
    appendAudit,
  };
};

describe('purchase.notifyCoordinator', () => {
  it('price stable → coordinator DM, no transition, delta has freshOption + terminal', async () => {
    const fresh = buildOption({ priceUsd: 500 });
    const h = buildHarness({
      refreshResult: { freshOption: fresh, priceChanged: false },
    });
    const agent = buildPurchaseAgent(h.deps);
    const state = buildState(buildBooking());

    const result = await agent.notifyCoordinator(state);

    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    const blocksTxt = JSON.stringify(h.slack.sendCoordinatorDm.mock.calls[0][0]);
    expect(blocksTxt).toContain('off-system');
    expect(blocksTxt).not.toMatch(/passport number/i);
    expect(blocksTxt).not.toMatch(/card number/i);
    expect(result).toEqual({
      selectedOption: fresh,
      currentAgent: 'terminal',
    });
  });

  it('priceChanged → transition Awaiting purchase → Awaiting employee, employee DM with delta', async () => {
    const fresh = buildOption({ priceUsd: 700 });
    const h = buildHarness({
      refreshResult: {
        freshOption: fresh,
        priceChanged: true,
        oldPriceUsd: 500,
        newPriceUsd: 700,
      },
    });
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.notifyCoordinator(buildState(buildBooking()));

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting purchase',
      'Awaiting employee',
      'price changed at purchase time',
    );
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const blocksTxt = JSON.stringify(h.slack.sendEmployeeDm.mock.calls[0][1]);
    expect(blocksTxt).toContain('$500');
    expect(blocksTxt).toContain('$700');
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({
      selectedOption: fresh,
      currentAgent: 'presentation.send',
    });
  });

  it('freshOption=null → transition Escalated "option no longer available", coordinator DM', async () => {
    const h = buildHarness({
      refreshResult: { freshOption: null, priceChanged: true },
    });
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.notifyCoordinator(buildState(buildBooking()));

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting purchase',
      'Escalated',
      'option no longer available',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('no selectedOption and none in DB → routes to terminal (breaks the loop), no DM', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const state = buildState(buildBooking(), { selectedOption: null });

    const result = await agent.notifyCoordinator(state);

    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({ currentAgent: 'terminal' });
  });

  it('null state.selectedOption but DB booking has it → recovers from DB, refresh + coordinator DM', async () => {
    const fresh = buildOption({ priceUsd: 500 });
    const h = buildHarness({ refreshResult: { freshOption: fresh, priceChanged: false } });
    const persisted = buildBooking();
    const deps = {
      ...h.deps,
      queries: { ...h.deps.queries, getBookingById: () => persisted },
    };
    const agent = buildPurchaseAgent(deps);
    const state = buildState(buildBooking(), { selectedOption: null });

    const result = await agent.notifyCoordinator(state);

    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('terminal');
  });
});

describe('purchase.detectPurchased', () => {
  it('happy path: transition → Purchased, gmail sent, employee Slack confirmation', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.detectPurchased(buildState(buildBooking()));

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting purchase',
      'Purchased',
      'coordinator marked purchased',
    );
    expect(h.gmail.sendConfirmation).toHaveBeenCalledTimes(1);
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ currentAgent: 'terminal' });
  });

  it('idempotent when status already Purchased: no transition, no email', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const booking = buildBooking({ status: 'Purchased' });

    const result = await agent.detectPurchased(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.gmail.sendConfirmation).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('gmail failure: coordinator notified, Purchased not undone, no rethrow', async () => {
    const h = buildHarness();
    h.gmail.sendConfirmation.mockRejectedValueOnce(new Error('gmail rate-limited'));
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.detectPurchased(buildState(buildBooking()));

    expect(h.transition).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting purchase',
      'Purchased',
      'coordinator marked purchased',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    const blocksTxt = JSON.stringify(h.slack.sendCoordinatorDm.mock.calls[0][0]);
    expect(blocksTxt).toContain('Gmail confirmation failed');
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ currentAgent: 'terminal' });
  });
});

describe('purchase.detectCannotPurchase', () => {
  it('transitions Awaiting purchase → Escalated, writes coordinator audit, DMs the employee, terminal', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.detectCannotPurchase(
      buildState(buildBooking()),
      'coordinator could not complete purchase',
    );

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting purchase',
      'Escalated',
      'coordinator could not complete purchase',
    );
    expect(h.appendAudit).toHaveBeenCalledTimes(1);
    expect(h.appendAudit.mock.calls[0][0]).toMatchObject({
      bookingId: 'bk_1',
      step: 'coordinator',
      action: 'cannot-purchase',
      actor: 'coordinator',
    });
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const blocksTxt = JSON.stringify(h.slack.sendEmployeeDm.mock.calls[0][1]);
    expect(blocksTxt).toContain('coordinator could not complete purchase');
    expect(result).toEqual({ currentAgent: 'terminal' });
  });

  it('no-op when status is not Awaiting purchase', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.detectCannotPurchase(
      buildState(buildBooking({ status: 'Purchased' })),
      'late',
    );

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.appendAudit).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('purchase.requestReceipt', () => {
  it('sends DM + schedules reminder + escalation jobs with receipt: prefix, no transition', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const booking = buildBooking({
      status: 'Self-purchase — awaiting receipt',
      selfPurchase: true,
    });

    const result = await agent.requestReceipt(buildState(booking));

    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(h.transition).not.toHaveBeenCalled();
    expect(h.jobs.schedule).toHaveBeenCalledTimes(2);
    expect(h.jobs.schedule).toHaveBeenNthCalledWith(
      1,
      'receipt-reminder',
      'receipt:bk_1',
      48 * 60 * 60 * 1000,
      expect.objectContaining({ bookingId: 'bk_1', cause: 'receipt-reminder' }),
    );
    expect(h.jobs.schedule).toHaveBeenNthCalledWith(
      2,
      'receipt-escalation',
      'receipt:bk_1',
      96 * 60 * 60 * 1000,
      expect.objectContaining({ bookingId: 'bk_1', cause: 'receipt-escalation' }),
    );
    expect(result).toEqual({ currentAgent: 'purchase.awaitReceipt' });
  });
});

describe('purchase.parseReceipt', () => {
  const validReceipt: ReceiptData = {
    amountUsd: 432.1,
    currency: 'USD',
    vendor: 'Iberia',
    capturedAt: '2026-05-14T08:00:00.000Z',
  };

  const buildSelfState = (overrides: Partial<BookingState> = {}): BookingState =>
    buildState(buildBooking({
      status: 'Self-purchase — awaiting receipt',
      selfPurchase: true,
    }), overrides);

  it('text happy: LLM ok → record + transition + cancel jobs + coordinator DM', async () => {
    const h = buildHarness();
    h.llm.extractReceipt.mockResolvedValueOnce(validReceipt);
    const agent = buildPurchaseAgent(h.deps);
    const input: ParseReceiptInput = {
      kind: 'text',
      text: 'Iberia $432.10',
      slackMessageTs: '1700000200.1',
    };

    const result = await agent.parseReceipt(buildSelfState(), input);

    expect(h.llm.extractReceipt).toHaveBeenCalledWith({
      kind: 'text',
      text: 'Iberia $432.10',
    });
    expect(h.recordParseAttempt).toHaveBeenCalledTimes(1);
    expect(h.recordParseAttempt.mock.calls[0][1]).toMatchObject({
      bookingId: 'bk_1',
      agent: 'purchase',
      error: null,
    });
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Self-purchase — awaiting receipt',
      'Self-purchased — awaiting reimbursement',
      'receipt parsed',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('receipt:bk_1');
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      receiptData: validReceipt,
      currentAgent: 'purchase.awaitReimbursement',
    });
  });

  it('image happy: same flow with kind=image', async () => {
    const h = buildHarness();
    h.llm.extractReceipt.mockResolvedValueOnce(validReceipt);
    const agent = buildPurchaseAgent(h.deps);
    const input: ParseReceiptInput = {
      kind: 'image',
      data: 'aGVsbG8=',
      mimeType: 'image/png',
      bytes: 12345,
      slackMessageTs: '1700000201.1',
    };

    const result = await agent.parseReceipt(buildSelfState(), input);

    expect(h.llm.extractReceipt).toHaveBeenCalledWith({
      kind: 'image',
      data: 'aGVsbG8=',
      mimeType: 'image/png',
      bytes: 12345,
    });
    expect(h.transition).toHaveBeenCalledTimes(1);
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('receipt:bk_1');
    expect(result.currentAgent).toBe('purchase.awaitReimbursement');
  });

  it('parse fails once → record attempt, retry delta, no transition, no job cancel', async () => {
    const h = buildHarness({ countSequence: [1] });
    h.llm.extractReceipt.mockRejectedValueOnce(new LlmParseError('blurry'));
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.parseReceipt(buildSelfState(), {
      kind: 'text',
      text: 'gibberish',
      slackMessageTs: '1700000202.1',
    });

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.recordParseAttempt).toHaveBeenCalledTimes(1);
    expect(h.recordParseAttempt.mock.calls[0][1]).toMatchObject({
      bookingId: 'bk_1',
      agent: 'purchase',
      error: 'blurry',
    });
    expect(h.jobs.cancelByPrefix).not.toHaveBeenCalled();
    expect(result).toEqual({ currentAgent: 'purchase.awaitReceipt' });
  });

  it('parse fails twice → transition Escalated "receipt could not be parsed", cancel jobs, coordinator DM', async () => {
    const h = buildHarness({ countSequence: [2] });
    h.llm.extractReceipt.mockRejectedValueOnce(new LlmParseError('still blurry'));
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.parseReceipt(buildSelfState(), {
      kind: 'text',
      text: 'still gibberish',
      slackMessageTs: '1700000203.1',
    });

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Self-purchase — awaiting receipt',
      'Escalated',
      'receipt could not be parsed',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('receipt:bk_1');
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('passport-leak parse error treated as parse failure (recorded + retry)', async () => {
    const h = buildHarness({ countSequence: [1] });
    h.llm.extractReceipt.mockRejectedValueOnce(
      new LlmParseError('schema rejected unexpected field: passportNumber'),
    );
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.parseReceipt(buildSelfState(), {
      kind: 'text',
      text: 'receipt with passport leak',
      slackMessageTs: '1700000204.1',
    });

    expect(h.recordParseAttempt).toHaveBeenCalledTimes(1);
    expect(h.recordParseAttempt.mock.calls[0][1].error).toMatch(/passportNumber/);
    expect(h.transition).not.toHaveBeenCalled();
    expect(result).toEqual({ currentAgent: 'purchase.awaitReceipt' });
  });

  it('idempotent on same slackMessageTs → no LLM call, no transition, no parse-attempt record', async () => {
    const dupe: ParseAttemptRow = {
      id: 'pa_old',
      bookingId: 'bk_1',
      agent: 'purchase',
      attempt: 1,
      rawInputHash: 'whatever',
      error: null,
      createdAt: '2026-05-14T09:00:00.000Z',
    };
    const h = buildHarness({ findResult: dupe });
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.parseReceipt(buildSelfState(), {
      kind: 'text',
      text: 'first',
      slackMessageTs: '1700000205.1',
    });

    expect(h.llm.extractReceipt).not.toHaveBeenCalled();
    expect(h.recordParseAttempt).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('status drift (Searching) → no-op', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const state = buildState(buildBooking({ status: 'Searching' }));

    const result = await agent.parseReceipt(state, {
      kind: 'text',
      text: 'whatever',
      slackMessageTs: '1700000206.1',
    });

    expect(h.llm.extractReceipt).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('purchase.markReimbursed', () => {
  it('happy: transition reimbursement → Purchased, gmail, employee Slack confirmation', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const booking = buildBooking({
      status: 'Self-purchased — awaiting reimbursement',
      selfPurchase: true,
    });
    const receipt: ReceiptData = {
      amountUsd: 432.1,
      currency: 'USD',
      vendor: 'Iberia',
      capturedAt: '2026-05-14T08:00:00.000Z',
    };

    const result = await agent.markReimbursed(buildState(booking, { receiptData: receipt }));

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Self-purchased — awaiting reimbursement',
      'Purchased',
      'reimbursement processed',
    );
    expect(h.gmail.sendConfirmation).toHaveBeenCalledTimes(1);
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ currentAgent: 'terminal' });
  });

  it('idempotent when status already Purchased', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const booking = buildBooking({ status: 'Purchased' });

    const result = await agent.markReimbursed(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.gmail.sendConfirmation).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('purchase.receiptReminderTick', () => {
  it('no-op when status drifted', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const booking = buildBooking({ status: 'Awaiting purchase' });

    const result = await agent.receiptReminderTick(buildState(booking));

    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  it('sends reminder DM when status=Self-purchase — awaiting receipt', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const booking = buildBooking({
      status: 'Self-purchase — awaiting receipt',
      selfPurchase: true,
    });

    await agent.receiptReminderTick(buildState(booking));

    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(h.slack.sendEmployeeDm.mock.calls[0][0]).toBe('U_emp_1');
    expect(h.transition).not.toHaveBeenCalled();
  });
});

describe('purchase.escalateOnReceiptTimeout', () => {
  it('transitions Escalated when status correct, coordinator DM', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const booking = buildBooking({
      status: 'Self-purchase — awaiting receipt',
      selfPurchase: true,
    });

    const result = await agent.escalateOnReceiptTimeout(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Self-purchase — awaiting receipt',
      'Escalated',
      'receipt timeout — 96h',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('no-op when status drifted (Purchased)', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);
    const booking = buildBooking({ status: 'Purchased' });

    const result = await agent.escalateOnReceiptTimeout(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('purchase delta-on-reject', () => {
  it('parseReceipt: transition throws on success path → re-throws, no cancel/DM after', async () => {
    const validReceipt: ReceiptData = {
      amountUsd: 100,
      currency: 'USD',
      vendor: 'Iberia',
      capturedAt: '2026-05-14T08:00:00.000Z',
    };
    const boom = new Error('invalid transition');
    const h = buildHarness({
      transitionImpl: async () => {
        throw boom;
      },
    });
    h.llm.extractReceipt.mockResolvedValueOnce(validReceipt);
    const agent = buildPurchaseAgent(h.deps);
    const booking = buildBooking({
      status: 'Self-purchase — awaiting receipt',
      selfPurchase: true,
    });

    await expect(
      agent.parseReceipt(buildState(booking), {
        kind: 'text',
        text: 'Iberia $100',
        slackMessageTs: '1700000300.1',
      }),
    ).rejects.toBe(boom);

    expect(h.jobs.cancelByPrefix).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
  });
});

describe('purchase feedback block builders', () => {
  it('not-purchased DM includes destination + reason, no buttons', () => {
    const blocks = buildEmployeeNotPurchasedBlocks(buildBooking(), 'coordinator could not complete purchase');
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('Lisbon');
    expect(txt).toContain('coordinator could not complete purchase');
    expect(blocks.some((bl) => (bl as { type?: string }).type === 'actions')).toBe(false);
  });

  it('outcome card for purchased has no actionable buttons', () => {
    const blocks = buildCoordinatorPurchaseOutcomeBlocks(buildBooking(), { kind: 'purchased' });
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('Marked purchased');
    expect(blocks.some((bl) => (bl as { type?: string }).type === 'actions')).toBe(false);
  });

  it('outcome card for cannot-purchase shows the reason', () => {
    const blocks = buildCoordinatorPurchaseOutcomeBlocks(buildBooking(), {
      kind: 'cannot-purchase',
      reason: 'card declined',
    });
    expect(JSON.stringify(blocks)).toContain('card declined');
  });
});
