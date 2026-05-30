# Spec — Agent Deps Wiring + Manual Booking Entrypoint (P0)

**Date:** 2026-05-30 · **Status:** approved (design) · **Branch:** `feat/wire-agent-deps`

## Problem

`boot()` calls `buildAgentNodes(logger)` with **no `deps`**, so orchestrator/confirmation/search/compliance/presentation/purchase resolve to frozen **no-ops** (`src/agents/index.ts:71-108,124-148`). The compiled graph is never invoked, and nothing creates a booking. A booted instance does no work. This spec wires real agent dependencies and adds a manual entrypoint that creates a booking and drives the graph, so the pipeline runs for the first time — with a real Slack DM as the visible result.

## Goal & non-goals

**Goal:** real (non-no-op) agents in production boot + a dev trigger that inserts a booking and invokes the graph.

**In scope:**
- Wire real agent deps via a new `src/integrations/wire-agents.ts` assembly.
- Construct real clients: Slack, Duffel (test key), visa (SQLite), LLM (Anthropic), BullMQ queues (producer).
- **Stub** Sheets + Gmail (no Google creds yet): no-op writes, `findRowByEmployeeId → null`, `sendConfirmation → log`.
- New env `SLACK_COORDINATOR_CHANNEL_ID` (required only when `SKIP_SLACK=false`).
- Manual entrypoint: dev-gated `POST /dev/bookings` → `insertBooking` → `graph.invoke`.

**Out of scope (later P0 slices):** inbound Slack handlers (button clicks / replies) + resume-after-await; real Google Sheets poll; Gmail; real job-handler effects. Consequence: after the DM arrives, **clicking a button will not yet advance** the booking.

## Gating

Real agents are wired **only when `SKIP_SLACK=false`** (they need the Slack app + coordinator channel + queues). When `SKIP_SLACK=true`, keep no-op agents so the offline boot from the #B2 fix still works. No new flag.

## Design

### Contracts confirmed (file:line)
- All 5 agent `*Transition` types share one shape `(bookingId, from, to, reason?) => Promise<void>` → one adapter satisfies all (confirmation/index.ts:16, search/shared.ts:23, compliance/index.ts:23, presentation/index.ts:32, purchase/index.ts:34).
- `buildSearchAgent(deps) → { search, refresh }` (search/index.ts:168). `refresh(state, selected) → RefreshResult` is exactly what `PresentationSearch`/`PurchaseSearch` need.
- Clients: `buildDuffelClient(env, logger)`, `buildVisaChecker({db})`, `buildLlmClients(env)`, `createRedisConnection(url)` + `createQueues(conn, env)`. Resolver: `resolve(input): AirportResult` (airport-resolver.ts:145) → `{ resolve }`.
- Graph: `buildGraph({agents}) → compiled` with `.invoke(state)`; `BookingState` initial shape known (state.ts).

### New module `src/integrations/wire-agents.ts`
Pure assembly, no side effects at construction:
- `buildIds()` → `{ newId: () => randomUUID() }`
- `buildClock()` → `{ nowIso: () => new Date().toISOString() }`
- `assembleAgentDeps(input)` → `BuildAgentsDeps`, where `input = { db, ports: Ports, transition, resolver, ids, clock, logger }`. It:
  - maps each agent's `*Queries` 1:1 to real fns (`db/queries.ts`, `db/flight-search.ts`, `db/parse-attempts.ts`) — typecheck enforces completeness;
  - threads `ports.slack/duffel/sheets/gmail/sherpa/jobs/llm` (with `Pick` where an agent needs only part of `LlmPort`);
  - builds the search agent once to get `refresh`, passes `{ refresh }` as `search` to presentation + purchase;
  - wraps `transition` (one adapter) for all five agents' `stateMachine`.

### Stub ports module `src/integrations/stub-clients.ts`
- `stubSheetsClient(logger): SheetsClient` — all methods no-op; `findRowByEmployeeId → null`, reads → `[]`/`null`.
- `stubGmailClient(logger): GmailClient` — `sendConfirmation → log + { messageId: 'stub' }`.
Type-complete (no casts). Fed into `buildPorts` so the single port assembler is unchanged.

