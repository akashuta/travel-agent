# Agent Deps Wiring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:test-driven-development per task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Wire real agent dependencies into `boot()` so the booking pipeline runs (not no-ops), plus a dev `POST /dev/bookings` entrypoint that creates a booking and invokes the graph.

**Architecture:** A pure `assembleAgentDeps` (new `wire-agents.ts`) maps `db` + `Ports` + a state-machine adapter + ids/clock/resolver into `BuildAgentsDeps`. `boot()` builds real clients (Slack/Duffel/visa/LLM/queues) + **stub** Sheets/Gmail, calls `buildPorts` → `assembleAgentDeps` → `buildAgentNodes(logger, deps)` → `buildGraph`, only when `SKIP_SLACK=false`. A dev route inserts a booking and calls `graph.invoke`.

**Tech Stack:** TypeScript (NodeNext, strict, FP), LangGraph, Fastify, BullMQ, better-sqlite3, zod, Vitest.

Spec: `docs/specs/2026-05-30-agent-deps-wiring.md`.

---

### Task 1: Env var `SLACK_COORDINATOR_CHANNEL_ID`

**Files:** Modify `src/config/env.ts`; Test `tests/config/env.test.ts`.

- [ ] **Step 1 (RED):** add tests: (a) parses when present; (b) `SKIP_SLACK=false` without it → `loadEnv` throws; (c) `SKIP_SLACK=true` without it → ok.
- [ ] **Step 2:** run → fail.
- [ ] **Step 3 (GREEN):** add `SLACK_COORDINATOR_CHANNEL_ID: z.string().min(1).optional()` to `base`; in `superRefine`, when `value.SKIP_SLACK === false && !value.SLACK_COORDINATOR_CHANNEL_ID` → `ctx.addIssue({ code:'custom', message:'SLACK_COORDINATOR_CHANNEL_ID is required when SKIP_SLACK=false', path:['SLACK_COORDINATOR_CHANNEL_ID'] })`.
- [ ] **Step 4:** run → pass. **Step 5:** commit.

### Task 2: Stub Sheets/Gmail clients

**Files:** Create `src/integrations/stub-clients.ts`; Test `tests/integrations/stub-clients.test.ts`.

- [ ] **RED:** test `stubSheetsClient(logger).findRowByEmployeeId('x')` → `null`; `updateRow/clearTrigger/appendAuditLog` resolve; `stubGmailClient(logger).sendConfirmation('a@b',details)` → `{messageId:'stub'}`.
- [ ] **GREEN:** implement `stubSheetsClient(logger): SheetsClient` — every method a resolved no-op; reads return `[]`/`null`. `stubGmailClient(logger): GmailClient` — `sendConfirmation` logs `{event:'gmail-stub'}` and returns `{messageId:'stub'}`. Type-complete (no casts).
- [ ] Run → pass. Commit.

### Task 3: `assembleAgentDeps` (wire-agents)

**Files:** Create `src/integrations/wire-agents.ts`; Test `tests/integrations/wire-agents.test.ts`.

Query map (real fns): orchestrator `{getBookingById}`; confirmation `{recordParseAttempt,countParseAttempts,findParseAttemptByHash}`; search `{insertSearch,insertSummaries,getLatestSearch,getSummariesForSearch}`; compliance `{getBookingById,getLatestSearch,getSummariesForSearch}`; presentation/purchase `{getBookingById,recordParseAttempt,countParseAttempts,findParseAttemptByHash,getLatestSearch,getSummariesForSearch}` — from `db/queries.ts`, `db/parse-attempts.ts`, `db/flight-search.ts`.

- [ ] **RED:** with a `:memory:` db (migrated) + `createPortsFake()` + a no-op `transition` + `resolve` from `airport-resolver`, `assembleAgentDeps(input)` returns deps where `buildAgentNodes(logger, deps)` yields non-no-op agents: assert `agents.search.search !== noopSearch` by behavior — seed a `Pending` booking, call `agents.orchestrator.handle({booking})` and expect `currentAgent` set (routes), not `{}`. Assert presentation/purchase deps got a `search.refresh` (call it, expect it to invoke the duffel fake).
- [ ] **GREEN:** implement `buildIds`, `buildClock`, and `assembleAgentDeps({db,ports,transition,resolver,ids,clock,logger}): BuildAgentsDeps`. Build `searchDeps`, then `const searchAgent = buildSearchAgent(searchDeps)`, pass `{refresh: searchAgent.refresh}` to presentation+purchase. `llm` uses `Pick` per agent (`generateRecommendation`/`parseConfirmationIntent`/`parseOptionChoice`/`extractReceipt`).
- [ ] Run → pass. Commit.

