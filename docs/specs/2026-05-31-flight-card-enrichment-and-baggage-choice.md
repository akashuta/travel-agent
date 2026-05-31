# Flight-card enrichment + employee baggage choice + visa E2E

> **Status:** design approved 2026-05-31. **Branch of record:** `main` (HEAD `ce025f7`).
> **Source of truth for scope:** `Travel_Booking_Agent_Epic_v3.md`.
> **Companion plan:** `docs/plans/2026-05-31-flight-card-enrichment-and-baggage-choice.md`.

## 1. Problem

When we present flight options to the employee, the card under-informs:

1. **No flight times.** Duffel already returns `departing_at` / `arriving_at`, and the
   mapper already stores them (`DuffelOptionSummary.outboundDeparture/Arrival`,
   `returnDeparture/Arrival`, plus per-segment arrays) into `flight_search_summaries`
   (`depart_at` / `arrive_at` and the full `raw_summary_json`). They are simply never
   copied into the `FlightOption` state type, so the card cannot show them. ("DAFLAB"
   in the request is a dictation of "Duffel" — confirmed zero matches in repo/epic.)
2. **Baggage is a placeholder.** `toOptionBlock` hardcodes `baggageLabel: 'see itinerary'`
   even though `DuffelOptionSummary.carryOnIncluded` / `checkedBagsIncluded` exist. The
   epic (L829) requires per-option baggage.
3. **The employee cannot choose baggage.** Baggage is coordinator-set at intake (Sheets)
   and immutable. The request adds an employee "with / without luggage" control **on the
   options card**, triggering a fresh Duffel search.

Visa-required behaviour also lacks E2E coverage (only unit-level today).

## 2. Goals / non-goals

**Goals**
- Show departure/arrival local times + real baggage on the employee options card.
- Enrich the coordinator "Purchase required" card with the same flight detail.
- Let the employee toggle **With luggage / Without luggage** on the options card; a change
  runs a fresh Duffel search and re-renders the card, **without a status change**.
- Add a full visa-required E2E suite.
- Stay merge-compatible with the in-progress TBA-39 visa stack.

**Non-goals (YAGNI)**
- No revival of `Change details` / `None of these` (deferred "free-text slice").
- No changes to TBA-38 visa messaging (`employee-visa.ts` / `coordinator-visa.ts` already
  on `main`); no baking the PENDING disclaimer copy — always via `disclaimerLine()`.
- No per-segment baggage selection; the toggle is one choice applied to both legs.
- No new BullMQ queue (do not touch the 8→9 queue count TBA-39 owns).

## 3. Key design decision — status-neutral re-search

We are in `Awaiting employee` when the toggle is clickable, which means visa/price already
passed (and a visa escalation may have been **approved** by the coordinator). Re-running the
graph pipeline (`Awaiting employee → Searching → compliance`) would **re-escalate visa and
lose that approval**, plus post duplicate coordinator cards.

Therefore the luggage toggle does **not** change status and does **not** re-run compliance.
The action handler:
1. writes `baggageOutbound` (+ `baggageReturn`) via `updateBookingFields` (not a status write —
   `status` is absent from `PATCH_FIELD_MAP`, so the state-machine rule holds);
2. runs a fresh Duffel search via an extracted **search core** (params → Duffel → sanitise →
   filter → rank → persist new `flight_searches` + `flight_search_summaries`);
3. re-sends the enriched options card via the same employee-DM port `presentation.send` uses.

Status stays `Awaiting employee` throughout. No new state-machine edge is introduced.

**Zero-result behaviour:** if the fresh search returns no options, do **not** change status and
do **not** escalate. Send the employee a one-line note in-thread — "No flights matched that
baggage option — keeping your previous options" — and re-render the **previous** options card
(the prior search summaries remain the active set). The previous set always exists because the
toggle lives on an already-rendered options card.

## 4. Components & data flow

### 4.1 Carry flight times + baggage to the card (Stage 0)
- `FlightOption` (`src/graph/state.ts`): add `departAt`, `arriveAt`, `departIata`, `arriveIata`
  (ISO strings / IATA), `carryOnIncluded`, `checkedBagsIncluded` (booleans). Additive; default
  to `null`/`false` so existing persisted `flight_options` JSON rows stay valid.
- `summaryToFlightOption` (`src/agents/search/shared.ts`): populate the new fields from
  `DuffelOptionSummary`.
- `reconstructOptions` (`src/agents/presentation/apply.ts`): on resume it currently rebuilds
  `FlightOption` with `durationMinutes=0` / `summary=''`. Rebuild from `raw_summary_json` so the
  card is identical before and after a button click.

