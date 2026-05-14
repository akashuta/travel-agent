import type { SqliteDatabase } from './connection.js';

export type FlightSearchSource = 'initial' | 'refresh';

export type FlightSearchRow = Readonly<{
  id: string;
  bookingId: string;
  paramsJson: string;
  source: FlightSearchSource;
  createdAt: string;
}>;

export type FlightSummaryRow = Readonly<{
  id: string;
  searchId: string;
  rank: number;
  airline: string;
  flightNumber: string;
  departIata: string;
  arriveIata: string;
  departAt: string;
  arriveAt: string;
  segments: number;
  baggageOutbound: string;
  baggageReturn: string;
  priceUsd: number;
  routeJson: string;
  rawSummaryJson: string;
}>;

type FlightSearchDbRow = Readonly<{
  id: string;
  booking_id: string;
  params_json: string;
  source: FlightSearchSource;
  created_at: string;
}>;

type FlightSummaryDbRow = Readonly<{
  id: string;
  search_id: string;
  rank: number;
  airline: string;
  flight_number: string;
  depart_iata: string;
  arrive_iata: string;
  depart_at: string;
  arrive_at: string;
  segments: number;
  baggage_outbound: string;
  baggage_return: string;
  price_usd: number;
  route_json: string;
  raw_summary_json: string;
}>;

const decodeSearch = (row: FlightSearchDbRow): FlightSearchRow => ({
  id: row.id,
  bookingId: row.booking_id,
  paramsJson: row.params_json,
  source: row.source,
  createdAt: row.created_at,
});

const decodeSummary = (row: FlightSummaryDbRow): FlightSummaryRow => ({
  id: row.id,
  searchId: row.search_id,
  rank: row.rank,
  airline: row.airline,
  flightNumber: row.flight_number,
  departIata: row.depart_iata,
  arriveIata: row.arrive_iata,
  departAt: row.depart_at,
  arriveAt: row.arrive_at,
  segments: row.segments,
  baggageOutbound: row.baggage_outbound,
  baggageReturn: row.baggage_return,
  priceUsd: row.price_usd,
  routeJson: row.route_json,
  rawSummaryJson: row.raw_summary_json,
});

const encodeSummary = (row: FlightSummaryRow): Record<string, unknown> => ({
  id: row.id,
  search_id: row.searchId,
  rank: row.rank,
  airline: row.airline,
  flight_number: row.flightNumber,
  depart_iata: row.departIata,
  arrive_iata: row.arriveIata,
  depart_at: row.departAt,
  arrive_at: row.arriveAt,
  segments: row.segments,
  baggage_outbound: row.baggageOutbound,
  baggage_return: row.baggageReturn,
  price_usd: row.priceUsd,
  route_json: row.routeJson,
  raw_summary_json: row.rawSummaryJson,
});

export const insertSearch = (
  db: SqliteDatabase,
  entry: Readonly<{
    id: string;
    bookingId: string;
    paramsJson: string;
    source: FlightSearchSource;
    createdAt: string;
  }>,
): FlightSearchRow => {
  db.prepare(
    `INSERT INTO flight_searches
       (id, booking_id, params_json, source, created_at)
     VALUES
       (@id, @booking_id, @params_json, @source, @created_at)`,
  ).run({
    id: entry.id,
    booking_id: entry.bookingId,
    params_json: entry.paramsJson,
    source: entry.source,
    created_at: entry.createdAt,
  });
  const row = db
    .prepare('SELECT * FROM flight_searches WHERE id = ?')
    .get(entry.id) as FlightSearchDbRow;
  return decodeSearch(row);
};

export const insertSummaries = (
  db: SqliteDatabase,
  rows: readonly Omit<FlightSummaryRow, never>[],
): readonly FlightSummaryRow[] => {
  if (rows.length === 0) return [];
  const stmt = db.prepare(
    `INSERT INTO flight_search_summaries
       (id, search_id, rank, airline, flight_number, depart_iata, arrive_iata,
        depart_at, arrive_at, segments, baggage_outbound, baggage_return,
        price_usd, route_json, raw_summary_json)
     VALUES
       (@id, @search_id, @rank, @airline, @flight_number, @depart_iata, @arrive_iata,
        @depart_at, @arrive_at, @segments, @baggage_outbound, @baggage_return,
        @price_usd, @route_json, @raw_summary_json)`,
  );
  const tx = db.transaction((batch: readonly FlightSummaryRow[]) =>
    batch.map((r) => {
      stmt.run(encodeSummary(r));
      return r;
    }),
  );
  return tx(rows);
};

export const getLatestSearch = (
  db: SqliteDatabase,
  bookingId: string,
): FlightSearchRow | null => {
  const row = db
    .prepare(
      `SELECT * FROM flight_searches
       WHERE booking_id = ?
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .get(bookingId) as FlightSearchDbRow | undefined;
  return row ? decodeSearch(row) : null;
};

export const getSummariesForSearch = (
  db: SqliteDatabase,
  searchId: string,
): readonly FlightSummaryRow[] => {
  const rows = db
    .prepare(
      `SELECT * FROM flight_search_summaries
       WHERE search_id = ?
       ORDER BY rank ASC`,
    )
    .all(searchId) as readonly FlightSummaryDbRow[];
  return rows.map(decodeSummary);
};