### `boot()` changes (`src/index.ts`)
When `SKIP_SLACK=false`:
1. Build the Slack app (already), Duffel client, visa checker, LLM clients (already), redis connection + queues (producer).
2. `buildPorts({ slack: { app, logger, coordinatorChannelId: env.SLACK_COORDINATOR_CHANNEL_ID }, duffel, sheets: stub, gmail: stub, sherpa: visaChecker, queues, llm, env, logger })`.
3. `assembleAgentDeps({ db, ports, transition: <adapter>, resolver, ids, clock, logger })`.
4. `buildAgentNodes(logger, deps)` → real agents → `buildGraph({ agents })`.
5. Expose `runBooking(booking) = graph.invoke(initialState(booking))` to the server.

When `SKIP_SLACK=true`: unchanged (no-op agents, no graph invoke) — offline boot preserved. Workers still gated by `WORKERS_ENABLED`; queues for the JobsPort are created independently of workers (lazy ioredis connection — no Redis required at boot, only when a job is actually scheduled/run).

### Manual entrypoint
Dev-gated `POST /dev/bookings` (registered only when `NODE_ENV !== 'production'` **and** a `runBooking` handler is provided). Body (zod-validated): `{ employeeSlackId, departureCity, destination, dateFrom, dateTo?, passportCountry, baggageOutbound, baggageReturn? }`. Handler: build a `NewBooking` (status `Pending`, `ppApproved: 'yes'`, `travelingWithPlus1: false`) → `insertBooking(db, …)` → `runBooking(booking)` → respond `{ bookingId, status }`. Lives in a small `src/server/dev-bookings.ts` to keep `server.ts` ≤200 lines.

### Env (`src/config/env.ts` + `.env.example`)
- Add `SLACK_COORDINATOR_CHANNEL_ID: z.string().min(1).optional()`.
- `superRefine`: when `SKIP_SLACK === false`, require `SLACK_COORDINATOR_CHANNEL_ID` (mirrors the SHERPA cross-field rule).
- `.env.example`: document the 4 Slack keys (already) + `SLACK_COORDINATOR_CHANNEL_ID` and a note that `DUFFEL_API_KEY` may be a Duffel **test** key.

## Testing (TDD)

1. `tests/integrations/wire-agents.test.ts` — `assembleAgentDeps` with fake ports + `:memory:` db produces deps such that `buildAgentNodes(logger, deps)` yields **non-no-op** agents (e.g., `orchestrator.handle` transitions a seeded `Pending` booking; `search`/`compliance`/etc. are the real factories). Assert the `search` refresh is threaded into presentation/purchase.
2. `tests/integrations/stub-clients.test.ts` — stubs satisfy the interfaces and no-op safely (`findRowByEmployeeId → null`, `sendConfirmation → {messageId:'stub'}`).
3. `tests/graph/wired-e2e.test.ts` — seed a `Pending` booking, assemble deps with **fake ports**, `buildGraph`, `invoke`, assert it advances past `orchestrator` (Pending → Awaiting confirmation) and the confirmation port `sendEmployeeDm` was called (the DM seam). Drive one happy leg to a parked/terminal node.
4. `tests/server/dev-bookings.test.ts` — POST inserts a booking and calls the injected `runBooking`; 404/disabled when no handler / production.
5. `tests/config/env.test.ts` — `SLACK_COORDINATOR_CHANNEL_ID` required iff `SKIP_SLACK=false`.

## Files
- new: `src/integrations/wire-agents.ts`, `src/integrations/stub-clients.ts`, `src/server/dev-bookings.ts`
- edit: `src/config/env.ts`, `src/index.ts`, `src/server.ts` (register dev route), `.env.example`
- tests: the five above.

## Risks
- Two search-agent instances (one in graph, one for `refresh`) — both pure, equivalent; acceptable.
- Stub Sheets means the orchestrator's `handleTrigger` sees `findRowByEmployeeId → null` and skips the sheet-trigger path — fine for the manual entrypoint (booking inserted directly).
- `POST /dev/bookings` must stay dev-only; gate on `NODE_ENV !== 'production'`.
