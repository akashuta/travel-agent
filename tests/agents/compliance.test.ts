import { describe, expect, it, vi, onTestFinished } from 'vitest';
import pino from 'pino';
import {
  buildComplianceAgent,
  type ComplianceDeps,
} from '../../src/agents/compliance/index.js';
import type { Booking } from '../../src/db/schema.js';
import type { BookingState, BookingStatus } from '../../src/graph/state.js';
import type { VisaCheckOutcome } from '../../src/integrations/sherpa.js';
import type {
  FlightSearchRow,
  FlightSummaryRow,
} from '../../src/db/flight-search.js';
import {
  createJobsFake,
  createSherpaFake,
  createSlackFake,
} from '../_fakes/index.js';
import {
  VISA_DISCLAIMER_EN,
  VISA_DISCLAIMER_RU,
} from '../../src/config/visa-disclaimer.js';

const silentLogger = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const buildBooking = (overrides: Partial<Booking> = {}): Booking => ({
  bookingId: 'b123',
  employeeId: 'U_emp',
  status: 'Searching',
  departureCity: 'Kyiv',
  returnCity: null,
  departureAirports: ['KBP'],
  returnAirports: [],
  destination: 'Lisbon',
  dates: { from: '2026-06-01', return: '2026-06-10' },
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
  currentAgent: 'compliance.check',
  retryCount: 0,
  lastUpdated: '1970-01-01T00:00:00.000Z',
});

const buildSearchRow = (id: string, bookingId: string): FlightSearchRow => ({
  id,
  bookingId,
  paramsJson: '[]',
  source: 'initial',
  createdAt: '2026-05-14T10:00:00.000Z',
});

const buildSummaryRow = (
  id: string,
  searchId: string,
  rank: number,
  priceUsd: number,
): FlightSummaryRow => ({
  id,
  searchId,
  rank,
  airline: 'TAP',
  flightNumber: 'TP123',
  departIata: 'KBP',
  arriveIata: 'LIS',
  departAt: '2026-06-01T10:00:00.000Z',
  arriveAt: '2026-06-01T14:00:00.000Z',
  segments: 1,
  baggageOutbound: 'carry-on',
  baggageReturn: 'none',
  priceUsd,
  routeJson: '["KBP","LIS"]',
  rawSummaryJson: '{}',
});

const buildOutcome = (overrides: Partial<VisaCheckOutcome> = {}): VisaCheckOutcome =>
  Object.freeze({
    requirement: 'visa_free',
    notes: null,
    source: 'wikipedia',
    sourceUrl: null,
    confidence: 'auto',
    maxStayDays: null,
    passportValidityMonths: null,
    returnTicketRequired: false,
    onwardTravelRequired: false,
    ...overrides,
  });

type Harness = Readonly<{
  deps: ComplianceDeps;
  slack: ReturnType<typeof createSlackFake>;
  jobs: ReturnType<typeof createJobsFake>;
  sherpa: ReturnType<typeof createSherpaFake>;
  transition: ReturnType<typeof vi.fn>;
  getLatestSearch: ReturnType<typeof vi.fn>;
  getSummariesForSearch: ReturnType<typeof vi.fn>;
  updateBookingFields: ReturnType<typeof vi.fn>;
}>;

type HarnessOpts = {
  transitionImpl?: (
    bookingId: string,
    from: BookingStatus,
    to: BookingStatus,
    reason?: string,
  ) => Promise<void>;
  search?: FlightSearchRow | null;
  summaries?: readonly FlightSummaryRow[];
};

const buildHarness = (opts: HarnessOpts = {}): Harness => {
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
  const sherpa = createSherpaFake();
  const searchRow: FlightSearchRow | null =
    opts.search === undefined ? buildSearchRow('s1', 'b123') : opts.search;
  const summaries: readonly FlightSummaryRow[] =
    opts.summaries ?? [buildSummaryRow('sum1', 's1', 1, 800)];
  const getLatestSearch = vi.fn(() => searchRow);
  const getSummariesForSearch = vi.fn(() => summaries);
  const updateBookingFields = vi.fn();
  const deps: ComplianceDeps = {
    db: {} as ComplianceDeps['db'],
    queries: {
      getBookingById: () => null,
      getLatestSearch,
      getSummariesForSearch,
      updateBookingFields,
    },
    sherpa,
    slack,
    jobs,
    stateMachine: { transition },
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
    sherpa,
    transition,
    getLatestSearch,
    getSummariesForSearch,
    updateBookingFields,
  };
};

