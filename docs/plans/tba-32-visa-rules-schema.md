# Plan: TBA-32 — Visa Rules Schema & Seed

## Goal

Lay the data foundation that replaces Sherpa: three new SQLite tables (`country_meta`, `visa_rules`, `transit_rules`), a seeded ISO-3166 country list, a YAML group-rule config (Schengen / EU / EAEU / ECOWAS / Mercosur / GCC / ASEAN), and zod schemas covering both DB rows and the YAML. No ingestion, no `checkVisa()` rewrite, no group expansion — those are TBA-33/34/35. Satisfies the AC bullets under TBA-32 in `docs/specs/2026-05-18-visa-rules-dataset.md`.

## Scope guards

- No `visa_rules_quarantine` table, no `research_runs` table — quarantine is JSONL on disk (TBA-33), runs are pino lines (TBA-33).
- No group-flag columns on `country_meta` — group membership lives only in YAML.
- No expansion logic — that's TBA-34.
- No ingestion/HTTP/LLM glue — TBA-33.
- No `checkVisa()` change — TBA-35.
- No CLI verifier / refresh tool — TBA-36 / TBA-37.

## Files to create / modify

All files ≤200 LOC, FP-only, no inline comments, exact-version deps.

### `src/db/migrations/0004_visa_rules.sql` — new

Three tables, two indexes. Follows the pattern of `0001_init.sql` (CHECK constraints inline, TEXT timestamps via `strftime`).

```sql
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
                                'visa_free','visa_on_arrival','e_visa',
                                'visa_required','no_entry'
                              )),
  max_stay_days             INTEGER,
  passport_validity_months  INTEGER,
  return_ticket_required    INTEGER NOT NULL DEFAULT 0 CHECK (return_ticket_required IN (0,1)),
  onward_travel_required    INTEGER NOT NULL DEFAULT 0 CHECK (onward_travel_required IN (0,1)),
  source                    TEXT    NOT NULL,
  source_url                TEXT,
  last_verified_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  verified_by_human         INTEGER NOT NULL DEFAULT 0 CHECK (verified_by_human IN (0,1)),
  notes                     TEXT,
  PRIMARY KEY (passport_country, destination_country)
);

CREATE INDEX idx_visa_rules_destination ON visa_rules(destination_country);

CREATE TABLE transit_rules (
  passport_country         TEXT    NOT NULL CHECK (length(passport_country) = 2),
  transit_country          TEXT    NOT NULL CHECK (length(transit_country) = 2),
  transit_visa_required    INTEGER NOT NULL CHECK (transit_visa_required IN (0,1)),
  airside_transit_allowed  INTEGER NOT NULL DEFAULT 1 CHECK (airside_transit_allowed IN (0,1)),
  max_transit_hours        INTEGER,
  source                   TEXT    NOT NULL,
  source_url               TEXT,
  last_verified_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  verified_by_human        INTEGER NOT NULL DEFAULT 0 CHECK (verified_by_human IN (0,1)),
  notes                    TEXT,
  PRIMARY KEY (passport_country, transit_country)
);

CREATE INDEX idx_transit_rules_transit ON transit_rules(transit_country);
```

No FKs to `country_meta` — keeps ingestion robust against partial seeds and avoids cascading reseeds. Length-2 check is the data integrity guard we actually need.

### `src/config/iso-3166.ts` — new

`ISO_3166_COUNTRIES: readonly { iso2: string; name: string; region: string }[]` — hardcoded TS const, ~250 rows, public-domain ISO data (alpha-2 + short English name + UN M.49 region: `Africa | Americas | Asia | Europe | Oceania | Antarctica`). Includes every passport country listed in the spec (US, MX, PT, ES, FR, DE, NO, TR, UA, PL, BY, RS) plus the rest of the world.

If this file approaches 200 LOC it splits into `iso-3166/africa.ts`, `iso-3166/americas.ts`, … with `index.ts` aggregating — same pattern as `src/config/airports/`.

### `src/config/visa-groups.yaml` — new

