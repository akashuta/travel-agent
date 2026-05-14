# Plan: TBA-25 — Project Scaffolding & LangGraph Setup

## Goal

Bootstrap the travel-agent repository so every downstream Track 1 ticket has a working substrate. Initialize pnpm with exact-pinned versions; configure TypeScript 6 + ESLint + Prettier with the FP-strict rules from `docs/specs/track1-infra.md`; lay out the `src/` tree expected by TBA-26 (db), TBA-27 (jobs), TBA-30 (lifecycle), and TBA-31 (services); construct a LangGraph `StateGraph` with a `BookingState` annotation and an orchestrator node that routes by `booking.status`; register stub agent nodes per the epic architecture; bring up Fastify with `/health`; initialize Slack Bolt in socket mode; wire LangSmith tracing via env; and author the `/track1-status` slash command. Closes TBA-25 AC (epic 359–374).

## Pinned dependencies

From `Travel_Booking_Agent_Epic_v3.md` lines 17–48 + one addition for TBA-26's checkpointer. Exact versions only — no `^`, no `~`.

Runtime: `@langchain/langgraph 1.3.0`, `@langchain/langgraph-checkpoint-sqlite <pin via Context7 to 1.3.x-compatible at impl>`, `@langchain/core 1.1.46`, `@langchain/anthropic 1.3.29`, `@anthropic-ai/sdk 0.96.0`, `langsmith 0.7.0`, `fastify 5.8.5`, `bullmq 5.76.8`, `ioredis 5.10.1`, `better-sqlite3 12.10.0`, `@slack/bolt 4.7.2`, `googleapis 171.4.0`, `google-spreadsheet 5.2.0`, `@duffel/api 4.25.0`, `zod 4.4.3`, `dotenv 17.4.2`, `pino 10.3.1`.

Dev: `typescript 6.0.3`, `tsx 4.21.0`, `vitest 4.1.6`, `pino-pretty 13.1.3`, `@types/better-sqlite3 7.6.13`, `@types/node` (matched to Node 22), `eslint 9.x` (pin exact at impl), `@typescript-eslint/parser`, `@typescript-eslint/eslint-plugin`, `eslint-plugin-functional` (or equivalent for `no-class`, `no-this`, etc.), `prettier 3.x` (pin exact at impl).

`package.json` declares `"packageManager": "pnpm@10.<exact>"`. `pnpm-lock.yaml` is committed.

## Files to create

