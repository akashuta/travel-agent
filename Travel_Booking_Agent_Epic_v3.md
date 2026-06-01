# EPIC: Travel Booking Agent (v3 — LangGraph Multi-Agent Architecture)

**Labels:** ai-agent, automation, internal-tools, langgraph
**Priority:** High
**Components:** LangGraph.js, Anthropic SDK, Slack Bolt, Google Sheets, Duffel API, Sherpa API, Gmail API, BullMQ, Redis, SQLite, Fastify, LangSmith

## Summary

Build an internal AI-powered multi-agent service that automates the search, selection, and coordination of flight bookings for team members. The service is a self-hosted TypeScript application deployed on **Northflank**, orchestrated via **LangGraph.js** with a multi-agent pattern. Each agent is a modular, testable, and extensible unit.

The system reads trip parameters from Google Sheets (human-facing layer), persists agent state in **SQLite**, uses **Redis + BullMQ** for job scheduling and timeouts, communicates with employees/coordinators via **Slack**, searches flights via **Duffel API**, checks visa requirements via **Sherpa API** (with fallback), and generates natural-language summaries via **Anthropic Claude API**. All LLM calls are traced via **LangSmith**.

The agent deliberately does NOT handle payment card data or passport information — these remain with the travel coordinator and are entered manually outside the automated flow.

---

## Pinned Dependencies

### Production

| Package | Version | Purpose |
|---|---|---|
| `@langchain/langgraph` | `1.3.0` | Multi-agent orchestration |
| `@langchain/core` | `1.1.46` | LangChain core primitives |
| `@langchain/anthropic` | `1.3.29` | Claude integration for LangGraph |
| `@anthropic-ai/sdk` | `0.96.0` | Direct Anthropic API (tool use, streaming) |
| `langsmith` | `0.7.0` | LLM tracing & observability |
| `fastify` | `5.8.5` | HTTP API framework |
| `bullmq` | `5.76.8` | Job queue, scheduling, retries |
| `ioredis` | `5.10.1` | Redis client (for BullMQ + caching) |
| `better-sqlite3` | `12.10.0` | Agent state persistence |
| `@slack/bolt` | `4.7.2` | Slack bot framework |
| `googleapis` | `171.4.0` | Google Sheets & Gmail APIs |
| `google-spreadsheet` | `5.2.0` | Simplified Sheets read/write |
| `@duffel/api` | `4.25.0` | Flight search & booking |
| `zod` | `4.4.3` | Schema validation |
| `dotenv` | `17.4.2` | Env configuration |
| `pino` | `10.3.1` | Structured logging |
| `pino-pretty` | `13.1.3` | Dev log formatting |

### Dev

| Package | Version | Purpose |
|---|---|---|
| `typescript` | `6.0.3` | Language |
| `tsx` | `4.21.0` | TS execution (dev) |
| `vitest` | `4.1.6` | Testing framework |
| `@types/better-sqlite3` | `7.6.13` | SQLite types |

### Package Manager

```
pnpm@latest
```

All versions pinned in `package.json` (no `^` or `~`).

---

## Multi-Agent Architecture

### Agent Graph (LangGraph StateGraph)

```
                    ┌─────────────────────┐
                    │   Orchestrator       │
                    │   (Supervisor Node)  │
                    └──────┬──────────────┘
                           │ routes based on booking.status
          ┌────────────────┼────────────────┬──────────────────┐
          ▼                ▼                ▼                  ▼
  ┌───────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
  │ Confirmation  │ │   Search     │ │  Compliance  │ │  Presentation│
  │   Agent       │ │   Agent      │ │    Agent     │ │    Agent     │
  └───────────────┘ └──────────────┘ └──────────────┘ └──────────────┘
                                                             │
                                                             ▼
                                                      ┌──────────────┐
                                                      │   Purchase   │
                                                      │    Agent     │
                                                      └──────────────┘

  Standalone (triggered separately):
  ┌──────────────┐
  │   Budget     │
  │    Agent     │
  └──────────────┘
```

### Agent Responsibilities

| Agent | Responsibility | LLM Usage |
|---|---|---|
| **Orchestrator** | Reads state from SQLite, routes to correct sub-agent based on booking status, handles errors & retries | Minimal — routing logic is deterministic |
| **Confirmation Agent** | Sends pre-search DM to employee via Slack, parses response (confirm / decline / modify), handles reminders | Claude parses free-text replies, detects decline intent |
| **Search Agent** | Resolves city→airport, calls Duffel API, filters/sorts results, generates recommendation | Claude generates plain-language recommendation |
| **Compliance Agent** | Checks visa (Sherpa), checks price threshold, checks PP approval | No LLM — rule-based |
| **Presentation Agent** | Formats flight options for Slack, sends to employee, parses choice | Claude parses natural-language choice |
| **Purchase Agent** | Notifies coordinator, handles post-purchase email, handles self-purchase flow | Claude extracts receipt details from images/text |
| **Budget Agent** | Runs batch estimation, compares destinations, updates budget sheet | Claude generates budget summary narrative |

### State Shape (LangGraph Annotation)

```typescript
interface BookingState {
  bookingId: string;
  employeeId: string;
  status: BookingStatus; // enum — see state machine below
  departureCity: string;
  returnCity: string | null;
  departureAirports: string[]; // resolved IATA codes
  returnAirports: string[];
  destination: string;
  dates: { from: string; to?: string; return?: string };
  baggageOutbound: BaggageType;
  baggageReturn: BaggageType;
  passportCountry: string;
  travelingWithPlus1: boolean;
  ppApproved: 'yes' | 'no' | 'pending';
  flightOptions: FlightOption[];  // from Duffel
  selectedOption: FlightOption | null;
  visaStatus: VisaCheckResult | null;
  escalationReason: string | null;
  selfPurchase: boolean;
  receiptData: ReceiptData | null;
  messages: BaseMessage[];  // LangGraph message history
  currentAgent: string;     // which agent is active
  retryCount: number;
  lastUpdated: string;      // ISO timestamp
}
```

### State Machine (15 statuses, defined transitions)

