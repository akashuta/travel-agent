import type { Logger } from '../../utils/logger.js';
import type {
  BookingState,
  Booking as StateBooking,
  FlightOption,
} from '../../graph/state.js';
import type { SqliteDatabase } from '../../db/connection.js';
import type {
  FlightSearchRow,
  FlightSearchSource,
  FlightSummaryRow,
  insertSearch as InsertSearchFn,
  insertSummaries as InsertSummariesFn,
  getLatestSearch as GetLatestSearchFn,
  getSummariesForSearch as GetSummariesForSearchFn,
} from '../../db/flight-search.js';
import { getLatestSearch, getSummariesForSearch } from '../../db/flight-search.js';
import type { DuffelOptionSummary } from '../../integrations/duffel-mapper.js';
import type { DuffelSearchParams } from '../../integrations/duffel.js';
import type { DuffelPort, LlmPort } from '../../integrations/ports.js';
import type { AuditEntry } from '../../db/schema.js';
import type { BookingStatus } from '../../services/state-machine.js';
import type { AirportResult } from '../../services/airport-resolver.js';

export type SearchTransition = (
  bookingId: string,
  from: BookingStatus,
  to: BookingStatus,
  reason?: string,
) => Promise<void>;

export type SearchQueries = Readonly<{
  insertSearch: typeof InsertSearchFn;
  insertSummaries: typeof InsertSummariesFn;
  getLatestSearch: typeof GetLatestSearchFn;
  getSummariesForSearch: typeof GetSummariesForSearchFn;
}>;

export type SearchResolver = Readonly<{
  resolve: (input: string) => AirportResult;
}>;

export type SearchDeps = Readonly<{
  db: SqliteDatabase;
  queries: SearchQueries;
  duffel: DuffelPort;
  resolver: SearchResolver;
  llm: Pick<LlmPort, 'generateRecommendation'>;
  stateMachine: Readonly<{ transition: SearchTransition }>;
  ids: Readonly<{ newId: () => string }>;
  clock: Readonly<{ nowIso: () => string }>;
  logger: Logger;
  tripPrompt?: () => string | null;
  appendAudit?: (entry: AuditEntry) => void;
}>;

export const requireBooking = (state: BookingState): StateBooking => {
  if (!state.booking) {
    throw new Error('search: state.booking is null');
  }
  return state.booking;
};

const formatDuration = (minutes: number): string =>
  `${Math.floor(minutes / 60)}h${(minutes % 60).toString().padStart(2, '0')}m`;

const stopWord = (stops: number): string =>
  stops === 0 ? 'non-stop' : stops === 1 ? '1 stop' : `${stops} stops`;

const carrierLabel = (summary: DuffelOptionSummary): string =>
  summary.carrierName ?? summary.carrierIata ?? 'Unknown';

const buildFlightSummary = (summary: DuffelOptionSummary): string => {
  const carrier = carrierLabel(summary);
  const route = `${summary.origin}→${summary.destination}`;
  const dur = formatDuration(summary.durationMinutes);
  const stops = stopWord(summary.stops);
  const price = `$${Math.round(summary.priceAmount)}`;
  return `${carrier}, ${route}, ${dur}, ${stops}, ${price}`;
};

export const summaryToFlightOption = (
  id: string,
  summary: DuffelOptionSummary,
): FlightOption => ({
  id,
  carrier: carrierLabel(summary),
  ...(summary.flightNumber ? { flightNumber: summary.flightNumber } : {}),
  priceUsd: summary.priceAmount,
  durationMinutes: summary.durationMinutes,
  segments: summary.segments,
  summary: buildFlightSummary(summary),
  departAt: summary.outboundDeparture || null,
  arriveAt: summary.outboundArrival || null,
  departIata: summary.origin || null,
  arriveIata: summary.destination || null,
  carryOnIncluded: summary.carryOnIncluded,
  checkedBagsIncluded: summary.checkedBagsIncluded,
});

const buildSummaryRow = (
  rowId: string,
  searchId: string,
  rank: number,
  summary: DuffelOptionSummary,
  booking: StateBooking,
): FlightSummaryRow => ({
  id: rowId,
  searchId,
  rank,
  airline: carrierLabel(summary),
  flightNumber: summary.carrierIata,
  departIata: summary.origin,
  arriveIata: summary.destination,
  departAt: summary.outboundDeparture,
  arriveAt: summary.outboundArrival,
  segments: summary.segments,
  baggageOutbound: booking.baggageOutbound,
  baggageReturn: booking.baggageReturn,
  priceUsd: summary.priceAmount,
  routeJson: JSON.stringify([summary.origin, summary.destination]),
  rawSummaryJson: JSON.stringify(summary),
});

export type PersistResult = Readonly<{
  search: FlightSearchRow;
  rows: readonly FlightSummaryRow[];
  options: readonly FlightOption[];
}>;

export const persistSearch = (
  deps: SearchDeps,
  bookingId: string,
  params: readonly DuffelSearchParams[],
  ranked: readonly DuffelOptionSummary[],
  source: FlightSearchSource,
  booking: StateBooking,
): PersistResult => {
  const search = deps.queries.insertSearch(deps.db, {
    id: deps.ids.newId(),
    bookingId,
    paramsJson: JSON.stringify(params),
    source,
    createdAt: deps.clock.nowIso(),
  });
  const rows = ranked.map((summary, i) =>
    buildSummaryRow(deps.ids.newId(), search.id, i + 1, summary, booking),
  );
  const inserted = deps.queries.insertSummaries(deps.db, rows);
  const options = inserted.map((row, i) => {
    const src = ranked[i];
    return src ? summaryToFlightOption(row.id, src) : null;
  }).filter((o): o is FlightOption => o !== null);
  return { search, rows: inserted, options };
};

export const loadPersistedFlightOptions = (
  db: SqliteDatabase,
  bookingId: string,
): readonly FlightOption[] => {
  const latest = getLatestSearch(db, bookingId);
  if (!latest) return [];
  return getSummariesForSearch(db, latest.id).map((row) =>
    summaryToFlightOption(row.id, JSON.parse(row.rawSummaryJson) as DuffelOptionSummary),
  );
};
