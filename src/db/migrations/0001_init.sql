CREATE TABLE bookings (
  id                    TEXT    PRIMARY KEY,
  employee_id           TEXT    NOT NULL,
  status                TEXT    NOT NULL
                          CHECK (status IN (
                            'Pending',
                            'PP approval pending',
                            'Awaiting confirmation',
                            'Searching',
                            '+1 — manual handling',
                            'Price flag — awaiting coordinator',
                            'Visa escalation',
                            'Awaiting employee',
                            'Self-purchase — awaiting receipt',
                            'Self-purchased — awaiting reimbursement',
                            'Awaiting purchase',
                            'Declined by employee',
                            'Purchased',
                            'Cancelled',
                            'Escalated'
                          )),
  departure_city        TEXT    NOT NULL,
  return_city           TEXT,
  departure_airports    TEXT    NOT NULL DEFAULT '[]',
  return_airports       TEXT    NOT NULL DEFAULT '[]',
  destination           TEXT    NOT NULL,
  dates                 TEXT    NOT NULL,
  baggage_outbound      TEXT    NOT NULL,
  baggage_return        TEXT    NOT NULL,
  passport_country      TEXT    NOT NULL
                          CHECK (length(passport_country) = 2),
  plus1                 INTEGER NOT NULL DEFAULT 0 CHECK (plus1 IN (0, 1)),
  pp_approved           TEXT    NOT NULL DEFAULT 'pending'
                          CHECK (pp_approved IN ('yes', 'no', 'pending')),
  flight_options        TEXT    NOT NULL DEFAULT '[]',
  selected_option       TEXT,
  visa_status           TEXT,
  escalation_reason     TEXT,
  self_purchase         INTEGER NOT NULL DEFAULT 0 CHECK (self_purchase IN (0, 1)),
  receipt_data          TEXT,
  assigned_coordinator  TEXT,
  created_at            TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at            TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_bookings_status      ON bookings(status);
CREATE INDEX idx_bookings_employee_id ON bookings(employee_id);

CREATE TABLE audit_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id     TEXT    NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  employee_id    TEXT    NOT NULL,
  employee_name  TEXT    NOT NULL,
  step           TEXT    NOT NULL,
  action         TEXT    NOT NULL,
  details        TEXT,
  actor          TEXT    NOT NULL
                   CHECK (actor IN ('agent', 'employee', 'coordinator', 'system')),
  timestamp      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_audit_log_booking_id ON audit_log(booking_id);
CREATE INDEX idx_audit_log_timestamp  ON audit_log(timestamp);

CREATE TABLE config (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
