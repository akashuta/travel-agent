# Flight-card Enrichment + Baggage Choice + Visa E2E — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Always:** read the named file before editing; run `gitnexus_impact({target, direction:"upstream", repo:"travel-agent"})` before modifying a symbol; obey CLAUDE.md (functional only, no mutation, no inline comments, ≤200 lines/file, exact-version deps). A repo hook runs `pnpm typecheck` after each `.ts` edit.

**Goal:** Show flight times + real baggage on the employee options card and the coordinator purchase card, let the employee toggle With/Without luggage (status-neutral fresh Duffel search), and add a full visa-required E2E suite.

**Architecture:** The data already exists in `DuffelOptionSummary` / `flight_search_summaries`; Stage 0 carries it into `FlightOption`. Stages 1–2 render it and add a status-neutral re-search behind a Slack button (no state-machine change, no compliance re-run). Stage 3 is an independent visa E2E suite. Spec: `docs/specs/2026-05-31-flight-card-enrichment-and-baggage-choice.md`.

**Tech Stack:** TypeScript (NodeNext, strict), LangGraph.js, Slack Bolt (Block Kit), Duffel, better-sqlite3, Vitest, pino.

**Two parallel tracks (see Execution Handoff):**
- **Track A (Tasks 1–8):** card enrichment + baggage toggle. Sequential — shares `state.ts`, `slack-blocks.ts`, `presentation/blocks.ts`.
- **Track B (Task 9):** visa-required E2E. Independent — only adds a test file + seed helpers.

---

## File Structure

**Create**
- `src/integrations/slack-action-ids.ts` — extracted `SLACK_ACTIONS` registry (frees room under the 200-line cap; adds luggage ids).
- `tests/agents/presentation/options-card.test.ts` — employee card structure (times + baggage).
- `tests/agents/presentation/luggage-toggle.test.ts` — toggle handler + zero-result + drift guard.
- `tests/agents/search/search-core.test.ts` — extracted search-core unit.
- `tests/e2e/visa-required-e2e.test.ts` — Track B visa matrix.

**Modify**
- `src/graph/state.ts` — `FlightOption` gains time + baggage fields.
- `src/agents/search/shared.ts` — `summaryToFlightOption` populates new fields.
- `src/agents/presentation/apply.ts` — `reconstructOptions` rebuilds full fields from `raw_summary_json`.
- `src/integrations/slack-blocks.ts` — re-export from `slack-action-ids.ts`; `FlightOptionBlock` + `optionSection` gain time/baggage.
- `src/agents/presentation/blocks.ts` — `toOptionBlock` renders times + real baggage; renders luggage toggle row.
- `src/agents/purchase/blocks.ts` — `buildCoordinatorPurchaseBlocks` gains times + baggage.
- `src/agents/search/*` — extract `runSearchCore` reused by the graph node and the toggle.
- `src/agents/presentation/index.ts` — add `applyLuggageChange`; extend `PresentationAgent` / `PresentationDeps`.
- `src/integrations/slack-events.ts` — `SlackActionHandlers` gains `onLuggageChange`; dispatch the new ids.
- `src/integrations/slack-inbound.ts` / `src/integrations/wire-agents.ts` — wire `onLuggageChange` (no `resumeBooking`).
- `src/integrations/sheets-schema.ts` — add baggage to `AGENT_WRITABLE_COLUMNS`.

---

## Track A

### Task 1: Carry flight times + baggage flags into `FlightOption`

**Files:**
- Modify: `src/graph/state.ts` (`FlightOption` type)
- Modify: `src/agents/search/shared.ts` (`summaryToFlightOption`)
- Modify: `src/agents/presentation/apply.ts` (`reconstructOptions`)
- Test: `tests/agents/search/shared.test.ts` (add cases; create if absent)

- [ ] **Step 1 — Read first.** Read `src/graph/state.ts` (`FlightOption`, `BaggageType`), `src/agents/search/shared.ts` (`summaryToFlightOption`, `buildSummaryRow`, `loadPersistedFlightOptions`), `src/integrations/duffel-mapper.ts` (`DuffelOptionSummary` fields: `outboundDeparture`, `outboundArrival`, `outboundSegments`, `carryOnIncluded`, `checkedBagsIncluded`), `src/agents/presentation/apply.ts` (`reconstructOptions`).

- [ ] **Step 2 — Failing test:** in `tests/agents/search/shared.test.ts`, assert `summaryToFlightOption(summary)` copies `departAt`, `arriveAt`, `departIata`, `arriveIata`, `carryOnIncluded`, `checkedBagsIncluded` from a sample `DuffelOptionSummary`.

- [ ] **Step 3 — Run:** `pnpm vitest run tests/agents/search/shared.test.ts` → FAIL (fields undefined).