| Path | Purpose | Key exports / contents |
|---|---|---|
| `package.json` | npm metadata, pinned deps, scripts | `dev`, `build`, `start`, `typecheck`, `test`, `test:run`, `lint`, `format` |
| `tsconfig.json` | TypeScript config | `target: "ES2022"`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`, `strict: true`, `noUncheckedIndexedAccess: true`, `outDir: "dist"`, `rootDir: "src"`, `resolveJsonModule: true` |
| `eslint.config.js` | Flat-config ESLint with FP-strict rules | `no-restricted-syntax` banning `ClassDeclaration`/`ThisExpression`/`Decorator`; `no-param-reassign: ["error", { "props": true }]`; `prefer-const: "error"`; `max-lines: ["error", { "max": 200, "skipBlankLines": true, "skipComments": true }]`; custom `no-inline-comments` rule; integrate `eslint-plugin-functional` for `functional/no-classes`, `functional/no-this-expressions`, `functional/immutable-data` |
| `.prettierrc` | Prettier config | `singleQuote: true`, `semi: true`, `printWidth: 100`, `trailingComma: "all"` |
| `.gitignore` (augment) | Exclude build, env, sqlite, coverage, IDE | `dist/`, `node_modules/`, `.env`, `.env.*` (except `.env.example`), `*.sqlite`, `*.sqlite-journal`, `*.sqlite-wal`, `*.sqlite-shm`, `coverage/`, `.vscode/`, `.idea/`, `data/` |
| `.env.example` | Documents every required env var | `ANTHROPIC_API_KEY`, `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT`, `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_SIGNING_SECRET`, `DUFFEL_API_KEY`, `SHERPA_API_KEY`, `SHERPA_ENABLED`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_SHEET_ID`, `GMAIL_SERVICE_ACCOUNT_JSON`, `GMAIL_SENDER`, `REDIS_URL`, `DB_PATH`, `PORT`, `NODE_ENV`, `LOG_LEVEL` |
| `vitest.config.ts` | Test runner config | `test.environment: 'node'`, `test.include: ['tests/**/*.test.ts']`, `test.setupFiles`, `coverage.provider: 'v8'` |
| `src/config/env.ts` | zod-validated env loader | `Env` type; `loadEnv()` reads `process.env` once, parses with zod, returns frozen object. Required vars throw with a readable aggregated message. Base64 service-account JSONs are decoded and re-parsed by the schema; never written to disk. |
| `src/config/constants.ts` | Hard-coded knobs | trip price flag threshold, max retries, log paths for pino redaction |
| `src/utils/logger.ts` | pino with redaction | `createLogger(env)` returns root logger. Redaction paths: `*.password`, `*.token`, `*.apiKey`, `*.authorization`, `booking.passport_country` (defensive — country code IS allowed but logged once at info, never raw at debug), `*.service_account_json`, `*.private_key`. `LOG_LEVEL` honored. |
| `src/integrations/llm.ts` | Configured Anthropic clients | Exports `chatAnthropic` (ChatAnthropic instance, tracing enabled via env), `anthropic` (raw `@anthropic-ai/sdk` client). No singleton; clients constructed at import using `loadEnv()`. |
| `src/graph/state.ts` | `BookingState` annotation | LangGraph `Annotation.Root({...})` with the BookingState fields per epic 105–130. Reducer-style state deltas — channels declared with their merge functions (`null`-replace semantics for scalars, list-append for `messages`, etc.). Re-exports `BookingStatus` from `src/services/state-machine.ts` once that lands; in TBA-25 a temporary union literal stands in (TBA-31 supersedes). |
| `src/graph/orchestrator.ts` | Pure router function | `route(state): NodeName` — single `switch` on `state.booking.status` mapping each status to the appropriate stub agent node name. Pure: no side effects, no `this`. Throws `OrchestratorError` (function, not class — `Error` wrapper helper) for unknown status. |
| `src/graph/builder.ts` | `StateGraph` factory | `buildGraph(deps): CompiledGraph` — adds nodes, defines conditional edge from `orchestrator` keyed by `route()`, compiles with the SQLite checkpointer from TBA-26 (deps-injected). Pure function over deps. |
| `src/agents/employee-outreach.ts` | Stub | `initialDM`, `reminder`, `escalateAfterTimeout` — each a pure async function returning a state delta. Track 1: log + return empty delta. Track 2 fills bodies. |
| `src/agents/escalation.ts` | Stub | `toCoordinator`, `nudgeCoordinator` — same shape. |
| `src/agents/receipt.ts` | Stub | `reminder`, `escalation`, `parseReceipt` — same shape. |
| `src/agents/search.ts` | Stub | `searchFlights`, `priceFlagCheck` — same shape. |
| `src/agents/visa.ts` | Stub | `check`, `escalateIfRequired` — same shape. |
| `src/agents/purchase.ts` | Stub | `confirm`, `markPurchased` — same shape. |
| `src/agents/plus1-handler.ts` | Stub | `manualHand off` — same shape. |
| `src/agents/index.ts` | Barrel | Exports `AgentNodes` shape consumed by `src/jobs/handlers/*` (TBA-27) and `src/graph/builder.ts`. |
| `src/server.ts` | Fastify boot | `buildServer(deps): FastifyInstance`. `/health` returns `{ status: 'ok', uptimeMs, version, env: env.NODE_ENV }`. No routes beyond `/health` in Track 1. |
| `src/slack/app.ts` | Slack Bolt socket-mode init | `buildSlackApp(env)` returns App; lazy `start()` separated from construction so tests can build without real tokens. |
| `src/index.ts` | Entry point | Loads env → constructs logger → opens DB (TBA-26) → runs migrations (TBA-26) → constructs LLM clients → builds graph → boots Fastify → starts Slack → starts scheduler (TBA-27, behind `WORKERS_ENABLED`) → registers shutdown handler (TBA-30). Subsystem handles are exposed so the shutdown helper can dispose them. |
| `.claude/commands/track1-status.md` | Slash command | Markdown prompt that asks Claude to: (a) read this file and the epic, (b) walk AC bullet-by-bullet for TBA-25..31, (c) for each AC, run a verification command or grep, (d) emit a `- [x] / - [ ]` checklist with file refs. |
| `tests/graph/orchestrator.test.ts` | TDD | Table-driven: every `BookingStatus` → expected node name. Unknown status throws. Pure-function test, no fixtures. |
| `tests/server.test.ts` | TDD | Inject mock logger; `app.inject({ method: 'GET', url: '/health' })` returns 200 with expected shape. |
| `tests/config/env.test.ts` | TDD | Required-var missing throws with the missing key in the message; valid env returns the typed object; `SHERPA_ENABLED=true` requires `SHERPA_API_KEY`. |

Every file ≤200 lines; lean toward much smaller. `src/index.ts` is the most at-risk for bloat — split wiring into small `bootstrap*` helpers if it approaches 150 lines.