### Task 4: Wired graph e2e (real agents drive the graph)

**Files:** Test `tests/graph/wired-e2e.test.ts`.

- [ ] **RED→GREEN:** seed a valid `Pending` booking in `:memory:` db; `assembleAgentDeps` with fake ports; `buildGraph({agents: buildAgentNodes(logger, deps)})`; `await graph.invoke(initialState(booking))`. Assert: orchestrator transitioned `Pending → Awaiting confirmation` (via the real `transition` writing to db) and `ports.slack.sendEmployeeDm` was called (confirmation DM seam). Use a real `transition` adapter over the `:memory:` db so the status actually changes.
- [ ] Run → pass. Commit.

### Task 5: Dev booking entrypoint

**Files:** Create `src/server/dev-bookings.ts`; Modify `src/server.ts`; Test `tests/server/dev-bookings.test.ts`.

- [ ] **RED:** `buildServer` with `{ runBooking: vi.fn(), db, devRoutesEnabled:true }`; POST `/dev/bookings` with a valid body → 200 `{bookingId,status}`, `insertBooking` ran (row exists), `runBooking` called once. With `devRoutesEnabled:false` → 404.
- [ ] **GREEN:** `registerDevBookings(app, {db, runBooking})` — zod-validate body `{employeeSlackId,departureCity,destination,dateFrom,dateTo?,passportCountry,baggageOutbound,baggageReturn?}`; build `NewBooking` (status `Pending`, `ppApproved:'yes'`, `travelingWithPlus1:false`, `bookingId = randomUUID()`, `employeeId = employeeSlackId`); `insertBooking`; `await runBooking(booking)`; reply `{bookingId, status: <reloaded>}`. `server.ts`: accept optional `{db, runBooking}`; register only when both present **and** `nodeEnv !== 'production'`.
- [ ] Run → pass. Commit.

### Task 6: boot() wiring

**Files:** Modify `src/index.ts`. Verify by full suite + live boot smoke.

- [ ] Add a `buildWiredAgents(env, db, logger, slackApp)` helper (or inline) that, when `!env.SKIP_SLACK`, builds: `buildDuffelClient(env, logger)`, `buildVisaChecker({db})`, `buildLlmClients(env)` (reuse existing `llm`), `createRedisConnection(env.REDIS_URL)` + `createQueues(conn, env)`, `stubSheetsClient(logger)`, `stubGmailClient(env, logger)`; `buildPorts({slack:{app,logger,coordinatorChannelId:env.SLACK_COORDINATOR_CHANNEL_ID!},duffel,sheets,gmail,sherpa:visaChecker,queues,llm,env,logger})`; `assembleAgentDeps({db,ports,transition:<adapter>,resolver:{resolve},ids,clock,logger})`; return `buildAgentNodes(logger, deps)`. When `SKIP_SLACK` → `buildAgentNodes(logger)` (no-op, unchanged).
- [ ] Build the graph from those agents; define `runBooking = (b) => graph.invoke(initialState(b))`; pass `{db, runBooking}` to `buildServer`. Add the redis conn to shutdown steps.
- [ ] **Verify:** `pnpm typecheck`; `REDIS_URL=… pnpm test:run` (full suite green); live boot smoke with `SKIP_SLACK=true` still serves `/health` (no regression). Commit.

### Task 7: `.env.example` + docs

**Files:** Modify `.env.example`.

- [ ] Add `SLACK_COORDINATOR_CHANNEL_ID=` with a comment; note `DUFFEL_API_KEY` may be a Duffel test key. Commit.

---

## Self-review
- **Spec coverage:** env (T1), stubs (T2), wire-agents (T3), wired e2e (T4), dev entrypoint (T5), boot wiring (T6), env.example (T7) — all spec sections mapped.
- **Type consistency:** single `transition` adapter shape `(bookingId,from,to,reason?)=>Promise<void>` used everywhere; `runBooking`/`initialState` names consistent across T4/T5/T6.
- **Out of scope (unchanged):** Slack inbound handlers, resume-after-await, real Sheets/Gmail, job-handler effects.
