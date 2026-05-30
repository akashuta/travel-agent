# Travel Agent — Remaining Work & E2E Readiness

**Date:** 2026-05-30 · **Branch audited:** `main` @ `c1b9a1a` · **Author:** readiness audit (14-agent workflow) + local run verification.

> This plan combines a static audit (subsystem maps + TBA-by-TBA scoring vs `Travel_Booking_Agent_Epic_v3.md` + unmerged-branch review) with **results from actually running the toolchain locally** on 2026-05-30. Sections marked **✅ run-verified** were confirmed by executing commands, not inferred from code. Two findings below correct/extend the static audit precisely because they were run.

---

## 0. Verified by running locally — 2026-05-30 (✅ run-verified)

| Step | Command | Result |
|---|---|---|
| Install | `pnpm install` | ✅ ok (Node v24.15.0; project targets Node 22, `engines: >=22`) |
| Typecheck | `pnpm typecheck` | ✅ clean, exit 0 |
| Build | `pnpm build` | ✅ compiles to `dist/`, migrations copied |
| Tests (no Redis) | `pnpm test:run` | ✅ ~704 pass, 3 redis suites auto-skip |
| **Tests (with Redis)** | `REDIS_URL=… pnpm test:run` (Redis 7 via Docker) | 🔴 **706 passed, 2 FAILED** — see Bug #B1 |
| **Boot** | `node dist/index.js` with placeholder env, `SKIP_SLACK=true`, `WORKERS_ENABLED=false` | 🔴 **reaches `http-listening` then CRASHES** — see Bug #B2 |
| In-process e2e | `vitest run tests/graph/builder.test.ts tests/graph/orchestrator.test.ts tests/agents/orchestrator.test.ts` | ✅ 43 pass — booking drives `orchestrator → search → compliance → presentation → purchase → terminal` **when agents are wired with real deps** |

**Two corrections to the static audit, both surfaced only by running:**

