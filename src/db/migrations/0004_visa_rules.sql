CREATE TABLE country_meta (
  iso2    TEXT PRIMARY KEY CHECK (length(iso2) = 2),
  name    TEXT NOT NULL,
  region  TEXT NOT NULL
);

CREATE TABLE visa_rules (
  passport_country          TEXT    NOT NULL CHECK (length(passport_country) = 2),
  destination_country       TEXT    NOT NULL CHECK (length(destination_country) = 2),
  requirement               TEXT    NOT NULL
                              CHECK (requirement IN (
                                'visa_free',
                                'visa_on_arrival',
                                'e_visa',
                                'visa_required',
                                'no_entry'
                              )),
  max_stay_days             INTEGER,
  passport_validity_months  INTEGER,
  return_ticket_required    INTEGER NOT NULL DEFAULT 0
                              CHECK (return_ticket_required IN (0, 1)),
  onward_travel_required    INTEGER NOT NULL DEFAULT 0
                              CHECK (onward_travel_required IN (0, 1)),
  source                    TEXT    NOT NULL,
  source_url                TEXT,
  last_verified_at          TEXT    NOT NULL
                              DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  verified_by_human         INTEGER NOT NULL DEFAULT 0
                              CHECK (verified_by_human IN (0, 1)),
  notes                     TEXT,
  PRIMARY KEY (passport_country, destination_country)
);

CREATE INDEX idx_visa_rules_destination ON visa_rules(destination_country);

CREATE TABLE transit_rules (
  passport_country         TEXT    NOT NULL CHECK (length(passport_country) = 2),
  transit_country          TEXT    NOT NULL CHECK (length(transit_country) = 2),
  transit_visa_required    INTEGER NOT NULL CHECK (transit_visa_required IN (0, 1)),
  airside_transit_allowed  INTEGER NOT NULL DEFAULT 1
                             CHECK (airside_transit_allowed IN (0, 1)),
  max_transit_hours        INTEGER,
  source                   TEXT    NOT NULL,
  source_url               TEXT,
  last_verified_at         TEXT    NOT NULL
                             DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  verified_by_human        INTEGER NOT NULL DEFAULT 0
                             CHECK (verified_by_human IN (0, 1)),
  notes                    TEXT,
  PRIMARY KEY (passport_country, transit_country)
);

CREATE INDEX idx_transit_rules_transit ON transit_rules(transit_country);