```
Pending
  → PP approval pending      (if ppApproved !== 'yes')
  → Awaiting confirmation    (normal path)
  → Searching                (manual trigger)
  → +1 — manual handling     (if +1 flag)
  → Escalated                (missing required fields)

PP approval pending
  → Awaiting confirmation    (PP approves)

Awaiting confirmation
  → Searching                (employee confirms)
  → Declined by employee     (employee declines)
  → Escalated                (employee modifies data / +1 discovered / timeout)

Searching
  → Price flag — awaiting coordinator  (price > $1,500)
  → Visa escalation                    (full visa required)
  → Awaiting employee                  (options ready, visa OK, price OK)
  → Escalated                          (no flights / API error)

Price flag — awaiting coordinator
  → Visa escalation          (coordinator approves, visa check needed)
  → Awaiting employee        (coordinator approves, visa OK)
  → Cancelled                (coordinator declines)
  → Escalated                (coordinator timeout — 48h)

Visa escalation
  → Awaiting employee        (coordinator approves despite visa)
  → Cancelled                (coordinator declines)

Awaiting employee
  → Awaiting purchase               (employee picks option)
  → Self-purchase — awaiting receipt (employee opts self-buy)
  → Declined by employee            (employee declines)
  → Escalated                       (employee timeout / requests unlisted option)

Self-purchase — awaiting receipt
  → Self-purchased — awaiting reimbursement  (receipt received)
  → Escalated                                 (receipt timeout — 96h)

Self-purchased — awaiting reimbursement
  → Purchased               (coordinator marks reimbursed)

Awaiting purchase
  → Purchased               (coordinator marks purchased)
  → Escalated               (coordinator cannot purchase)

Declined by employee         (terminal, reactivatable via manual trigger)
Purchased                    (terminal)
Cancelled                    (terminal)
Escalated
  → Searching               (coordinator resolves and restarts)
  → Cancelled               (coordinator cancels)
```

### Duffel Offer Expiration Strategy

**Critical finding from critic:** Duffel offers expire in 15–30 minutes, but employee has 24h to respond. Solution:

1. After initial search → store search parameters + top 3 option summaries (NOT offer IDs) in SQLite
2. Present summaries to employee (airline, times, approx price, route)
3. When employee confirms choice → **re-search Duffel** with same params, match closest to confirmed option
4. If re-search price differs > 10% → notify employee of price change, ask to re-confirm
5. Pass fresh offer ID to coordinator for purchase

---

## Project Structure

```
travel-agent/
├── src/
│   ├── agents/                    # LangGraph agents (one file per agent)
│   │   ├── orchestrator.ts        # Supervisor — routes by status
│   │   ├── confirmation.ts        # Pre-search employee confirmation
│   │   ├── search.ts              # Flight search + city resolution
│   │   ├── compliance.ts          # Visa, price threshold, PP check
│   │   ├── presentation.ts        # Option formatting + choice parsing
│   │   ├── purchase.ts            # Coordinator notify + self-purchase
│   │   └── budget.ts              # Batch estimation + comparison
│   ├── graph/
│   │   ├── state.ts               # BookingState annotation
│   │   ├── builder.ts             # StateGraph construction
│   │   └── checkpointer.ts        # SQLite checkpointer for LangGraph
│   ├── integrations/
│   │   ├── duffel.ts              # Duffel API client
│   │   ├── sherpa.ts              # Sherpa API client + fallback
│   │   ├── slack.ts               # Slack Bolt app setup
│   │   ├── gmail.ts               # Gmail API client
│   │   ├── sheets.ts              # Google Sheets read/write
│   │   └── llm.ts                 # Anthropic SDK + LangSmith tracing setup
│   ├── db/
│   │   ├── schema.sql             # SQLite schema
│   │   ├── migrations/            # Schema migrations
│   │   └── queries.ts             # Typed query helpers
│   ├── jobs/
│   │   ├── queue.ts               # BullMQ queue definitions
│   │   ├── workers.ts             # BullMQ workers (timeout, reminder, sync)
│   │   └── schedulers.ts          # Cron jobs (sheet polling, cleanup)
│   ├── services/
│   │   ├── airport-resolver.ts    # City → IATA resolution
│   │   ├── state-machine.ts       # Status transitions + validation
│   │   └── audit.ts               # Audit log writer
│   ├── api/
│   │   ├── routes.ts              # Fastify routes (health, webhook, manual trigger)
│   │   └── middleware.ts          # Auth, error handling
│   ├── config/
│   │   ├── env.ts                 # Validated env vars (zod)
│   │   ├── constants.ts           # Thresholds, timeouts, statuses
│   │   └── airports.ts            # City→IATA mapping table
│   ├── utils/
│   │   ├── sanitize.ts            # API content sanitization for LLM
│   │   └── retry.ts               # Generic retry with backoff
│   └── index.ts                   # Entry point: Fastify + Slack Bolt + BullMQ workers
├── tests/
│   ├── agents/                    # Per-agent unit tests
│   ├── integrations/              # Integration tests (mocked APIs)
│   └── e2e/                       # End-to-end scenarios
├── Dockerfile
├── docker-compose.yml             # Local dev (Redis + app)
├── .env.example
├── tsconfig.json
├── vitest.config.ts
├── pnpm-lock.yaml
└── package.json
```

---

## Key Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Orchestration | LangGraph.js `StateGraph` | Multi-agent, stateful, supports long-running workflows with checkpointing |
| LLM | Claude via `@langchain/anthropic` + direct `@anthropic-ai/sdk` for tool use | LangGraph integration for agents, direct SDK for advanced tool use (receipt parsing) |
| Tracing | LangSmith | Full LLM request tracing, latency, token usage, debugging |
| State store | SQLite (`better-sqlite3`) | Agent state, checkpoints, audit log; single-file, no infra overhead |
| Human layer | Google Sheets | Coordinator reads/writes here; agent syncs bidirectionally |
| Job queue | BullMQ + Redis | Timeouts (24h reminders), sheet polling, scheduled re-searches; Redis already deployed |
| HTTP API | Fastify | Health checks, webhooks, manual triggers, admin endpoints |
| Slack | Slack Bolt SDK | Native event handling, DM threads, interactive messages |
| Flight API | Duffel | Better DX than Amadeus, good sandbox, reasonable pricing |
| Visa API | Sherpa (IATA) + fallback | Primary: Sherpa API; fallback: static mapping + coordinator escalation |
| Deploy | Northflank | Team's existing platform |
| Package manager | PNPM | Fast, strict, deterministic |
| Testing | Vitest | Fast, TypeScript-native, good mocking |

---

## Changes from v2

> Complete architectural pivot from n8n to self-hosted TypeScript multi-agent service.