- [ ] **Step 4 — Implement:** add the optional fields to `FlightOption` (default `null` for ISO/IATA strings, `false` for the booleans so existing `flight_options` JSON stays valid), and populate them in `summaryToFlightOption` from the summary's outbound endpoints + baggage flags.

- [ ] **Step 5 — Reconstruct parity:** update `reconstructOptions` so the DB-fallback path fills the same fields (and a real `summary`/`durationMinutes`) from `raw_summary_json` instead of `durationMinutes=0`/`summary=''`.

- [ ] **Step 6 — Run:** `pnpm vitest run tests/agents/search/shared.test.ts` and `pnpm typecheck` → PASS/clean.

- [ ] **Step 7 — Commit:** `git commit --no-gpg-sign -m "feat(search): carry flight times + baggage flags into FlightOption"`

### Task 2: Extract `SLACK_ACTIONS` into its own module (cap headroom)

**Files:**
- Create: `src/integrations/slack-action-ids.ts`
- Modify: `src/integrations/slack-blocks.ts` (import + re-export `SLACK_ACTIONS`)
- Test: existing suites that import `SLACK_ACTIONS` must still pass.

- [ ] **Step 1 — Read** `src/integrations/slack-blocks.ts` (the `SLACK_ACTIONS` frozen object + `pickOption`).
- [ ] **Step 2 — Move** the `SLACK_ACTIONS` object (and `pickOption` helper) verbatim into `slack-action-ids.ts`; `export const SLACK_ACTIONS = Object.freeze({...})`.
- [ ] **Step 3 — Re-export** from `slack-blocks.ts`: `export { SLACK_ACTIONS } from './slack-action-ids'` so existing import sites are unaffected.
- [ ] **Step 4 — Run:** `pnpm typecheck` and `pnpm vitest run tests/integrations` → clean/PASS.
- [ ] **Step 5 — Commit:** `git commit --no-gpg-sign -m "refactor(slack): extract SLACK_ACTIONS to slack-action-ids"`

### Task 3: Enrich the employee options card (times + baggage)

**Files:**
- Modify: `src/integrations/slack-blocks.ts` (`FlightOptionBlock`, `optionSection`)
- Modify: `src/agents/presentation/blocks.ts` (`toOptionBlock`)
- Test: `tests/agents/presentation/options-card.test.ts`

- [ ] **Step 1 — Read** `src/agents/presentation/blocks.ts` (`toOptionBlock`, `buildSendBlocks`) and `slack-blocks.ts` (`FlightOptionBlock`, `optionSection`, `section`, `actionsRow`).
- [ ] **Step 2 — Failing test:** build options from a `FlightOption` with `departAt`/`arriveAt`/IATA + `checkedBagsIncluded:true`; assert the rendered mrkdwn contains a `HH:MM → HH:MM` time line with the IATA codes and a `Checked bag` baggage line (not `see itinerary`).
- [ ] **Step 3 — Run:** `pnpm vitest run tests/agents/presentation/options-card.test.ts` → FAIL.
- [ ] **Step 4 — Implement:** add `timeLabel`, `departIata`, `arriveIata`, `baggageLabel` (derived) to `FlightOptionBlock`; in `toOptionBlock` format local `HH:MM` from `departAt`/`arriveAt`, map baggage flags to `Carry-on` / `Checked bag` / `No checked baggage`; render an added field line in `optionSection`. Keep visa note behaviour unchanged.
- [ ] **Step 5 — Run:** test + `pnpm typecheck` → PASS/clean. If `slack-blocks.ts` exceeds 200 lines, move `FlightOptionBlock` + `optionSection` into `slack-action-ids.ts`'s sibling or a new `slack-option-block.ts`.
- [ ] **Step 6 — Commit:** `git commit --no-gpg-sign -m "feat(slack): show flight times + real baggage on employee options card"`

### Task 4: Enrich the coordinator "Purchase required" card

**Files:**
- Modify: `src/agents/purchase/blocks.ts` (`buildCoordinatorPurchaseBlocks`)
- Test: `tests/agents/purchase/blocks.test.ts` (add a case; create if absent)

- [ ] **Step 1 — Read** `src/agents/purchase/blocks.ts` and how `buildCoordinatorPurchaseBlocks` receives the fresh offer (`fresh.summary`, carrier, price). Confirm the fresh offer carries times/baggage (from the refreshed `DuffelOptionSummary`); if not, thread them through from the refresh result.
- [ ] **Step 2 — Failing test:** assert the coordinator purchase card includes a departure/arrival time line and a baggage line for the confirmed flight.
- [ ] **Step 3 — Run:** `pnpm vitest run tests/agents/purchase/blocks.test.ts` → FAIL.
- [ ] **Step 4 — Implement:** add the time + baggage lines (sanitised) to the detail section; keep the "enter card + passport off-system" copy and `Mark purchased` button.
- [ ] **Step 5 — Run + Commit:** tests + typecheck PASS → `git commit --no-gpg-sign -m "feat(slack): show flight times + baggage on coordinator purchase card"`

