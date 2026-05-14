# Plan: TBA-30 — Docker & Northflank Deployment

## Goal

Containerize travel-agent as a single Node 22 image and document its Northflank deployment so every TBA-30 AC bullet is met without changing the runtime contract established by TBA-25/26/27. Deliverable: multi-stage Dockerfile (build → slim runtime), `.dockerignore`, local `docker-compose.yml` (app + Redis), Northflank runbook covering env-var mapping, resource limits, auto-scale guidance, `/health` probe, SQLite volume mount, graceful-shutdown helper wired into `src/index.ts`. Secrets via env only — never on disk, never logged. Google/Gmail service-account JSON base64-decoded from env at boot. Image fits under Northflank's 512MB/0.5 vCPU starting envelope. SIGTERM drains BullMQ → closes Redis → closes SQLite → closes Fastify in that order before exit.

## Container topology

Single container, one Node process, three components: Fastify HTTP (`$PORT`, default 3000, `/health`), Slack Bolt **socket mode** (no inbound port), BullMQ workers via `src/jobs/scheduler.ts`. Deliberate for Track 1: simpler ops, low traffic, BullMQ's Redis backing already isolates worker latency from HTTP. Split `web`/`worker` services sharing the same image with different `CMD`s is future work (Track 2/3). Slack socket-mode means **no public ingress for Slack** — only `/health` needs an exposed port for Northflank's probe.

## Files to create / modify

### `Dockerfile` — new (multi-stage)

**Stage 1 — `builder`** (`FROM node:22-slim AS builder`):
- Install `build-essential`, `python3`, `pkg-config` (required for `better-sqlite3` native compile).
- Enable corepack; pin `pnpm` to the version declared in `package.json` `packageManager`.
- `WORKDIR /app`.
- `COPY package.json pnpm-lock.yaml ./` (cache layer).
- `RUN pnpm install --frozen-lockfile` — installs dev deps so `tsc` is available; forces `better-sqlite3` to compile against the slim image's glibc/Node ABI.
- `COPY tsconfig.json src ./`.
- `RUN pnpm build` → emits `dist/`.
- `RUN pnpm prune --prod` — strips dev deps so stage 2 copies a clean tree.

**Stage 2 — runtime** (`FROM node:22-slim`):
- `ENV NODE_ENV=production`.
- Create non-root user `app` (uid 10001); `/data` owned by `app` (volume mount target for SQLite).
- `WORKDIR /app`.
- `COPY --from=builder --chown=app:app /app/node_modules ./node_modules`
- `COPY --from=builder --chown=app:app /app/dist ./dist`
- `COPY --from=builder --chown=app:app /app/package.json ./package.json`
- `USER app`.
- `EXPOSE 3000`.
- `CMD ["node", "dist/index.js"]`.
- No `HEALTHCHECK` in the Dockerfile — Northflank owns the probe.

Constraints: no secrets in the image, no `.env` copy, no `ARG` carrying sensitive data, no `npm`/`pnpm` invocation at runtime.

### `.dockerignore` — new

`node_modules`, `.env`, `.env.*`, `*.sqlite`, `*.sqlite-journal`, `*.sqlite-wal`, `*.sqlite-shm`, `tests`, `.git`, `.github`, `.gitnexus`, `docs`, `*.md`, `dist`, `coverage`, `.idea`, `.vscode`, `.claude`, `.DS_Store`, `npm-debug.log*`, `pnpm-debug.log*`.

### `docker-compose.yml` — new (local dev)

Services:
- `app`: `build: .`, `env_file: .env`, `ports: ["3000:3000"]`, `depends_on: redis: { condition: service_healthy }`, `volumes: ["./data:/data"]`, `restart: unless-stopped`.
- `redis`: `image: redis:7-alpine`, named volume `redis-data:/data`, healthcheck `redis-cli ping` every 5s.

Default `REDIS_URL=redis://redis:6379` in the `app` env block (overrideable by `.env`).

Local-only; Northflank does not consume this file.

### `northflank/service.md` — new (runbook)