### Architecture Changes
- **REPLACED:** n8n workflows → LangGraph.js `StateGraph` with 7 specialized agents
- **ADDED:** SQLite as primary agent state store (Google Sheets remains human-facing layer)
- **ADDED:** BullMQ + Redis for job scheduling, timeouts, reminders
- **ADDED:** Fastify HTTP API for health checks, webhooks, manual triggers
- **ADDED:** LangSmith tracing for all LLM calls
- **ADDED:** Anthropic SDK (direct + via LangChain) for Claude integration
- **ADDED:** Vitest for unit/integration/e2e testing
- **ADDED:** Docker + Northflank deployment configuration
- **PINNED:** All dependency versions (no `^` or `~`)

### Critic Findings Addressed
- **FIXED:** Duffel offer expiration — re-search before purchase, not cached offer IDs
- **FIXED:** State machine fully documented with all transitions and timeouts
- **FIXED:** "Price flag" timeout → escalate after 48h
- **FIXED:** "Escalated" is no longer a dead-end → can transition to Searching or Cancelled
- **FIXED:** TBA-19 edge cases distributed to individual agent tasks (not a dump task)
- **ADDED:** Monitoring & alerting task (TBA-28)
- **ADDED:** Recovery & idempotency patterns (TBA-27)

### New Tasks
- **TBA-25** — Project Scaffolding & LangGraph Setup
- **TBA-26** — SQLite Schema & State Persistence
- **TBA-27** — BullMQ Job Queue & Scheduling
- **TBA-28** — Monitoring, Alerting & LangSmith Tracing
- **TBA-29** — Sherpa API Fallback Strategy
- **TBA-30** — Docker & Northflank Deployment
- **TBA-31** — State Machine Implementation & Transition Validation

---

## Out of Scope (v1)

- Hotel and accommodation booking
- Transfer and ground transport
- Automatic purchase without human in the loop
- Visa application assistance
- Multi-city trips with multiple destinations (single destination with connecting flights IS supported)
- Frequent flyer / loyalty program preferences
- Agent pre-filling booking form (v2 feature)
- Post-event payment/deduction tracking (v2)

## Definition of Done (Epic level)

- All tasks in this epic are completed and pass their acceptance criteria
- End-to-end flow tested with at least 5 real routes from sample data
- Slack bot deployed to taxdome workspace and functional
- Google Sheets schema documented and shared with stakeholders
- All edge cases tested: +1 flag, price threshold, visa escalation, employee timeout, employee decline, offer expiration re-search
- Security requirements verified (no card/passport data exposure, sanitized API content, encrypted credentials)
- Audit log functional and reviewed by stakeholder
- LangSmith dashboard shows all LLM traces with <5s p95 latency
- All agents have unit tests with >80% coverage
- UAT sign-off from Kateryna Danylenko (HR)

---

# TASKS

---

## TBA-25 — Project Scaffolding & LangGraph Setup 🆕

**Type:** Task
**Priority:** Critical (blocker for all development)

### Description

Initialize the TypeScript project with PNPM, install all pinned dependencies, configure LangGraph StateGraph with multi-agent routing, set up LangSmith tracing, and establish the project structure.

### Acceptance Criteria

- PNPM project initialized with all dependencies pinned to exact versions (see Pinned Dependencies table)
- `tsconfig.json` configured: `target: "ES2022"`, `module: "NodeNext"`, `strict: true`
- LangGraph `StateGraph` created with `BookingState` annotation
- Orchestrator node implemented: reads `booking.status`, routes to the correct agent node
- Each agent registered as a node in the graph (stub implementations returning state)
- LangSmith tracing configured via env vars (`LANGSMITH_API_KEY`, `LANGSMITH_PROJECT`)
- All LLM calls go through `@langchain/anthropic` ChatAnthropic with tracing enabled
- `src/integrations/llm.ts` exports configured ChatAnthropic instance and direct Anthropic SDK client
- Fastify server starts on `PORT` (default 3000) with `/health` endpoint
- Slack Bolt app initializes in socket mode
- `pnpm dev` runs the service via `tsx`
- `pnpm build` compiles to `dist/`
- `pnpm test` runs Vitest
- `.env.example` documents all required env vars

---

## TBA-26 — SQLite Schema & State Persistence 🆕

**Type:** Task
**Priority:** High
**Depends on:** TBA-25

### Description

Design and implement the SQLite schema for agent state, booking records, audit log, and LangGraph checkpointing. SQLite is the source of truth for the agent; Google Sheets is synced as a read/write view for humans.

### Acceptance Criteria

- SQLite database file created at configurable path (`DB_PATH` env var)
- **bookings** table: all fields from BookingState (employee_id, status, departure_city, return_city, departure_airports JSON, destination, dates JSON, baggage_outbound, baggage_return, passport_country, plus1, pp_approved, flight_options JSON, selected_option JSON, visa_status JSON, escalation_reason, self_purchase, receipt_data JSON, assigned_coordinator, created_at, updated_at)
- **audit_log** table: id, booking_id, employee_id, employee_name, step, action, details, actor, timestamp
- **agent_checkpoints** table: compatible with LangGraph SQLite checkpointer (thread_id, checkpoint_id, state JSON, created_at)
- **config** table: key-value pairs (trip prompt, budget cap, destinations list)
- Migration system: numbered SQL files in `src/db/migrations/`, auto-run on startup
- Typed query helpers in `src/db/queries.ts` (insert, update, getByStatus, getByEmployee, etc.)
- Indexes on: bookings.status, bookings.employee_id, audit_log.booking_id, audit_log.timestamp
- All writes use transactions
- Concurrent access safe (WAL mode enabled)

---

## TBA-27 — BullMQ Job Queue & Scheduling 🆕

**Type:** Task
**Priority:** High
**Depends on:** TBA-25

### Description

Set up BullMQ queues and workers for all scheduled/delayed operations: employee response timeouts, coordinator response timeouts, receipt reminders, Google Sheets polling, and offer re-search.

### Acceptance Criteria

- BullMQ connected to existing Redis instance (`REDIS_URL` env var)
- **Queues defined:**
  - `employee-reminder` — fires after 24h if no employee response
  - `employee-escalation` — fires after 48h (24h after reminder) if still no response
  - `coordinator-timeout` — fires after 48h if coordinator hasn't responded to escalation/price flag
  - `receipt-reminder` — fires after 48h if self-purchase employee hasn't sent receipt
  - `receipt-escalation` — fires after 96h for receipt timeout
  - `sheet-sync` — polls Google Sheets for new/changed rows (every 60s, configurable)
  - `offer-refresh` — re-searches Duffel when employee confirms choice (immediate)