### Task 5: Extract a status-neutral search core

**Files:**
- Modify: `src/agents/search/*` (locate the search node; extract `runSearchCore`)
- Test: `tests/agents/search/search-core.test.ts`

- [ ] **Step 1 — Read** the search agent (`src/agents/search/index.ts` + `build-params.ts`, `filter-sort.ts`, `shared.ts`, `src/integrations/duffel.ts`) to find the params→Duffel→map→filter→rank→persist sequence currently embedded in the node.
- [ ] **Step 2 — Failing test:** `runSearchCore(deps, booking)` returns ranked `FlightOption[]` + persists a `flight_searches` row and `flight_search_summaries`, with **no** status transition (assert `deps.transition` not called) and **no** compliance call. Use existing search fakes.
- [ ] **Step 3 — Run:** `pnpm vitest run tests/agents/search/search-core.test.ts` → FAIL.
- [ ] **Step 4 — Implement:** extract `runSearchCore` as a pure function returning `{ options, summaries, searchId, count }`; refactor the graph search node to call it then apply its existing status transition / compliance routing (behaviour-preserving — existing search tests must stay green).
- [ ] **Step 5 — Run:** `pnpm vitest run tests/agents/search` + `pnpm typecheck` → PASS/clean.
- [ ] **Step 6 — Commit:** `git commit --no-gpg-sign -m "refactor(search): extract status-neutral runSearchCore"`

### Task 6: Luggage toggle action ids + card row

**Files:**
- Modify: `src/integrations/slack-action-ids.ts` (`bagWith`, `bagWithout`)
- Modify: `src/agents/presentation/blocks.ts` (`buildSendBlocks` renders the toggle row)
- Test: `tests/agents/presentation/options-card.test.ts` (extend)

- [ ] **Step 1 — Add ids:** `bagWith: 'flight:bag_with'`, `bagWithout: 'flight:bag_without'` to `SLACK_ACTIONS`.
- [ ] **Step 2 — Failing test:** assert the options card renders a button pair (With luggage / Without luggage) carrying `value = bookingId`, with the current choice visually indicated.
- [ ] **Step 3 — Run:** test → FAIL.
- [ ] **Step 4 — Implement:** add a second `actionsRow` (or extend the existing one) with the two buttons; mark the active one (`primary` style on the current `baggageOutbound`).
- [ ] **Step 5 — Run + Commit:** PASS/clean → `git commit --no-gpg-sign -m "feat(slack): render With/Without luggage toggle on options card"`

### Task 7: `applyLuggageChange` + handler wiring + zero-result

**Files:**
- Modify: `src/agents/presentation/index.ts` (`applyLuggageChange`, `PresentationAgent`, `PresentationDeps`)
- Modify: `src/integrations/slack-events.ts` (`SlackActionHandlers.onLuggageChange`, dispatch)
- Modify: `src/integrations/slack-inbound.ts` / `src/integrations/wire-agents.ts` (wire handler, **no** `resumeBooking`)
- Test: `tests/agents/presentation/luggage-toggle.test.ts`

- [ ] **Step 1 — Read** `src/agents/presentation/index.ts` (`PresentationDeps`, `PresentationQueries`, how `send` DMs the employee), `wire-agents.ts` (`runAndResume`, `deferred`, `buildActionHandlers`), `slack-events.ts` (dispatch map, `optionIndex`).
- [ ] **Step 2 — Failing test (happy):** `applyLuggageChange(state, 'checked')` calls `updateBookingFields(db, id, { baggageOutbound:'checked', baggageReturn:'checked' })`, calls `runSearchCore`, and re-sends the options DM with the new results; status unchanged (`transition` not called).
- [ ] **Step 3 — Failing test (zero-result):** when `runSearchCore` returns 0 options, it sends the employee a "No flights matched that baggage option — keeping your previous options" note and re-renders the **previous** options (loaded via `getLatestSearch`/`getSummariesForSearch`); status unchanged; no escalation.
- [ ] **Step 4 — Failing test (drift guard):** when `status !== 'Awaiting employee'`, `applyLuggageChange` logs and no-ops (no DB write, no search).
- [ ] **Step 5 — Run:** `pnpm vitest run tests/agents/presentation/luggage-toggle.test.ts` → FAIL.
- [ ] **Step 6 — Implement** `applyLuggageChange`; add `onLuggageChange` to `SlackActionHandlers`; dispatch `flight:bag_with`/`flight:bag_without` (parse choice from action_id) in `slack-events.ts`; wire it in `buildActionHandlers` to call `applyLuggageChange` **without** `resumeBooking`.
- [ ] **Step 7 — Run:** tests + `pnpm vitest run tests/integrations` + `pnpm typecheck` → PASS/clean.
- [ ] **Step 8 — Commit:** `git commit --no-gpg-sign -m "feat(slack): employee luggage toggle triggers fresh search, status-neutral"`