describe('compliance.check — PP re-check', () => {
  it('ppApproved=no → transitions PP approval pending and skips price/visa', async () => {
    const booking = buildBooking({ ppApproved: 'no' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.check(buildState(booking));

    expect(h.transition).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'PP approval pending',
      're-check failed',
    );
    expect(h.sherpa.checkVisa).not.toHaveBeenCalled();
    expect(h.jobs.schedule).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(h.getLatestSearch).not.toHaveBeenCalled();
    expect(result).toEqual({ currentAgent: 'orchestrator' });
  });
});

describe('compliance.check — price flag', () => {
  it('cheapest > threshold → transitions Price flag, DM, schedules 48h coordinator-timeout', async () => {
    const booking = buildBooking();
    const h = buildHarness({
      summaries: [buildSummaryRow('sum1', 's1', 1, 2000)],
    });
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.check(buildState(booking));

    expect(h.transition).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Price flag — awaiting coordinator',
      'price $2000',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(h.jobs.schedule).toHaveBeenCalledTimes(1);
    expect(h.jobs.schedule).toHaveBeenCalledWith(
      'coordinator-timeout',
      'price:b123',
      48 * 60 * 60 * 1000,
      expect.objectContaining({ bookingId: 'b123', cause: 'price-timeout' }),
    );
    expect(h.sherpa.checkVisa).not.toHaveBeenCalled();
    expect(result).toEqual({ currentAgent: 'escalation.nudgeCoordinator' });
  });

  it('cheapest == threshold ($1500) → does NOT flag price, proceeds to visa check', async () => {
    const booking = buildBooking();
    const h = buildHarness({
      summaries: [buildSummaryRow('sum1', 's1', 1, 1500)],
    });
    h.sherpa.checkVisa.mockResolvedValueOnce(buildOutcome({ requirement: 'visa_free' }));
    const agent = buildComplianceAgent(h.deps);

    await agent.check(buildState(booking));

    expect(h.sherpa.checkVisa).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Awaiting employee',
      'compliance ok',
    );
    expect(h.jobs.schedule).not.toHaveBeenCalled();
  });
});

