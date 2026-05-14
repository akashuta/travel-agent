# Plan: TBA-27 — BullMQ Job Queue & Scheduling

## Goal

Wire BullMQ 5.76.8 + ioredis 5.10.1 against the existing Redis instance to drive every scheduled, delayed, and repeating side effect in the booking lifecycle: employee reminders/escalations (24h/48h), coordinator timeouts (48h), receipt reminders/escalations (48h/96h), Google Sheets polling (every 60s, configurable), and immediate Duffel offer refresh. Each queue gets a pure handler that reloads booking state from SQLite by `bookingId`, calls the relevant LangGraph agent node, and routes any status change through `src/services/state-machine.ts` (landing in TBA-31). All jobs retry with exponential backoff (max 3 attempts), and failures after exhaustion flow to a single dead-letter queue. Job IDs are deterministic per `${bookingId}:${queueName}` so re-enqueuing is a no-op. Track 1 ships scaffolding + worker stubs; Track 2 fills in Slack/Duffel/Sheets bodies. **BullMQ dashboard endpoint deferred to Track 3** per `docs/specs/track1-infra.md`.

## Queues

| Queue name | Trigger | Delay | Retry policy | Worker handler (Track 1 stub) | Side effect (Track 1 stub) |
|---|---|---|---|---|---|
| `employee-reminder` | State entered `Awaiting confirmation` or `Awaiting employee` | 24h | attempts: 3, exponential, baseDelay 60s | `handleEmployeeReminder(job)` — load booking; if status unchanged, call `agents.employeeOutreach.reminder(state)` | Log structured event; enqueue `employee-escalation` with `delay: 24h` |
| `employee-escalation` | 24h after `employee-reminder` fires without response | 24h or 48h | attempts: 3 expo | `handleEmployeeEscalation(job)` — load; status guard; call `agents.escalation.toCoordinator(state)` | Log; later (TBA-31) `transition(id, 'Escalated')` |
| `coordinator-timeout` | State entered `Price flag — awaiting coordinator` or `Escalated` | 48h | attempts: 3 expo | `handleCoordinatorTimeout(job)` — load; call `agents.escalation.nudgeCoordinator(state)` | Log; re-ping coordinator |
| `receipt-reminder` | State entered `Self-purchase — awaiting receipt` | 48h | attempts: 3 expo | `handleReceiptReminder(job)` — load; call `agents.receipt.reminder(state)` | Log; enqueue `receipt-escalation` with `delay: 48h` |
| `receipt-escalation` | 48h after `receipt-reminder` (96h total) | 48h | attempts: 3 expo | `handleReceiptEscalation(job)` — load; call `agents.receipt.escalation(state)` | Log; later `transition(id, 'Escalated')` |
| `sheet-sync` | Repeat every `SHEET_SYNC_INTERVAL_MS` (default 60000) | n/a | attempts: 3, expo, baseDelay 30s | `handleSheetSync(job)` — Track 1: `healthCheck(db)`; log "would sync" | Track 1: log only; Track 2 fills body |
| `offer-refresh` | Immediate — enqueued when employee confirms a choice | 0ms | attempts: 3 expo | `handleOfferRefresh(job)` — load; Track 1: log "would re-search" | Track 1: log only; Track 2 calls Duffel |

DLQ: jobs that exhaust 3 attempts flow to a single `dead-letter` queue with `{ originalQueue, originalJobId, bookingId, enqueuedAt, reason }`.

## Files to create / modify

All files ≤200 lines, FP-only, no `class`, no `this`, no inline comments.

### `src/config/env.ts` — extend
Add (or verify, depending on TBA-25 landing order):
- `REDIS_URL: z.string().url()` — required.
- `SHEET_SYNC_INTERVAL_MS: z.coerce.number().int().positive().default(60_000)`
- `EMPLOYEE_REMINDER_DELAY_MS` (default 24h)
- `EMPLOYEE_ESCALATION_DELAY_MS` (default 24h after reminder)
- `COORDINATOR_TIMEOUT_DELAY_MS` (default 48h)
- `RECEIPT_REMINDER_DELAY_MS` (default 48h)
- `RECEIPT_ESCALATION_DELAY_MS` (default 48h after reminder)
- `JOB_BACKOFF_BASE_MS` (default 60_000)
- `JOB_MAX_ATTEMPTS` (default 3)
- `WORKERS_ENABLED: z.coerce.boolean().default(true)` — kill-switch for tests / migrations.

### `src/jobs/redis.ts` — new
- `createRedisConnection(env): IORedis` — `new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false, lazyConnect: false })`. `maxRetriesPerRequest: null` required for BullMQ blocking commands. `enableReadyCheck: false` keeps it working against hosted Redis that restrict `INFO`.
- `closeRedisConnection(conn): Promise<void>` — wraps `conn.quit()`.
- No internal singleton; caller (scheduler.ts) owns lifecycle.