- **Workers** process each queue, invoke the appropriate LangGraph agent node
- Jobs are idempotent: re-processing the same job produces the same result
- Failed jobs retry with exponential backoff (max 3 attempts)
- Dead letter queue for permanently failed jobs
- Job data includes `bookingId` — worker loads state from SQLite before processing
- BullMQ dashboard endpoint exposed via Fastify (optional, behind auth)
- All job events (created, completed, failed) logged via pino

---

## TBA-28 — Monitoring, Alerting & LangSmith Tracing 🆕

**Type:** Task
**Priority:** Medium

### Description

Implement observability: structured logging, LangSmith trace dashboard, health metrics, and alerting for critical failures.

### Acceptance Criteria

- All application logs via pino with structured JSON output
- Log levels: `error` for failures, `warn` for retries/fallbacks, `info` for state transitions, `debug` for API payloads
- LangSmith tracing verified: every Claude call shows in LangSmith dashboard with latency, tokens, input/output
- LangSmith project name configurable (`LANGSMITH_PROJECT`)
- Fastify `/health` returns: uptime, Redis connection status, SQLite file size, BullMQ queue depths, last successful sheet sync timestamp
- Fastify `/metrics` returns key counters: bookings processed, bookings by status, API call counts, error counts
- Alert conditions (logged as `error`, optionally sent to Slack `#travel-agent-alerts` channel):
  - Duffel API error rate > 20% in 5 minutes
  - BullMQ dead letter queue has items
  - Sheet sync hasn't run in > 5 minutes
  - Any booking stuck in same non-terminal status for > 72h
- Pino log output compatible with Northflank log aggregation

---

## TBA-29 — Sherpa API Fallback Strategy 🆕

**Type:** Task
**Priority:** High
**Status:** Superseded by TBA-32–35 (see `docs/specs/2026-05-18-visa-rules-dataset.md`). The static JSON fallback (`src/config/visa-requirements.json`) and the Sherpa SDK client have been removed; `checkVisa()` now reads from the SQLite-backed `visa_rules` / `transit_rules` tables populated by the Wikipedia ingestion pipeline.

### Description

Since Sherpa API access is not yet confirmed, implement a fallback visa check strategy that allows the agent to function without Sherpa.

### Acceptance Criteria

- **Primary path:** Sherpa API client (`src/integrations/sherpa.ts`) with full implementation ready to activate when access is granted
- **Fallback path (active by default):**
  - Static JSON mapping of common passport→destination visa requirements (covering all 27 employee countries from real data)
  - Source: publicly available visa requirement data (manual curation)
  - Covers: no visa, e-visa, visa on arrival, full visa required
  - For any route NOT in the static mapping → auto-escalate to coordinator with message: "Visa requirement could not be verified automatically. Please check manually."
- Toggle via env var: `SHERPA_ENABLED=true|false` (default: `false`)
- When Sherpa is enabled: API call first, fallback to static mapping on API error
- When Sherpa is disabled: static mapping only
- Static mapping stored in `src/config/visa-requirements.json`, easily updatable
- Mapping covers transit countries for major hub airports (IST, FRA, DOH, DXB)
- All fallback usages logged in audit log with "source: static-mapping"

---

## TBA-30 — Docker & Northflank Deployment 🆕

**Type:** Task
**Priority:** High
**Depends on:** TBA-25

### Description

Containerize the service and configure deployment on Northflank. The service runs as a single container with Fastify HTTP server, Slack Bolt (socket mode), and BullMQ workers.

### Acceptance Criteria

- Multi-stage Dockerfile: build stage (pnpm install + tsc) → runtime stage (node:22-slim, only production deps)
- SQLite database file persisted via Northflank volume mount
- `docker-compose.yml` for local dev: app + Redis
- Env vars documented and mapped to Northflank environment:
  - `ANTHROPIC_API_KEY`, `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT`
  - `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_SIGNING_SECRET`
  - `DUFFEL_API_KEY`, `SHERPA_API_KEY`, `SHERPA_ENABLED`
  - `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_SHEET_ID`
  - `GMAIL_SERVICE_ACCOUNT_JSON`, `GMAIL_SENDER`
  - `REDIS_URL`
  - `DB_PATH`, `PORT`, `NODE_ENV`, `LOG_LEVEL`
- Northflank service configuration: 512MB RAM, 0.5 vCPU (start), auto-scale rules documented
- Health check configured: Northflank pings `/health` every 30s
- Zero-downtime deploys: graceful shutdown handler (drain BullMQ workers, close SQLite, close Fastify)
- `.dockerignore` excludes: `node_modules`, `.env`, `*.sqlite`, `tests/`

---

## TBA-31 — State Machine Implementation & Transition Validation 🆕

**Type:** Task
**Priority:** High
**Depends on:** TBA-26

### Description

Implement the status state machine as a typed module with validated transitions. Every status change must go through this module — no direct status writes.

### Acceptance Criteria

- `src/services/state-machine.ts` exports: `canTransition(from, to): boolean`, `transition(bookingId, newStatus, reason?): void`
- All 15 statuses defined as TypeScript enum
- Transition map matches the documented state machine (see Architecture section above)
- `transition()` validates the move, updates SQLite, writes audit log entry, and triggers sheet sync
- Invalid transitions throw a typed error (logged, booking stays in current status)
- Timeout transitions defined: which statuses have timeouts and what they transition to:
  - "Awaiting confirmation" → 24h reminder, 48h escalation
  - "Price flag — awaiting coordinator" → 48h escalation
  - "Awaiting employee" → 24h reminder, 48h escalation
  - "Self-purchase — awaiting receipt" → 48h reminder, 96h escalation
- Terminal statuses defined: "Purchased", "Cancelled", "Declined by employee" — no outgoing transitions except manual trigger override
- Unit tests cover every valid transition and reject every invalid one

---

## TBA-1 — Duffel API Integration Setup

**Type:** Task
**Priority:** High (blocker — production approval takes 3–5 days)

### Description

Register for Duffel API, set up sandbox environment for development, and initiate the production access approval process. This is a blocker for flight search development and should be started on day one.

### Acceptance Criteria