describe('compliance.check — visa branches', () => {
  it('visa_free → visaStatus delta required=false, transitions Awaiting employee, no coordinator DM', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.sherpa.checkVisa.mockResolvedValueOnce(
      buildOutcome({ requirement: 'visa_free', confidence: 'human-verified', source: 'manual:U1' }),
    );
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.check(buildState(booking));

    expect(h.sherpa.checkVisa).toHaveBeenCalledWith('UA', 'PT', []);
    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Awaiting employee',
      'compliance ok',
    );
    expect(h.updateBookingFields).toHaveBeenCalledWith(h.deps.db, 'b123', {
      visaStatus: { status: 'no_visa', source: 'sqlite', notes: null, required: false, maxStayDays: null, passportValidityMonths: null, returnTicketRequired: false, onwardTravelRequired: false },
    });
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const [, blocks] = h.slack.sendEmployeeDm.mock.calls[0];
    const text = JSON.stringify(blocks);
    expect(text).not.toContain(VISA_DISCLAIMER_EN);
    expect(text).not.toContain(VISA_DISCLAIMER_RU);
    expect(result).toEqual({
      visaStatus: { status: 'no_visa', source: 'sqlite', notes: null, required: false, maxStayDays: null, passportValidityMonths: null, returnTicketRequired: false, onwardTravelRequired: false },
      currentAgent: 'presentation.send',
    });
  });

  it('e_visa → visaStatus required=true, transitions Awaiting employee', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.sherpa.checkVisa.mockResolvedValueOnce(
      buildOutcome({
        requirement: 'e_visa',
        notes: 'e-visa available online — Apply: https://evisa.example.com',
      }),
    );
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.check(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Awaiting employee',
      'compliance ok',
    );
    expect(result.visaStatus).toEqual({
      status: 'e_visa',
      source: 'sqlite',
      notes: 'e-visa available online — Apply: https://evisa.example.com',
      required: true,
      maxStayDays: null,
      passportValidityMonths: null,
      returnTicketRequired: false,
      onwardTravelRequired: false,
    });
    expect(result.currentAgent).toBe('presentation.send');
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const [, blocks] = h.slack.sendEmployeeDm.mock.calls[0];
    const text = JSON.stringify(blocks);
    expect(text).toContain(VISA_DISCLAIMER_EN);
    expect(text).toContain(VISA_DISCLAIMER_RU);
  });

  it('visa_on_arrival → visaStatus required=true, transitions Awaiting employee', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.sherpa.checkVisa.mockResolvedValueOnce(
      buildOutcome({ requirement: 'visa_on_arrival', notes: 'VoA $50' }),
    );
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.check(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Awaiting employee',
      'compliance ok',
    );
    expect(result.visaStatus).toEqual({
      status: 'visa_on_arrival',
      source: 'sqlite',
      notes: 'VoA $50',
      required: true,
      maxStayDays: null,
      passportValidityMonths: null,
      returnTicketRequired: false,
      onwardTravelRequired: false,
    });
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const [, blocks] = h.slack.sendEmployeeDm.mock.calls[0];
    const text = JSON.stringify(blocks);
    expect(text).toContain(VISA_DISCLAIMER_EN);
    expect(text).toContain(VISA_DISCLAIMER_RU);
  });

  it('visa_required → transitions Visa escalation, DM (tier T3 + sourceUrl), schedules 48h visa-timeout, writes visaStatus', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.sherpa.checkVisa.mockResolvedValueOnce(
      buildOutcome({
        requirement: 'visa_required',
        notes: 'embassy visit required',
        sourceUrl: 'https://example.com/visa-rules',
      }),
    );
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.check(buildState(booking));

    expect(h.transition).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Visa escalation',
      'full visa required',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    const [coordBlocks] = h.slack.sendCoordinatorDm.mock.calls[0];
    const coordText = JSON.stringify(coordBlocks);
    expect(coordText).toContain('Tier: *T3*');
    expect(coordText).toContain('https://example.com/visa-rules');
    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(h.jobs.schedule).toHaveBeenCalledWith(
      'coordinator-timeout',
      'visa:b123',
      48 * 60 * 60 * 1000,
      expect.objectContaining({ bookingId: 'b123', cause: 'visa-timeout' }),
    );
    expect(result.visaStatus).toEqual({
      status: 'full_visa',
      source: 'sqlite',
      notes: 'embassy visit required',
      required: true,
      maxStayDays: null,
      passportValidityMonths: null,
      returnTicketRequired: false,
      onwardTravelRequired: false,
    });
    expect(result.currentAgent).toBe('escalation.nudgeCoordinator');
  });

  it('no_entry → transitions Visa escalation, coordinator DM carries T3', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.sherpa.checkVisa.mockResolvedValueOnce(buildOutcome({ requirement: 'no_entry' }));
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.check(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Visa escalation',
      'full visa required',
    );
    expect(result.visaStatus?.status).toBe('full_visa');
    const [coordBlocks] = h.slack.sendCoordinatorDm.mock.calls[0];
    expect(JSON.stringify(coordBlocks)).toContain('Tier: *T3*');
    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
  });

  it('confidence=unknown → transitions Escalated, writes visaStatus', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.sherpa.checkVisa.mockResolvedValueOnce(
      buildOutcome({
        requirement: 'visa_required',
        notes: 'no visa rule on record',
        source: 'unknown',
        confidence: 'unknown',
      }),
    );
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.check(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Escalated',
      'visa requirement could not be verified — verify manually',
    );
    expect(result.visaStatus?.status).toBe('unknown');
    expect(result.visaStatus?.source).toBe('unknown');
    expect(result.currentAgent).toBe('escalation.toCoordinator');
    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.slack.sendCoordinatorDm.mock.calls[0][0])).toContain('b123');
  });
});

