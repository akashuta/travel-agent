import { describe, expect, it, vi, onTestFinished } from 'vitest';
import pino from 'pino';
import {
  buildPresentationAgent,
  type PresentationDeps,
} from '../../../src/agents/presentation/index.js';
import type { SearchCoreResult } from '../../../src/agents/search/core.js';
import type { Booking } from '../../../src/db/schema.js';
import type {
  BookingState,
  BookingStatus,
  FlightOption,
} from '../../../src/graph/state.js';
import type { FlightSearchRow, FlightSummaryRow } from '../../../src/db/flight-search.js';
import { createJobsFake, createLlmFake, createSlackFake } from '../../_fakes/index.js';

const silentLogger = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const buildOption = (overrides: Partial<FlightOption> = {}): FlightOption => ({
  id: 'opt_1',
  carrier: 'LOT',
  priceUsd: 500,
  durationMinutes: 200,
  segments: 1,
  summary: 'LOT, KBP→LIS, 3h20m, non-stop, $500',
  departAt: '2026-06-01T08:00:00Z',
  arriveAt: '2026-06-01T11:20:00Z',
  departIata: 'KBP',
  arriveIata: 'LIS',
  carryOnIncluded: true,
  checkedBagsIncluded: false,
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
}) as unknown as Booking;

const buildState = (booking: Booking): BookingState => ({
  booking: booking as unknown as BookingState['booking'],
  flightOptions: [buildOption()],
  selectedOption: null,
  visaStatus: null,
  escalationReason: null,
  receiptData: null,
  recommendation: null,
  presentationSentAt: null,
  reConfirmCycleCount: 0,
  messages: [],
  currentAgent: 'presentation.send',
  retryCount: 0,
  lastUpdated: '1970-01-01T00:00:00.000Z',
});

const summaryRow = (): FlightSummaryRow => ({
  id: 'prev_1',
  searchId: 'srch_prev',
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
  rawSummaryJson: JSON.stringify({
    carrierIata: 'LO', carrierName: 'LOT', operatingCarriers: [], priceAmount: 500,
    priceCurrency: 'USD', durationMinutes: 200, segments: 1, stops: 0,
    outboundDeparture: '2026-06-01T08:00:00Z', outboundArrival: '2026-06-01T11:20:00Z',
    returnDeparture: null, returnArrival: null, origin: 'KBP', destination: 'LIS',
    summary: 'LOT KBP→LIS', searchOfferId: 'off_x', searchOfferExpiresAt: null,
    carryOnIncluded: true, checkedBagsIncluded: false, outboundSegments: [], returnSegments: [],
  }),
});

const searchRow = (): FlightSearchRow => ({
  id: 'srch_prev',
  bookingId: 'bk_1',
  paramsJson: '[]',
  source: 'initial',
  createdAt: '2026-05-14T10:00:00.000Z',
});

const buildHarness = (opts: { coreResult?: SearchCoreResult } = {}) => {
  const slack = createSlackFake();
  const jobs = createJobsFake();
  const llm = createLlmFake();
  const transition = vi.fn<
    (b: string, f: BookingStatus, t: BookingStatus, r?: string) => Promise<void>
  >(async () => undefined);
  const updateBookingFields = vi.fn();
  const runCore = vi.fn<(booking: Booking, source: string) => Promise<SearchCoreResult>>(
    async () => opts.coreResult ?? { kind: 'ok', options: [buildOption({ id: 'fresh_1', checkedBagsIncluded: true })], summaries: [], searchId: 'srch_new', count: 1 },
  );
  const getLatestSearch = vi.fn(() => searchRow());
  const getSummariesForSearch = vi.fn(() => [summaryRow()]);
  const emitSheetSync = vi.fn<(bookingId: string) => Promise<void>>(async () => undefined);
  const appendAudit = vi.fn();
  const deps: PresentationDeps = {
    db: {} as PresentationDeps['db'],
    queries: {
      getBookingById: () => null,
      recordParseAttempt: vi.fn() as never,
      countParseAttempts: vi.fn(() => 0),
      findParseAttemptByHash: vi.fn(() => null),
      getLatestSearch,
      getSummariesForSearch,
      updateBookingFields,
    },
    slack,
    jobs,
    llm: { parseOptionChoice: llm.parseOptionChoice },
    search: { refresh: vi.fn() as never, runCore } as unknown as PresentationDeps['search'],
    stateMachine: { transition },
    emitSheetSync,
    appendAudit,
    ids: { newId: () => 'id_1' },
    clock: { nowIso: () => '2026-05-14T10:00:00.000Z' },
    logger: silentLogger(),
  };
  onTestFinished(() => vi.clearAllMocks());
  return { deps, slack, transition, updateBookingFields, runCore, getLatestSearch, getSummariesForSearch, emitSheetSync, appendAudit };
};

