# Travel Booking Agent — Project Status & Session Handoff

> **Point a new session at this file to load full context.** It records where the
> project stands, what is verified working, what is still stubbed/broken, the key
> code paths, how to run it locally, and the prioritized remaining work.
>
> **Last updated:** 2026-05-31 · **Branch of record:** `main` (HEAD `319424d`) + the
> branch that introduced this file. · **Source of truth for scope:**
> `Travel_Booking_Agent_Epic_v3.md`. · **Human-language overview (RU):**
> `docs/system-overview-ru.md`.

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

## 3. What changed in the last session (the branch this file ships on)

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
