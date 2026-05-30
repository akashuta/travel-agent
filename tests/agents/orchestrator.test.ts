import { describe, expect, it, vi, onTestFinished } from 'vitest';
import pino from 'pino';
import {
  orchestrator,
  OrchestratorError,
  type OrchestratorDeps,
} from '../../src/agents/orchestrator.js';
import { BookingMissingError } from '../../src/services/state-machine.js';
import type { Booking } from '../../src/db/schema.js';
import type { BookingState, BookingStatus } from '../../src/graph/state.js';
import { createSheetsFake, createSlackFake } from '../_fakes/index.js';
import type { SheetsBookingLocator } from '../../src/integrations/ports.js';

const silentLogger = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const buildBooking = (overrides: Partial<Booking> = {}): Booking => ({
  bookingId: 'bk_1',
  employeeId: 'emp_1',
  status: 'Pending',
  departureCity: 'Kyiv',
  returnCity: null,
  departureAirports: [],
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

const buildState = (booking: Booking | null): BookingState => ({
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
  currentAgent: 'orchestrator',
  retryCount: 0,
  lastUpdated: '1970-01-01T00:00:00.000Z',
});

type Harness = Readonly<{
  deps: OrchestratorDeps;
  sheets: ReturnType<typeof createSheetsFake>;
  slack: ReturnType<typeof createSlackFake>;
  transition: ReturnType<typeof vi.fn>;
  getBookingById: ReturnType<typeof vi.fn>;
}>;

const buildHarness = (opts: {
  initial: Booking;
  reloads?: readonly Booking[];
  locator?: SheetsBookingLocator | null;
  transitionImpl?: (
    bookingId: string,
    from: BookingStatus,
    to: BookingStatus,
    reason?: string,
  ) => Promise<void>;
}): Harness => {
  const reloads = opts.reloads ?? [opts.initial];
  const queue: Booking[] = [opts.initial, ...reloads];
  const getBookingById = vi.fn(() => queue.shift() ?? null);
  const transition = vi.fn<
    (
      bookingId: string,
      from: BookingStatus,
      to: BookingStatus,
      reason?: string,
    ) => Promise<void>
  >(opts.transitionImpl ?? (async () => undefined));
  const sheets = createSheetsFake();
  sheets.findRowByEmployeeId.mockResolvedValue(opts.locator ?? null);
  const slack = createSlackFake();
  const logger = silentLogger();
  const deps: OrchestratorDeps = {
    db: {} as OrchestratorDeps['db'],
    queries: { getBookingById },
    sheets,
    slack,
    stateMachine: { transition },
    logger,
  };
  onTestFinished(() => {
    vi.clearAllMocks();
  });
  return { deps, sheets, slack, transition, getBookingById };
};

describe('orchestrator', () => {
  it('routes manual trigger to search.search and clears the sheet trigger', async () => {
    const initial = buildBooking({ status: 'Pending' });
    const reloaded = buildBooking({ status: 'Searching' });
    const harness = buildHarness({
      initial,
      reloads: [reloaded],
      locator: { rowNumber: 7, trigger: 'start' },
    });

    const result = await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).toHaveBeenCalledTimes(1);
    expect(harness.transition).toHaveBeenCalledWith(
      'bk_1',
      'Pending',
      'Searching',
      'manual trigger',
    );
    expect(harness.sheets.clearTrigger).toHaveBeenCalledWith(7);
    expect(result).toEqual({ booking: reloaded, currentAgent: 'search.search' });
  });

  it('+1 flag on Pending → +1 manual handling + coordinator DM', async () => {
    const initial = buildBooking({ travelingWithPlus1: true, status: 'Pending' });
    const reloaded = buildBooking({ ...initial, status: '+1 — manual handling' });
    const harness = buildHarness({ initial, reloads: [reloaded] });

    const result = await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).toHaveBeenCalledWith(
      'bk_1',
      'Pending',
      '+1 — manual handling',
      'plus1 flag set',
    );
    expect(harness.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
    expect(result.currentAgent).toBe('plus1Handler.manualHandoff');
  });

  it('+1 flag is checked unconditionally — fires from Awaiting confirmation', async () => {
    const initial = buildBooking({
      travelingWithPlus1: true,
      status: 'Awaiting confirmation',
    });
    const reloaded = buildBooking({ ...initial, status: '+1 — manual handling' });
    const harness = buildHarness({ initial, reloads: [reloaded] });

    await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting confirmation',
      '+1 — manual handling',
      'plus1 flag set',
    );
    expect(harness.slack.sendCoordinatorDm).toHaveBeenCalledTimes(1);
  });

  it('+1 flag does NOT fire on terminal status (Purchased)', async () => {
    const initial = buildBooking({ travelingWithPlus1: true, status: 'Purchased' });
    const harness = buildHarness({ initial });

    const result = await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).not.toHaveBeenCalled();
    expect(harness.slack.sendCoordinatorDm).not.toHaveBeenCalled();
    expect(result.currentAgent).toBe('terminal');
  });

  it('missing required field (departureCity) → Escalated', async () => {
    const initial = buildBooking({ departureCity: '', status: 'Pending' });
    const reloaded = buildBooking({ ...initial, status: 'Escalated' });
    const harness = buildHarness({ initial, reloads: [reloaded] });

    const result = await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).toHaveBeenCalledWith(
      'bk_1',
      'Pending',
      'Escalated',
      'missing required field: departureCity',
    );
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('ppApproved=no on Pending → PP approval pending', async () => {
    const initial = buildBooking({ ppApproved: 'no', status: 'Pending' });
    const reloaded = buildBooking({ ...initial, status: 'PP approval pending' });
    const harness = buildHarness({ initial, reloads: [reloaded] });

    const result = await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).toHaveBeenCalledWith(
      'bk_1',
      'Pending',
      'PP approval pending',
      'awaiting PP approval',
    );
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('PP gate is unconditional — fires from Awaiting employee', async () => {
    const initial = buildBooking({ ppApproved: 'pending', status: 'Awaiting employee' });
    const reloaded = buildBooking({ ...initial, status: 'PP approval pending' });
    const harness = buildHarness({ initial, reloads: [reloaded] });

    await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting employee',
      'PP approval pending',
      'awaiting PP approval',
    );
  });

  it('clean Pending → Awaiting confirmation + confirmation.sendInitialDM', async () => {
    const initial = buildBooking({ status: 'Pending' });
    const reloaded = buildBooking({ ...initial, status: 'Awaiting confirmation' });
    const harness = buildHarness({ initial, reloads: [reloaded] });

    const result = await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).toHaveBeenCalledWith(
      'bk_1',
      'Pending',
      'Awaiting confirmation',
      'auto-route from Pending',
    );
    expect(result).toEqual({ booking: reloaded, currentAgent: 'confirmation.sendInitialDM' });
  });

  it('non-Pending status (Searching) → routing-table lookup, no transition', async () => {
    const initial = buildBooking({ status: 'Searching' });
    const harness = buildHarness({ initial });

    const result = await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).not.toHaveBeenCalled();
    expect(result).toEqual({ booking: initial, currentAgent: 'search.search' });
  });

  it('throws OrchestratorError on unknown status', async () => {
    const initial = buildBooking({ status: 'Bogus' as BookingStatus });
    const harness = buildHarness({ initial });

    await expect(orchestrator(harness.deps)(buildState(initial))).rejects.toBeInstanceOf(
      OrchestratorError,
    );
  });

  it('throws BookingMissingError when DB lookup returns null', async () => {
    const initial = buildBooking({ status: 'Pending' });
    const getBookingById = vi.fn(() => null);
    const deps: OrchestratorDeps = {
      db: {} as OrchestratorDeps['db'],
      queries: { getBookingById },
      sheets: createSheetsFake(),
      slack: createSlackFake(),
      stateMachine: { transition: vi.fn(async () => undefined) },
      logger: silentLogger(),
    };
    onTestFinished(() => {
      vi.clearAllMocks();
    });

    await expect(orchestrator(deps)(buildState(initial))).rejects.toBeInstanceOf(
      BookingMissingError,
    );
  });

  it('delta-on-reject: transition rejects → orchestrator re-throws, no partial state', async () => {
    const initial = buildBooking({ status: 'Pending' });
    const boom = new Error('invalid transition');
    const harness = buildHarness({
      initial,
      transitionImpl: async () => {
        throw boom;
      },
    });

    const run = orchestrator(harness.deps)(buildState(initial));
    await expect(run).rejects.toBe(boom);
    expect(harness.sheets.clearTrigger).not.toHaveBeenCalled();
    expect(harness.slack.sendCoordinatorDm).not.toHaveBeenCalled();
  });

  it('tolerates a failing sheet read (missing/unreachable Bookings tab) → routes normally, no throw', async () => {
    const initial = buildBooking({ status: 'Pending' });
    const reloaded = buildBooking({ ...initial, status: 'Awaiting confirmation' });
    const harness = buildHarness({ initial, reloads: [reloaded] });
    harness.sheets.findRowByEmployeeId.mockRejectedValue(
      new Error('Unable to parse range: Bookings!A2:AB'),
    );

    const result = await orchestrator(harness.deps)(buildState(initial));

    expect(harness.transition).toHaveBeenCalledWith(
      'bk_1',
      'Pending',
      'Awaiting confirmation',
      'auto-route from Pending',
    );
    expect(result.currentAgent).toBe('confirmation.sendInitialDM');
  });
});
