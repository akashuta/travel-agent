# Spec — Google Sheets intake + status sync (real wiring)

**Date:** 2026-05-30 · **Status:** design approved · **Depends on:** inbound-handlers/resume (PR #22, merged)

## Problem

Google Sheets is the coordinator's source-of-truth board, but today it is fully stubbed:
`wire-boot.ts` wires `stubSheetsPort` (no-op writes, `findRowByEmployeeId → null`) and
`emitSheetSync` is a no-op in both boot paths, so **no booking ever appears in or updates the
sheet**, and there is **no real booking entrypoint** — bookings can only be created via the
dev-only `POST /dev/bookings`. The real Sheets client (`src/integrations/sheets.ts`) is fully
implemented and tested but never constructed at boot.

## Goal

Wire the real Google Sheets client and make the sheet bidirectional:

- **Intake (read):** a coordinator marks a row `trigger=start` → the bot creates the booking
  and runs the graph (the real, sheet-driven booking entrypoint).
- **Status sync (write):** every booking-status change pushes `status` (+ `bookingLink` /
  `confirmedFlightDetails` / `escalationReason` when present) back to that employee's row, so
  the coordinator sees live progress.

Gmail stays stubbed (`stubGmailPort`) — out of scope for this slice by decision.

## Design (decisions locked)

**Sync is synchronous, intake is polled.**

- **Status sync** runs inside the state machine via the existing `emitSheetSync(bookingId)` seam
  (per CLAUDE.md "all status changes go through state-machine.ts … syncs Sheets"). After a
  committed transition the sync looks up the booking, finds its sheet row by `employeeId`, and
  writes the agent-writable columns. The state machine already swallows `emitSheetSync` errors,
  so a Google failure logs and never breaks the transition or the audit write.
- **Intake** runs in the existing periodic `sheet-sync` BullMQ tick (every
  `SHEET_SYNC_INTERVAL_MS`, default 60s). Each tick reads the `Bookings` rows; for any row with
  `trigger=start` and **no active (non-terminal) booking for that `employeeId`**, it maps the
  row to a new booking, inserts it (`Pending`), clears the trigger cell, then starts the graph.

Rejected alternative: do both in the tick (simpler wiring, but status lags up to 60s).

**Identity / idempotency.** Intake is keyed by the existing `trigger` column = `start`
(the orchestrator's `handleTrigger` and `clearTrigger` already use this model). After creating a
booking the trigger is cleared so it cannot re-fire; a guard ("no non-terminal booking already
exists for this `employeeId`") protects against a double tick between insert and clear.

**Graceful when creds absent.** `env.ts` now treats the four Google vars as optional. If they
are not set, boot keeps `stubSheetsPort` / no-op `emitSheetSync` (today's behaviour) and the
service runs without Sheets. The real client is wired **only when** `GOOGLE_SERVICE_ACCOUNT_JSON`
and `GOOGLE_SHEET_ID` are present.

## Data flow (happy path)

```
HR fills a Bookings row + sets trigger=start
  → sheet-sync tick reads rows → finds trigger=start, no active booking for employeeId
  → sheetRowToNewBooking(row) → insertBooking(Pending) → clearTrigger(row) → startBooking
  → graph: Pending → Awaiting confirmation → … (each transition)
  → emitSheetSync(bookingId): find row by employeeId → updateRow(status, bookingLink?, details?)
  → HR sees the status column track live in the sheet
```

## Components / files

- `src/integrations/ports.ts` — add `readAllRows(): Promise<readonly BookingRow[]>` to
  `SheetsPort`.
- `src/integrations/wire.ts` — `buildSheetsPort` forwards the client's `readAllRows`.
- `src/services/sheet-sync.ts` (new) — `buildSheetSync({ db, sheets, queries, logger })`:
  `(bookingId) => void`. Loads the booking, `findRowByEmployeeId`, `updateRow` with
  `{ status, escalationReason?, bookingLink?, confirmedFlightDetails? }`. Missing booking/row →
  silent no-op. Pure factory; no mutation.
- `src/services/sheet-intake.ts` (new) — `buildSheetIntake({ db, sheets, startBooking, queries, ids, logger })`
  and `sheetRowToNewBooking(row): NewBooking | null` (maps a `BookingRow` → `NewBooking`,
  returns `null` + logs when required fields are missing/invalid). Runs the read → filter
  `trigger=start` + no-active-booking → insert → clearTrigger → `startBooking` loop.
- `src/jobs/types.ts` — `HandlerDeps` gains `sheets: SheetsPort` and
  `startBooking: (booking: Booking) => Promise<void>`.
- `src/jobs/handlers/sheet-sync.ts` — replace the stub: build the intake from `HandlerDeps` and
  run it each tick (errors logged, never thrown).
- `src/jobs/scheduler.ts` — thread `sheets` + `startBooking` into `HandlerDeps`.
- `src/index.ts` — build a real `sheetsPort` + `emitSheetSync` when Google creds are present
  (else keep stub/no-op); pass `runBooking` as `startBooking` into `startScheduler`; replace
  `sheetSyncNoop` in `buildStateMachineAdapter`.
- `src/integrations/wire-boot.ts` — same conditional: real `buildSheetsPort` vs `stubSheetsPort`;
  real `buildSheetSync` vs no-op in `buildTransition`.

`POST /dev/bookings` stays as a dev-only entrypoint and coexists with intake.

## Required field mapping (sheet row → NewBooking)

Required (skip + log if missing): `employeeId`, `departureCity`, `destination`, `departureFrom`,
`passportCountry` (2 letters), `baggageOutbound`. Optional → defaults: `returnCity`/`returnDate`/
`departureTo` (nullable dates), `baggageReturn` (`none`), `plus1` (`false`), `ppApproved`
(`pending` → orchestrator routes to PP approval), airports preference arrays from
`departureAirportPref` / `returnAirportPref`. No card/passport-number data exists in the schema —
only `passportCountry` — so the no-passport-data rule holds.

## Out of scope (later slices)

- Free-text DM replies (slice 2) and coordinator buttons/channel decisions (slice 3).
- Real Gmail sending (kept stubbed until the end).
- Sheets `Audit log` / `Budget summary` tab writes beyond what already exists; `Config` intake.
- A dedicated `bookingId` column (identity stays `employeeId` + trigger for this slice).

## Testing (TDD)

- `sheetRowToNewBooking` — full mapping + each required-field validation path (unit).
- `buildSheetSync` — writes the right columns for a known status; missing row / missing booking →
  safe no-op; only agent-writable columns touched (fake `SheetsPort`).
- `buildSheetIntake` — `trigger=start` + no booking → insert + `clearTrigger` + `startBooking`;
  existing active booking for the employee → skipped; invalid row → skipped + logged
  (fake `SheetsPort` + `:memory:` db).
- `sheet-sync` handler — a tick invokes intake; healthcheck still logged.
- e2e — fake `SheetsPort` returning a `trigger=start` row → one tick → booking created and driven
  by the real graph to `Awaiting confirmation` (mirrors `tests/graph/inbound-resume-e2e.test.ts`).
- env-absent path — no Google creds → boot keeps stub, intake/sync are inert, no throw.