### `src/jobs/options.ts` — new
- `defaultJobOptions(env): JobsOptions` — `{ attempts: env.JOB_MAX_ATTEMPTS, backoff: { type: 'exponential', delay: env.JOB_BACKOFF_BASE_MS }, removeOnComplete: { age: 86_400 }, removeOnFail: { age: 604_800 } }`. BullMQ `age` is **seconds**, not ms — verified via Context7.
- `sheetSyncJobOptions(env)` — overrides `backoff.delay` to 30_000.

### `src/jobs/queue-names.ts` — new
- `QUEUE` const-as-enum for the 7 main names + `dead-letter`.
- `ALL_MAIN_QUEUES: readonly QueueName[]`.

### `src/jobs/queues.ts` — new
- `JobData = { readonly bookingId: string; readonly enqueuedAt: number; readonly cause?: string }`.
- `Queues = { [K in QueueName]: Queue<JobData> }`.
- `createQueues(conn, env): Queues` — builds a `Queue` for every name + `dead-letter`, each with shared options. `Object.freeze`d.
- `closeQueues(queues): Promise<void>` — `.close()` each.
- Workers never trust anything in `JobData` beyond `bookingId` — state always reloaded from SQLite.

### `src/jobs/idempotency.ts` — new
- `jobIdFor(bookingId, queue, suffix?): string` — `${queue}:${bookingId}${suffix ? ':' + suffix : ''}`.
- `enqueue(queue, queueName, data, opts?): Promise<Job | null>` — wraps `queue.add(name, data, { ...opts, jobId: jobIdFor(data.bookingId, queueName, opts?.jobId) })`. BullMQ rejects duplicate jobIds while a job is active/delayed/waiting → catches the documented duplicate error and returns `null` so callers detect no-ops.

### `src/jobs/dlq.ts` — new
- `attachDlq(worker, dlq, logger): () => void` — attaches `worker.on('failed', (job, err) => ...)` listener. When `job.attemptsMade >= (job.opts.attempts ?? 1)`, adds a job to `dlq` with metadata. Returns unsubscribe function for clean shutdown. Worker-local listener avoids a third Redis connection per queue.

### `src/jobs/logging.ts` — new
- `jobLogPaths: readonly string[]` — pino redaction paths covering any field that could carry PII (`booking.employee_email`, `booking.employee_phone`, `booking.receipt_data`, `booking.selected_option.passenger`, `job.data.payload`, `err.config.headers.authorization`). Defensive — schema forbids passport-beyond-country-code, but logging code must not assume.
- `withJobLogger(parent, queue): pino.Logger` — `parent.child({ queue }, { redact: { paths: jobLogPaths, censor: '[REDACTED]' } })`.
- **Rule:** handlers never log the raw `booking` object — only `{ bookingId, status }`. Richer logging goes through this child.

### `src/jobs/handlers/` — new directory, one file per handler

Each file exports a single factory `make<Name>Handler(deps: HandlerDeps): Processor<JobData>` where:

```ts
type HandlerDeps = {
  readonly env: Env;
  readonly db: Database;                                        // from TBA-26
  readonly queries: typeof import('../../db/queries');
  readonly queues: Queues;
  readonly stateMachine: typeof import('../../services/state-machine');  // TBA-31 — injected so Track 1 can supply a no-op shim
  readonly agents: AgentNodes;                                  // from TBA-25
  readonly logger: pino.Logger;
};
```

Files:
- `src/jobs/handlers/employee-reminder.ts`
- `src/jobs/handlers/employee-escalation.ts`
- `src/jobs/handlers/coordinator-timeout.ts`
- `src/jobs/handlers/receipt-reminder.ts`
- `src/jobs/handlers/receipt-escalation.ts`
- `src/jobs/handlers/sheet-sync.ts`
- `src/jobs/handlers/offer-refresh.ts`

Each handler: load booking via `queries.getBookingById(deps.db, job.data.bookingId)`; if status moved on, log `{ event: 'skipped', reason: 'status-changed' }` and return; otherwise call the relevant stub agent node and (where applicable) enqueue the next queue via `idempotency.enqueue`. Status changes go through `deps.stateMachine.transition(...)` — Track 1 wires a no-op shim until TBA-31 lands.

### `src/jobs/workers.ts` — new
- `createWorkers(conn, deps, dlq): { workers, detach }` — iterates a static handler table, builds `new Worker(name, factory(deps), { connection: conn, concurrency: 1 })`, attaches DLQ listener.
- `closeWorkers(workers): Promise<void>` — `Promise.all(workers.map(w => w.close()))`.

### `src/jobs/scheduler.ts` — new
- `startScheduler(deps): Promise<SchedulerHandle>` — builds connection → queues → workers → DLQ listeners → schedules `sheet-sync` repeatable job via `queue.upsertJobScheduler('sheet-sync', { every: env.SHEET_SYNC_INTERVAL_MS }, { name: 'sheet-sync', data: { bookingId: 'sheet-sync', enqueuedAt: Date.now() } })`. Returns `{ queues, workers, stop }`.
- `stopScheduler(handle): Promise<void>` — drain workers → close queues → quit Redis. Order matters; TBA-30's shutdown helper invokes this.
- Guarded by `env.WORKERS_ENABLED` — when false, returns empty handle.

### Tests — new directory `tests/jobs/`