describe('applyLuggageChange — happy path', () => {
  it('writes baggage via updateBookingFields, runs search core, re-sends DM, no transition', async () => {
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    await agent.applyLuggageChange(buildState(buildBooking()), 'checked');

    expect(h.updateBookingFields).toHaveBeenCalledTimes(1);
    expect(h.updateBookingFields.mock.calls[0]?.[2]).toMatchObject({
      baggageOutbound: 'checked',
      baggageReturn: 'checked',
    });
    expect(h.runCore).toHaveBeenCalledTimes(1);
    expect(h.runCore.mock.calls[0]?.[1]).toBe('refresh');
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(h.transition).not.toHaveBeenCalled();
    const txt = JSON.stringify(h.slack.sendEmployeeDm.mock.calls[0]?.[1]);
    expect(txt).toContain('Checked bag');
    expect(h.emitSheetSync).toHaveBeenCalledWith('bk_1');
  });
});

describe('applyLuggageChange — zero result', () => {
  it('sends a keep-previous note and re-renders previous options; no transition', async () => {
    const h = buildHarness({ coreResult: { kind: 'empty', paramsSummary: 'KBP→LIS' } });
    const agent = buildPresentationAgent(h.deps);

    await agent.applyLuggageChange(buildState(buildBooking({ baggageOutbound: 'checked', baggageReturn: 'checked' })), 'checked');

    expect(h.updateBookingFields).toHaveBeenCalledTimes(1);
    expect(h.transition).not.toHaveBeenCalled();
    const allText = h.slack.sendEmployeeDm.mock.calls.map((c) => JSON.stringify(c[1])).join('\n');
    expect(allText).toContain('No flights matched that baggage option');
    expect(h.getLatestSearch).toHaveBeenCalled();
    expect(h.emitSheetSync).toHaveBeenCalledWith('bk_1');
  });
});

describe('applyOption — audit (confirmed)', () => {
  it('writes an "option-chosen" audit entry when the employee picks an option', async () => {
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);
    const state = {
      ...buildState(buildBooking()),
      flightOptions: [buildOption({ id: 'opt_1', carrier: 'LOT', priceUsd: 500 })],
    };

    await agent.applyOption(state, 0);

    expect(h.appendAudit).toHaveBeenCalledTimes(1);
    expect(h.appendAudit.mock.calls[0]?.[0]).toMatchObject({
      step: 'employee',
      action: 'option-chosen',
      details: { optionId: 'opt_1', carrier: 'LOT', priceUsd: 500 },
    });
  });
});

describe('applyLuggageChange — drift guard', () => {
  it('no-ops when status is not Awaiting employee', async () => {
    const h = buildHarness();
    const agent = buildPresentationAgent(h.deps);

    const result = await agent.applyLuggageChange(
      buildState(buildBooking({ status: 'Purchasing' })),
      'checked',
    );

    expect(result).toEqual({});
    expect(h.updateBookingFields).not.toHaveBeenCalled();
    expect(h.runCore).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(h.emitSheetSync).not.toHaveBeenCalled();
    expect(h.transition).not.toHaveBeenCalled();
  });
});
