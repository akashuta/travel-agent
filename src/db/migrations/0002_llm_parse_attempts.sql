CREATE TABLE llm_parse_attempts (
  id              TEXT    PRIMARY KEY,
  booking_id      TEXT    NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  agent           TEXT    NOT NULL
                    CHECK (agent IN ('confirmation', 'presentation', 'purchase')),
  attempt         INTEGER NOT NULL,
  raw_input_hash  TEXT    NOT NULL,
  error           TEXT,
  created_at      TEXT    NOT NULL
);

CREATE INDEX idx_llm_parse_attempts_booking ON llm_parse_attempts(booking_id, agent);
