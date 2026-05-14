# Northflank deployment runbook — travel-agent

Authoritative runbook for the single-service Northflank deployment. If
declarative config (`northflank.yaml` / `northflank.json`) is added later,
this document remains the source of truth for prose.

## Service topology

- **Service type:** Combined service (build + deployment), single
  container, single replica.
- **Build source:** Git-linked repo, branch `main`, Dockerfile at repo
  root (multi-stage; runtime is `node:22-slim`).
- **Process model:** One Node process running Fastify HTTP (`$PORT`),
  Slack Bolt in **socket mode** (outbound only — no inbound port), and
  BullMQ workers wired through `src/jobs/scheduler.ts`.

## Resource limits

| Knob | Launch value | Vertical-scale trigger |
|---|---|---|
| Memory | 512 MB | RSS p95 > 80% for 10 min → 1 GB |
| vCPU | 0.5 | CPU p95 > 80% for 10 min → 1 vCPU |
| Replicas | 1 (fixed) | n/a — single SQLite file blocks horizontal scale-out for Track 1 |

Horizontal scaling and split web/worker deployments are deferred to
Track 2/3. The single-process model is deliberate while traffic is low.

## Ports and ingress

- Internal port: `3000` (Fastify `/health`).
- No public ingress for Slack — socket mode is outbound to Slack's
  gateway.
- Expose `/health` to the Northflank probe only. Public ingress stays
  off unless an admin endpoint requires it.

## Health probe

- Type: HTTP GET
- Path: `/health`
- Interval: 30 s
- Timeout: 5 s
- Unhealthy threshold: 3 consecutive failures
- Grace period: 30 s (cold-start allowance for LangGraph + Slack socket
  connect).

`/health` returns `200` with `{ status, env, version, uptimeMs }` from
`src/server.ts`. It is intentionally lightweight — no DB or Redis ping.

## Persistent volume

- Size: 1 GB
- Mount: `/data`
- Owner inside the image: uid `10001` (`app`) — Dockerfile creates the
  directory pre-USER switch.
- Env: `DB_PATH=/data/booking.db`
- WAL and shm files live next to the DB; both are persisted on the
  same volume.

Re-measure sizing past ~100k booking rows.

## Graceful shutdown

- Northflank `terminationGracePeriodSeconds`: **30 s**
- App hard-kill timer (`registerShutdown.hardKillMs`): **25 s**
- Drain order (wired in `src/index.ts` via `registerShutdown`):
  1. `fastify.close()` — stop accepting new HTTP traffic.
  2. `slack.stop()` — disconnect the Bolt socket-mode WebSocket.
  3. `scheduler.close()` — internally drains every registered BullMQ
     worker, closes the queues, then `quit()`s the ioredis connection.
  4. `db.close()` — flushes WAL and closes the SQLite handle.
- On SIGTERM the shutdown helper logs `{ event: shutdown-step, step, ok,
  durationMs }` per step; on hard-kill it calls `process.exit(1)` so
  Northflank surfaces the failure.
- A second SIGTERM during in-flight drain is ignored (idempotent
  handler).

## Environment variables

Set on the Northflank service. Secrets must be marked as such.

| Env var | Required in prod | Source | Used by | Default in dev |
|---|---|---|---|---|
| `ANTHROPIC_API_KEY` | Y | Secret | LLM | none |
| `LANGSMITH_API_KEY` | Y | Secret | LangSmith | none |
| `LANGSMITH_PROJECT` | Y | Config | LangSmith | `travel-agent-dev` |
| `SLACK_BOT_TOKEN` | Y | Secret | Slack | none |
| `SLACK_APP_TOKEN` | Y | Secret | Slack socket mode | none |
| `SLACK_SIGNING_SECRET` | Y | Secret | Slack | none |
| `DUFFEL_API_KEY` | Y | Secret | Duffel | none |
| `SHERPA_API_KEY` | Cond. | Secret | Sherpa (when `SHERPA_ENABLED=true`) | none |
| `SHERPA_ENABLED` | Y | Config | feature flag | `false` |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Y | Secret (base64) | Sheets | none |
| `GOOGLE_SHEET_ID` | Y | Config | Sheets | none |
| `GMAIL_SERVICE_ACCOUNT_JSON` | Y | Secret (base64) | Gmail | none |
| `GMAIL_SENDER` | Y | Config | Gmail | none |
| `REDIS_URL` | Y | Config (Redis addon) | BullMQ + ioredis | `redis://localhost:6379` |
| `DB_PATH` | Y | Config | SQLite | `./data/booking.db` |
| `PORT` | Y | Injected | Fastify | `3000` |
| `NODE_ENV` | Y | Config | pino, zod | `development` |
| `LOG_LEVEL` | Y | Config | pino | `info` |

Service-account JSONs (`GOOGLE_SERVICE_ACCOUNT_JSON`,
`GMAIL_SERVICE_ACCOUNT_JSON`) are base64-decoded in `src/config/env.ts`
and passed directly to the Google client constructors. They are **never
written to disk**, and pino redaction covers their decoded fields.

## Redis

Provision Northflank's managed Redis addon (or an external Redis with
TLS). Wire its connection string into `REDIS_URL`. No password should
appear in logs — `REDIS_URL` is on the pino redact list.

## Deploy procedure

1. Land changes on `main` (PR review + CI gate).
2. Northflank build trigger fires automatically; multi-stage build runs.
3. New revision rolls out; Northflank shifts traffic once `/health`
   returns `200` three consecutive probes after the 30 s grace period.
4. Old revision is drained with SIGTERM; `registerShutdown` runs its
   sequence within the 25 s soft budget.

## Rollback

- Redeploy the previous immutable image tag from the Northflank
  build history.
- SQLite migrations must be **backward-compatible** so a previous image
  can read the current DB. This constraint flows back to TBA-26 schema
  changes.

## Local smoke (not production)

```
cp .env.example .env   # then fill secrets
docker compose up --build
curl http://localhost:3000/health
docker compose stop app   # observe graceful-shutdown logs
```

Local smoke is **not** part of Track 1 CI. Until CI lands, the manual
build + compose-up smoke is required before any PR that touches the
Dockerfile, compose file, or `src/index.ts` boot order.

## Known gaps and follow-ups

- No CI pipeline yet — manual smoke required (see above).
- No image signing, SBOM, or vulnerability scan (Trivy / Cosign).
- No split web/worker deployment — re-evaluate at the scale trigger.
- No observability beyond pino logs (TBA-28).