### Task 8: Sync baggage choice back to Google Sheets

**Files:**
- Modify: `src/integrations/sheets-schema.ts` (`AGENT_WRITABLE_COLUMNS`)
- Test: `tests/integrations/sheets-schema.test.ts` (or the sync test that asserts writable columns)

- [ ] **Step 1 — Read** `sheets-schema.ts` (`BOOKING_COLUMNS`, `AGENT_WRITABLE_COLUMNS`) and the sheet-sync writer.
- [ ] **Step 2 — Failing test:** assert `baggageOutbound` and `baggageReturn` are in `AGENT_WRITABLE_COLUMNS` and map to the right column letters.
- [ ] **Step 3 — Run → FAIL.**
- [ ] **Step 4 — Implement:** add the two columns to `AGENT_WRITABLE_COLUMNS`. Confirm the sync path writes them on `updateBookingFields` (if sync keys off status only, leave a follow-up note — do not force a status write).
- [ ] **Step 5 — Run + Commit:** PASS → `git commit --no-gpg-sign -m "feat(sheets): sync employee baggage choice back to the booking row"`

---

## Track B

### Task 9: Visa-required E2E matrix

**Files:**
- Create: `tests/e2e/visa-required-e2e.test.ts`
- Read: `tests/graph/coordinator-decisions-e2e.test.ts`, `tests/_fakes/sherpa.ts`, `tests/db/helpers.ts`, `src/db/visa-rules.ts` (`insertVisaRule`), `src/agents/compliance/check.ts`, `src/agents/compliance/coordinator.ts` (`visaTimeoutTick`).

- [ ] **Step 1 — Read** the existing coordinator-decisions e2e harness (`buildGraph`, `buildResumeBooking`, `realTransition`, `sampleBooking`, `seedSearch`) and the sherpa fake (default `unknown`).
- [ ] **Step 2 — Failing test (visa_required → approve):** seed a real `visa_rules` row (`source:'wikipedia'`, `requirement:'visa_required'`) via `insertVisaRule`; drive a booking from `Searching` through `runVisaStep`; assert status `Visa escalation`, a coordinator visa card was sent; then coordinator `coord:visa_approve` → status `Awaiting employee` and employee options DM sent.
- [ ] **Step 3 — Failing test (decline):** from `Visa escalation`, `coord:visa_decline` → status `Cancelled`, coordinator DM sent.
- [ ] **Step 4 — Failing test (timeout):** invoke `visaTimeoutTick` for the booking in `Visa escalation` → status `Escalated`, coordinator DM sent.
- [ ] **Step 5 — Failing test (unknown):** with no seeded rule (or `requirement` resolving to `unknown`), drive `runVisaStep` → status `Escalated`, coordinator DM sent, no employee DM.
- [ ] **Step 6 — Run:** `pnpm vitest run tests/e2e/visa-required-e2e.test.ts` → expected failures first, then implement only test-harness seeding/overrides (no `src/` behaviour changes expected — if a test reveals a real bug, switch to systematic-debugging).
- [ ] **Step 7 — Make green:** override the sherpa fake per case (`ports.sherpa.checkVisa.mockResolvedValueOnce(...)` or rely on the seeded DB row); seed `visa_rules` with valid `source` prefixes only.
- [ ] **Step 8 — Commit:** `git commit --no-gpg-sign -m "test(e2e): visa-required matrix — escalation, approve, decline, timeout, unknown"`

---

## Final verification (after both tracks merge)
- [ ] `pnpm typecheck` clean.
- [ ] `pnpm test:run` green (Redis up).
- [ ] `secrets-and-pii-auditor` on the Slack/integration diff; `state-machine-reviewer` only if transitions changed (they should not).
- [ ] `gitnexus_detect_changes()` confirms only expected symbols/flows touched.
- [ ] Live happy-path run: `pnpm dev`, drive a booking, confirm enriched cards arrive in the employee DM and coordinator channel, exercise the luggage toggle.

## Self-review notes (spec coverage)
- Spec §4.1 → Task 1. §4.2 → Tasks 2–4. §3 + §4.3 → Tasks 5–8 (status-neutral re-search, zero-result, drift guard, sheets sync). §4.4 → Task 9. §7 TBA-39 checklist → Task 9 seed constraints + no queue/visa-block changes across all tasks.