- Duffel developer account created
- Sandbox API key obtained and tested with a sample search request
- Production access application submitted
- API key stored in `.env` (`DUFFEL_API_KEY`), never logged or committed
- `src/integrations/duffel.ts` implements: `searchFlights(params): FlightOption[]`, `getOffer(offerId): Offer`
- Sample search request (e.g. TLV → AYT, round trip) returns valid results in sandbox
- Rate limits and pricing model documented
- **Offer expiration handling:** search results stored as summaries (not raw offer IDs) — re-search on employee confirmation (see architecture section)

---

## TBA-2 — Sherpa (Visa Check) API Integration Setup

**Type:** Task
**Priority:** High
**Depends on:** TBA-29

### Description

Set up Sherpa API (IATA-powered) for automated visa requirement checks. Depends on TBA-29 (fallback) being ready so the agent can function regardless of Sherpa API access status.

### Acceptance Criteria

- `src/integrations/sherpa.ts` implements: `checkVisa(passportCountry, destinationCountry, transitCountries?): VisaCheckResult`
- If `SHERPA_ENABLED=true`: calls Sherpa API, falls back to static mapping on error
- If `SHERPA_ENABLED=false`: uses static mapping only (TBA-29)
- API response structure documented: which fields map to visa classification logic
- VisaCheckResult type: `{ status: 'no_visa' | 'e_visa' | 'visa_on_arrival' | 'full_visa'; source: 'sherpa' | 'static-mapping'; details?: string; applyLink?: string }`
- Error handling: API down / ambiguous → fall back to static mapping → if not in mapping → escalate to coordinator
- All results logged in audit log with source attribution

---

## TBA-3 — Slack Bot Setup & Configuration

**Type:** Task
**Priority:** High
**Depends on:** TBA-25

### Description

Create and configure a Slack bot using Slack Bolt SDK in the taxdome workspace. The bot handles two-way DM communication with employees and coordinators.

### Acceptance Criteria

- Slack app created in taxdome workspace and approved by workspace admin
- Slack Bolt app initialized in `src/integrations/slack.ts` with socket mode
- Bot permissions configured: `chat:write`, `im:write`, `im:read`, `im:history`, `users:read`, `channels:read`
- Bot can send DMs to employees by Slack user ID
- Bot can receive and parse replies in DM threads (using Bolt event listeners)
- Bot can send messages to coordinators (DM or designated channel)
- Slack tokens stored in env vars: `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_SIGNING_SECRET`
- Interactive message support: Slack block kit buttons for option selection (option 1 / 2 / 3 / "I'll book myself" / "Not attending")
- Message thread context maintained: all messages for one booking in one thread
- Test message successfully sent and received in both directions
- Slack event errors don't crash the service (global error handler)

---

## TBA-4 — Gmail API Setup for Ticket Confirmations

**Type:** Task
**Priority:** Medium

### Description

Configure Gmail API access for sending ticket confirmation emails to employees after purchase is completed.

### Acceptance Criteria

- Sending email account determined (service account like travel@taxdome.com — confirm with team)
- Gmail API credentials via Google Service Account
- Credentials stored in env var: `GMAIL_SERVICE_ACCOUNT_JSON`
- `src/integrations/gmail.ts` implements: `sendConfirmation(to, bookingDetails): void`
- Test email sent successfully with sample flight confirmation content
- Email includes: employee name, flight details, booking reference, dates, route, baggage
- Email uses a clean professional HTML template (inline CSS, mobile-friendly)
- Errors logged, coordinator notified via Slack if email fails

---

## TBA-5 — Google Sheets Schema Design & Setup

**Type:** Task
**Priority:** High
**Depends on:** TBA-25

### Description

Design and create the Google Sheets structure as the human-facing data layer. The agent reads from and writes to Sheets, but SQLite (TBA-26) is the source of truth for agent state.

### Acceptance Criteria

- **Main sheet** with all columns:
  - Employee ID, Employee name, Email, Slack handle
  - Department, Team
  - Departure city (free text), Departure airport preference (optional IATA)
  - Destination (city or IATA), Departure date (from), Departure date (to), Return date
  - Return city (if different from departure), Return airport preference (optional)
  - Passport country (ISO), Outbound baggage, Return baggage
  - Arrival constraint, Departure constraint
  - Traveling with +1 (Yes/No)
  - PP approved (Yes/No/Pending)
  - Notes, Escalation reason, Assigned coordinator
  - Trigger ("start" for manual launch)
  - Status (dropdown — all 15 statuses)
  - Booking link, Confirmed flight details
- **Config tab:** trip-level coordinator prompt, budget cap, candidate destinations list
- **Audit log tab:** Timestamp, Employee ID, Employee name, Step, Action, Details, Actor
- **Budget summary tab:** Location, # employees, Est cost/person, Total est cost, Actual cost/person, Total actual cost, % of total, Plan vs Fact delta
- `src/integrations/sheets.ts` implements: `readAllRows(): BookingRow[]`, `updateRow(rowId, fields): void`, `appendAuditLog(entry): void`, `readConfig(): TripConfig`
- Google Sheets API via Service Account (`GOOGLE_SERVICE_ACCOUNT_JSON`)
- Sheet ID configurable: `GOOGLE_SHEET_ID`
- Agent write scope limited to: Status, Escalation reason, Booking link, Confirmed flight details, Audit log tab, Budget summary tab
- Bidirectional sync: Sheet polling via BullMQ job (every 60s) reads new/changed rows into SQLite

---

## TBA-6 — Orchestrator Agent: Sheet Reader & Row Router

**Type:** Task
**Priority:** High
**Depends on:** TBA-25, TBA-26, TBA-27, TBA-5, TBA-31

### Description

Implement the Orchestrator agent — the supervisor node in the LangGraph StateGraph. It reads booking state from SQLite, validates fields, checks initial conditions (PP approval, +1 flag, trigger), and routes to the correct sub-agent.

### Acceptance Criteria

- Orchestrator registered as the entry node in LangGraph StateGraph
- On each invocation: loads booking from SQLite by `bookingId`
- **PP approval check:** if `ppApproved !== 'yes'` → status "PP approval pending", stop
- **Required field validation:** missing fields → status "Escalated", reason logged
- **+1 routing:** if plus1 = true → status "+1 — manual handling", Slack notification to coordinator
- **Trigger routing:** if trigger = "start" → status "Searching", skip confirmation, route to Search Agent
- **Normal routing:** status "Awaiting confirmation", route to Confirmation Agent
- **Status-based routing for existing bookings:** reads current status and routes to the appropriate agent for the next step
- Uses state machine module (TBA-31) for all status transitions
- All routing decisions logged in audit log
- Orchestrator is deterministic — no LLM calls, pure routing logic
- Unit tests for every routing path