```yaml
groups:
  schengen:
    members: [AT, BE, BG, CH, CY, CZ, DE, DK, EE, ES, FI, FR, GR, HR, HU, IS, IT, LI, LT, LU, LV, MT, NL, NO, PL, PT, RO, SE, SI, SK]
    intra_rule:
      requirement: visa_free
      max_stay_days: null
      notes: "Schengen freedom of movement"
  eu:
    members: [AT, BE, BG, CY, CZ, DE, DK, EE, ES, FI, FR, GR, HR, HU, IE, IT, LT, LU, LV, MT, NL, PL, PT, RO, SE, SI, SK]
    intra_rule:
      requirement: visa_free
      max_stay_days: null
  eaeu:
    members: [AM, BY, KG, KZ, RU]
    intra_rule:
      requirement: visa_free
      max_stay_days: null
  ecowas:
    members: [BJ, BF, CV, CI, GM, GH, GN, GW, LR, ML, NE, NG, SN, SL, TG]
    intra_rule:
      requirement: visa_free
      max_stay_days: 90
  mercosur:
    members: [AR, BO, BR, CL, CO, EC, PY, PE, UY]
    intra_rule:
      requirement: visa_free
      max_stay_days: 90
  gcc:
    members: [BH, KW, OM, QA, SA, AE]
    intra_rule:
      requirement: visa_free
      max_stay_days: null
  asean:
    members: [BN, KH, ID, LA, MY, MM, PH, SG, TH, VN]
    intra_rule:
      requirement: visa_free
      max_stay_days: 30
```

YAML over JSON because (a) the spec names this file `.yaml`, (b) coordinators may hand-edit and YAML is friendlier, (c) one new dep (`yaml`) is cheap.

### `src/config/visa-groups.ts` — new

Loader + zod schema. Exports:

- `VisaRequirementSchema` — z.enum of the five `requirement` values (shared with `visa-rules`).
- `GroupRuleSchema` — `{ requirement, max_stay_days: number | null, notes?: string }`.
- `VisaGroupSchema` — `{ members: string[].length(2), intra_rule: GroupRuleSchema }`.
- `VisaGroupsConfigSchema` — `{ groups: Record<string, VisaGroupSchema> }`.
- `type VisaGroupsConfig = z.infer<typeof VisaGroupsConfigSchema>`.
- `loadVisaGroups(path?: string): VisaGroupsConfig` — reads file, `yaml.parse`, `VisaGroupsConfigSchema.parse`. Throws on malformed YAML or schema failure (no try/catch wrapper — let it bubble).

Default path resolves to `src/config/visa-groups.yaml` via `import.meta.url`.

### `src/db/visa-rules.ts` — new

Schema + query helpers for the two new tables. Mirrors `src/db/queries.ts` style.

Exports:

- `VisaRuleRowSchema` — zod, matches DB row shape exactly (INTEGER booleans). Drives the round-trip test.
- `TransitRuleRowSchema` — same.
- `type VisaRuleRow`, `type TransitRuleRow` — inferred.
- `type VisaRuleInput`, `type TransitRuleInput` — domain shape (`boolean` not `0|1`, ISO checked, requirement enum).
- `insertVisaRule(db, input): VisaRuleRow` — INSERT then SELECT, returns parsed row.
- `getVisaRule(db, passport, destination): VisaRuleRow | null`.
- `insertTransitRule(db, input): TransitRuleRow`.
- `getTransitRule(db, passport, transit): TransitRuleRow | null`.

Just enough surface to support the round-trip test and to give TBA-33/34/35 a stable insert API. No update/delete — write/replace happens in TBA-33 via UPSERT, lives there.

### `src/db/country-meta.ts` — new

Tiny helpers around `country_meta`:

- `CountryMetaRowSchema` — zod.
- `type CountryMetaRow` — inferred.
- `seedCountryMeta(db, rows = ISO_3166_COUNTRIES): number` — `INSERT OR IGNORE`, transactional, returns inserted count.
- `getCountryMeta(db, iso2): CountryMetaRow | null`.
- `listCountryMeta(db): readonly CountryMetaRow[]`.

`seedCountryMeta` is the only piece that runs side effects beyond inserts and round-trips. It's pure-functional in shape (no mutation of inputs, immutable defaults).

### `src/db/migrate.ts` — not touched

Migration runner stays pure DDL. Seeding is the caller's responsibility — the test calls `seedCountryMeta(db)` after `runMigrations(db)`. App-boot wiring lands with whichever later ticket first needs a seeded `country_meta` at runtime.

## Tests

All under `tests/`, using `freshTempDb()` + `onTestFinished` for DB cleanup. No `vi.fn()` needed for this ticket (no external deps to mock). Test counts target: ~15.

### `tests/db/migrate.test.ts` — extend

Add assertions to the existing "creates expected tables and indexes" test:

- `names` contains `country_meta`, `visa_rules`, `transit_rules`.
- `idxNames` contains `idx_visa_rules_destination`, `idx_transit_rules_transit`.

Update the "applies all migrations" expectation to include `'0004_visa_rules'`.

### `tests/db/visa-rules.test.ts` — new