- The audit reported `pnpm test:run` = *704 passed / 4 skipped*. That is what you get **without** Redis. With Redis up and `REDIS_URL` set, the 3 redis suites run and **2 of them fail** (Bug #B1). The failure is masked in the default workflow because the suites `skipIf(!REDIS_URL)`.
- The audit predicted boot would succeed with `SKIP_SLACK=true`. It does **not** (Bug #B2): the process binds Fastify, then dies ~3 ms later on a Slack auth call that fires even when Slack is "skipped."

---

## 1. Executive Summary

The travel-agent codebase is a **well-built, well-tested set of components that is not assembled into a running system.** Nearly every subsystem — the LangGraph topology, the six core agents, all seven integrations, SQLite persistence, the BullMQ framework, and the state machine — is implemented to a production standard, follows the strict functional house style, and is covered by passing unit tests. **But the booted process does no work.** `boot()` (`src/index.ts:84`) calls `buildAgentNodes(logger)` with **no `deps`**, so every stateful agent (orchestrator, confirmation, search, compliance, presentation, purchase) resolves to a frozen no-op returning `{}` (`src/agents/index.ts:71-108,124-148`); the compiled graph (`src/index.ts:85`) is a dead local that is never `.invoke()`d outside tests; and `buildSlackApp` (`src/slack/app.ts:9-19`) registers zero handlers, so no Slack interaction reaches anything. `insertBooking` and `buildPorts` have **no non-test callers** — nothing turns a Sheet row or a Slack DM into a booking.

Biggest risks: **(a)** the end-to-end wiring gap that makes the deployed service silently inert (a "fail-quiet" condition that violates CLAUDE.md's *fail loud over quiet success*); **(b)** the entire self-hosted visa pipeline (the intended Sherpa replacement) sitting in four unmerged stacked PRs; **(c)** a set of real bugs — including two that only appear at runtime: BullMQ rejects the colon-delimited job IDs the code generates (Bug #B1), and boot is not resilient to a missing Slack workspace even in skip mode (Bug #B2). The good news: the parts are sound, so remaining work is mostly **assembly and wiring**, not rewriting. Rough shape: **~80% of parts built, ~0% assembled into a product.**

---

## 2. What Works Today (grounded in evidence)

- **Scaffolding & toolchain** — pnpm exact-pinned deps, TS6 `NodeNext`/`strict`, ES2022; `dev/build/typecheck/test` all defined. Build copies migrations to `dist/db/migrations`. ✅ run-verified.
- **SQLite persistence is real and is the source of truth** — numbered migrations auto-run at boot (`src/db/migrate.ts:49`, wired `src/index.ts:77`), WAL enforced with `verifyWal` guard, `bookings`/`audit_log`/`config` + `flight_searches`/`visa_rules` match the epic model (`0001..0004`), typed query helpers wrap writes in transactions.
- **State machine is correct and enforced** — pure transition graph over 15 statuses (`state-machine.transitions.ts:61-92`), effectful `transition()` validates + writes status + appends audit atomically in one txn. `BookingPatch` structurally excludes `status`, so `updateBookingFields` cannot bypass the machine.
- **All six core agents are real pure factories** — orchestrator deterministic routing, confirmation DM + intent parse, search (Duffel retry/filter/rank), compliance (price threshold + visa branching), presentation (option choice + re-confirm cap), purchase (re-search-at-confirm). `tests/agents` = 8 files / 112 tests pass.
- **Offer-expiry domain rule honored** — search persists only summaries, never offer IDs; migration `0003` has no `offer_id` column; refresh re-searches live. A test asserts `FlightOption.id != searchOfferId`.
- **All seven integrations are genuine API clients** with a clean DI layer (`ports.ts` + `wire.ts`); Duffel/LLM-bound content is sanitized + wrapped in boundary tags per CLAUDE.md rule 5. 64 integration tests pass.
- **BullMQ framework is complete** — 7 queues + DLQ, per-queue workers, exponential backoff, PII-redacting loggers, recurring sheet-sync scheduler. (Framework only — handler *effects* are stubs; see §6.)
- **Boot/server/lifecycle/config are solid** — zod-validated frozen env, graceful SIGTERM/SIGINT drain, Fastify `/health`, Docker multi-stage + compose + Northflank runbook.
- **Visa-rules foundation merged** — schema + ISO-3166 seed + group YAML (TBA-32), Wikipedia ingest (TBA-33), group-rule expansion (TBA-34) on `main` with 60 passing tests.
- **The graph flow works in-process when wired** — ✅ run-verified: 43 graph/orchestrator tests drive a booking to `terminal`.

---

## 3. The Critical Gap: Is the System Actually End-to-End Wired?

**No. A booted instance accepts Slack connections, serves `/health`, and schedules jobs — but cannot start, advance, or complete a single booking.** Verified directly against code:

1. **All stateful agents run as no-ops in production.** `boot()` calls `buildAgentNodes(logger)` with `deps` **omitted** (`src/index.ts:84`). Each port-dependent node is `deps?.X ? build(...) : noop` (`src/agents/index.ts:124-148`), so orchestrator + every agent become frozen no-ops returning `{}` (`:71-108`).
2. **The compiled graph is dead code.** `buildGraph({ agents })` is a local at `src/index.ts:85`, logged at `:86`, then **never invoked, stored in `BootHandles`, or returned.** No `.invoke`/`.stream` exists in non-test `src/`.
3. **Slack is not connected to anything.** `buildSlackApp` only constructs the Bolt `App` with **zero handlers**. The real `registerActionHandlers`/`registerMessageHandler`/`wireGlobalErrorHandler` (`src/integrations/slack-events.ts`) exist and are tested but are **never called in non-test `src/`**. Button clicks and DMs are received by socket-mode and silently dropped.
4. **No booking is ever created.** `insertBooking` (`src/db/queries.ts:67`) has no non-test caller. The only scheduled trigger is the sheet-sync **stub** (`src/jobs/handlers/sheet-sync.ts`), which only healthchecks and logs `'sheet-sync stub — would sync'`.
5. **`buildPorts` (the whole DI assembly) is never called at runtime** — referenced only by `tests/integrations/wire.test.ts`. Sheets sync from the state machine is wired to a no-op (`src/index.ts:46` `sheetSyncNoop`).

The "happy" boot logs (`graph built`, `slack socket-mode connected`) actively **mask** this gap. A correct skeleton with correct organs and no nervous system connecting them.

---

## 4. Completion Status by TBA

Legend: **done** = on `main`, meets code ACs · **partial** = on `main`, real gaps · **missing** = not implemented · **unmerged** = green on a branch, not on `main`.

| ID | Title | Status | What's missing / notes |
|---|---|---|---|
| TBA-25 | Scaffolding & LangGraph | done | Live graph compiled **without** checkpointer (`index.ts:85`), so prod runs aren't checkpointed despite `setupCheckpointer`. `PACKAGE_VERSION` hardcoded. |
| TBA-26 | SQLite schema & persistence | done | No literal `agent_checkpoints` table (delegated to `SqliteSaver`). `seedCountryMeta` has **no boot caller** → `country_meta` empty in prod. |
| TBA-27 | BullMQ queues & scheduling | done | Framework done; **all handler effects are stubs** (see TBA-14/22). Job-id bug at runtime — Bug #B1. |
| TBA-28 | Monitoring/alerting/LangSmith | missing | Deferred & never done. Only baseline pino + LangSmith env + minimal `/health`. No `/metrics`, no enriched `/health`, no alerts, no `#travel-agent-alerts`. |
| TBA-29 | Sherpa fallback | done | Implemented in Track 2; static fallback + `SHERPA_ENABLED` toggle. Superseded by visa-rules epic (TBA-35). |
| TBA-30 | Docker & Northflank | done | Prose runbook, not declarative `northflank.yaml`; no CI pipeline. Acceptable per spec. |
| TBA-31 | State machine | done | `forceTransition`/manual override (reactivate `Declined by employee`) intentionally deferred — no outgoing edge from that terminal status. |
| TBA-1 | Duffel integration | done | Module real; `buildDuffelClient` never called in boot. `getOffer` not surfaced via `DuffelPort`. |
| TBA-2 | Sherpa (visa) integration | done | Module real; not wired in boot; no audit-log write at the integration boundary. |
| TBA-3 | Slack bot setup | partial | Handlers **never called at boot** (`index.ts:92-98`). Bot connects but listens to nothing. |
| TBA-4 | Gmail confirmations | partial | "Coordinator notified if email fails" not implemented (`gmail.ts:61-67` only logs+rethrows). Client never wired. |
| TBA-5 | Google Sheets schema/sync | partial | `sheet-sync` handler is a **stub**; no Sheet→SQLite poll; no status-dropdown provisioning; state-machine Sheets emit is a no-op. |
| TBA-6 | Orchestrator agent | done | — (✅ flow run-verified) |
| TBA-7 | Confirmation agent | done | RU/EN NLU only in LLM prompt; no RU fixture. Minor. |
| TBA-9 | Search agent + resolver | done | Airport catalogue ~95 entries vs spec's 200+; no non-stop-ranking unit test. |
| TBA-10 | Compliance agent | done | — |
| TBA-11 | Presentation agent | done | — |
| TBA-12 | Purchase agent | done | TBA-23 self-purchase amount audit-field write absent (deferred stub). Minor. |
| TBA-8 | Coordinator escalation response | missing | `src/agents/escalation.ts` is a pure stub; `handleCoordinator*Response` are no-ops. No proceed/update/cancel intents, no tests. |
| TBA-13 | Coordinator manual trigger | partial | Trigger routing works **but**: (1) +1 priority **bug** — `handleTrigger` before `handlePlus1` (`orchestrator.ts:188-189`); (2) can't reactivate `Declined by employee` (no edge); (3) sheet trigger detection is a stub. |
| TBA-14 | Audit log taxonomy | partial | Transition-level audit exists; the AuditEvent union, `audit-events.ts`, per-event helpers, agent-level audit calls do **not**. |
| TBA-21 | City→airport resolution | partial | Static+fuzzy+translit solid; **LLM fallback absent**; unresolved inputs dead-end. |
| TBA-22 | Employee decline flow | partial | Decline handled only at 2 statuses. No pre-router detection, no decline edges elsewhere, no job-cancel-on-decline, no coordinator notify. |
| TBA-23 | Budget estimation | missing | Only Sheets-tab I/O helper. No agent, no Duffel fan-out, no migration, no tests. |
| TBA-16 | Edge-case handling | missing | `tests/e2e/` empty. Depends on unimplemented TBA-22/21. |
| TBA-17 | E2E testing | missing | `tests/e2e/` has **no files**. No happy-path harness. (A working in-process pattern exists in `tests/graph/builder.test.ts` to build on.) |
| TBA-32 | Visa schema & seed | done | On `main`. 247 ISO-3166 rows, 7 group YAML, zod schemas. |
| TBA-33 | Wikipedia ingest | done | On `main` (PR #13). **No production caller** — `runIngestion` never scheduled. |
| TBA-34 | Group-rule expansion | done | On `main` (PR #14). **No production caller** — `expandGroupRules` never invoked outside tests. |
| TBA-35 | checkVisa via SQLite + Sherpa removal | unmerged | Branch `tba-35-checkvisa-sqlite`, PR #15. **Foundation of the stack.** 32 tests pass. |
| TBA-36 | Coordinator T1 verify CLI | unmerged | Branch `tba-36-verify-cli`, PR #16, stacked on TBA-35. 41 tests pass. |
| TBA-37 | Ad-hoc refresh CLI | unmerged | Branch `tba-37-refresh-cli`, PR #17, stacked on TBA-35. 29 tests pass. |
| TBA-38 | Disclaimer & tier messaging | unmerged | Branch `tba-38-tier-aware-messaging`, PR #18, stacked on TBA-35. 55 tests pass. **Gate: HR/legal disclaimer copy is placeholder.** |

---

## 5. Unmerged Branches That Must Be Integrated (and in order)

The four real unmerged branches form a **linear stack rooted at TBA-35**, all branched from current `main`, 0 commits behind, so each fast-forwards onto `main` with no conflict *against main*. The only coupling is among themselves via the shared TBA-35 base.

**Merge order is a hard constraint:**

1. **`tba-35-checkvisa-sqlite` (PR #15) — FIRST.** Foundation; PRs #16/#17/#18 each contain its 3 commits. Switches `checkVisa` from Sherpa HTTP + `visa-requirements.json` to SQLite `visa_rules`/`transit_rules`, removes `SHERPA_ENABLED`, deletes `visa-requirements.json`. Until it merges, the visa epic's user-facing value is not live and `main` still uses the old Sherpa path.
2. **`tba-36-verify-cli` (PR #16)** and **`tba-37-refresh-cli` (PR #17)** — next, either order. Both leave `compliance/check.ts` at the TBA-35 state (mutually non-conflicting there). **Caveat:** both edit `.env.example`, `package.json`, `src/config/env.ts` → sequential merges produce trivial, resolvable conflicts.
3. **`tba-38-tier-aware-messaging` (PR #18)** — last. The only one that further edits `compliance/check.ts`, so merging last avoids conflicts with #16/#17. **Gate:** disclaimer copy in `src/config/visa-disclaimer.ts` is flagged *"PENDING HR/legal sign-off"* — a spec DoD item. Obtain sign-off before it ships.

**Already merged / no action:** `track2-external-apis` (tip is an ancestor of `main`), `tba-32/33/34`, `track4-spec`, `track4-carryover`. All seven `worktree-agent-*` branches have **zero unique commits** — safe to prune.

---

## 6. Bugs & Correctness / PII / State-Machine Risks

### Runtime bugs found by running (✅ run-verified)

> **Update 2026-05-30: #B1 and #B2 are now FIXED** (TDD, 712/712 tests pass with Redis, boot stays up and serves `/health`). Details inline below.

- **#B1 — BullMQ rejects the colon-delimited job IDs the code generates.** ✅ **FIXED** — added `toBullJobId` (`src/jobs/idempotency.ts`) replacing `:`→`-`, applied at all three `queue.add({jobId})` boundaries (`idempotency.enqueue`, `dlq.ts`, `wire.schedule`) and to the `cancelByPrefix` prefix. BullMQ 5.76.8's `Job.validateOptions` throws `Custom Id cannot contain :`, but job IDs are built with colons: `jobIdFor` → `` `${queue}:${bookingId}:${suffix}` `` (`src/jobs/idempotency.ts:6`), `attachDlq` → `` `${worker.name}:${entry.originalJobId}` `` (`src/jobs/dlq.ts:34`), and `buildJobsPort.schedule` passes caller job IDs straight through (`src/integrations/wire.ts:108`). Consequences: (1) `enqueue()` (used by `employee-reminder.ts:13`, `receipt-reminder.ts:13`) **throws at runtime**; (2) DLQ writes throw and are **swallowed by `.catch()`** (`dlq.ts:35`) — dead-letter routing silently fails. Two redis tests fail on this; the breakage is hidden in normal runs because the redis suites `skipIf(!REDIS_URL)` and the DLQ error is logged-and-swallowed. **Fix:** change the job-id separator from `:` to `-` (or `__`) in `idempotency.ts`, `dlq.ts`, and any wire/scheduler caller, and update the two tests' expected IDs. *Effort: S.* Route through `state-machine-reviewer`/jobs awareness; this is a real production blocker for the entire jobs subsystem.
- **#B2 — boot crashes without a real Slack workspace, even with `SKIP_SLACK=true`.** ✅ **FIXED** — added `resolveSlackApp` (`src/slack/app.ts`) that returns a no-op `SlackHandle` and never constructs the Bolt `App` when `SKIP_SLACK`; `boot()` now boots, stays alive, and serves `/health` with placeholder env. `SKIP_SLACK` only guards `slack.start()` (`src/index.ts:92-98`); `buildSlackApp` still *constructs* the Bolt `App` (`src/slack/app.ts`), which fires an async `auth.test` that rejects with `invalid_auth` → **unhandled rejection → process exit**. Empirically: boot logs `db-ready → llm-ready → graph-ready → http-listening (3939) → slack-built → slack-skipped`, then dies ~3 ms later. Fastify bound successfully, so `/health` would work if the process survived. **Fix:** don't construct the Bolt `App` when `SKIP_SLACK` (gate `buildSlackApp` behind the flag, return `null`), and/or add a top-level `unhandledRejection` handler so a Slack auth failure doesn't take down the HTTP server. *Effort: S.* This is what blocks any local/dev run.

### Correctness bugs (verified against code)

- **TBA-13 +1 priority inversion.** `orchestrator.ts:188-189` runs `handleTrigger` before `handlePlus1`, so a manual `trigger='start'` wins over `+1=Yes`; spec requires +1 priority. Reorder the `??` chain (verify intended semantics first). *Effort: S.*
- **Stuck terminal/manual states.** `EDGES` (`state-machine.transitions.ts:61-92`) has **no outgoing edge** from `Declined by employee` or `+1 — manual handling`. A manual trigger on a declined row throws `InvalidTransitionError`; a `+1` booking has no sanctioned exit. The deferred `forceTransition` does not exist.
- **Visa-escalation status has no functional graph handler.** `visa.escalateIfRequired` (bound to `Visa escalation` via `routing.ts:30`) is a pure stub; real logic lives in `compliance.runVisaStep`, and `compliance.handleCoordinatorVisaResponse` is never called.
- **`offer-refresh` queue has a worker/handler but no producer** — nothing enqueues `QUEUE.offerRefresh` in `src/`; the path is dead and its handler calls `noopSearch`.
- **Inconsistent escalation jobIds.** Producer schedules with `present:<id>` (`presentation/index.ts:112-118`) while the reminder handler re-enqueues with `employee-escalation:<id>` (`employee-reminder.ts:13-18`) — two IDs for one logical escalation defeat dedup once agents are real (and both hit Bug #B1).
- **`routeAfterAgent` masks no-ops as terminal.** Falls back to `'terminal'` when `currentAgent` is unknown/empty (`routing.ts:79-82`); a no-op returns `{}` leaving `currentAgent` unchanged → dispatch silently depends on prior value.
- **Potential orchestrator↔compliance loop.** `compliance.awaitPpResolution` routes back to `orchestrator` (`compliance/index.ts:64`) and `handlePp` re-escalates with no cycle guard.

### PII / domain-rule risks

- **FP-style violation (CLAUDE.md rule 1).** `LlmParseError extends Error` (`src/integrations/llm/intents/_shared.ts:3`) — a `class` with inheritance, widely imported. (The state machine's `Error` subclasses are the sanctioned exception; this one is not.)
- **DLQ payload bypasses pino redaction.** `DlqEntry.reason = err.message` written unredacted to the queue (`dlq.ts:31`) — an error embedding PII leaks into Redis.
- **Untrusted external `status` not validated.** Sherpa `status` trusted as a valid `VisaStatus` with no zod/enum check (`sherpa.ts:119-121`) — violates CLAUDE.md rule 5.
- **Receipt image URL has no SSRF/allowlist check** — `input.url` passed straight to Anthropic (`receipt.ts:56-59`).
- **No DLQ drainer/alerting/retention** (`queues.ts:15`) — entries accumulate unbounded; nothing reads or alerts on them.

### Operational (not crashes, but product-fatal)

- **Sheets never synced** — `emitSheetSync` is a no-op (`index.ts:46`) + stub handler, so the external source-of-truth Sheet drifts on every transition.
- **Visa dataset never populates in prod** — `runIngestion`/`expandGroupRules` have no scheduler/CLI/job caller; downstream lookups may silently get `null`.
- **All reminder/escalation effects are no-op stubs** (`employeeOutreach.*`, `escalation.*`, `receipt.*`) — every timer-driven nudge produces zero side-effects.

---

## 7. Test & Build Health (✅ run-verified)

- `pnpm typecheck` clean; `pnpm build` succeeds (migrations copied to `dist/db/migrations`).
- `pnpm test:run` **without** Redis: ~704 pass, 3 redis suites auto-skip.
- `REDIS_URL=… pnpm test:run` **with** Redis 7: **706 passed, 2 FAILED** (`tests/jobs/idempotency.redis.test.ts`, `tests/jobs/dlq.redis.test.ts`) — both Bug #B1.
- Branch suites are green in their worktrees: TBA-35 (32), TBA-36 (41), TBA-37 (29), TBA-38 (55).
- Coverage is strong but **unit/component-level only**. `tests/e2e/` is **empty**: no full-boot booking-flow test, no LangSmith/BullMQ firing verification. The graph is exercised only by `tests/graph/builder.test.ts` (hand-wired agents, not the production `boot()` path).
- **Caveat:** green tests do **not** indicate a working system here — tests inject their own real deps and fakes, whereas `boot()` wires no-ops. *Green tests + inert runtime* is exactly the state this codebase is in.

---

## 8. How to Run Locally & Realistic E2E Options

### Boot requirements

`loadEnv()` hard-fails fast if any of these are absent (all `z.string().min(1)`, no defaults): `ANTHROPIC_API_KEY`, `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT`, `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_SIGNING_SECRET`, `DUFFEL_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_SHEET_ID`, `GMAIL_SERVICE_ACCOUNT_JSON`, `GMAIL_SENDER` (valid email), `REDIS_URL`, `DB_PATH`. The two service-account vars must be **well-formed base64 of JSON with non-empty `client_email`+`private_key`** — a naive `changeme` breaks boot.

### Minimal placeholder env (current reality)

```bash
SA=$(printf '{"client_email":"x@y.z","private_key":"k"}' | base64)
# ...export the 13 vars (see env.ts), SKIP_SLACK=true, WORKERS_ENABLED=false...
pnpm install && pnpm typecheck && pnpm build && pnpm dev
```

⚠️ **As of today this boots Fastify but then crashes on Bug #B2** (Slack `auth.test` fires even with `SKIP_SLACK=true`). Until #B2 is fixed, you cannot keep the process alive locally without real Slack tokens. After the #B2 fix, `/health` on `:3000` will respond — but note this only confirms the process boots; **there is no booking flow to exercise** until the §9 P0 wiring exists.

### Running the test suite

```bash
pnpm test:run                                   # ~704 pass; redis suites auto-skip
docker run -d -p 6379:6379 redis:7-alpine
REDIS_URL=redis://localhost:6379 pnpm test:run  # runs redis suites — 2 currently FAIL (Bug #B1)
```

### Realistic E2E options

- **Real Slack-driven E2E: NOT feasible today.** Needs a real workspace + socket-mode tokens **and** live Duffel/Sheets/Gmail/Anthropic creds, **and more fundamentally** there is no Slack event wiring and `boot()` builds no-op agents. Blocked behind the P0 wiring, not behind credentials.
- **Offline LangGraph harness — the only reproducible E2E today (✅ pattern run-verified).** Compile the graph with real agent deps backed by a seeded `:memory:` SQLite DB + `tests/_fakes/` ports, then `compiled.invoke(initialState)` and assert it reaches `currentAgent:'terminal'`. Proven in `tests/graph/builder.test.ts:287-370` and `tests/agents/orchestrator.test.ts` (43 tests pass). Recommended shape:
  1. `const db = getDatabase(':memory:'); runMigrations(db); insertBooking(db, newBooking)` — `status:'Pending'`, valid fields, `ppApproved:'yes'`.
  2. `const ports = createPortsFake()` (`tests/_fakes/index.ts`); for the Pending→Searching path set `ports.sheets.findRowByEmployeeId` → `{rowNumber:1, trigger:'start'}`.
  3. Build `OrchestratorDeps` mirroring the adapter in `src/index.ts:40-68` (real `stateMachine.transition`, no-op `emitSheetSync`).
  4. `buildAgentNodes(logger, { orchestrator, search, compliance, presentation, purchase, confirmation })` **with deps**, then `buildGraph({ agents })`.
  5. `await compiled.invoke(initialState)`; assert termination + side-effect seams.

  This is the basis for the missing TBA-17 harness and should be the first test built once P0 wiring exists.

---

## 9. Prioritized Roadmap

### P0 — Blocks any correct operation

1. ~~**Fix boot resilience (Bug #B2).**~~ ✅ **DONE 2026-05-30** — `resolveSlackApp` gates Bolt-App construction behind `SKIP_SLACK`; boot stays alive + serves `/health`. (Top-level `unhandledRejection` guard intentionally skipped to avoid masking real errors.)
2. ~~**Fix the BullMQ job-id bug (Bug #B1).**~~ ✅ **DONE 2026-05-30** — `toBullJobId` sanitizes `:`→`-` at every BullMQ `add` boundary + `cancelByPrefix`; the 2 redis suites and 4 new unit tests pass.
3. **Wire real agent deps into `boot()`.** Construct `buildPorts(...)` from real clients in `src/index.ts`; assemble `Orchestrator/Search/Compliance/Presentation/Purchase/ConfirmationDeps`; pass to `buildAgentNodes(logger, deps)`. *Why:* every agent is a no-op today. *Effort: M (deps shapes + state-machine adapter already exist at `index.ts:40-68`).*
4. **Wire Slack inbound events to the graph/agents.** Call `registerActionHandlers`/`registerMessageHandler`/`wireGlobalErrorHandler` in `boot()` and route replies/clicks to `confirmation.handleReply`, `presentation.handleReply`, coordinator handlers, `purchase.parseReceipt`. *Effort: M.*
5. **Create a booking entrypoint + invoke the graph.** Implement the real `sheet-sync` handler (Sheet row → `insertBooking` → invoke), replacing the stub; actually call `compiled.invoke(...)` in a production path. *Effort: M–L.*
6. **Implement resume-after-await.** Connect the four passthrough await nodes / external re-entry (replies, coordinator decisions, receipts, timeouts) to the real agent methods. *Why:* the graph halts at the first DM in every branch. *Effort: L (core flow-control design).*
7. **Replace no-op reminder/escalation/sheet-sync effects with real ones.** Point job handlers at real agent methods; wire `emitSheetSync` to the real Sheets client. *Effort: M (depends on #3).*

### P1 — Needed for a real, correct E2E

8. **Merge the visa stack in order** TBA-35 → (36, 37) → 38; resolve trivial `.env.example`/`package.json`/`env.ts` conflicts; obtain HR/legal sign-off on `visa-disclaimer.ts` before TBA-38 ships. *Effort: S–M (code is green).*
9. **Fix TBA-13 +1-priority bug** + **add missing state-machine edges** for manual reactivation of `Declined by employee` / exit from `+1` (or build `forceTransition`). Route through `state-machine-reviewer`. *Effort: S+S.*
10. **Implement TBA-8 coordinator escalation response** (proceed/update/cancel + free-text parse); replace no-op `handleCoordinator*Response`. *Effort: M.*
11. **Build the TBA-17 offline graph E2E harness** (§8) and populate `tests/e2e/`. *Effort: M.*
12. **Schedule the visa ingest/expand pipeline** (register `runIngestion`/`expandGroupRules` as job/CLI) and call `seedCountryMeta` at boot. *Effort: S.*

### P2 — Robustness & correctness hardening

13. **Convert `LlmParseError`** from a `class` to a tagged record/factory + type-guard (CLAUDE.md rule 1). *Effort: S (mechanical).*
14. **Validate untrusted external content** — zod-validate Sherpa `status` (`sherpa.ts:119`); SSRF/allowlist guard for receipt image URLs (`receipt.ts:56`). *Effort: S.*
15. **Add a DLQ drainer + retention + alerting; redact DLQ payloads** so `err.message` PII doesn't bypass redaction (`dlq.ts:31`). *Effort: M.*
16. **Complete TBA-22 decline-from-any-stage** (pre-router detection + edges + job-cancel-on-decline) and **TBA-14 audit-event taxonomy** (`audit-events.ts` + agent-level calls). *Effort: M–L each.*
17. **Compile the live graph with the checkpointer** (`index.ts:85` → include `SqliteSaver`) so prod runs are resumable. *Effort: S.*

### P3 — Nice-to-have

18. **TBA-28 monitoring/alerting** — `/metrics`, enriched `/health` (Redis/queue depth/last sync), alert conditions, `#travel-agent-alerts`. *Effort: M.*
19. **TBA-21 LLM airport-resolution fallback** + cache migration + `'llm'` confidence. *Effort: M.*
20. **TBA-23 budget estimation module** (agent, Duffel fan-out, `budget_runs`/`budget_lines`, narrative). *Effort: L.*
21. **Expand airport catalogue to 200+**; add the non-stop-ranking test + RU/EN confirmation NLU fixture. *Effort: S–M.*
22. **Surface `getOffer` through `DuffelPort`**; declarative `northflank.yaml` + CI smoke. *Effort: S each.*

---

**Bottom line:** the codebase is roughly *"80% built parts, 0% assembled product."* P0 (items 1–7, ~2 weeks of focused wiring + two small bug fixes) is what converts a green-test skeleton into a service that can actually process a booking. Everything else is incremental once a booking can flow end-to-end.
