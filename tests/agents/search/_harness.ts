import { vi, onTestFinished } from 'vitest';
import pino from 'pino';
import type { Booking as StateBooking, BookingState } from '../../../src/graph/state.js';
import type {
  FlightSearchRow,
  FlightSearchSource,
  FlightSummaryRow,
} from '../../../src/db/flight-search.js';
import type { DuffelOptionSummary } from '../../../src/integrations/duffel-mapper.js';
import type { DuffelSearchResult } from '../../../src/integrations/duffel.js';
import type { BookingStatus } from '../../../src/graph/state.js';
import type { SearchDeps } from '../../../src/agents/search/index.js';
import type { AirportResult } from '../../../src/services/airport-resolver.js';
import { createDuffelFake, createLlmFake } from '../../_fakes/index.js';

export const silentLogger = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

export const buildBooking = (overrides: Partial<StateBooking> = {}): StateBooking => ({
  bookingId: 'bk_1',
  employeeId: 'U_emp_1',
  status: 'Searching',
  departureCity: 'Kyiv',
  returnCity: null,
  departureAirports: ['KBP'],
  returnAirports: [],
  destination: 'Lisbon',
  dates: { from: '2026-06-10', return: '2026-06-17' },
  baggageOutbound: 'carry-on',
  baggageReturn: 'carry-on',
  passportCountry: 'UA',
  travelingWithPlus1: false,
  ppApproved: 'yes',
  selfPurchase: false,
  ...overrides,
});

export const buildState = (booking: StateBooking): BookingState => ({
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
  currentAgent: 'search.search',
  retryCount: 0,
  lastUpdated: '1970-01-01T00:00:00.000Z',
});

export const summary = (overrides: Partial<DuffelOptionSummary> = {}): DuffelOptionSummary => ({
  carrierIata: 'IB',
  carrierName: 'Iberia',
  operatingCarriers: ['Iberia'],
  priceAmount: 480,
  priceCurrency: 'USD',
  durationMinutes: 445,
  segments: 2,
  stops: 1,
  outboundDeparture: '2026-06-10T09:00:00Z',
  outboundArrival: '2026-06-10T17:25:00Z',
  returnDeparture: '2026-06-17T18:00:00Z',
  returnArrival: '2026-06-17T22:30:00Z',
  origin: 'KBP',
  destination: 'LIS',
  summary: 'Iberia KBP→LIS 7h25m 480 USD',
  searchOfferId: 'off_abc',
  searchOfferExpiresAt: '2026-06-09T09:00:00Z',
  carryOnIncluded: true,
  checkedBagsIncluded: true,
  outboundSegments: [
    {
      departIata: 'KBP',
      arriveIata: 'MAD',
      departAt: '2026-06-10T09:00:00Z',
      arriveAt: '2026-06-10T12:30:00Z',
    },
    {
      departIata: 'MAD',
      arriveIata: 'LIS',
      departAt: '2026-06-10T15:00:00Z',
      arriveAt: '2026-06-10T17:25:00Z',
    },
  ],
  returnSegments: [
    {
      departIata: 'LIS',
      arriveIata: 'MAD',
      departAt: '2026-06-17T18:00:00Z',
      arriveAt: '2026-06-17T20:00:00Z',
    },
    {
      departIata: 'MAD',
      arriveIata: 'KBP',
      departAt: '2026-06-17T21:00:00Z',
      arriveAt: '2026-06-17T22:30:00Z',
    },
  ],
  ...overrides,
});

export const duffelResult = (
  summaries: readonly DuffelOptionSummary[],
  overrides: Partial<DuffelSearchResult> = {},
): DuffelSearchResult => ({
  offerRequestId: 'orq_test',
  summaries,
  fetchedAt: '2026-05-14T00:00:00.000Z',
  ...overrides,
});

export type ResolveImpl = (input: string) => AirportResult;

const defaultResolve: ResolveImpl = (input) => {
  if (input === 'Kyiv') {
    return { iata: ['KBP'], default: 'KBP', isMultiAirport: false, confidence: 'exact' };
  }
  if (input === 'Lisbon') {
    return { iata: ['LIS'], default: 'LIS', isMultiAirport: false, confidence: 'exact' };
  }
  if (input === 'Moscow') {
    return {
      iata: ['SVO', 'DME', 'VKO'],
      default: 'SVO',
      isMultiAirport: true,
      confidence: 'exact',
    };
  }
  if (input === 'Madrid') {
    return { iata: ['MAD'], default: 'MAD', isMultiAirport: false, confidence: 'exact' };
  }
  if (input === 'Berlin') {
    return { iata: ['BER'], default: 'BER', isMultiAirport: false, confidence: 'exact' };
  }
  if (input === 'Russia') {
    return { iata: [], default: null, isMultiAirport: false, confidence: 'unresolved', needsCity: true };
  }
  return { iata: [], default: null, isMultiAirport: false, confidence: 'unresolved' };
};

export type Harness = Readonly<{
  deps: SearchDeps;
  duffel: ReturnType<typeof createDuffelFake>;
  llm: ReturnType<typeof createLlmFake>;
  transition: ReturnType<typeof vi.fn>;
  insertSearch: ReturnType<typeof vi.fn>;
  insertSummaries: ReturnType<typeof vi.fn>;
  resolve: ReturnType<typeof vi.fn>;
  appendAudit: ReturnType<typeof vi.fn>;
  ids: string[];
}>;

export const buildHarness = (opts: {
  resolveImpl?: ResolveImpl;
  transitionImpl?: (
    bookingId: string,
    from: BookingStatus,
    to: BookingStatus,
    reason?: string,
  ) => Promise<void>;
  newIds?: readonly string[];
} = {}): Harness => {
  const duffel = createDuffelFake();
  const llm = createLlmFake();
  const transition = vi.fn<
    (bookingId: string, from: BookingStatus, to: BookingStatus, reason?: string) => Promise<void>
  >(opts.transitionImpl ?? (async () => undefined));
  const resolve = vi.fn<ResolveImpl>(opts.resolveImpl ?? defaultResolve);
  const insertSearch = vi.fn<
    (_db: unknown, entry: { id: string; bookingId: string; paramsJson: string; source: FlightSearchSource; createdAt: string }) => FlightSearchRow
  >((_db, entry) => ({
    id: entry.id,
    bookingId: entry.bookingId,
    paramsJson: entry.paramsJson,
    source: entry.source,
    createdAt: entry.createdAt,
  }));
  const insertSummaries = vi.fn<
    (_db: unknown, rows: readonly FlightSummaryRow[]) => readonly FlightSummaryRow[]
  >((_db, rows) => rows);
  const idsQueue: string[] = [...(opts.newIds ?? Array.from({ length: 16 }, (_, i) => `id_${i + 1}`))];
  const newId = (): string => idsQueue.shift() ?? 'id_fallback';
  const appendAudit = vi.fn();
  const deps: SearchDeps = {
    db: {} as SearchDeps['db'],
    queries: {
      insertSearch,
      insertSummaries,
      getLatestSearch: () => null,
      getSummariesForSearch: () => [],
    },
    duffel,
    resolver: { resolve },
    llm: { generateRecommendation: llm.generateRecommendation },
    stateMachine: { transition },
    ids: { newId },
    clock: { nowIso: () => '2026-05-14T10:00:00.000Z' },
    logger: silentLogger(),
    appendAudit,
  };
  onTestFinished(() => {
    vi.clearAllMocks();
  });
  return {
    deps,
    duffel,
    llm,
    transition,
    insertSearch,
    insertSummaries,
    resolve,
    appendAudit,
    ids: idsQueue,
  };
};
