# Travel Booking Agent — Project Status & Session Handoff

> **Point a new session at this file to load full context.** It records where the
> project stands, what is verified working, what is still stubbed/broken, the key
> code paths, how to run it locally, and the prioritized remaining work.
>
> **Last updated:** 2026-05-31 (session 2, post visa-merge) · **Branch of record:** `main`
> (origin HEAD `9010633` — the **visa stack TBA-32..39 is now merged** — plus one local
> docs commit). · **Source of truth for scope:** `Travel_Booking_Agent_Epic_v3.md`. ·
> **Human-language overview (RU):** `docs/system-overview-ru.md`.
>
> **Session 2 added:** enriched + multi-line Slack cards (flight times, real baggage,
> employee name/title), employee baggage toggle (status-neutral re-search), visa-required
> E2E, Bookings sheet header row at boot, `visaStatus` persistence. Details in §3a.
>
> **Two earlier blockers are now CLEARED:** (1) the Slack `users:read` scope is live after
> the app reinstall — `users.info` returns real name + title (verified: "Artem Kashuta —
> Automation Engineer"), so coordinator cards show name+title instead of the `<@mention>`
> fallback; (2) the **visa subsystem (daily refresh, ingest, country_meta, verify CLI) is
> merged** — see §3b. Full suite on the merged tree: **974 passed / 2 skipped / 0 failures**,
> `pnpm typecheck` clean. Remaining polish in §6.0.

---

## 1. What this is

Internal multi-agent service that automates flight bookings for team offsites.
TypeScript (NodeNext, strict), **LangGraph.js** `StateGraph`, Slack Bolt (socket
mode), **Duffel**, **better-sqlite3** (WAL), **BullMQ + ioredis**, Anthropic SDK,
Google Sheets/Gmail, Fastify, pino, Vitest. **Functional style only** (no classes,
no mutation, pure functions, ≤200 lines/file, exact-version deps) — see `CLAUDE.md`.

**Hard domain rules:** no payment-card data anywhere; no passport data beyond the
2-letter ISO country code; **all booking-status changes go through
`src/services/state-machine.ts`** (validates transition + writes audit + syncs the
sheet in one SQLite transaction); Duffel offers expire in 15–30 min so we store
search params and re-search (`refresh`) at choose/buy time, never reusing an offer id;
external API content is sanitized (`src/utils/sanitize.ts`) before any LLM call.

---

## 2. End-to-end status — VERIFIED WORKING (live run 2026-05-31)

A full happy path was run live against **real Duffel (test mode), real Slack, a real
Google Sheet** (Gmail intentionally deferred). Audit trail recorded:

```
Pending → Awaiting confirmation → Searching → Awaiting employee → Awaiting purchase → Purchased
```

Confirmed end-to-end:
- **Duffel** search (real API call), top-3 ranking, price re-check (`refresh`).
- **Slack DM to employee**: "Trip confirmation" card (Confirm/Change/Not attending),
  then "Flight options" card (Option N / I'll book myself / None of these).
- **Coordinator channel cards + buttons**: Price-flag Approve/Decline, Visa
  escalation Approve/Decline, "Purchase required" → **Mark purchased**, Mark reimbursed.
- **Google Sheets**: `trigger=start` row intake creates a booking; status is synced
  back into the employee's row on every transition.
- **State machine + immutable audit** for every transition.

### Things that work but are NOT yet wired / are stubbed
- **Gmail** confirmation email — `stubGmailPort` (logs only). Real client
  `src/integrations/gmail.ts` exists but is not wired in `boot()`. *(Deferred by request.)*
- **Escalation / reminder graph + job nodes** — `src/agents/escalation.ts`
  (`toCoordinator`, `nudgeCoordinator`), `src/agents/employee-outreach.ts`,
  `src/agents/receipt.ts` are **pure stubs** (log + return `{}`). BullMQ
  reminder/escalation/timeout jobs fire on schedule but their side-effects are no-ops
  (no Slack message, no status change). The specific *visa-unknown* dead-end now
  notifies the coordinator inline (see §3), but the generic escalation nodes are
  still silent.
- **Free-text DM replies** and the **Change details** / **None of these** buttons —
  deferred ("next slice"); they currently no-op (`deferred(...)` in
  `src/integrations/slack-inbound.ts`).
- **LangGraph SQLite checkpointer is NOT passed into the graph.** `setupCheckpointer`
  builds a `SqliteSaver` and probes it but discards it; `buildGraph` is always called
  without a checkpointer and no `thread_id` is ever used. Therefore **graph state does
  NOT persist across a resume** — `resumeBooking` does a fresh `graph.invoke` that
  rebuilds state from the SQLite booking row. Any graph-state field that must survive
  a resume has to be persisted to the booking row explicitly (this is exactly the bug
  fixed for `selectedOption`, see §3.4).
- **`+1 — manual handling`** is a terminal-pending dead-end (no auto exit).
- **`offer-refresh` queue/worker** is dead infrastructure (never enqueued). Some
  `config`-table query helpers are tested but never called at runtime.
- **Identity layer**: no employees table; the audit log writes the raw Slack id.

---

## 3a. What changed THIS session (2026-05-31, session 2 — card UX + identity + sheet + visa)

All on `main` (pushed, HEAD `4028961`). Full suite after: **950 passed / 4 skipped / 0
failures**, `pnpm typecheck` clean, project reviewers (`secrets-and-pii-auditor`,
`state-machine-reviewer`) PASS. Spec/plan: `docs/specs/2026-05-31-flight-card-enrichment-and-baggage-choice.md`,
`docs/plans/2026-05-31-flight-card-enrichment-and-baggage-choice.md`.

1. **Enriched employee "Flight options" card** — each option shows airport city+country
   (IATA), local departure→arrival times, duration, stops, price, REAL baggage. Files:
   `src/agents/presentation/blocks.ts`, `presentation/flight-detail.ts`,
   `src/integrations/slack-blocks.ts`, `src/services/airport-label.ts` (+`country-names.ts`).
2. **Enriched coordinator "Purchase required" card** — employee name+title, city+country
   route, carrier+times, date, price, baggage, `Visa: <label>`, sheet link; removed the
   redundant "No card/passport fields…" sentence. Files: `src/agents/purchase/blocks.ts`,
   `purchase/standard.ts`, `src/services/visa-label.ts`.
3. **Employee baggage toggle** (With/Without luggage) on the options card →
   `presentation.applyLuggageChange` runs a **status-neutral** fresh Duffel search
   (`runSearchCore`, `src/agents/search/core.ts`) and re-renders; zero results → "keeping
   your previous options" note, no status change, no escalation; drift-guard if status left
   `Awaiting employee`. The choice persists AND **syncs back to the Sheet** (`emitSheetSync`
   now also writes baggage). Files: `src/agents/presentation/luggage.ts`,
   `src/integrations/slack-action-ids.ts`, `slack-events.ts`, `slack-inbound.ts`,
   `wire-agents.ts`, `src/services/sheet-sync.ts`.
4. **Employee name+title on ALL coordinator cards** instead of the raw Slack id — new
   `SlackPort.getUserProfile` (`users.info`) + `personLabel`/`fetchPersonLabel`
   (`src/integrations/person-label.ts`). **BLOCKED at runtime: bot lacks `users:read` →
   `users.info` returns `missing_scope`, so cards fall back to `<@mention>` (name only, no
   title). See §6.0.1.**
5. **Visa-required E2E** — `tests/e2e/visa-required-e2e.test.ts` (visa_required → escalation
   → coordinator approve / decline / 48h timeout / unknown), driven by the real SQLite visa
   checker (not the default sherpa fake, which returns `unknown`).
6. **Multi-line card fix** — `section()` ran the whole body through `sanitizeText`, which
   collapsed `\n` to spaces and flattened every card to one line. Now sanitizes **per line**,
   preserving newlines. Fixed the options card, confirmation card, and all section cards.
7. **Bookings sheet header row** — row 1 was empty (no column labels — coordinator couldn't
   tell what was what). `makeEnsureBookingsHeader` (`src/integrations/sheets-header.ts`)
   writes 28 labeled headers at boot when row 1 is blank (idempotent, non-destructive).
   `BOOKING_COLUMN_LABELS` in `sheets-schema.ts`.
8. **visaStatus persistence** — compliance computed `visaStatus` but never wrote it to the
   bookings row; on resume to purchase it was null → coordinator card showed "unverified".
   Now `runVisaStep` persists it via `updateBookingFields` and `purchase.handleStable` reads
   it from the DB. Files: `src/agents/compliance/check.ts`, `compliance/index.ts`,
   `wire-agents.ts`, `purchase/standard.ts`. (Same class as the old `selectedOption` bug.)

## 3b. Visa subsystem (TBA-32..39) — MERGED into main (2026-05-31)

The full visa data pipeline is now on `main` (was a parallel worktree). It keeps the local
`visa_rules` table fresh so the compliance step has real data instead of dead-ending at
"unknown".

- **Schema + data:** `visa_rules` / `transit_rules` (rich columns: `max_stay_days`,
  `passport_validity_months`, `return_ticket_required`, `onward_travel_required`, `source`,
  `source_url`, `verified_by_human`, `notes`), `country_meta` (ISO-3166, seeded at boot via
  `seedCountryMeta`, `src/db/country-meta.ts`), `visa_ingest_pages` (conditional-GET
  fingerprints for incremental skipping).
- **Ingest pipeline:** `src/services/visa-ingest/*` — `fetch` (Wikipedia passport tables,
  conditional GET + content hash), `extract`/`normalize` (LLM via `VISA_INGEST_MODEL`,
  default `claude-haiku-4-5`), `write` (upsert, never overwrites `verified_by_human=1`),
  `expand-group-rules` (treaty blocs from `src/config/visa-groups.yaml`), `quarantine`.
- **Daily refresh:** `visaRefresh` BullMQ queue (now **9 queues**) + scheduler entry runs the
  refresh on `VISA_REFRESH_CRON` (default `0 4 * * *`, UTC); Slack-alert on hard failure.
- **CLIs:** `pnpm visa:refresh` (`src/cli/visa-refresh.ts`), `pnpm visa:verify`
  (`src/cli/visa-verify.ts`, posts verify/wrong cards to `VISA_VERIFY_NOTIFY_CHANNEL`).
- **Tier-aware messaging (TBA-38):** `src/config/visa-disclaimer.ts` (`tierOf`,
  `disclaimerLine` EN+RU, T1/T2/T3), `src/agents/compliance/{employee,coordinator}-visa.ts`.
  The disclaimer copy was marked PENDING HR/legal — confirm before production.
- **New env (all defaulted/optional):** `VISA_INGEST_MODEL`, `VISA_REFRESH_CRON`,
  `VISA_REFRESH_NOTIFY_CHANNEL`, `VISA_VERIFY_NOTIFY_CHANNEL`.

Compatibility with session-2 card work is verified (974 tests pass): the cards still read
`booking.visaStatus` (`required/status/notes`); surfacing the deeper rule fields (max-stay,
passport validity) on the cards is a follow-up (§6.0.6).

**Data state (loaded 2026-05-31): `visa_rules` is populated** — 4675 rules across 84
passports × 196 destinations (visa_free 2666, e_visa 995, visa_required 766, visa_on_arrival
236, no_entry 12; sources: `wikipedia` 3473 + treaty `group_rule:*` ~1200). `transit_rules`
is empty; `country_meta` has 247 rows. **Verified** via the live checker (`buildVisaChecker`
+ `resolveCountry` — the exact agent path): correct for covered pairs — UA→US `visa_required`,
UA→PT `visa_free`, RU→PT `visa_required`, NG→GB `visa_required`, US→FR `visa_free`, US→GB
`e_visa` (UK ETA). Pairs with **no rule** (e.g. GB→US, TH→US) return `confidence=unknown` and
**safely escalate to the coordinator** — the designed fail-safe, but a data-coverage gap (see
§6.0.7), not a logic bug.

## 3c. HR web app (reporting + intake) — 2026-05-31

An authenticated React frontend for HR, **served by the existing Fastify service** (no new
service). It reads live SQLite data and creates bookings through the **same agent flow** the
Google Sheet intake uses. Spec: `docs/specs/2026-05-31-hr-frontend-mvp.md`; plan:
`docs/plans/2026-05-31-hr-frontend-mvp.md`; run instructions: `web/README.md`.

- **Backend (root `src/`):** Better Auth at `/api/auth/*` (own tables via auth migration,
  `src/integrations/auth.ts`), session guard (`src/server/auth-guard.ts`), guarded read+intake
  routes (`src/server/api/{bookings,dashboard,audit}.ts`), SPA static serving
  (`src/server/web-static.ts`, `WEB_DIST_PATH`), reporting helpers (`src/db/reporting.ts`),
  dashboard metric buckets (`src/config/booking-metrics.ts`).
- **Frontend (`web/`):** React 19 + Vite + TanStack Router/Query + Tailwind. Pages: Login,
  Dashboard, Bookings, BookingDetail, NewBooking. pnpm workspace (`pnpm-workspace.yaml`).
- **Auth is invite-only** (signup disabled). Provision: `pnpm web:seed-user <email> <pw> [name]`.
  Requires `BETTER_AUTH_SECRET` in `.env` (auth boot fails without it).
- **Run:** dev = `pnpm dev` (backend :3000) + `pnpm --filter web dev` (:5173, proxies `/api`).
  Served = `pnpm --filter web build` then `pnpm dev` serves `web/dist`. See `web/README.md`.
- **Out of scope (by design):** real ticket purchase (`orders.create`) and **any
  booking-status change from the UI** — status writes stay in `state-machine.ts`. RBAC,
  password-reset email, self-signup, websockets, and retiring the Sheet are all non-goals
  (spec §3). The Google Sheet remains a parallel intake/reporting surface.
- **State:** full suite **1011 passed / 2 skipped**, `pnpm typecheck` clean, `web` smoke test
  (`pnpm --filter web test`) green.

## 3. What changed in the prior session (the branch this file shipped on)

Four bugs were found by the live run and fixed with TDD. Full suite after:
**897 passed / 4 skipped, 0 failures**, `pnpm typecheck` clean, project reviewers
(`state-machine-reviewer`, `secrets-and-pii-auditor`) PASS. GitNexus
`detect_changes` confirmed only the expected symbols/flows were touched (risk reads
"critical" only because these are central happy-path nodes).

1. **Visa lookup used the destination CITY, not an ISO country code.**
   `runVisaStep` called `checkVisa(passport, booking.destination=...'Lisbon')`, but
   `visa_rules.destination_country` is a 2-letter code (`z.string().length(2)`), so it
   *never* matched → every city destination resolved to `unknown` → `Escalated`.
   **Fix:** added `resolveCountry()` to `src/services/airport-resolver.ts` (city/alias
   /country-name/ISO-code → ISO code via the airport catalogue + `COUNTRY_NAMES`);
   `runVisaStep` now resolves `Lisbon → PT` before the check.
   Files: `src/services/airport-resolver.ts`, `src/agents/compliance/check.ts`.

2. **Re-clickable Slack buttons created duplicate cards + `Invalid transition`.**
   Clicking **Confirm** again (after status had advanced, e.g. to `Escalated`) pulled
   the booking back into `Searching` and re-posted coordinator cards.
   **Fix:** `buildApplyConfirm` / `buildApplyDecline` now no-op (drift guard, logs
   `confirmation.apply.drift`) unless `status === 'Awaiting confirmation'`.
   File: `src/agents/confirmation/apply.ts`.

3. **Visa "unknown" dead-end was silent.** The `confidence === 'unknown'` branch
   transitioned to `Escalated` and returned — but the `escalation.toCoordinator` node
   it routed to is a stub, so the coordinator was never told.
   **Fix:** `runVisaStep` now sends a coordinator DM (reuses `escalationDetailsBlocks`)
   on that branch. File: `src/agents/compliance/check.ts`.

4. **Picking a flight option crashed the graph (`Recursion limit of 25`).**
   `selectedOption` was only set in graph state, never persisted to the DB. On
   `resumeBooking`, `initialBookingState` rebuilt state with `selectedOption = null`,
   so `purchase.notifyCoordinator` had no selection → returned `{}` → `routeAfterAgent`
   kept routing back to it → infinite loop.
   **Fix:** (a) on a stable pick, `handleStablePrice` persists the option to the
   bookings row via `deps.queries.updateBookingFields(db, id, { selectedOption })`
   (this is NOT a status write — `status` is absent from `PATCH_FIELD_MAP`, so the
   state-machine rule holds); (b) `notifyCoordinator` and `detectPurchased` fall back
   to reading `selectedOption` from the DB (`getBookingById`) when state is null;
   (c) the no-selection path now routes to `terminal` (parks) instead of `{}` to break
   the loop. Files: `src/agents/presentation/option-branch.ts`,
   `src/agents/presentation/index.ts` (`PresentationQueries` type),
   `src/agents/purchase/standard.ts`, `src/integrations/wire-agents.ts`.

Docs updated: `docs/system-overview-ru.md` (rewritten to current state + an "E2E
results" section).

---

## 4. Architecture map (where to look)

- **Graph build/route:** `src/graph/builder.ts`, `src/graph/routing.ts`
  (`ORCHESTRATOR_ROUTING` maps each of the 15 statuses → a node; `routeAfterAgent`
  advances by `state.currentAgent`). State shape + `initialBookingState`:
  `src/graph/state.ts`. Resume: `src/graph/resume.ts`.
- **Orchestrator** (`src/agents/orchestrator.ts`): precedence handlers
  trigger(sheet)→plus1→required-fields→PP→Pending, else route by status. The
  sheet-`trigger=start` path routes `Pending → Searching` (skips employee confirm).
- **Agents** (`src/agents/**`, pure functions, `build*Agent(deps)`):
  `confirmation`, `search` (+ `refresh`), `compliance` (price+visa+coordinator
  decisions), `presentation`, `purchase`. Real visa logic lives in
  `compliance/check.ts` (`visa.ts` is a stub); real receipt parse lives in
  `purchase/self.ts` (`receipt.ts` is a stub).
- **State machine:** `src/services/state-machine.ts` (+ `.transitions.ts` for the
  `EDGES`). The ONLY place that does `UPDATE bookings SET status`.
- **Integrations:** `src/integrations/` — `duffel.ts` (+ `duffel-mapper.ts`),
  `slack*.ts` (`slack-events.ts` registers action/message handlers;
  `slack-inbound.ts` maps action ids → agent calls + `resumeBooking`;
  `slack-blocks.ts` builds cards), `sheets.ts` (+ schema/intake/sync),
  `sherpa.ts` (local `visa_rules` checker), `llm.ts`, `wire-boot.ts` / `wire.ts` /
  `wire-agents.ts` (DI assembly). Stubs: `stub-ports.ts`.
- **DB:** `src/db/` — `schema.ts`, `migrations/*.sql`, `queries.ts`
  (`updateBookingFields` supports any `BookingPatch` field except `status`),
  `flight-search.ts`, `visa-rules.ts`.
- **Jobs:** `src/jobs/` — queues/workers/scheduler/handlers; sheet-sync tick also
  runs intake (`handlers/sheet-sync.ts` → `services/sheet-intake.ts`).
- **Entrypoint:** `src/index.ts` (`boot()`), `src/server.ts` (+ `server/dev-bookings.ts`
  exposes `POST /dev/bookings` when `NODE_ENV != production`).

**Use GitNexus to navigate:** `gitnexus_query({query, repo:"travel-agent"})` for
flows, `gitnexus_context({name, repo:"travel-agent"})` for a symbol's callers/callees,
`gitnexus_impact` before edits, `gitnexus_detect_changes` before commits. If a tool
warns the index is stale, run `npx gitnexus analyze` (or the global `gitnexus` binary
— see the user memory note).

---

## 5. How to run locally

1. Node 22+, pnpm. `pnpm install`.
2. Redis on 6379: `docker run -p 6379:6379 redis:7-alpine` (a container named
   `ta-redis` already exists on this machine).
3. `.env` is required (zod-validated; `.env` is read-protected — never print secrets).
   Known-good config used in the live run had real Slack + Duffel(test) + Anthropic +
   Google Sheets creds, `SKIP_SLACK=false`, `WORKERS_ENABLED=true`,
   `NODE_ENV=development`, `DB_PATH=./data/travel.sqlite`,
   `SLACK_COORDINATOR_CHANNEL_ID=C0B75K5GYBC`.
4. **Create the DB dir first**: `mkdir -p ./data` — boot fails with
   "Cannot open database because the directory does not exist" otherwise.
5. Seed visa rules or the happy path dead-ends at the visa step. For a quick demo:
   insert `visa_rules` for `(passport, destinationISO)` as `visa_free`
   (e.g. `GB→PT`, `UA→PT`) via `src/db/visa-rules.ts insertVisaRule`, or run
   `pnpm visa:refresh`. *(GB→PT and UA→PT `visa_free` were seeded as test data.)*
6. `pnpm dev`. Healthy boot logs: `db-ready`, `sheets-wired real:true`, `llm-ready`,
   `graph-ready wired:true`, `slack-handlers-registered`, `http-listening`,
   `slack-started`, `scheduler-started`. Health: `GET /health`.
7. Drive a booking:
   ```bash
   curl -s -X POST http://localhost:3000/dev/bookings -H 'content-type: application/json' \
     -d '{"employeeSlackId":"U…","departureCity":"London","destination":"Lisbon",
          "dateFrom":"2026-07-20","passportCountry":"GB","baggageOutbound":"none"}'
   ```
   Notes from the live run:
   - The **employee Slack id** must be a real workspace user or `conversations.open`
     fails with `user_not_found`. (Artem's id is `U0A6Q4WSNLW`; bot is `U0B73GWHM0W`.)
   - `dateTo` lands in `dates.to`, but the search reads `dates.return` → **dev bookings
     search one-way**. Round trips only via the sheet `returnDate` column.
   - Use `baggageOutbound:"none"` for Duffel test offers — `carry-on`/`checked` require
     baggage flags the test offers lack, so the search filters to zero → `Escalated`.
   - **Duffel is in test mode**: prices are synthetic and low (~$80), so the Price-flag
     coordinator path won't trigger naturally; lower `PRICE_THRESHOLD_USD`
     (`src/config/constants.ts`, currently 1500) only if you need to demo it, and
     revert.

**Verify:** `pnpm test:run` (Redis-backed tests need Redis up), `pnpm typecheck`,
`pnpm lint`.

---

## 6.0 Immediate — to make session-2 features fully work (start here)

1. ✅ **DONE — Slack `users:read` scope is live.** After the app reinstall, `users.info`
   returns the profile (verified 2026-05-31: "Artem Kashuta — Automation Engineer"), so the
   coordinator cards now render real **name + job title** via `getUserProfile`/`personLabel`.
   (If a long-running server still shows `<@mention>`, restart `pnpm dev` so it picks up the
   reinstalled token.) No further action needed.
2. ✅ **DONE — stale-button drift-guard.** `buildApplyOption`/`buildApplySelfBook`
   (`src/agents/presentation/apply.ts`) now no-op (log `presentation.apply.drift_guard`) when
   `status !== 'Awaiting employee'`, so clicking a stale options card after the booking
   advanced to `Awaiting purchase` no longer attempts the invalid `Awaiting purchase →
   Escalated` transition. `handleReply` was already guarded.
3. **LangSmith trace quota (observability only).** Logs show repeated `429 Monthly unique
   traces usage limit exceeded`. Not a functional bug — bump the LangSmith plan or disable
   tracing for local runs.
4. **Duffel is in TEST/sandbox mode** → synthetic, near-identical offers (carrier "Duffel
   Airways" is sandbox-only; in the last run all offers were ~$73–85 with the same schedule).
   Realistic flight variety needs a production Duffel key. Not a code bug — expected.
5. ✅ **DONE — `confirmedFlightDetails` is written to the Sheet.** `buildSheetSync` now writes a
   `carrier · route · times · $price` summary (from `booking.selectedOption`) so the
   coordinator sees the chosen flight in the Bookings tab. Hardened alongside: all agent sheet
   writes now pass through `guardFormula` in `updateRow` (`src/integrations/sheets.ts`) — a
   CSV/formula-injection guard (was applied only on the audit/budget paths before).
6. ✅ **DONE — visa subsystem (TBA-32..39) is merged** (see §3b), and the **deeper visa
   fields (max-stay, passport validity, return/onward-ticket) are now surfaced** on the
   employee visa DM, the coordinator visa-escalation card, and the purchase card —
   `visaDetailLines` in `src/services/visa-label.ts`; `VisaCheckOutcome` (sherpa) and
   `VisaCheckResult` (state) widened; `runVisaStep` persists them so they survive to purchase.
   Employee visa `notes`/`sourceUrl` are now sanitized (were raw — PII audit fix). FOLLOW-UP:
   confirm HR/legal sign-off on the bilingual disclaimer copy before production.

7. **Visa data-coverage gaps (not a bug).** The ingested `visa_rules` cover most pairs, but
   some common routes have no row and fall back to `confidence=unknown` → escalate to the
   coordinator (verified live: GB→US, TH→US). Safe (never silently waves anyone through) but
   noisy. Fill by re-running `pnpm visa:refresh --apply` (LLM ingest) and/or human-verifying
   via `pnpm visa:verify`, or accept the safe-default escalation. `transit_rules` is empty, so
   transit-visa promotion never fires yet.

## 6. Remaining work (prioritized)

1. **Wire Gmail** in `wire-boot.ts` (replace `stubGmailPort` with the real
   `buildGmailClient`) so `Purchased` sends a real confirmation email.
2. **Centralize escalation notifications** and remove the `escalation.*` /
   `employee-outreach.*` / `receipt.*` stubs without creating duplicate Slack messages.
   The clean design: have each escalating transition set `escalationReason`, and let a
   single (real) escalation node send one coordinator message — then drop the inline
   sends. Several paths currently both send inline AND route through these nodes, which
   is why a naive "make the node send" causes duplicates.
3. **Free-text DM replies + Change details / None of these** (LLM intent parse +
   Slack Messages Tab / `message.im`).
4. **Real side-effects for BullMQ reminder/escalation/receipt jobs** (today they fire
   but no-op).
5. **Exit from `+1 — manual handling`** (a manual override / `forceTransition`).
6. **Identity layer** (employees table; store names not raw Slack ids in the audit).
7. **Scheduled visa-rules refresh** (only a CLI today; data goes stale).
8. **Remove dead infrastructure** (`offer-refresh` queue; unused `config` helpers).
9. **(Optional) Wire the LangGraph checkpointer** so graph state persists per thread
   and we don't have to mirror it into the DB (as done for `selectedOption`).
10. **Cosmetic:** the displayed price/route can drift between the coordinator card and
    the final confirmation because each `refresh` re-queries Duffel (test-data jitter).
    Consider snapshotting the chosen offer instead of re-searching for display.

---

## 7. Conventions & gotchas for the next agent

- Follow `CLAUDE.md` exactly (functional style, TDD, run `gitnexus_impact` before
  edits and `gitnexus_detect_changes` before commits, use `state-machine-reviewer` for
  status-change edits and `secrets-and-pii-auditor` for integration/PR work).
- A repo hook runs `typecheck` after each `.ts` edit; multi-file changes may report
  transient failures mid-edit — run a full `pnpm typecheck` once all edits land.
- Commit signing is broken on this machine — use `git commit --no-gpg-sign`. There is
  no `timeout` binary.
- `.env` and `.env.example` are read-blocked (secrets). Inspect config via boot logs or
  by printing only non-secret keys.
- The `GOOGLE_SHEET_ID` points at a **real company spreadsheet** in test phase; only
  the `Bookings` tab is used by the agent. Test rows are fine to leave for now.