- `insertVisaRule` + `getVisaRule` round-trips a fully-populated row (every column, both booleans).
- Round-trip with NULL `max_stay_days`, `passport_validity_months`, `source_url`, `notes`.
- `verified_by_human` defaults to `false` when omitted, surfaces correctly after read.
- PK collision: inserting same `(passport, destination)` twice throws.
- CHECK violation: invalid `requirement` enum value throws.
- CHECK violation: `passport_country` length != 2 throws.

### `tests/db/transit-rules.test.ts` — new

- `insertTransitRule` + `getTransitRule` round-trip, both boolean columns.
- NULL `max_transit_hours` round-trips.
- PK collision throws.
- CHECK violation on invalid passport country length throws.

### `tests/db/country-meta.test.ts` — new

- `seedCountryMeta(db)` inserts ~250 rows; `listCountryMeta(db).length >= 240`.
- Every passport country in the spec is present: US, MX, PT, ES, FR, DE, NO, TR, UA, PL, BY, RS.
- `getCountryMeta(db, 'UA').name === 'Ukraine'`, region `'Europe'`.
- Re-running `seedCountryMeta` is idempotent (no duplicate-key error, count unchanged).
- Insert with `iso2` length != 2 rejected by CHECK.

### `tests/config/visa-groups.test.ts` — new

- `loadVisaGroups()` (default path) returns the shipped config; `groups.schengen.members` includes `'DE'`; `groups.gcc.intra_rule.requirement === 'visa_free'`.
- All seven named groups present.
- Member ISO codes are all 2 chars.
- Malformed YAML (write to temp file with bad indentation) → `loadVisaGroups(path)` throws.
- Valid-shape but invalid enum (`requirement: silly`) → throws.
- Missing `members` field → throws.

## TDD order

Strict red → green → commit. Each step ends with `pnpm test:run` clean for the new file and `pnpm typecheck` clean.

1. Migration file + extend `migrate.test.ts` expectations. RED (file doesn't exist) → write the SQL → GREEN. Commit: `TBA-32: add country_meta, visa_rules, transit_rules migration`.
2. ISO seed const + `country-meta.ts` + `tests/db/country-meta.test.ts`. RED → impl → GREEN. Commit: `TBA-32: seed country_meta from ISO-3166`.
3. `visa-rules.ts` insert/get + `tests/db/visa-rules.test.ts`. Commit: `TBA-32: visa_rules zod schema and query helpers`.
4. Same for transit rules: `tests/db/transit-rules.test.ts`. Commit: `TBA-32: transit_rules schema and helpers`.
5. `visa-groups.yaml` + `visa-groups.ts` loader + `tests/config/visa-groups.test.ts`. Commit: `TBA-32: visa-groups YAML config and loader`.
6. Final verify: `pnpm typecheck` + `pnpm test:run`. Commit only if any cleanup needed.

## Dependencies

Add to `package.json` (exact version, per CLAUDE.md):

- `yaml` — latest stable. Used only by `visa-groups.ts` loader.

No new dev-deps.

## Verification

- `pnpm typecheck` clean.
- `pnpm test:run` all green (existing suites + ~15 new tests).
- `git status` clean post-commits.
- All new files ≤200 LOC.
- Grep check: no `class`, no `let`, no `.push(`, no `Object.assign(` in any new file.

## Risks / open questions

1. **Region taxonomy.** Using UN M.49 macro-regions for simplicity. If product wants finer ("Sub-Saharan Africa"), schema absorbs it without migration — `region` is free TEXT.
2. **YAML dep audit.** `yaml` is MIT, ~100 KB, no transitive runtime deps. Acceptable.
3. **Group rule shape.** YAML schema currently models only intra-group `visa_free`. ECOWAS/Mercosur use `max_stay_days: 90` rather than `null` (indefinite). Expressed in the YAML directly; expansion logic in TBA-34 will translate.
4. **`country_meta` not FK-referenced.** Intentional. ISO data is reseeded independently of rule ingestion; a missing country shouldn't fail a rule insert.

## Out of scope

- Ingestion pipeline / `fetchPassportTable` / `normalizeRows` / `writeRows` — TBA-33.
- `expandGroupRules` — TBA-34.
- `checkVisa()` rewrite, `confidence` field, Sherpa removal — TBA-35.
- `pnpm visa:verify`, Slack verification flow — TBA-36.
- `pnpm visa:refresh` CLI — TBA-37.
- Disclaimer copy / tier-aware messaging — TBA-38.
- Wiring `seedCountryMeta` into app boot — pulled in by whichever later ticket needs a non-empty seed at runtime.
