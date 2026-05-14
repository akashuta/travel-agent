# Plan: TBA-26 — SQLite Schema & State Persistence

## Goal

Stand up SQLite as the agent's source of truth: a `bookings` row per `BookingState`, an append-only `audit_log`, a `config` key-value table, and the LangGraph checkpointer's tables — all created via a numbered-migration runner against the DB at `DB_PATH`. Provide typed, pure-function query helpers that wrap every multi-row write in a transaction, enforce WAL mode for concurrent access, and honor the domain rules from CLAUDE.md (no card data, no passport data beyond ISO country code, all status writes go through `state-machine.ts` — owned by TBA-31, not this ticket). Satisfies TBA-26 AC (epic 388–399).

## Schema

All tables in `src/db/migrations/0001_init.sql`. PRAGMAs are set in `connection.ts`, not the migration.

Status values in the CHECK constraint are the canonical epic strings — same literals used by `src/services/state-machine.ts` (TBA-31). String-literal status names preserve spaces, em-dashes, and the `+` prefix so SQLite, TypeScript unions, Sheets, and Slack all use the same value.

```sql
CREATE TABLE schema_migrations (
  version     TEXT    PRIMARY KEY,
  applied_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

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
```

JSON columns (stored TEXT, parsed in `queries.ts`): `departure_airports`, `return_airports`, `dates`, `flight_options`, `selected_option`, `visa_status`, `receipt_data`, `audit_log.details`, `config.value`.

Passport: `CHECK (length(passport_country) = 2)` enforces the CLAUDE.md rule that nothing beyond an ISO country code lands here. No passport number, name, or DOB column exists.

Status: the CHECK list mirrors the 15 canonical strings TBA-31 enumerates in `src/services/state-machine.ts`. If TBA-31 renames any status, bump a new migration — do not edit `0001_init.sql` in place.

**Checkpointer tables (`agent_checkpoints` and friends).** Not created by `0001_init.sql`. The LangGraph SQLite saver from `@langchain/langgraph-checkpoint-sqlite` owns its own table layout and runs its own DDL via `SqliteSaver.fromConnString(DB_PATH)` + `.setup()`. Our `migrate.ts` calls `setup()` on the saver after `0001_init.sql` so all schema lives in one DB file and one boot path. AC mentions `agent_checkpoints` as a logical name; we honor the AC by ensuring those tables exist in the same DB, just authored by the saver. See risks for fallback.

## Files to create / modify

All files ≤200 lines, FP-strict (no `class`, no `this`, no mutation of inputs), no inline comments.

- **`src/db/schema.ts`** — Pure types only.
  - `BookingStatus` — string-literal union of the 15 canonical statuses. Source of truth lives in `src/services/state-machine.ts` (TBA-31); this file re-exports it. Until TBA-31 lands, `schema.ts` temporarily declares the union locally and TBA-31 supersedes.
  - `BookingRow`, `AuditLogRow`, `ConfigRow` — DB row shapes (TEXT JSON columns typed as `string`).
  - `Booking` — decoded shape (JSON columns parsed: `departureAirports: string[]`, `dates: { from: string; to?: string; return?: string }`, `flightOptions: FlightOption[]`, `selectedOption: FlightOption | null`, etc.). Derived from `BookingState` per epic 105–130 (excludes runtime-only fields like `messages`, `currentAgent`, `retryCount` — those live in the checkpointer state).
  - `AuditEntry`, `BaggageType`, `PpApproved`, `Actor` type unions.
  - `decodeBooking(row: BookingRow): Booking` and `encodeBookingInsert(input: NewBooking): BookingRow` — pure encoders/decoders; the only place `JSON.parse`/`JSON.stringify` happens for booking rows.

- **`src/db/connection.ts`** — Connection factory.
  - `openDatabase(dbPath: string): Database` — opens via `new Database(dbPath)`, sets `journal_mode = WAL`, `foreign_keys = ON`, `synchronous = NORMAL`, `temp_store = MEMORY`, `cache_size = -64000`. Verifies WAL active via `db.pragma('journal_mode', { simple: true })`; throws if not `'wal'`.
  - `getDatabase(dbPath: string): Database` — module-level `Map<string, Database>` cache keyed by absolute path. The one allowed singleton; CLAUDE.md style note acknowledged.
  - `closeDatabase(dbPath: string): void` — closes and removes from cache; used by tests.

- **`src/db/migrate.ts`** — Numbered-migration runner.
  - `runMigrations(db: Database, migrationsDir: string): MigrationResult` — ensures `schema_migrations` exists, lists `*.sql` files in lex order, filters to unapplied, runs each inside `db.transaction(() => { db.exec(sql); INSERT INTO schema_migrations })`. Returns `{ applied: string[]; alreadyApplied: string[] }`.
  - `setupCheckpointer(db: Database | dbPath: string): Promise<void>` — instantiates `SqliteSaver` against the same DB file and calls `await saver.setup()`. Idempotent.

- **`src/db/migrations/0001_init.sql`** — Initial schema exactly as above. No DML. No PRAGMA statements.