All against real ephemeral better-sqlite3 (`:memory:` or tmpdir) per CLAUDE.md "no DB mocks". Redis-dependent tests wrapped in `describe.skipIf(!process.env.REDIS_URL)`.

- `tests/jobs/options.test.ts` — non-Redis. Asserts `attempts: 3`, exponential backoff, `removeOnComplete/removeOnFail` in seconds.
- `tests/jobs/queue-names.test.ts` — non-Redis. Unique names; `dead-letter` not in `ALL_MAIN_QUEUES`.
- `tests/jobs/idempotency.test.ts` — Redis-required. Two `enqueue()` calls for same `(bookingId, queueName)` → one job; custom suffix produces distinct ID.
- `tests/jobs/dlq.test.ts` — Redis-required. Worker always throws; after 3 attempts, DLQ has 1 job with `originalQueue` and `lastError`. Test uses `backoff: { type: 'fixed', delay: 10 }` for speed.
- `tests/jobs/logging.test.ts` — non-Redis. PII fields go to `[REDACTED]`.
- `tests/jobs/handlers/employee-reminder.test.ts` — non-Redis. Seeds booking with `'Awaiting confirmation'`; asserts agent stub called + escalation enqueued. Status moved → `skipped` log; no enqueue.
- Analogous handler tests for the other six.
- `tests/jobs/scheduler.test.ts` — Redis-required. `startScheduler` runs; `sheet-sync` repeatable job exists; `stopScheduler` closes cleanly.

## Test plan (TDD order)

Hardest-to-retrofit first.
1. `options.test.ts` → `options.ts`. Pure values.
2. `queue-names.test.ts` → `queue-names.ts`. Locks identifiers.
3. `idempotency.test.ts` → `idempotency.ts` + minimal `redis.ts` + `queues.ts`. Hardest to change later.
4. `dlq.test.ts` → `dlq.ts`. Same urgency.
5. `logging.test.ts` → `logging.ts`. PII redaction up front so handler tests rely on it.
6–12. Handler tests in queue order → handler files.
13. `scheduler.test.ts` → `workers.ts` + `scheduler.ts`. Wire everything.
14. Wire `src/index.ts` to call `startScheduler` and feed the handle to the shutdown registration.

Sequencing across tickets:
- TBA-26 must land first (`openDb`, `queries`) — handler tests load real bookings.
- TBA-25 stub agents must exist (`src/agents/*`).
- TBA-31 not required — handlers reference `deps.stateMachine` via injection; Track 1 wiring supplies a no-op shim `{ transition: () => {}, canTransition: () => true }`. TBA-31 swaps in the real module.

## Verification

```
pnpm typecheck
pnpm lint
pnpm test:run -- tests/jobs
pnpm build
```

Redis-backed: `REDIS_URL=redis://localhost:6379/15 pnpm test:run -- tests/jobs`. DB 15 keeps test data out of dev DB 0. CI must export `REDIS_URL` against a service container; document in PR.

Manual smoke after wiring:
```
REDIS_URL=redis://localhost:6379 SHEET_SYNC_INTERVAL_MS=5000 pnpm dev
```
Expect `sheet-sync.tick` log every 5s for 30s; SIGTERM → "scheduler stopped, drained N workers".

## Risks / open questions

1. **Agent module shape.** Handlers import from `src/agents/*`. If TBA-25's barrel differs from the assumed shape, the handler imports need adjustment. `HandlerDeps.agents: AgentNodes` is a typed interface — define in `src/agents/index.ts` (TBA-25).
2. **Single-process vs separate worker process.** Track 1 runs Fastify + Slack Bolt + workers in one process. `WORKERS_ENABLED=false` gives a kill-switch; split is Track 2/3.
3. **`sheet-sync` repeat under restart.** `upsertJobScheduler` is idempotent by `schedulerId`. If `SHEET_SYNC_INTERVAL_MS` changes between deploys, the existing scheduler retains the old period until the boot code re-runs `upsertJobScheduler` with the new value (which it does unconditionally).
4. **Context7-verified API points:** `removeOnComplete.age` is **seconds** in BullMQ; repeatable jobs use `queue.upsertJobScheduler(id, { every }, { name, data, opts })` (NOT the deprecated `repeat: { every }` on `add()`).
5. **DLQ growth.** No `removeOnComplete` policy on `dead-letter`. Replay tool / TTL is Track 3.
6. **Handler unit tests bypass BullMQ.** Tests call factories with a plain `{ data, id, opts, attemptsMade }` instead of a real `Job`. `scheduler.test.ts` covers the BullMQ side end-to-end. Acceptable trade-off.
7. **No Slack/Sheets/Duffel side effects in Track 1.** Every handler is intentionally a logging stub. PR reviewers must not flag this as missing functionality.

## Out of scope

- BullMQ dashboard endpoint (Track 3).
- Actual Duffel re-search inside `offer-refresh` (Track 2).
- Sheet read/write logic inside `sheet-sync` (Track 2).
- Slack reminder text content (Track 2).
- LangSmith trace propagation from job context (TBA-28).
- Cross-process worker scaling on Northflank (TBA-30 or later).
- DLQ replay tooling / TTL (Track 3).
