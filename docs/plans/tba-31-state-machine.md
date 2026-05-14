# Plan: TBA-31 — State Machine Implementation & Transition Validation

## Goal

Implement `src/services/state-machine.ts` as the single gatekeeper for every `bookings.status` write, per CLAUDE.md domain rule #3. The module exposes `canTransition` (pure) and `transition` (effectful, dependency-injected), enforces the 15-status graph documented in `Travel_Booking_Agent_Epic_v3.md` lines 133–189, performs the status write + audit-log append inside a single SQLite transaction, and triggers a sheet-sync hook for Track 2. Invalid transitions throw a typed `InvalidTransitionError`, leave the booking row unchanged, and write no audit entry. Satisfies all six AC bullets in the epic at lines 526–539.

## Statuses

Verbatim from the epic. Fifteen total.

- `Pending`
- `PP approval pending`
- `Awaiting confirmation` — **timeout** (24h reminder, 48h escalation)
- `Searching`
- `+1 — manual handling`
- `Price flag — awaiting coordinator` — **timeout** (48h escalation)
- `Visa escalation`
- `Awaiting employee` — **timeout** (24h reminder, 48h escalation)
- `Self-purchase — awaiting receipt` — **timeout** (48h reminder, 96h escalation)
- `Self-purchased — awaiting reimbursement`
- `Awaiting purchase`
- `Declined by employee` — **terminal** (reactivatable only via manual override; out of scope for `transition()`)
- `Purchased` — **terminal**
- `Cancelled` — **terminal**
- `Escalated`

## Transition map

Adjacency list from epic 136–188. Each row: `from → to (informational trigger)`. The module checks only `(from, to)` pairs.

| From | Allowed `to` | Trigger (informational) |
|---|---|---|
| `Pending` | `PP approval pending` | `ppApproved !== 'yes'` |
| `Pending` | `Awaiting confirmation` | normal path |
| `Pending` | `Searching` | manual trigger |
| `Pending` | `+1 — manual handling` | `+1` flag |
| `Pending` | `Escalated` | missing required fields |
| `PP approval pending` | `Awaiting confirmation` | PP approves |
| `Awaiting confirmation` | `Searching` | employee confirms |
| `Awaiting confirmation` | `Declined by employee` | employee declines |
| `Awaiting confirmation` | `Escalated` | employee modifies / `+1` discovered / timeout |
| `Searching` | `Price flag — awaiting coordinator` | price > $1,500 |
| `Searching` | `Visa escalation` | full visa required |
| `Searching` | `Awaiting employee` | options ready, visa OK, price OK |
| `Searching` | `Escalated` | no flights / API error |
| `Price flag — awaiting coordinator` | `Visa escalation` | coordinator approves, visa check needed |
| `Price flag — awaiting coordinator` | `Awaiting employee` | coordinator approves, visa OK |
| `Price flag — awaiting coordinator` | `Cancelled` | coordinator declines |
| `Price flag — awaiting coordinator` | `Escalated` | coordinator timeout (48h) |
| `Visa escalation` | `Awaiting employee` | coordinator approves despite visa |
| `Visa escalation` | `Cancelled` | coordinator declines |
| `Awaiting employee` | `Awaiting purchase` | employee picks option |
| `Awaiting employee` | `Self-purchase — awaiting receipt` | employee opts self-buy |
| `Awaiting employee` | `Declined by employee` | employee declines |
| `Awaiting employee` | `Escalated` | employee timeout / unlisted option |
| `Self-purchase — awaiting receipt` | `Self-purchased — awaiting reimbursement` | receipt received |
| `Self-purchase — awaiting receipt` | `Escalated` | receipt timeout (96h) |
| `Self-purchased — awaiting reimbursement` | `Purchased` | coordinator marks reimbursed |
| `Awaiting purchase` | `Purchased` | coordinator marks purchased |
| `Escalated` | `Searching` | coordinator resolves and restarts |
| `Escalated` | `Cancelled` | coordinator cancels |
| `Declined by employee` | *(none)* | terminal — manual override only |
| `Purchased` | *(none)* | terminal |
| `Cancelled` | *(none)* | terminal |
| `+1 — manual handling` | **AMBIGUOUS** | see open question 1 |

## Timeouts

Per AC bullet 534–537. Module exposes this table as data; scheduling lives in TBA-27.