---

## TBA-7 — Confirmation Agent: Pre-Search Employee Confirmation

**Type:** Task
**Priority:** High
**Depends on:** TBA-3, TBA-6

### Description

Implement the Confirmation Agent — sends pre-search DM to employee via Slack, parses their response, handles decline, modification requests, and timeouts.

### Acceptance Criteria

- Agent sends Slack DM (via Bolt) to employee with:
  - Departure city + airport (if specified), destination
  - Return city (if different from departure)
  - Dates, outbound/return baggage, +1 status
  - "If your preferred airport differs from default, let us know"
  - Interactive buttons: ✅ Confirm | ✏️ Change details | ❌ Not attending
- **Confirm:** proceed to Search Agent, status → "Searching"
- **Not attending:** (button or free text — Claude detects decline intent in RU/EN) → status "Declined by employee", coordinator notified, all pending jobs cancelled
- **Change details:** employee specifies different city/dates → escalate to coordinator with both sets
- **+1 discovered:** → escalate
- **No response 24h:** BullMQ fires reminder job → agent sends reminder DM
- **No response 48h:** BullMQ fires escalation job → status "Escalated", coordinator notified
- **Different city specified:** agent escalates to coordinator with employee's preference
- Claude used for NLU: parse free-text replies, detect intent (confirm/decline/modify) in any language
- All scenarios update SQLite + Google Sheets + audit log
- Edge case: employee sends response after timeout but before coordinator acts → handle gracefully (warn coordinator of late response)
- Unit tests for each scenario with mocked Slack + LLM

---

## TBA-8 — Coordinator Escalation Response Handler

**Type:** Task
**Priority:** High
**Depends on:** TBA-3, TBA-7

### Description

Handle coordinator responses to escalation messages in Slack. Supports "proceed", "update parameters", and "cancel".

### Acceptance Criteria

- Coordinator can reply "proceed" → resume with original parameters, status → "Searching"
- Coordinator provides updated parameters → update SQLite + Sheets, proceed to search
- Coordinator says "cancel" → status "Cancelled"
- Claude parses coordinator's free-text response into structured updates
- Ambiguous reply → agent asks for clarification, does not proceed
- Coordinator timeout (48h, via BullMQ) → remains "Escalated", no infinite retry
- All coordinator actions logged in audit log
- Edge case: coordinator responds to a booking that's already been resolved → agent informs coordinator, no double processing
- Unit tests with mocked Slack messages

---

## TBA-9 — Search Agent: Flight Search (Duffel API)

**Type:** Task
**Priority:** High
**Depends on:** TBA-1, TBA-6, TBA-21

### Description

Implement the Search Agent — resolves cities to airports, calls Duffel API, filters/sorts results, generates recommendation. Stores search summaries (not offer IDs) for later re-search.

### Acceptance Criteria

- City-to-airport resolution via TBA-21 before Duffel call
- If return city ≠ departure city → use resolved return airport for return leg
- Duffel API search: constructed from resolved airports, dates, 1 passenger
- Flexible date handling: if date range provided, search across range
- Filters: prefer non-stop, max 1 stopover, no airport change on stopover
- Filters: arrival/departure time constraints (from booking row + trip config prompt)
- Filters: outbound and return baggage matched separately
- Results sorted: price (primary), travel time (secondary)
- Max 3 options returned
- **Store in SQLite: search params + option summaries (airline, times, price, route) — NOT Duffel offer IDs** (offers expire in 15–30 min)
- Claude generates plain-language recommendation for best option
- No flights found → escalate with search details
- API errors → retry (max 3, exponential backoff) → escalate with error context
- All searches logged in audit log (number of results, price range, search params)
- Unit tests with mocked Duffel responses

---

## TBA-10 — Compliance Agent: Price Threshold & Visa Check

**Type:** Task
**Priority:** Medium
**Depends on:** TBA-2, TBA-9, TBA-29

### Description

Implement the Compliance Agent — checks price threshold, visa requirements (via Sherpa or fallback), and PP approval. Purely rule-based, no LLM.

### Acceptance Criteria

- **Price check:** cheapest option > $1,500 → status "Price flag — awaiting coordinator", Slack message to coordinator with employee name, route, dates, price, booking link
- Coordinator confirms → proceed to visa check
- Coordinator declines → status "Cancelled"
- Coordinator timeout (48h) → status "Escalated"
- **Visa check:** calls `checkVisa()` (TBA-2) with passport country + destination + transit countries
- No visa → proceed
- E-visa / visa on arrival → proceed with note attached to options
- Full visa required → status "Visa escalation", Slack message to coordinator
- Coordinator confirms → proceed
- Coordinator declines → status "Cancelled"
- **PP check** (for cases where PP status changes mid-flow): verify ppApproved === 'yes' before proceeding
- All checks logged in audit log
- Currency: define USD-only or multi-currency threshold approach (document decision)
- Unit tests for each branch

---

## TBA-11 — Presentation Agent: Flight Options to Employee

**Type:** Task
**Priority:** High
**Depends on:** TBA-9, TBA-10

### Description

Implement the Presentation Agent — formats flight options for Slack, sends to employee, parses choice. Handles self-purchase opt-in.

### Acceptance Criteria

- Slack message (block kit) includes:
  - Agent's recommended option with Claude-generated explanation
  - Up to 3 options: airline, flight number, departure/arrival times+airports, stopovers, outbound/return baggage, price, route
  - If departure city ≠ return city → clearly shown
  - If e-visa/visa-on-arrival → noted with apply link
- Interactive buttons: Option 1 / Option 2 / Option 3 / "I'll book myself" / "None of these"
- **Employee picks option:** status → "Awaiting purchase"
- **Employee picks "I'll book myself":** → self-purchase flow (TBA-12)
- **Employee picks "None of these":** → escalate to coordinator with request details
- **Free-text reply:** Claude parses intent (which option, or self-book, or decline)
- **No response 24h:** BullMQ reminder → **No response 48h:** escalate
- **Offer re-search on confirmation:** when employee picks an option → re-search Duffel with same params, match closest result. If price differs >10% → notify employee of change, ask to re-confirm
- Row status → "Awaiting employee" while waiting
- Unit tests with mocked Slack + LLM