## Test plan (TDD order)

1. **`env.test.ts: rejects missing required vars`** → write `src/config/env.ts` zod schema until green. Cheapest test, drives the most foundational module.
2. **`env.test.ts: parses base64 service account`** → extend the schema's `transform` to decode + JSON-parse.
3. **`orchestrator.test.ts: routes by status`** → write `src/graph/orchestrator.ts` with the switch. Drives the `BookingStatus` enum shape (temporary literal here; TBA-31 supplies the canonical version).
4. **`orchestrator.test.ts: unknown status throws`** → add default-case error helper.
5. **`server.test.ts: /health returns 200`** → write `src/server.ts` with `buildServer(deps)` + the single route.
6. Wire `src/index.ts` last — it has no direct test (covered by smoke), but every subsystem it imports has a unit test.

## Verification

- `pnpm typecheck` — zero errors.
- `pnpm test:run` — all five tests above green.
- `pnpm lint` — clean (no inline comments anywhere; no `class`; `max-lines` not breached).
- `pnpm build` — `dist/` populated, no TS errors at emit.
- Manual smoke: `pnpm dev` with a `.env` containing dummy values for required keys → process boots → `curl localhost:3000/health` returns 200. Slack Bolt will fail without real tokens — guard with `SKIP_SLACK=true` env flag for the smoke (or accept the boot error in dev when no real Slack workspace is available).
- `mcp__gitnexus__group_sync` runs cleanly after the commit; subsequent tickets use `query`/`impact`/`route_map` against the indexed graph.

## Risks / open questions

- **`ChatAnthropic` + LangSmith tracing wiring.** Tracing is enabled by setting `LANGSMITH_TRACING=true` + the API key env vars before any LangChain import. Confirm via Context7 that the env-var contract is unchanged in `langsmith 0.7.0` and that `@langchain/anthropic 1.3.29` honors it without explicit callback wiring. If extra wiring is needed, add a small `src/integrations/tracing.ts` and import it first in `src/index.ts`.
- **Slack Bolt socket-mode tokens at boot.** Bolt App construction is cheap, but `.start()` opens the WebSocket. Tests must NOT call `.start()`; `src/index.ts` does. Mitigation: separate construction from start in `src/slack/app.ts`.
- **`@langchain/langgraph-checkpoint-sqlite` version.** Not in the epic's pinned list. Resolve via Context7 to the version matching `@langchain/langgraph 1.3.0`. Document the exact pin in `package.json`.
- **ESLint `no-inline-comments` rule.** No standard rule by that name; will be implemented via `eslint-plugin-functional` or a hand-rolled `no-restricted-syntax` matcher against `Line` comments not followed by a doc-comment marker. Verify the rule actually fires on real inline comments at implementation time.
- **Slash command coverage.** `/track1-status` is a markdown prompt that asks Claude to verify AC. It does not run automated checks — it is an LLM-driven status report. That is by design; automated CI verification lives in the verification gate.
- **`+1 — manual handling` and other status strings with whitespace/em-dash** — the canonical strings used as TypeScript string-literal union members include spaces, em-dashes, and `+`. Confirm ESLint and Prettier do not choke; if they do, escape or move the union to a generated `.d.ts`.

## Out of scope for this ticket

- Real SQLite migrations / queries (TBA-26).
- BullMQ wiring (TBA-27 — the scheduler entry point is referenced from `src/index.ts` but its module body lands in TBA-27).
- Docker / Northflank (TBA-30 — `src/lifecycle/shutdown.ts` is referenced from `src/index.ts` but its body lands in TBA-30).
- `state-machine.ts` (TBA-31).
- Any real Slack/Duffel/Sherpa/Sheets/Gmail logic (Track 2).
- LangSmith dashboard configuration beyond env-driven tracing (TBA-28).
- CI pipeline (deferred).

## /track1-status slash command content

`.claude/commands/track1-status.md`:

```
---
description: Report TBA-25..31 acceptance-criteria status against the epic
---

Walk every acceptance criterion in `Travel_Booking_Agent_Epic_v3.md` lines 359–539 (TBA-25 through TBA-31). For each AC bullet:

1. Quote the bullet verbatim.
2. Determine if it is satisfied in the current repo state. Use Read / Grep / Bash as needed.
3. Emit a markdown checkbox: `- [x] <quoted bullet>` if satisfied, `- [ ] <quoted bullet>` if not, with a one-line justification and a file ref when possible.

Group by ticket. End with a summary line: `Track 1: X/Y AC satisfied`.

Do not modify any file. Do not run tests — just inspect.
```

Implementation note: the body of the slash command lives in the file at commit time. Adjust line numbers when the epic file is regenerated.