| Status | Reminder | Escalation |
|---|---|---|
| `Awaiting confirmation` | 24h | 48h → `Escalated` |
| `Price flag — awaiting coordinator` | — | 48h → `Escalated` |
| `Awaiting employee` | 24h | 48h → `Escalated` |
| `Self-purchase — awaiting receipt` | 48h | 96h → `Escalated` |

Reminders are notifications only — not transitions. Escalation rows are real transitions and appear in `TRANSITIONS` above.

## Files to create / modify

All files ≤200 lines, no inline comments, FP-only except `InvalidTransitionError`.

### `src/services/state-machine.ts` — new

Exports:

- `type BookingStatus` — string-literal union of the 15 statuses verbatim. **Chosen over `enum`** because (a) string-literal unions are zero-runtime and JSON-safe, (b) they round-trip through SQLite TEXT columns without conversion, (c) TS `enum` carries runtime objects that conflict with the FP rule (and likely fire `eslint-plugin-functional` rules). Documented in a doc-comment on the type.
- `const BOOKING_STATUSES: readonly BookingStatus[]` — array form for iteration.
- `const TERMINAL_STATUSES: ReadonlySet<BookingStatus>` — `{ 'Purchased', 'Cancelled', 'Declined by employee' }`.
- `const TRANSITIONS: ReadonlyMap<BookingStatus, ReadonlySet<BookingStatus>>` — pure data. Terminal statuses → empty set.
- `const TIMEOUTS: ReadonlyMap<BookingStatus, { reminderMs?: number; escalationMs: number; onEscalation: BookingStatus }>` — exposes the timeout table for TBA-27 to consume.
- `canTransition(from, to): boolean` — pure: `TRANSITIONS.get(from)?.has(to) ?? false`.
- `type TransitionDeps = { db: Database; appendAudit: (db, entry) => void; emitSheetSync: (bookingId) => Promise<void>; now: () => Date }`.
- `transition(deps, bookingId, newStatus, reason?): Promise<void>` — orchestrates:
  1. `db.transaction(() => { ... })` (better-sqlite3 sync transactions; throw rolls back).
  2. `SELECT status FROM bookings WHERE id = ?` — throw `InvalidTransitionError` with `from: null` if booking missing.
  3. `!canTransition(from, newStatus)` → throw `InvalidTransitionError`. Rollback discards.
  4. `UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?`. **Only allowed direct UPDATE on `bookings.status` in the codebase.**
  5. `appendAudit(db, { bookingId, from, to: newStatus, reason: reason ?? null, at: now })` — sync, same transaction.
  6. After commit (outside the txn closure): `await deps.emitSheetSync(bookingId)`. Best-effort; failures log but do not roll back the status change.
- `class InvalidTransitionError extends Error` — **the single permitted `class` in the module.** Documented exception to CLAUDE.md rule #1; `Error` subclasses must extend `Error` to preserve `instanceof` + stack capture. Constructor: `{ from: BookingStatus | null; to: BookingStatus; bookingId: string }`. Message: `Invalid transition for booking <id>: <from> → <to>`. Sets `name = 'InvalidTransitionError'`; fields readonly public.

### `src/services/audit.ts` — verify/extend

Created in TBA-26 as `appendAuditEntry(db, entry)` (sync, fits in a transaction). If TBA-26 ships only an async append, extend it to expose a sync overload. Verify shape at impl; if mismatch, this becomes a small adapter inside `state-machine.ts` rather than a new file.

### `tests/services/state-machine.test.ts` — new

Three layers:

**(a) `canTransition` matrix** — table-driven over all 15² = 225 pairs. `it.each(BOOKING_STATUSES)` computes `expected` from the documented adjacency list and asserts every pair. Failure messages include both statuses.

**(b) `transition()` happy path** — real in-memory better-sqlite3 (per CLAUDE.md "no DB mocks"), seeds a booking, calls `transition()` with a valid edge:
- `bookings.status` updated.
- One row appended to `audit_log` with correct `from`, `to`, `reason`, `at`.
- `emitSheetSync` called exactly once.

**(c) `transition()` invalid edge** — seeds a booking in `Pending`, calls `transition(..., 'Purchased')`:
- Promise rejects with `InvalidTransitionError`.
- Error fields match inputs.
- `bookings.status` still `Pending`.
- `audit_log` count for this booking is 0.
- `emitSheetSync` not called.

### `tests/services/state-machine.terminal.test.ts` — new