---

## TBA-12 — Purchase Agent: Coordinator Notify & Self-Purchase Flow

**Type:** Task
**Priority:** High
**Depends on:** TBA-11

### Description

Implement the Purchase Agent — handles two paths: (1) notify coordinator to complete purchase, (2) self-purchase flow where employee buys and submits receipt.

### Acceptance Criteria

**Standard purchase path:**
- Slack message to coordinator: employee name, confirmed flight details (from re-searched fresh offer), booking link, baggage, "Please enter card + passport to complete"
- Status: "Awaiting purchase"
- When coordinator marks row "Purchased" in Sheets → detected by sheet-sync job → trigger post-purchase flow
- Post-purchase: email confirmation to employee (TBA-4), Slack confirmation
- Notification logged in audit log

**Self-purchase path:**
- Employee says "I'll book myself" → agent confirms: "Please purchase and send me the receipt when done"
- Status → "Self-purchase — awaiting receipt"
- Employee sends receipt in Slack (image or text) → Claude extracts: airline, flight number, price, currency, booking reference
- Details logged in SQLite + Sheets
- Status → "Self-purchased — awaiting reimbursement"
- Coordinator notified: "[Employee] self-purchased. Flight: [details]. Cost: $[amount]. Please process reimbursement."
- Coordinator marks reimbursed → status "Purchased"
- **Receipt timeout:** 48h reminder, 96h escalation (via BullMQ)
- Self-purchase amount logged for budget tracking

- Unit tests for both paths

---

## TBA-13 — Coordinator Manual Trigger Flow

**Type:** Task
**Priority:** Medium
**Depends on:** TBA-6, TBA-9

### Description

Implement the flow where coordinator sets Trigger = "start" in Sheets to skip pre-search confirmation and go directly to flight search.

### Acceptance Criteria

- Sheet-sync job detects Trigger = "start"
- Orchestrator: clears trigger, status → "Searching", routes to Search Agent (skips Confirmation Agent)
- After search → standard flow continues (Compliance → Presentation → employee confirms)
- +1 flag still takes priority: if +1 = Yes AND Trigger = "start" → "+1 — manual handling"
- Manual trigger can reactivate "Declined by employee" rows
- Logged in audit log

---

## TBA-14 — Audit Log Implementation

**Type:** Task
**Priority:** Medium
**Depends on:** TBA-26

### Description

Implement comprehensive audit logging stored in both SQLite (primary) and Google Sheets (human-readable mirror).

### Acceptance Criteria