describe('compliance.check — no flight summaries', () => {
  it('no search row → escalates with explicit reason', async () => {
    const booking = buildBooking();
    const h = buildHarness({ search: null });
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.check(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Escalated',
      'no search results for compliance',
    );
    expect(h.sherpa.checkVisa).not.toHaveBeenCalled();
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('empty summaries → escalates with same reason', async () => {
    const booking = buildBooking();
    const h = buildHarness({ summaries: [] });
    const agent = buildComplianceAgent(h.deps);

    await agent.check(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Searching',
      'Escalated',
      'no search results for compliance',
    );
  });
});

describe('compliance.handleCoordinatorPriceResponse', () => {
  it('approve → cancels price job and re-runs visa step (full_visa branch transitions to Visa escalation)', async () => {
    const booking = buildBooking({ status: 'Price flag — awaiting coordinator' });
    const h = buildHarness();
    h.sherpa.checkVisa.mockResolvedValueOnce(buildOutcome({ requirement: 'visa_required' }));
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.handleCoordinatorPriceResponse(buildState(booking), 'approve');

    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('price:b123');
    expect(h.transition).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Price flag — awaiting coordinator',
      'Visa escalation',
      'full visa required',
    );
    expect(h.jobs.schedule).toHaveBeenCalledWith(
      'coordinator-timeout',
      'visa:b123',
      48 * 60 * 60 * 1000,
      expect.objectContaining({ cause: 'visa-timeout' }),
    );
    expect(result.currentAgent).toBe('escalation.nudgeCoordinator');
  });

  it('decline → transitions Cancelled and cancels price job', async () => {
    const booking = buildBooking({ status: 'Price flag — awaiting coordinator' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.handleCoordinatorPriceResponse(buildState(booking), 'decline');

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Price flag — awaiting coordinator',
      'Cancelled',
      'coordinator declined price',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('price:b123');
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('terminal');
  });

  it('decline also DMs the employee a cancellation notice', async () => {
    const booking = buildBooking({ status: 'Price flag — awaiting coordinator' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    await agent.handleCoordinatorPriceResponse(buildState(booking), 'decline');

    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const [, blocks] = h.slack.sendEmployeeDm.mock.calls[0];
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('cancelled');
    expect(txt).toContain('coordinator declined price');
  });

  it('no-op when status drifted (Awaiting employee)', async () => {
    const booking = buildBooking({ status: 'Awaiting employee' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.handleCoordinatorPriceResponse(buildState(booking), 'approve');

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.jobs.cancelByPrefix).not.toHaveBeenCalled();
    expect(h.sherpa.checkVisa).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('compliance.handleCoordinatorEscalationResponse', () => {
  it('proceed → transitions Escalated to Searching and clears the reason', async () => {
    const booking = buildBooking({ status: 'Escalated', escalationReason: 'duffel error: x' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.handleCoordinatorEscalationResponse(buildState(booking), 'approve');

    expect(h.transition).toHaveBeenCalledWith('b123', 'Escalated', 'Searching', expect.any(String));
    expect(h.updateBookingFields).toHaveBeenCalledWith(expect.anything(), 'b123', { escalationReason: null });
    expect(result.currentAgent).toBeUndefined();
  });

  it('cancel → transitions Cancelled and DMs the coordinator', async () => {
    const booking = buildBooking({ status: 'Escalated' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.handleCoordinatorEscalationResponse(buildState(booking), 'decline');

    expect(h.transition).toHaveBeenCalledWith('b123', 'Escalated', 'Cancelled', expect.any(String));
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('terminal');
  });

  it('no-op when status is not Escalated (drift)', async () => {
    const booking = buildBooking({ status: 'Searching' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.handleCoordinatorEscalationResponse(buildState(booking), 'approve');

    expect(h.transition).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('compliance.applyEscalationOverride', () => {
  it('updates provided fields, merges dates, clears reason, transitions to Searching', async () => {
    const booking = buildBooking({ status: 'Escalated', dates: { from: '2026-06-01', return: '2026-06-10' } });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.applyEscalationOverride(buildState(booking), {
      departureCity: 'Berlin',
      dateFrom: '2026-08-01',
      baggageOutbound: 'checked',
    });

    expect(h.updateBookingFields).toHaveBeenCalledTimes(1);
    const patch = h.updateBookingFields.mock.calls[0][2] as Record<string, unknown>;
    expect(patch).toMatchObject({ departureCity: 'Berlin', baggageOutbound: 'checked', escalationReason: null });
    expect(patch.dates).toMatchObject({ from: '2026-08-01', return: '2026-06-10' });
    expect(h.transition).toHaveBeenCalledWith('b123', 'Escalated', 'Searching', expect.any(String));
    expect(result.currentAgent).toBeUndefined();
  });

  it('omits the dates patch when no date is provided', async () => {
    const booking = buildBooking({ status: 'Escalated' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    await agent.applyEscalationOverride(buildState(booking), { destination: 'Rome' });

    const patch = h.updateBookingFields.mock.calls[0][2] as Record<string, unknown>;
    expect(patch.dates).toBeUndefined();
    expect(patch).toMatchObject({ destination: 'Rome', escalationReason: null });
  });

  it('no-op when not Escalated (drift)', async () => {
    const booking = buildBooking({ status: 'Searching' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.applyEscalationOverride(buildState(booking), { departureCity: 'X' });

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.updateBookingFields).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('compliance.handleCoordinatorVisaResponse', () => {
  it('approve → cancels visa job, transitions Awaiting employee', async () => {
    const booking = buildBooking({ status: 'Visa escalation' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.handleCoordinatorVisaResponse(buildState(booking), 'approve');

    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('visa:b123');
    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Visa escalation',
      'Awaiting employee',
      'coordinator overrode visa',
    );
    expect(result.currentAgent).toBe('presentation.send');
  });

  it('decline → transitions Cancelled and cancels visa job', async () => {
    const booking = buildBooking({ status: 'Visa escalation' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.handleCoordinatorVisaResponse(buildState(booking), 'decline');

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Visa escalation',
      'Cancelled',
      'coordinator declined visa',
    );
    expect(h.jobs.cancelByPrefix).toHaveBeenCalledWith('visa:b123');
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('terminal');
  });

  it('no-op when status drifted (Searching)', async () => {
    const booking = buildBooking({ status: 'Searching' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.handleCoordinatorVisaResponse(buildState(booking), 'decline');

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.jobs.cancelByPrefix).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('compliance.priceTimeoutTick', () => {
  it('status=Price flag → transitions Escalated with 48h reason, coordinator DM', async () => {
    const booking = buildBooking({ status: 'Price flag — awaiting coordinator' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.priceTimeoutTick(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Price flag — awaiting coordinator',
      'Escalated',
      '48h coordinator timeout — price',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('no-op when status drifted (Awaiting employee)', async () => {
    const booking = buildBooking({ status: 'Awaiting employee' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.priceTimeoutTick(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('compliance.visaTimeoutTick', () => {
  it('status=Visa escalation → transitions Escalated with 48h reason, coordinator DM', async () => {
    const booking = buildBooking({ status: 'Visa escalation' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.visaTimeoutTick(buildState(booking));

    expect(h.transition).toHaveBeenCalledWith(
      'b123',
      'Visa escalation',
      'Escalated',
      '48h coordinator timeout — visa',
    );
    expect(h.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('no-op when status drifted (Searching)', async () => {
    const booking = buildBooking({ status: 'Searching' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    const result = await agent.visaTimeoutTick(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});

describe('compliance — delta-on-reject', () => {
  it('transition rejection in check re-throws and writes no partial delta', async () => {
    const booking = buildBooking();
    const boom = new Error('invalid transition');
    const h = buildHarness({
      summaries: [buildSummaryRow('sum1', 's1', 1, 2000)],
      transitionImpl: async () => {
        throw boom;
      },
    });
    const agent = buildComplianceAgent(h.deps);

    await expect(agent.check(buildState(booking))).rejects.toBe(boom);
    expect(h.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(h.jobs.schedule).not.toHaveBeenCalled();
  });
});