Markdown runbook is the safe baseline (Northflank's declarative-config support varies by plan). If `northflank.yaml`/`northflank.json` is available, mirror the runbook there; runbook stays authoritative for prose.

Captures:
1. Service type: combined service, single deployment.
2. Build source: Git-linked repo, branch `main`, Dockerfile at repo root.
3. Resource limits: 512 MB RAM, 0.5 vCPU at launch.
4. Auto-scale guidance: stay at 1 instance for Track 1 (single SQLite file blocks horizontal scaling); vertical scale to 1 GB / 1 vCPU if RSS p95 > 80% for 10 min.
5. Ports: internal 3000 (HTTP). No public ingress unless `/health` needs external probing.
6. Health check: HTTP GET `/health` every 30s, 5s timeout, 3 failures = unhealthy. Grace period 30s for cold start.
7. Volume: 1 GB persistent mounted at `/data`; `DB_PATH=/data/booking.db`.
8. Graceful-shutdown timeout: 30s; our hard-kill timer is 25s so we self-abort cleanly.
9. Env-var mapping table (see below).
10. Deploy procedure: push to `main` → auto-build → traffic shifts on probe pass.
11. Rollback: redeploy previous image tag; SQLite migrations must be backward-compatible (constraint flows to TBA-26).

### `src/lifecycle/shutdown.ts` — new

Strict-FP module. No class. Module-level functions returning new state.

Exports:
- `type ShutdownStep = { readonly name: string; readonly run: () => Promise<void> }`.
- `type ShutdownConfig = { readonly steps: readonly ShutdownStep[]; readonly hardKillMs: number; readonly logger: Pick<Logger, 'info' | 'error'> }`.
- `registerShutdown(config): () => Promise<void>` — installs `SIGTERM`/`SIGINT` handlers; returns disposer for tests; idempotent on duplicate signal.
- `runSteps(steps, logger): Promise<void>` — sequential, awaits each, logs `{ step: name, ok, durationMs }` (names only — never values). Continues on per-step failure; aggregates and rethrows at the end.

Constraints:
- No `class`, no `this`.
- In-flight state tracked with closure-captured `let inFlight: Promise<void> | null = null` (single rebinding, not mutation).
- No inline comments; doc-comment on `registerShutdown` explaining why both signals.
- ≤200 lines (target ~70).
- Never log env or step return values. Step name + ok/err + duration only. Error path logs `err.message` only — no full error object (stack traces can leak).

Wiring order (passed in from `src/index.ts`):
1. Stop accepting new HTTP requests (`fastify.close()` initiation).
2. Drain BullMQ workers (`worker.close()` for each registered worker — TBA-27 exposes the registry).
3. Close Redis connection (`ioredis.quit()`).
4. Close SQLite (`db.close()` — TBA-26 singleton).
5. Await the in-flight Fastify close.

Hard-kill timer: `setTimeout(() => process.exit(1), hardKillMs).unref()`. If `runSteps` hangs, the process exits non-zero so Northflank surfaces it.

### `src/index.ts` — modify

Two additions: import `registerShutdown` + the subsystem handles; call `registerShutdown({ steps: [...], hardKillMs: 25_000, logger })` after Fastify `.listen()` resolves. If TBA-25 didn't expose handles cleanly, fix in this PR — no workaround.

### `tests/lifecycle/shutdown.test.ts` — new

Five cases:
1. **Order** — steps invoked in declared order (assert via shared array).
2. **All steps run on partial failure** — failing step 2 still allows steps 3 + 4; returned promise rejects with aggregated message naming the failed step.
3. **Idempotent on double signal** — two synchronous `SIGTERM`s trigger `runSteps` once.
4. **Hard-kill fires** — `hardKillMs: 10` with a never-resolving step; `process.exit(1)` called (mocked) after ~10ms; uses `vi.useFakeTimers()`.
5. **No env leakage in logs** — seed `process.env.FAKE_SECRET = 'sentinel'`; assert `'sentinel'` appears in zero log payloads.

## Env-var mapping (TBA-30 AC list)

| Env var | Required in prod | Source on Northflank | Used by | Default in dev |
|---|---|---|---|---|
| `ANTHROPIC_API_KEY` | Y | Secret | `src/integrations/llm.ts` | none |
| `LANGSMITH_API_KEY` | Y | Secret | LangSmith tracing | none |
| `LANGSMITH_PROJECT` | Y | Config | LangSmith tracing | `travel-agent-dev` |
| `SLACK_BOT_TOKEN` | Y | Secret | Slack | none |
| `SLACK_APP_TOKEN` | Y | Secret | Slack socket mode | none |
| `SLACK_SIGNING_SECRET` | Y | Secret | Slack | none |
| `DUFFEL_API_KEY` | Y | Secret | Duffel | none |
| `SHERPA_API_KEY` | Cond. (if `SHERPA_ENABLED=true`) | Secret | Sherpa | none |
| `SHERPA_ENABLED` | Y | Config | feature flag | `false` |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Y | Secret (base64) | Sheets | none |
| `GOOGLE_SHEET_ID` | Y | Config | Sheets | none |
| `GMAIL_SERVICE_ACCOUNT_JSON` | Y | Secret (base64) | Gmail | none |
| `GMAIL_SENDER` | Y | Config | Gmail | none |
| `REDIS_URL` | Y | Config (addon) | BullMQ + ioredis | `redis://localhost:6379` |
| `DB_PATH` | Y | Config | SQLite | `./data/booking.db` |
| `PORT` | Y | Northflank-set | Fastify | `3000` |
| `NODE_ENV` | Y | Config | pino, zod | `development` |
| `LOG_LEVEL` | Y | Config | pino | `info` (prod), `debug` (dev) |

Base64 service-account JSONs: `src/config/env.ts` decodes inside the zod `transform`, asserts shape, exposes typed object. Never written to a temp file; passed directly to Google client constructors. Pino redaction must list decoded fields' paths.

## Test plan

- `tests/lifecycle/shutdown.test.ts` (five cases above).
- `docker compose up` smoke documented as a manual dev step. Not in CI for Track 1 (known gap — see Risks).

## Verification

- `docker build .` succeeds on macOS arm64 and linux/amd64 (Northflank target). Document buildx command in runbook if needed.
- `docker compose up` boots both services; `curl localhost:3000/health` → 200.
- Image size measured; target < 500 MB; actual recorded in runbook.
- `pnpm test:run` green including `tests/lifecycle/shutdown.test.ts`.
- `pnpm typecheck`, `pnpm lint`, `pnpm build` clean.
- Manual graceful-shutdown smoke: `docker compose up` → `docker compose stop app` → logs show steps in order, exit code 0, total time < 25s.

## Risks / open questions

- **`better-sqlite3` native build.** Must compile against runtime image's glibc/Node ABI. Strategy: build deps in stage 1 only; copy `node_modules` to stage 2; no toolchain in production. Node version bumps require rebuilding stage 1, not adding a toolchain.
- **Single-process memory budget.** HTTP + workers + SQLite WAL share 512 MB. Heavy fan-out could starve HTTP. Re-evaluate split deployments at the trigger: RSS p95 > 400 MB sustained or HTTP p99 > 1s while workers active.
- **Slack socket-mode = no public ingress.** Only `/health` is reachable, and only by Northflank's internal probe. Do not enable public ingress unless an admin endpoint demands it (out of scope here).
- **No CI smoke for `docker compose`.** Track 1 has no CI pipeline. Mitigation: require manual `docker build` + `docker compose up` smoke before any PR that touches Dockerfile, compose, or `src/index.ts` boot order.
- **Declarative Northflank config.** Mirror runbook into `northflank.yaml` if the plan supports it; runbook stays authoritative.
- **Volume sizing.** 1 GB is generous for Track 1. If booking volume grows past ~100k rows, re-measure.
- **Pino redaction coverage.** Must include `GOOGLE_SERVICE_ACCOUNT_JSON`, `GMAIL_SERVICE_ACCOUNT_JSON`, decoded `private_key`, and every API-key env name. Cross-check via `secrets-and-pii-auditor` before merge.

## Out of scope

- CI/CD pipeline (no GitHub Actions in Track 1 unless added).
- Image signing / SBOM / Trivy / Cosign.
- Multi-instance horizontal scaling (single SQLite file blocks it).
- Northflank addon provisioning scripts.
- Observability beyond pino logs (TBA-28).
- Split web/worker deployments (Track 2/3).
