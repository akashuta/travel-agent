CREATE TABLE flight_searches (
  id          TEXT NOT NULL PRIMARY KEY,
  booking_id  TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  params_json TEXT NOT NULL,
  source      TEXT NOT NULL
                CHECK (source IN ('initial', 'refresh')),
  created_at  TEXT NOT NULL
);

CREATE INDEX idx_flight_searches_booking ON flight_searches(booking_id);

CREATE TABLE flight_search_summaries (
  id               TEXT    NOT NULL PRIMARY KEY,
  search_id        TEXT    NOT NULL REFERENCES flight_searches(id) ON DELETE CASCADE,
  rank             INTEGER NOT NULL,
  airline          TEXT    NOT NULL,
  flight_number    TEXT    NOT NULL,
  depart_iata      TEXT    NOT NULL,
  arrive_iata      TEXT    NOT NULL,
  depart_at        TEXT    NOT NULL,
  arrive_at        TEXT    NOT NULL,
  segments         INTEGER NOT NULL,
  baggage_outbound TEXT    NOT NULL,
  baggage_return   TEXT    NOT NULL,
  price_usd        REAL    NOT NULL,
  route_json       TEXT    NOT NULL,
  raw_summary_json TEXT    NOT NULL
);

CREATE INDEX idx_flight_summaries_search ON flight_search_summaries(search_id);