- **`src/db/queries.ts`** — Typed helpers. All take `db: Database` first; multi-statement writes wrapped in `db.transaction(...)`.
  - `insertBooking(db, input: NewBooking): Booking`
  - `updateBookingFields(db, id, patch: BookingPatch): Booking` — `patch` type EXCLUDES `status`, `id`, `created_at` via `Omit`. Empty patch throws.
  - `getBookingById(db, id): Booking | null`
  - `listBookingsByStatus(db, status): Booking[]` — ordered by `updated_at DESC`.
  - `listBookingsByEmployee(db, employeeId): Booking[]` — ordered by `created_at DESC`.
  - `appendAuditEntry(db, entry: AuditEntry): AuditLogRow` — append-only. Sync (better-sqlite3 is sync), so callable inside a `db.transaction(...)` — supports TBA-31's transactional contract.
  - `getConfig(db, key): unknown | null`, `setConfig(db, key, value): void` (UPSERT).
  - `healthCheck(db): true` — `SELECT 1`. Used by TBA-27's sheet-sync handler.
  - Prepared statements cached via a `WeakMap<Database, …>` built lazily by `getStatements(db)`.
  - **No** `transition` / `updateStatus` helper exported. TBA-31 owns the only sanctioned path that mutates `bookings.status`.

- **`src/config/env.ts`** — Verify `DB_PATH` parsed by the zod schema TBA-25 introduced. Default `./data/booking.db`.

- **`tests/db/migrate.test.ts`** — Migration runner against fresh `:memory:` and tmpdir DBs.
- **`tests/db/queries.test.ts`** — Round-trip every helper.

Specific test coverage:

1. `schema_migrations` bootstrap; `runMigrations` records 0001.
2. `0001_init` creates expected tables and indexes (assert via `PRAGMA table_info`, `PRAGMA index_list`).
3. Idempotency — second run returns `{ applied: [], alreadyApplied: ['0001_init'] }`.
4. WAL pragma active against a tmpdir file DB.
5. Foreign keys enforced — orphan `audit_log.booking_id` throws.
6. `setupCheckpointer` creates LangGraph tables (assert ≥1 new table since baseline).
7. `insertBooking` + `getBookingById` round-trip.
8. JSON columns round-trip (`flightOptions`, `dates`, `visaStatus`).
9. `updateBookingFields` patches arbitrary subset; `updated_at` advances.
10. `updateBookingFields({})` throws.
11. `updateBookingFields` cannot set status — compile-time check (`@ts-expect-error`).
12. `passport_country` CHECK rejects length-3; accepts `'UA'`; rejects `''`.
13. `status` CHECK rejects `'bogus'`; accepts each of the 15 canonical statuses.
14. `listBookingsByStatus` / `listBookingsByEmployee` filters return correct subsets in order.
15. `appendAuditEntry` populates all columns; bad `actor` throws.
16. FK cascade — delete booking → audit entries gone.
17. `getConfig` / `setConfig` round-trip + upsert.
18. Transactional rollback — failed mid-batch leaves DB unchanged.

## Test plan (TDD order)

Write tests first, one helper at a time. Order matches the list above (1–18). Each red → green → refactor before the next.

## Verification

- `pnpm typecheck` clean.
- `pnpm test:run` green; coverage on `src/db/**` ≥ 80%.
- `pnpm lint` clean.
- Manual smoke: `DB_PATH=$(mktemp -d)/test.db pnpm tsx -e "..."` runs migrations + checkpointer setup; `.db`, `.db-wal`, `.db-shm` files exist.
- `secrets-and-pii-auditor` on the diff — no findings (no passport fields beyond `passport_country`; no card-related columns).

## Risks / open questions

- **LangGraph checkpointer table names.** Upstream saver typically creates `checkpoints` + `writes` + `checkpoint_blobs`. AC names `agent_checkpoints` logically; plan honors AC by keeping all tables in one DB and delegating layout to the saver. Mitigation: once `@langchain/langgraph-checkpoint-sqlite` is installed, inspect `node_modules` and record real names in the PR description.
- **Two writers on one SQLite file.** If `SqliteSaver.fromConnString` opens its own connection, WAL handles it (writes serialize). Acceptable for our throughput.
- **Northflank native binding compile.** `better-sqlite3` is native; `node:22-slim` needs build deps. Flagged for TBA-30 (already addressed in that plan).
- **`config` table seeding.** Migration ships empty. Seeding (trip prompt, budget cap, destinations) is admin/operator work — likely a `pnpm tsx scripts/seed-config.ts` script in Track 3.
- **Status enum drift.** `bookings.status` CHECK constraint and the TS `BookingStatus` union must agree. TBA-31 is the canonical source; `schema.ts` re-exports. Until TBA-31 lands, `schema.ts` carries a temporary local union — flagged for replacement when TBA-31 ships.
- **`bookings.id` source.** Caller supplies the id. Easier to keep IDs stable across Sheets ↔ SQLite sync. Document in `insertBooking` doc-comment.
- **Runtime-only fields not persisted.** `messages`, `currentAgent`, `retryCount`, `lastUpdated` live in the checkpointer state, not the `bookings` row. Documented in `schema.ts`.

## Out of scope

- Booking status transitions / `transition()` helper — TBA-31.
- Sheets sync — Track 2.
- Encryption at rest beyond SQLite/Northflank volume defaults.
- LangGraph checkpoint reader helpers beyond what the saver exposes.
- `config` admin endpoints — Track 3.