### 4.2 Enriched cards (Stage 1)
- `FlightOptionBlock` (`src/integrations/slack-blocks.ts`): add time + baggage fields.
- `toOptionBlock` (`src/agents/presentation/blocks.ts`): render `HH:MM → HH:MM` (local airport
  time), duration, stops, real baggage label, price, visa note.
- Human-readable baggage: `carry-on → "Carry-on"`, `checked → "Checked bag"`, `none →
  "No checked baggage"`; per-option label derived from the offer's `carryOnIncluded` /
  `checkedBagsIncluded`.
- Coordinator "Purchase required" card (`src/agents/purchase/blocks.ts`,
  `buildCoordinatorPurchaseBlocks`): add departure/arrival times + baggage to the flight detail.
- All Duffel-origin strings continue through `sanitize.ts`. Block Kit best practice: header +
  fielded sections + dividers + context footer.
- **200-line cap:** `slack-blocks.ts` (154) will overflow — extract `SLACK_ACTIONS` into a new
  `src/integrations/slack-action-ids.ts` to make room before adding fields.

### 4.3 Baggage toggle + re-search (Stage 2)
- New action ids `flight:bag_with` / `flight:bag_without` in the action-id module; rendered as a
  button pair on the options card (Block Kit messages support buttons, not radio/select).
- New `SlackActionHandlers` slot (e.g. `onLuggageChange`) wired in `slack-inbound.ts` /
  `wire-agents.ts`, modelled on `onPickOption` but **without `resumeBooking`** (status-neutral).
- Extract a reusable **search core** from the search agent (`src/agents/search/**`):
  `buildParams → duffel.search → toSummary → filterSummaries → rank → persist`, returning ranked
  summaries / `FlightOption[]` with **no** status transition and **no** compliance. The graph
  search node and the toggle handler both call it.
- New agent method `presentation.applyLuggageChange(state, choice)`: update baggage in DB →
  run search core → on results re-send enriched card; on zero results apply §3 zero-result path.
- Drift guard: ignore the toggle (log + no-op) unless `status === 'Awaiting employee'`.
- **Sheets sync:** add `baggageOutbound` / `baggageReturn` to `AGENT_WRITABLE_COLUMNS`
  (`src/integrations/sheets-schema.ts`) so the employee's choice reflects back into the
  coordinator's Google Sheet (otherwise SQLite and the sheet diverge on baggage).

### 4.4 Visa-required E2E (Stage 3 — independent)
New e2e file seeding real `visa_rules` rows (correct `source`: `wikipedia` / `group_rule:*` /
`manual:*`) and driving `Searching → runVisaStep`:
- `visa_required` → coordinator card → **Approve** → `Awaiting employee` + options DM;
- **Decline** → `Cancelled` + coordinator DM;
- 48h **timeout** (`visaTimeoutTick`) → `Escalated`;
- **`unknown`** → `Escalated` + coordinator DM.

Override the default `sherpa` fake (it returns `unknown` — tests that don't override silently
land in `Escalated`). Reuse `freshTempDb`, `insertVisaRule`, `sampleBooking`, `seedSearch`,
`buildGraph`/`buildResumeBooking`, `realTransition` from existing e2e harnesses.

## 5. Error handling
- Zero search results after toggle → §3 (note + keep previous options; no status change).
- Duffel error during re-search → log, keep previous options, employee note "couldn't refresh —
  showing previous options"; no status change.
- Re-clicked/stale toggle when status has advanced → drift-guard no-op (logged).

## 6. Testing
- Unit: mapper field population (Stage 0); block structure for employee + coordinator cards
  (Stage 1); toggle handler (DB updated → search core invoked → card re-sent), zero-result path,
  drift guard (Stage 2).
- E2E: full visa-required matrix (Stage 3); plus a card-enrichment assertion in an existing
  presentation e2e.
- Verification before completion: `pnpm typecheck`, `pnpm test:run`, `secrets-and-pii-auditor`
  (integration/Slack changes), `gitnexus_detect_changes` before commit. `state-machine-reviewer`
  only if transitions change — by design they do not.

## 7. TBA-39 compatibility checklist
- Do not add/alter BullMQ queues or the queue count.
- Do not duplicate or restructure `employee-visa.ts` / `coordinator-visa.ts`; never hardcode the
  disclaimer copy (`disclaimerLine()` only).
- E2E seeds use the migration-0004 `visa_rules` column set and valid `source` prefixes.
- Don't hardcode the 12-passport demonym list; TBA-39 expands it.

## 8. Open items (non-blocking)
- Time-zone display: show local airport time (per epic "departure/arrival times+airports");
  format `HH:MM` with the airport IATA next to it.
- Round-trip toggle sets both outbound and return baggage to the chosen value.
