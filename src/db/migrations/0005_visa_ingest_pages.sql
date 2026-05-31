CREATE TABLE visa_ingest_pages (
  passport_iso2  TEXT PRIMARY KEY CHECK (length(passport_iso2) = 2),
  source_url     TEXT    NOT NULL,
  etag           TEXT,
  content_hash   TEXT    NOT NULL,
  last_run_at    TEXT    NOT NULL
                   DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