- For each status in `TERMINAL_STATUSES`, assert `TRANSITIONS.get(status)?.size === 0`.
- Assert every attempt to move out of a terminal status is rejected (covered by matrix; pinned here).
- Assert `TERMINAL_STATUSES` set equals exactly `{ Purchased, Cancelled, Declined by employee }`.
- Smoke-check on exports — no `forceTransition` / manual-override path in this module.

### `tests/services/state-machine.transaction.test.ts` — new

- Replace `appendAudit` with a stub that throws on first call.
- Call `transition()` with a valid edge.
- Assert: rejects; booking `status` unchanged; audit empty; `emitSheetSync` not called.

## Test plan (TDD order)

Strict TDD. Red → green → refactor, one step at a time.

1. **Define types only.** `BookingStatus` union, `BOOKING_STATUSES`, `TERMINAL_STATUSES`. No behavior. `pnpm typecheck` passes.
2. **Matrix test** against empty `TRANSITIONS`. ~30 valid-edge cases fail.
3. **Populate `TRANSITIONS`.** Matrix goes green.
4. **Happy-path test.** Implement `transition()` with txn → read → validate → update → audit → commit → emit.
5. **Invalid-edge test.** Implement `InvalidTransitionError` and validation throw.
6. **Rollback test.** Confirms better-sqlite3 `db.transaction()` rolls back on audit failure.
7. **Terminal-status test.** Should pass from existing data.

After each step: `pnpm test:run tests/services/state-machine` + `pnpm typecheck`. No advance until green.

## Verification

- `pnpm test:run tests/services/state-machine*.test.ts` — green.
- `pnpm typecheck`, `pnpm lint` — clean.
- **Repo-wide audit for direct status writes.** Via gitnexus:
  - `mcp__gitnexus__cypher` query: find call sites or strings matching `UPDATE bookings SET status` whose containing file is NOT `src/services/state-machine.ts`. Expected: zero rows. Document the Cypher in the PR description.
  - Fallback: `grep -rE "UPDATE\s+bookings\s+SET\s+status|bookings\.status\s*=" src/ | grep -v 'src/services/state-machine.ts'` — must be empty.
- `state-machine-reviewer` subagent on the diff — no findings.
- Manual REPL smoke: drive a booking `Pending → Awaiting confirmation → Searching → Awaiting employee → Awaiting purchase → Purchased`; confirm audit log has 5 rows; `emitSheetSync` called 5 times.

## Locked decisions (user, 2026-05-14)

1. **`+1 — manual handling`** — terminal-pending in `transition()`. Placed in a separate `MANUAL_HANDLING_STATUSES = new Set(['+1 — manual handling'] as const)`, distinct from `TERMINAL_STATUSES`. No outgoing edges in `TRANSITIONS`. Coordinator action via the future `forceTransition` is the only escape. Product clarification still required to confirm eventual edges — recorded as a known open question against the epic.
2. **Manual override for `Declined by employee`** — NOT in this ticket. Filed as a follow-up: `src/services/state-machine-override.ts` exporting `forceTransition(deps, bookingId, newStatus, { force: true, reason: string })` with a louder audit entry (`override: true`). Track 1 ships only the validated `transition()` path.

## Risks / open questions

1. **Reason-required edges.** Some transitions intuitively need a non-empty `reason` (`* → Escalated`, `* → Cancelled`). AC silent. Keep `reason` optional in v1; add `REASON_REQUIRED_EDGES` data table in v2 once we see real audit needs.
2. **Sheet-sync trigger contract.** Track 2 owns the integration. Track 1 wiring supplies a no-op `(bookingId) => Promise<void>` that logs.
3. **`appendAudit` shape mismatch with TBA-26.** If TBA-26 ships async-only, we cannot call it inside a sync better-sqlite3 transaction. Confirm at impl step 4; adapt by adding a sync overload in TBA-26's `queries.ts` (preferred) or inlining the audit INSERT (less clean).
4. **Timeout table consumer.** `TIMEOUTS` is data for TBA-27 at scheduler boot. Either landing order is safe — modules are decoupled by data.

## Out of scope

- Google Sheets sync (Track 2 / TBA-19).
- Slack status-change notifications (Track 2).
- BullMQ timeout job wiring (TBA-27 — `TIMEOUTS` data contract defined here; scheduling lives there).
- `forceTransition` / manual override (follow-up ticket).
- Reason-required edges enforcement (v2).
- `+1 — manual handling` outgoing edges (pending product clarification).