- `src/services/audit.ts` exports: `log(entry: AuditEntry): void`
- Writes to SQLite `audit_log` table AND appends to Google Sheets Audit log tab
- Each entry: timestamp (ISO 8601), employee_id, employee_name, step, action, details, actor
- **Logged events:**
  - Row read and processing started
  - PP approval check result
  - Pre-search confirmation sent / employee response / decline
  - City-to-airport resolution result
  - Escalation sent (with reason) / coordinator response
  - Flight search executed (# results, price range, params)
  - Price threshold triggered / visa check result
  - Options presented / employee confirmed (which option)
  - Offer re-search result (price match or delta)
  - Self-purchase initiated / receipt received / reimbursement processed
  - Coordinator notified for purchase / purchase detected
  - Email confirmation sent / Slack confirmation sent
  - Errors, retries, fallbacks (with source: sherpa/static-mapping)
  - BullMQ job events (timeout, reminder, escalation)
- Audit log is append-only
- Entries are human-readable

---

## TBA-15 — Security Hardening & API Content Sanitization

**Type:** Task
**Priority:** High

### Description

Implement security: sanitize external API content before LLM, verify credential handling, scope access, prevent data leakage.

### Acceptance Criteria

- `src/utils/sanitize.ts`: strips HTML, limits field lengths, removes scripts from all external API responses (Duffel, Sherpa) before passing to Claude
- Prompt injection protection: external content wrapped in XML boundary tags, separate from system/user prompts
- All secrets in env vars, never logged (pino redaction configured for sensitive fields)
- Google Sheets API scoped to specific file only
- Agent write access limited: Status, Escalation reason, Booking link, Confirmed flight details, Audit log, Budget summary
- No payment card data fields exist in schema
- No passport data stored (only passport country ISO code)
- SQLite file permissions: 600 (read/write owner only)
- Slack messages never include raw API responses
- Security review checklist documented and signed off
- Vitest tests verify sanitization removes dangerous content

---

## TBA-16 — Edge Case Handling (Distributed)

**Type:** Task
**Priority:** Medium
**Depends on:** TBA-7 through TBA-12

### Description

Verify and test all edge cases. Unlike v2 TBA-19, edge cases are primarily handled within individual agent tasks. This task verifies integration-level edge case behavior.

### Acceptance Criteria

- **No flights found:** Search Agent escalates with search details ✓
- **All options require airport change:** escalate with available options listed ✓
- **API errors:** retry with backoff (3 attempts) → escalate ✓ (verify Duffel + Sherpa + Sheets)
- **Ambiguous visa data:** Sherpa fallback + escalate ✓
- **Unexpected employee reply:** 2 failed parses → escalate ✓
- **Multiple rows same employee:** processed sequentially (BullMQ concurrency = 1 per employee) ✓
- **Both coordinator and employee unresponsive:** stays in current status, no infinite loop ✓
- **Google Sheets API quota:** graceful degradation, retry after backoff ✓
- **Employee in country with no direct flights:** (e.g. Ukraine) → suggest nearest hub, escalate with recommendation ✓
- **Employee declines mid-flow:** all pending BullMQ jobs cancelled for this booking ✓
- **City resolves to multiple airports:** search all, pick best, or ask employee ✓
- **Return city ≠ departure city:** handled natively ✓
- **Offer price changed on re-search:** notify employee if >10% delta ✓
- **Concurrent sheet edits:** agent detects if row changed since last read (version/timestamp check)
- Integration tests for each edge case

---

## TBA-17 — End-to-End Testing with Real Routes

**Type:** Task
**Priority:** High
**Depends on:** All previous tasks

### Description

Comprehensive E2E testing using real route data from October offsite sample.

### Acceptance Criteria

- Test with minimum 5 real routes:
  - At least one from multi-airport city (Moscow → SVO/DME/VKO)
  - At least one where departure city ≠ return city
  - At least one from country with no direct flights (Ukraine → via Warsaw)
  - At least one triggering price threshold (Bali)
  - At least one self-purchase flow
- **Happy path E2E:** Pending → PP approve → Confirm → Search → Compliance → Present → Employee confirms → Re-search → Coordinator purchases → Email → Purchased
- +1 flow, price threshold (approve + decline), visa escalation (no visa, e-visa, full visa)
- Employee timeout: 24h reminder + 48h escalation
- Employee decline ("не поеду") handled correctly
- Coordinator manual trigger: start → search → present → confirm
- Coordinator escalation: "proceed" and "update parameters" paths
- Self-purchase: employee books → receipt → reimbursement
- Offer re-search: verify fresh Duffel offer used for coordinator
- All audit log entries verified for completeness
- LangSmith traces verified for all LLM calls in E2E flow
- All BullMQ jobs fire correctly (timeouts, reminders)
- UAT session with Kateryna Danylenko
- All bugs fixed or documented as known issues

---

## TBA-21 — City-to-Airport Resolution Service

**Type:** Task
**Priority:** High
**Depends on:** TBA-1

### Description

Map free-text city/country names to IATA airport codes. Real HR data uses city names, not codes.

### Acceptance Criteria

- `src/services/airport-resolver.ts` implements: `resolve(cityOrCountry: string): AirportResult`
- `AirportResult`: `{ iata: string[]; default: string; isMultiAirport: boolean; confidence: 'exact' | 'fuzzy' | 'llm' }`
- Static mapping in `src/config/airports.ts`:
  - Moscow → SVO (default), DME, VKO
  - Istanbul → IST (default), SAW
  - Bangkok → BKK (default), DMK
  - London → LHR (default), LGW, STN, LTN
  - + all 27 countries from real data
- Multi-airport cities: if employee has no preference → search all airports, pick best result
- Country without city (e.g. "Russia") → during confirmation, agent asks for city
- Mapping editable via Google Sheets config tab (optional override)
- Claude as fallback for unrecognized locations
- Resolution logged in audit log
- Unit tests for all 27+ locations from real data

---

## TBA-22 — Employee Decline / "Not Attending" Flow

**Type:** Task
**Priority:** Medium
**Depends on:** TBA-3, TBA-7

### Description

Handle employees declining to attend. Can happen at any stage.

### Acceptance Criteria

- Decline detected via: Slack button ("Not attending") or free text (Claude NLU — multi-language: "не поеду", "I'm not going", "cancel", etc.)
- On decline:
  - Status → "Declined by employee"
  - All pending BullMQ jobs for this booking cancelled
  - Slack notification to coordinator
  - Escalation reason: "Employee declined — [quoted response]"
- Works at any stage: during confirmation, during option selection, or unprompted DM
- Coordinator can reactivate: set Trigger = "start" (TBA-13)
- Logged in audit log
- Unit tests for decline at each stage

---

## TBA-23 — Budget Estimation Module

**Type:** Task
**Priority:** Medium
**Depends on:** TBA-5, TBA-9, TBA-21

### Description

Pre-search budget estimation: aggregate flight costs by departure location, compare candidate destinations.

### Acceptance Criteria

- **Budget estimation mode:** coordinator triggers via config tab (set destination candidates)
  - Agent reads all booking rows, groups by departure city
  - Runs Duffel searches for each unique route
  - Aggregates: total est. cost, cost/person avg, breakdown by location
- **Destination comparison:** 2–3 candidate destinations
  - Comparison table in Slack: Destination | Total | Avg/person | # employees | Most expensive | Cheapest
  - Coordinator picks destination → agent updates config, proceeds to individual processing
- **Budget summary tab** in Sheets: auto-populated with estimates, updated with actuals as bookings complete
- **Budget alerts:** total > cap → Slack alert; outlier locations highlighted
- Re-runnable at any time
- Claude generates narrative budget summary
- All estimates logged in audit log
- Unit tests with mocked Duffel responses

---

## Task Dependency Graph

```
TBA-25 (Scaffolding)
  ├── TBA-26 (SQLite) ──── TBA-31 (State Machine) ──── TBA-6 (Orchestrator)
  ├── TBA-27 (BullMQ)                                        │
  ├── TBA-30 (Docker)                                         │
  ├── TBA-3 (Slack) ──────────────────────────── TBA-7 (Confirmation) ── TBA-8 (Escalation)
  └── TBA-5 (Sheets)                                          │
                                                               ▼
TBA-1 (Duffel) ── TBA-21 (Airports) ── TBA-9 (Search) ── TBA-10 (Compliance) ── TBA-11 (Presentation)
                                                               │                         │
TBA-29 (Sherpa Fallback) ── TBA-2 (Sherpa) ──────────────────┘                         │
                                                                                         ▼
TBA-4 (Gmail) ────────────────────────────────────────────────────── TBA-12 (Purchase)
                                                                          │
                                                                          ▼
TBA-28 (Monitoring)                                                 TBA-16 (Edge Cases)
TBA-14 (Audit Log)                                                       │
TBA-15 (Security)                                                        ▼
TBA-22 (Decline Flow)                                              TBA-17 (E2E Tests)
TBA-13 (Manual Trigger)
TBA-23 (Budget Module)
```

### Suggested Execution Order (Parallel Tracks)

**Track 1 — Infrastructure (Week 1):**
TBA-25 → TBA-26 → TBA-27 → TBA-30 → TBA-31

**Track 2 — External APIs (Week 1, parallel):**
TBA-1 (Duffel) + TBA-29 (Sherpa Fallback) + TBA-3 (Slack) + TBA-4 (Gmail) + TBA-5 (Sheets)

**Track 3 — Core Agents (Week 2–3):**
TBA-6 (Orchestrator) → TBA-7 (Confirmation) → TBA-9 (Search) → TBA-10 (Compliance) → TBA-11 (Presentation) → TBA-12 (Purchase)

**Track 4 — Supporting Features (Week 2–3, parallel):**
TBA-2 (Sherpa) + TBA-8 (Escalation) + TBA-21 (Airports) + TBA-22 (Decline) + TBA-13 (Manual Trigger) + TBA-14 (Audit) + TBA-23 (Budget)

**Track 5 — Hardening (Week 3–4):**
TBA-15 (Security) → TBA-16 (Edge Cases) → TBA-28 (Monitoring) → TBA-17 (E2E Tests)
