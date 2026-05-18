# Plan: TBA-36 — Coordinator T1 Verification Tooling

## Goal

Ship `pnpm visa:verify`: a tiny CLI that lists unverified visa rows for the top-N most-booked routes and lets the coordinator T1-verify them from Slack. Default `--top-n=50`. When `bookings` is empty, fall back to the cross-product of currently known employee passport countries `(US, MX, PT, ES, FR, DE, NO, TR, UA, PL, BY, RS)`.

Slack flow: agent posts one row card per candidate with two buttons — `Verify` and `Wrong`. `Verify` writes `verified_by_human = 1`, `source = 'manual:{slackUserId}'`, `last_verified_at = now`. `Wrong` logs + posts a thread reply ("review needed by <userId>") — no auto-quarantine, no DB mutation. Coordinator handles out of band.

Satisfies all four AC bullets under TBA-36 in `docs/specs/2026-05-18-visa-rules-dataset.md` lines 256–267.

## Scope (and non-scope)

In:

- `src/cli/visa-verify.ts` — entry, `argv` parsing, deps wiring, orchestration.
- `src/cli/visa-verify/candidates.ts` — pure: derive top-N candidate `(passport, destination)` pairs from bookings, plus fallback cross-product.
- `src/cli/visa-verify/destination.ts` — pure: resolve booking `destination` free-text to ISO2 via `AIRPORT_CATALOGUE` (skip pairs that don't resolve).
- `src/cli/visa-verify/format.ts` — pure stdout formatter for the CLI listing.
- `src/db/visa-rules-verify.ts` — `markVisaRuleVerified(db, passport, destination, slackUserId, now)` — sole module allowed to flip `verified_by_human`.
- `src/integrations/slack-actions-visa.ts` — Block Kit row card builder + standalone `app.action()` registration for `visa:verify` / `visa:wrong` action IDs.
- `package.json` script: add only `"visa:verify": "tsx src/cli/visa-verify.ts"`.
- Tests under `tests/cli/visa-verify/`, `tests/db/`, and `tests/integrations/`.

Out:

- Touching `src/integrations/slack-events.ts` — the existing dispatcher is hardcoded around booking actions; new visa action IDs live in their own module that calls `app.action(regex)` directly.
- Touching `src/agents/compliance/*` (TBA-38).
- Touching `src/cli/visa-refresh.ts` or its subdir (TBA-37).
- Touching `src/services/visa-ingest/*` source files (TBA-33).
- Pagination, "skip", "next batch" controls. Coordinator scrolls Slack.
- Persistent CLI state beyond what `visa_rules` already holds.
- Fancy CLI library (`commander`, `yargs`). Plain `process.argv`.
- Auto-quarantine on `Wrong`. Log + thread reply only.

## CLI flag surface

`process.argv` parsing, long flags only.

| Flag | Behaviour |
|---|---|
| `--top-n=N` | Override default 50. Must be a positive int. |
| `--passports=US,UA,DE` | Optional iso2 override for the fallback list. Ignored when bookings exist. |
| `--dry-run` | Print candidates to stdout, do NOT post to Slack. Default mode if `VISA_VERIFY_NOTIFY_CHANNEL` is unset. |
| `--help`, `-h` | Print usage and exit 0. |
| Unknown flag | Print usage and exit 2. |

Exit codes: `0` success, `1` DB / Slack error, `2` argv error.

## Candidate derivation (pure)

`buildCandidates(deps): readonly Candidate[]` where:

```ts
type Candidate = Readonly<{
  passportCountry: string;   // ISO2
  destinationCountry: string; // ISO2
  bookingCount: number;       // 0 for fallback cross-product
  existingRow: VisaRuleRow | null;
}>;
```

Algorithm:

1. `SELECT passport_country, destination FROM bookings` → group + count by `(passport_country, resolvedDestination)`.
2. `resolvedDestination` = airport-resolver lookup on `destination` text → take `entry.country` (ISO2). Skip rows where the resolver doesn't return an entry — we don't guess.
3. Filter: drop pairs where `(passport, destination)` already has `verified_by_human = 1` in `visa_rules`.
4. Sort descending by `bookingCount`, take top-N.
5. If the resulting list is empty (bookings table empty or all already verified), build the cross-product of the seed passport list × itself **minus self-pairs**, drop already-T1-verified ones, sort lexicographically by `(passport, destination)`, take top-N.

Seed passport list (per spec line 11 and 265): `US, MX, PT, ES, FR, DE, NO, TR, UA, PL, BY, RS`. Single source — re-uses the list from `src/cli/visa-refresh/passports.ts` if TBA-37 ships first; otherwise defined locally and consolidated in a follow-up. To keep parallel-safe, TBA-36 defines it locally in `candidates.ts` and accepts the duplication for now.

## Slack row card shape

One `chat.postMessage` per candidate to `VISA_VERIFY_NOTIFY_CHANNEL`. Block Kit:

```
*Visa rule verification* — UA → TR
• Requirement: visa_free (max 90 days)
• Source: wikipedia
• Bookings on this route: 7
• Existing row: auto-verified, last seen 2026-05-12

[ ✅ Verify ]  [ ❌ Wrong ]
```

Button `value` is JSON `{"p":"UA","d":"TR"}` (≤ 2 000 chars limit, stays well under). Action IDs:

- `visa:verify` → flips `verified_by_human = 1`, `source = 'manual:{userId}'`, `last_verified_at = now`. Posts an ephemeral confirmation reply in the thread.
- `visa:wrong` → logs `{event: 'visa.verify.wrong', userId, p, d}`, posts a thread reply: "Marked for coordinator review by <@userId>". No DB change.

If the row is missing (no existing rule), the card shows "Existing row: *none*" and the verify button is hidden — there's nothing to mark; coordinator should add manually via TBA-37/manual upsert.

## Files

All files ≤ 200 LOC, strict FP, no inline comments.

### Created

| Path | Purpose | Approx LOC |
|---|---|---|
| `src/cli/visa-verify.ts` | argv parse, wire deps, orchestrate listing + Slack posts | ~140 |
| `src/cli/visa-verify/candidates.ts` | pure: top-N from bookings + fallback cross-product | ~110 |
| `src/cli/visa-verify/destination.ts` | pure: resolve booking destination string → ISO2 | ~40 |
| `src/cli/visa-verify/format.ts` | pure stdout formatter for `--dry-run` | ~60 |
| `src/db/visa-rules-verify.ts` | `markVisaRuleVerified` — single-purpose write | ~50 |
| `src/integrations/slack-actions-visa.ts` | row-card blocks + standalone `app.action()` registration | ~140 |
| `tests/cli/visa-verify/candidates.test.ts` | top-N sort + fallback + dedup | ~140 |
| `tests/cli/visa-verify/destination.test.ts` | resolver shim, skips unknown | ~50 |
| `tests/cli/visa-verify/format.test.ts` | listing snapshot | ~50 |
| `tests/db/visa-rules-verify.test.ts` | mark sets verified_by_human, source, last_verified_at | ~80 |
| `tests/integrations/slack-actions-visa.test.ts` | dispatcher + button-card builder | ~150 |
| `docs/plans/tba-36-verify-cli.md` | this plan | — |

### Modified

| Path | Change |
|---|---|
| `package.json` | Add one script line: `"visa:verify": "tsx src/cli/visa-verify.ts"`. |
| `src/config/env.ts` | Add `VISA_VERIFY_NOTIFY_CHANNEL: z.string().min(1).optional()`. |
| `.env.example` | Document `VISA_VERIFY_NOTIFY_CHANNEL` under "Optional". |

No other file in the repo is touched. `slack-events.ts` is NOT modified (parallel-safety with future Slack work).

## Tests

Strict TDD. Each test file fails on first commit, then implementation makes it green.

### `tests/cli/visa-verify/candidates.test.ts`

- empty bookings → fallback cross-product, excludes self-pairs, sorted lexicographically.
- bookings present → grouped by `(passport, destinationCountry)`, count = number of rows, sorted desc.
- destination string unresolvable → pair excluded.
- candidate already T1-verified → excluded.
- `--top-n=3` → exactly 3 rows.
- mixed: bookings produce 2 candidates, top-N=5 → 2 rows (no padding from fallback).

### `tests/cli/visa-verify/destination.test.ts`

- `"Lisbon"` → `PT`.
- `"Antalya"` → `TR`.
- `"Made-up City"` → `null`.

### `tests/cli/visa-verify/format.test.ts`

- empty list → "no candidates" stdout line.
- N candidates → header + one line per candidate with `passport→destination requirement bookings=N` shape.

### `tests/db/visa-rules-verify.test.ts`

- existing row, `verified_by_human = 0` → flip to 1, `source = 'manual:U42'`, `last_verified_at = now`.
- missing row → throws `Error('visa rule not found')`. (Coordinator adds via refresh CLI.)
- existing row, already `verified_by_human = 1` → idempotent re-flip; `last_verified_at` updates; `source` updates to the new user (records latest verifier).

### `tests/integrations/slack-actions-visa.test.ts`

- `buildVerifyCardBlocks(candidate)` includes the two buttons with correct action IDs and JSON payload values; "Wrong" only, no "Verify", when `existingRow === null`.
- `registerVisaActionHandlers(app, deps)`:
  - registers one `app.action(/^visa:(verify|wrong)$/)` callback.
  - on `visa:verify`: calls `markVisaRuleVerified(db, p, d, userId, now)` exactly once, posts a thread reply with the success message.
  - on `visa:wrong`: does NOT touch DB, posts a thread reply "Marked for review by <@U…>".
  - on unparseable payload: logs warn, no throw, no DB call.
  - on `markVisaRuleVerified` throw: logs error, posts "Failed: <msg>" reply, does NOT propagate.

## TDD order

1. `candidates.ts` — red tests for empty + populated + sort. Implement. Green.
2. `destination.ts` — red, implement. Green.
3. `format.ts` — red, implement. Green.
4. `visa-rules-verify.ts` — red tests for flip/missing/idempotent. Implement. Green.
5. `slack-actions-visa.ts` — red tests for card builder + dispatcher. Implement. Green.
6. `visa-verify.ts` orchestrator — write smoke test for `runVerify()` with stubs; implement argv + orchestration. Green.
7. `pnpm typecheck` + `pnpm test:run`. Both green.
8. Update `package.json` + `env.ts` + `.env.example`. Re-run.

## Verification

- `pnpm typecheck` clean.
- `pnpm test:run` all green.
- `git status` clean.
- Smoke: not run (requires real Slack). Covered by integration test with fake Slack app.

## Risks / open questions

1. **Booking `destination` is free-text, not ISO2.** Mitigated by reusing `AIRPORT_CATALOGUE.country` via the airport-resolver. Unresolvable destinations are silently skipped — better than guessing.
2. **`verified_by_human` flips are write paths bypassing `state-machine`.** State machine only governs `bookings.status` writes (CLAUDE.md domain rule #3). `visa_rules` has no state machine — direct upsert is the existing pattern in `src/db/visa-rules-ingest.ts`.
3. **Action IDs collide with existing `SLACK_ACTIONS`?** No — those are `booking:*` / `flight:*`. New IDs are `visa:verify` / `visa:wrong`.
4. **Race: two coordinators click `Verify` simultaneously.** Last writer wins; both clicks succeed; audit is the Slack thread. Acceptable at 10 users/week.
5. **Top-N=50 may post 50 messages in a burst.** Slack rate limit is ~1 msg/sec to a channel; CLI awaits sequentially with a 1 s pause between posts. Trivial at this scale.

## Out of scope

- Pagination, "next batch" UI — coordinator scrolls Slack.
- Auto-quarantine on `Wrong`.
- Modifying `slack-events.ts` (parallel-safe).
- Sheets sync of `visa_rules` changes (no sheet for visa rules exists).
- BullMQ or cron scheduling.
- Compliance-agent disclaimer / tier rendering — TBA-38.
