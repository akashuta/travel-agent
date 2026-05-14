# Track 4 — Supporting Features (TBA-2, 8, 13, 14, 21, 22, 23)

**Date:** 2026-05-14
**Epic:** `Travel_Booking_Agent_Epic_v3.md`
**Scope:** TBA-14 audit log, TBA-21 resolver LLM fallback, TBA-22 unprompted decline, TBA-2 Sherpa verification, TBA-13 manual trigger end-to-end, TBA-8 coordinator escalation handler, TBA-23 budget estimation. Plus two carry-over cleanups from Track 3 deferrals.
**Out of scope:** TBA-15 sanitiser hardening, TBA-16 edge-case sweep, TBA-17 end-to-end tests, TBA-28 monitoring — all are Track 5.

## Context

Track 3 (PRs 4–9 on `main`) shipped all six core agents — orchestrator, confirmation, search, compliance, presentation, purchase. The LangGraph chain dispatches automatically (PR 5's `routeAfterAgent`). All four LLM helpers are real (`parseConfirmationIntent`, `parseOptionChoice`, `extractReceipt`, `generateRecommendation`). The agents work in isolation; the full end-to-end run is gated on the `src/index.ts` runtime wiring (deferred from Track 3, included here).

Track 4 fills in the "supporting features" that the core agents leaned on as stubs or thin minimums: structured audit logging, LLM-backed airport resolution, unprompted decline handling, the real Sherpa API integration pass, the manual-trigger end-to-end flow, the coordinator escalation reply parser, and the budget estimation module.

## Track 3 deferrals folded into Track 4

Two items deferred during Track 3 are picked up here so Track 4 closes them out rather than punting to Track 5:

1. **Per-leg baggage filtering + airport-change-on-stopover in Search.** Track 3's Search filter only checked stop count + time constraints; the spec called for baggage matching and an airport-change check on stopovers. Both require richer per-segment data than the current `DuffelOptionSummary` carries. Track 4 PR 0 (groundwork) enriches the summary type and threads the new fields through Duffel mapper + filter.
2. **`src/index.ts` runtime wiring of agent dep graph.** Track 3 left `buildAgentNodes(logger)` with no-op fallbacks so the app entry still compiled. Track 4 PR 0 wires real `buildPorts(env)` + per-agent deps at startup so `pnpm dev` actually runs the agents end-to-end.

## Architecture overview

### Audit log as the spine

TBA-14 expands `src/services/audit.ts` from its current 2-line re-export shell into a real event-emitter module with one helper per logged event class. Every agent in Track 3 already calls `stateMachine.transition(bookingId, from, to, reason)` and the state machine writes a row to `audit_log`; Track 4 adds the **events the state machine doesn't capture** — search params, visa-source attribution, coordinator timeouts, job lifecycle, LLM fallbacks. These run as audit calls inside the agents, alongside the existing transitions.

The PRD's "logged events" list (epic L913–927) becomes a typed taxonomy:

```ts
export type AuditEvent =
  | { kind: 'ppCheck'; result: 'yes' | 'no' | 'pending' }
  | { kind: 'cityResolved'; input: string; iata: readonly string[]; confidence: AirportConfidence }
  | { kind: 'searchExecuted'; resultCount: number; priceRangeUsd: readonly [number, number]; params: string }
  | { kind: 'priceFlagTriggered'; priceUsd: number; threshold: number }
  | { kind: 'visaChecked'; status: VisaStatus; source: VisaSource }
  | { kind: 'optionsPresented'; optionIds: readonly string[] }
  | { kind: 'optionSelected'; optionId: string; priceUsd: number }
  | { kind: 'offerRefreshed'; priceChanged: boolean; oldPriceUsd?: number; newPriceUsd?: number }
  | { kind: 'selfPurchaseInitiated' }
  | { kind: 'receiptParsed'; amountUsd: number; currency: string }
  | { kind: 'reimbursementProcessed'; amountUsd: number }
  | { kind: 'coordinatorPurchaseRequested' }
  | { kind: 'purchaseDetected' }
  | { kind: 'emailSent'; recipient: string; messageId: string }
  | { kind: 'slackSent'; recipient: string; messageTs: string }
  | { kind: 'errorRetry'; operation: string; attempt: number; reason: string }
  | { kind: 'jobScheduled'; queue: string; jobId: string; delayMs: number }
  | { kind: 'jobFired'; queue: string; jobId: string; cause: string };
```

Each event maps to a `(step, action, details)` tuple by a small in-module formatter. The module exposes one named helper per kind (`audit.ppCheck(deps, bookingId, result)`, `audit.searchExecuted(deps, bookingId, resultCount, …)`) so call sites are self-documenting. Internally each helper builds the `AuditEntry` record and calls `appendAuditEntry(db, entry)` + `sheets.appendAuditLog(entry)`. The Sheets append is best-effort (log on failure, do not throw — Sheets sync isn't allowed to break the agent).

`actor` discrimination: `'agent' | 'employee' | 'coordinator' | 'system'`. Existing column from `0001_init.sql`; no migration needed.

### Coordinator reply routing

The coordinator's free-text Slack replies arrive at the same Slack-events worker as employee replies. Track 3 routes employee replies to `confirmation.handleReply` / `presentation.handleReply` based on `state.booking.status`. Track 4 adds a sibling router for coordinator replies. The router parses intent via a new LLM helper, then dispatches:

- Price/visa context (status is `Price flag — awaiting coordinator` or `Visa escalation`) → existing Compliance handlers (`handleCoordinatorPriceResponse`, `handleCoordinatorVisaResponse`). Track 3 already covers these; Track 4 just plumbs the routing.
- General escalation context (status is `Escalated`) → new `handleCoordinatorEscalationResponse` in a new `src/agents/escalation/` module. Three intents: `proceed`, `updateParameters`, `cancel`.
- Booking already resolved (status terminal or `Purchased`) → bounce a polite "this booking is closed" reply, no transition.

### Unprompted decline guard

The Slack-events worker runs a **pre-router pass** that detects decline language in any inbound employee DM before the agent-specific handler fires. Detection has two layers:

1. Slack button `Not attending` → unambiguous, treated as a decline click.
2. Free-text → call `llm.parseDeclineSignal(text)` returning `{ kind: 'decline'; quotedReply: string } | { kind: 'none' }`. Multi-language (RU/EN minimum). On `kind === 'decline'` → invoke a centralised `handleEmployeeDecline(deps)(state, quotedReply)` that respects the current status: 

| Current status | Action |
|---|---|
| `Awaiting confirmation` | Delegate to `confirmation.handleReply` (it already handles decline) |
| `Awaiting employee` | Delegate to `presentation.handleReply` |
| `Searching`, `Price flag`, `Visa escalation`, `PP approval pending` | `transition('Declined by employee', 'employee declined: <reply>')` + cancel all jobs + coordinator DM |
| `Self-purchase — awaiting receipt` | Same as above — late decline still transitions to `Declined by employee` |
| Terminal (`Purchased`, `Cancelled`, `Declined by employee`) | No-op + coordinator DM with "late decline" notice |

The decline edge from non-handler statuses needs new state-machine edges. Track 3 only has `Awaiting confirmation → Declined by employee` and `Awaiting employee → Declined by employee`. Add: `Pending`, `PP approval pending`, `Searching`, `Price flag — awaiting coordinator`, `Visa escalation`, `Self-purchase — awaiting receipt`, `Self-purchased — awaiting reimbursement` → `Declined by employee`. Audit each new edge.

### Manual-trigger end-to-end

Track 3's orchestrator already detects `trigger === 'start'` and routes to Search. What's missing:

- **Sheet-sync worker enhancement**: the BullMQ `sheetSync` queue (from Track 1) reads booking rows. Track 4 enhances it to detect a `trigger === 'start'` row that's not already in flight (no recent orchestrator run) and enqueue a fresh orchestrator invocation.
- **Reactivation from terminal `Declined by employee`**: spec says manual trigger can reactivate declined rows. Add state-machine edge `Declined by employee → Pending` (or directly to `Searching`). Recommended: → `Pending`, then orchestrator re-evaluates with the new trigger and routes to Search. New edge: `Declined by employee → Pending`.
- **Audit hook**: emit `cityResolved`/`searchExecuted`/etc. with `details: 'manual trigger'` so the coordinator can tell trigger-driven runs from confirmation-driven runs.

### Resolver LLM fallback

Track 3 ships `confidence: 'exact' | 'fuzzy' | 'unresolved'`. PRD calls for `confidence: 'exact' | 'fuzzy' | 'llm'`. Track 4 adds:

- Schema change to `AirportResult.confidence` — replace `'unresolved'` with `'llm'` in the type; `'unresolved'` becomes a sentinel returned only when LLM also fails.
- New LLM helper `resolveAirportViaLlm(input)` returning `{ iata: readonly string[]; default: string; isMultiAirport: boolean } | null`. Anthropic SDK tool use + Zod, constrained to known IATA codes (3-letter uppercase). System prompt: "Map free-text city or location names to IATA airport codes. Return null if you cannot determine."
- `resolve()` flow update: if static + fuzzy returns `unresolved`, call the LLM helper. On success → return `confidence: 'llm'`. On null → return `confidence: 'unresolved'` (escalate path stays).
- **Cache**: LLM calls are cached in a new `airport_resolutions` table (booking-scoped or global?). Decision: global key `lower(input) → iata[] + default`. New small migration `0004_airport_resolutions.sql`. Lookups in `resolve()` hit cache first.

### Sherpa real-API verification

`src/integrations/sherpa.ts` is already fully wired (Track 2 PR — verified during survey). The Track 4 work is narrower:

- **Env-var gating** confirmed: `SHERPA_ENABLED=true` enables the API call; `false` forces static fallback. Already implemented via `buildVisaChecker` accepting the env.
- **Audit attribution**: emit `visaChecked` audit event with `source` field. Currently Compliance writes `state.visaStatus.source` but doesn't audit it. Add the audit call in Compliance's `check` step (small edit).
- **Integration test against sandbox**: a new test file that exercises `checkSherpa` against the real Sherpa sandbox if `SHERPA_SANDBOX_TOKEN` env var is set; otherwise skipped. Behind a `describe.skipIf(!env.SHERPA_SANDBOX_TOKEN)` gate.
- **Error taxonomy**: confirm fallback paths (HTTP 4xx, 5xx, timeout, malformed body) all return `source: 'static-mapping'` with the static fallback's status. Already in place; add an explicit test sweep.

### Budget estimation

The largest single PR in Track 4. New module structure:

```
src/agents/budget/
  index.ts                  # buildBudgetAgent(deps): BudgetAgent
  aggregate.ts              # group bookings by departure city, compute aggregate Duffel calls
  compare.ts                # destination-comparison Slack DM builder
  summary.ts                # write to Budget summary tab (extends src/integrations/sheets-budget.ts)
  alerts.ts                 # threshold alerts
  narrative.ts              # llm.generateBudgetNarrative (new helper)
  node-names.ts
```

New LLM helper `buildGenerateBudgetNarrative(client, model?)` — 2–4 sentence prose summary of a budget breakdown. Same shape as `generateRecommendation`. Goes in `src/integrations/llm/intents/budget-narrative.ts`.

New migration `0005_budget_estimates.sql` storing per-run budget snapshots so the coordinator can re-run and compare:

```sql
CREATE TABLE budget_runs (
  id TEXT PRIMARY KEY,
  triggered_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  destination TEXT NOT NULL,
  candidate_destinations TEXT NOT NULL,  -- JSON array
  status TEXT NOT NULL CHECK (status IN ('estimating','complete','failed')),
  total_est_usd REAL,
  cost_per_person_usd REAL,
  employee_count INTEGER,
  narrative TEXT
);
CREATE INDEX idx_budget_runs_created ON budget_runs(created_at DESC);

CREATE TABLE budget_lines (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES budget_runs(id) ON DELETE CASCADE,
  departure_city TEXT NOT NULL,
  employee_count INTEGER NOT NULL,
  est_per_person_usd REAL NOT NULL,
  est_total_usd REAL NOT NULL,
  cheapest_option_json TEXT,
  most_expensive_option_json TEXT
);
CREATE INDEX idx_budget_lines_run ON budget_lines(run_id);
```

Entry points:

- `estimate(deps)(input: { candidateDestinations: readonly string[]; departureDates: FlightDates })` — kicks off a run. Reads all booking rows from Sheets, groups by departure city, runs Duffel search per `(departureCity, destination)` pair (concurrency cap 5; reuse the chunking pattern from Search). Persists `budget_runs` + `budget_lines`.
- `compareDestinations(deps)(runId)` — builds a Slack block-kit comparison DM for the coordinator with 2–3 destinations side by side. Buttons: pick one. Picking writes to the `config` table key `selected_destination` and emits `budgetDestinationPicked` audit.
- `summarise(deps)(runId)` — writes a row to the `Budget summary` Sheets tab via the existing `sheets-budget.ts`. Updates as actual bookings complete (subscribe to `Purchased` transitions in a separate sheet-sync hook).
- `narrative` — emits the LLM rationale; coordinator-DM-ready.
- `alertOnOverage(deps)(runId, capUsd)` — Slack-pings the coordinator if `total_est_usd > capUsd`. Cap comes from the `Config` Sheets tab.

Trigger: coordinator sets `trigger === 'budget'` on a `Config`-tab cell (extends the existing `trigger` column pattern). Sheet-sync detects it and enqueues the budget agent. Out of scope for Track 4 detail: full Slack-driven destination-picking UX with multi-coordinator approval — keep it single-coordinator-pick for v1.

### Carry-over: per-leg baggage + airport-change filter

Deferred from PR 3. `DuffelOptionSummary` currently flattens slices into single `origin/destination` fields without per-segment data. Track 4 PR 0:

- Extends `src/integrations/duffel-mapper.ts` `DuffelOptionSummary` with `segments: readonly DuffelSegment[]` where `DuffelSegment = { departIata: string; arriveIata: string; departAt: string; arriveAt: string; baggageIncluded: boolean }`.
- Updates `toSummary` in the mapper to pull per-segment data from the Duffel offer response.
- Updates `src/agents/search/filter-sort.ts` `filterSummaries` with two new checks: (1) all segments have `baggageIncluded === true` when `booking.baggageOutbound === 'checked' || 'carry-on'`; (2) for stopovers, all consecutive segment arrival-IATA must equal the next segment's departure-IATA.

This is a small, focused PR that closes the PR-3 deferral. Lands first in Track 4 to keep the spec coherent.

### Carry-over: runtime wiring

Deferred from PR 6. `src/index.ts` currently calls `buildAgentNodes(logger)` with no agents wired in. Track 4 final PR:

- Constructs `Ports` via `buildPorts(env)`.
- Constructs per-agent deps records (orchestrator + confirmation + search + compliance + presentation + purchase + escalation + budget once those exist).
- Calls `buildAgentNodes(logger, { orchestrator, confirmation, search, compliance, presentation, purchase, escalation, budget })`.
- Wires the BullMQ workers (Slack-events worker, sheet-sync worker, employee/coordinator reminder workers, receipt timers, budget-trigger worker).
- Connects to Redis + SQLite + Slack socket-mode + the configured Northflank service.
- `pnpm dev` runs the agents end-to-end against the dev sandboxes.

This is the smoke-test gate. After Track 4 is merged, the agent runs in production-shaped dev.

## Per-ticket designs

### PR 0 — Track-3 carry-overs (per-leg baggage + runtime wiring foundation)

**Files:**
- `src/integrations/duffel-mapper.ts` (extend `DuffelOptionSummary`)
- `src/agents/search/filter-sort.ts` (use new fields)
- `tests/integrations/duffel-mapper.test.ts`, `tests/agents/search/filter-sort.test.ts`

**Scope:** Small. Two new filter rules + the summary-type widening. No new LLM. No new migration.

**Tests:**
- New per-leg baggage filter: bag-required + segment-without-baggage → rejected.
- Airport-change-on-stopover: segments `[JFK→LHR, ORY→MAD]` → rejected (LHR≠ORY).
- Segments contiguous: `[JFK→MAD]` (non-stop) → accepted.
- Mapper test: a Duffel raw payload with two slices → both slices' segments surface in `DuffelOptionSummary.segments`.

### PR 1 — TBA-14 Audit log taxonomy

**Files:**
- `src/services/audit.ts` — expand from 2-line shim to ~150 LOC event-helper module
- `src/services/audit-events.ts` — `AuditEvent` discriminated union + formatter (~80 LOC)
- Per-agent edits: 5–10 LOC additions to each existing agent for the relevant `audit.<eventName>(deps, ...)` calls
- `tests/services/audit.test.ts` — one test per event kind

**Deps add to every agent factory**: `audit: AuditModule` (singleton-style — one builder, every agent imports the same helpers). This is the only widespread agent edit; keep it surgical (one call per existing audit-worthy step).

**Audit module signature**:
```ts
export type AuditDeps = Readonly<{ db: SqliteDatabase; sheets: SheetsPort; clock: { nowIso: () => string }; logger: pino.Logger }>;
export type AuditModule = Readonly<{
  ppCheck: (deps: AuditDeps, bookingId: string, result: 'yes' | 'no' | 'pending') => Promise<void>;
  cityResolved: (deps: AuditDeps, bookingId: string, input: string, result: AirportResult) => Promise<void>;
  // ... one method per AuditEvent kind
}>;
```

Each helper builds the `AuditEntry` and writes to SQLite (`appendAuditEntry`) AND Sheets (`sheets.appendAuditLog` — best-effort).

**Tests** (`tests/services/audit.test.ts`): one case per event kind covering the formatter output + DB write + Sheets call. ~20 cases.

### PR 2 — TBA-21 Resolver LLM fallback

**Files:**
- `src/services/airport-resolver.ts` — extend with LLM fallback path
- `src/integrations/llm/intents/airport.ts` — new `buildResolveAirportViaLlm(client, model?)`
- `src/integrations/llm/intents.ts` — barrel re-export
- `src/db/migrations/0004_airport_resolutions.sql` — cache table
- `src/db/airport-resolutions.ts` — query helpers
- `tests/services/airport-resolver.test.ts` (extend with LLM cases)
- `tests/integrations/llm/airport.test.ts` (new)

**Schema:**

```sql
CREATE TABLE airport_resolutions (
  input_key TEXT PRIMARY KEY,
  iata_json TEXT NOT NULL,
  default_iata TEXT NOT NULL,
  is_multi_airport INTEGER NOT NULL,
  resolved_via TEXT NOT NULL CHECK (resolved_via IN ('llm','manual')),
  created_at TEXT NOT NULL
);
```

`input_key` is `lower(trim(input))`. `resolved_via = 'manual'` reserved for coordinator overrides (out of scope; field is there for forward-compat).

**Resolver flow update:**
1. Static exact → return `confidence: 'exact'`.
2. Static fuzzy (Levenshtein ≤ 2) → return `confidence: 'fuzzy'`.
3. Cache hit → return `confidence: 'llm'` (the value was previously LLM-resolved).
4. LLM call → on success persist to cache + return `confidence: 'llm'`. On null → return `confidence: 'unresolved'`.

**Note**: The resolver is currently pure (no I/O). Adding LLM + DB makes it async + impure. Change the signature: `resolve(input: string) → AirportResult` becomes `resolve(deps, input) → Promise<AirportResult>`. Search agent's call site updates accordingly. **`confidence: 'unresolved'`** remains in the type as the final sentinel; spec deviation from PRD's `'exact' | 'fuzzy' | 'llm'` is documented (PRD assumed LLM always succeeds; in practice we keep a sentinel).

**LLM helper sketch**:

```ts
const schema = z.object({
  iata: z.array(z.string().regex(/^[A-Z]{3}$/)).min(1).max(5),
  default: z.string().regex(/^[A-Z]{3}$/),
  isMultiAirport: z.boolean(),
}).strict();

export const buildResolveAirportViaLlm =
  (client: AnthropicLike, model = 'claude-sonnet-4-6') =>
  async (input: string): Promise<{ iata: readonly string[]; default: string; isMultiAirport: boolean } | null> => {
    // tool use + Zod, returns null when model emits "unknown" tool arg
  };
```

The system prompt instructs the model to return `unknown` when ambiguous rather than guess. Tests include adversarial inputs ("a place in Russia near the sea") to confirm the model uses `unknown`.

**Tests** (~12 cases): cached hit, LLM hit + persisted, LLM null → unresolved, schema rejects non-IATA strings, tool-use missing → null, RU input "Москва" → caches "москва" → returns SVO.

### PR 3 — TBA-22 Unprompted decline guard

**Files:**
- `src/agents/escalation/decline-guard.ts` — pre-router decline detection
- `src/integrations/llm/intents/decline-signal.ts` — `parseDeclineSignal` LLM helper
- `src/integrations/llm/intents.ts` — barrel re-export
- `src/integrations/slack-events.ts` — hook the decline guard before agent dispatch
- `src/services/state-machine.transitions.ts` — add new `→ Declined by employee` edges
- `tests/agents/escalation/decline-guard.test.ts`
- `tests/integrations/llm/decline-signal.test.ts`
- `tests/services/state-machine.test.ts` — extend EDGES table

**New state-machine edges**:

```ts
['Pending', 'Declined by employee'],
['PP approval pending', 'Declined by employee'],
['Searching', 'Declined by employee'],
['Price flag — awaiting coordinator', 'Declined by employee'],
['Visa escalation', 'Declined by employee'],
['Self-purchase — awaiting receipt', 'Declined by employee'],
['Self-purchased — awaiting reimbursement', 'Declined by employee'],
```

The existing `Awaiting confirmation → Declined by employee` and `Awaiting employee → Declined by employee` edges remain unchanged.

**Decline guard flow**:

```ts
export const buildDeclineGuard = (deps): DeclineGuard => async (state, replyText) => {
  const intent = await deps.llm.parseDeclineSignal(replyText);
  if (intent.kind !== 'decline') return { handled: false };
  await handleEmployeeDecline(deps)(state, intent.quotedReply);
  return { handled: true };
};
```

The Slack-message worker calls the guard first; if `handled: true`, skip the agent-specific handler.

**Tests** (~10 cases): RU + EN decline phrases at each status, terminal-status no-op, decline arriving in `Searching` transitions correctly, button-driven decline path, false positives ("I can't make Monday but Tuesday is fine" → `kind: 'none'` since it's a modify not a decline).

### PR 4 — TBA-2 Sherpa real-API audit + sandbox test

**Files:**
- `src/agents/compliance/check.ts` (small edit: add `audit.visaChecked(...)` call)
- `tests/integrations/sherpa.sandbox.test.ts` — new sandbox-gated test file
- `src/integrations/sherpa.ts` (small: confirm fallback emits a `source: 'sherpa-fallback'` sub-variant audit detail if useful)

**Audit hook in Compliance**:

After `sherpa.checkVisa(...)` in `compliance/check.ts`, before the branch logic:

```ts
await deps.audit.visaChecked(auditDeps, bookingId, {
  status: outcome.status,
  source: outcome.source,
});
```

**Sandbox test file** structure:

```ts
describe.skipIf(!process.env.SHERPA_SANDBOX_TOKEN)('Sherpa sandbox', () => {
  it('returns no_visa for US passport → Spain', async () => { ... });
  it('returns full_visa for IL passport → Russia', async () => { ... });
  it('falls back to static-mapping when token invalid', async () => { ... });
});
```

Skipped by default in CI; runnable locally when the dev sets the env var.

**Tests** (~5 cases new + 1 unit-edit for the audit hook).

### PR 5 — TBA-13 Manual trigger end-to-end

**Files:**
- `src/jobs/handlers/sheet-sync.ts` — extend to detect `trigger === 'start'` rows
- `src/services/state-machine.transitions.ts` — add `Declined by employee → Pending` edge
- `src/agents/orchestrator.ts` — existing trigger-clear logic already in place; just ensure the `manual trigger` audit event fires
- `tests/jobs/handlers/sheet-sync.test.ts` — extend
- `tests/agents/orchestrator.test.ts` — add the `Declined → Pending` reactivation case
- `tests/services/state-machine.test.ts` — extend EDGES

**Behaviour:**

The sheet-sync worker periodically reads booking rows (existing job). New behaviour:
1. For each row where `trigger === 'start'` AND the row's `bookingId` has no orchestrator invocation in the last 60s (use a small dedupe key in Redis or audit-log query), enqueue an orchestrator run.
2. The orchestrator (already in PR 4) detects the trigger, clears it via `sheets.clearTrigger`, transitions to `Searching`, and routes to Search.
3. If the row's current status is `Declined by employee` → orchestrator transitions `Declined by employee → Pending` first (new edge), then re-runs its branches. The `+1` and PP gates still fire from `Pending`.

**Audit**: emit a `'manualTrigger'` audit event with `details: 'coordinator set trigger=start'` before the orchestrator transition.

**Tests** (~8 cases): trigger detected; trigger ignored when status already Searching; trigger reactivates Declined; +1 still wins; PP still wins; dedupe (no double-orchestrator within 60s).

### PR 6 — TBA-8 Coordinator escalation handler

**Files:**
- `src/agents/escalation/index.ts` — `buildEscalationAgent(deps): EscalationAgent`
- `src/agents/escalation/handle-coordinator-reply.ts` — three-intent dispatcher
- `src/agents/escalation/node-names.ts`
- `src/integrations/llm/intents/coordinator-reply.ts` — `parseCoordinatorReply` LLM helper
- `src/integrations/llm/intents.ts` — barrel re-export
- `src/integrations/slack-events.ts` — route coordinator messages to the agent
- `src/services/state-machine.transitions.ts` — add `Escalated → Searching` (resume) + `Escalated → Cancelled` (already exists)
- `src/agents/index.ts` — register `escalation` agent
- `src/graph/builder.ts` — `escalation.handleCoordinatorReply` node (external-invocation pattern; no graph node needed unless re-routed)
- `tests/agents/escalation/`

**Three intents (Zod discriminated union)**:

```ts
type CoordinatorEscalationIntent =
  | { kind: 'proceed' }                                    // resume with original params
  | { kind: 'updateParameters'; updates: BookingPatch }     // structured patch
  | { kind: 'cancel'; quotedReply: string }
  | { kind: 'clarify' };                                    // ambiguous → ask back
```

`BookingPatch` is a subset of `Booking` (departureCity, destination, dates, baggage). Each field optional.

**Behaviour**:

- Status drift guard: only fires when `state.booking.status === 'Escalated'`.
- Idempotency: same `sha256('ts:<slackMessageTs>')` pattern as employee handlers; uses `llm_parse_attempts` with agent='escalation'.
- `proceed` → `transition('Escalated', 'Searching', 'coordinator approved')` + coordinator ack DM. Route to search.
- `updateParameters` → update booking row in SQLite + Sheets (via a new `updateBookingFields` helper that writes the writable subset); `transition('Escalated', 'Searching', 'coordinator updated params: <fields>')`. Update writable Sheets columns where applicable. Audit each field change.
- `cancel` → `transition('Escalated', 'Cancelled', intent.quotedReply)` + employee notification DM.
- `clarify` (or parse-fail twice) → coordinator DM asking "did you mean proceed / update / cancel?"; do not transition.

**New booking-edit path**: `BookingPatch` writes need a query helper `updateBookingPatch(db, bookingId, patch)` that's *additive* — only the field columns listed in the patch, not all columns. **Important**: `passportCountry` is a writable field but NEVER from coordinator; reject if patch includes it (preserves the PII rule). New audit event `'coordinatorUpdatedBooking'` with the diff.

**Tests** (~12 cases): each intent, status-drift no-op, idempotency, parse-fail-twice → clarify, passportCountry-reject in patch.

### PR 7 — TBA-23 Budget estimation

Largest PR. See "Budget estimation" architecture section above.

**Files** (split layout):

```
src/agents/budget/
  index.ts                            (~120 LOC)
  aggregate.ts                        (~150 LOC)
  compare.ts                          (~120 LOC)
  summary.ts                          (~80 LOC)
  alerts.ts                           (~60 LOC)
  node-names.ts                       (~10 LOC)
src/integrations/llm/intents/budget-narrative.ts   (~80 LOC)
src/db/migrations/0005_budget_estimates.sql        (~40 lines)
src/db/budget.ts                                   (~150 LOC; helpers + types)
src/jobs/handlers/budget-trigger.ts                (~50 LOC; sheet-sync detects trigger='budget')
tests/agents/budget/                                (~6 test files; one per src file)
tests/db/queries.budget.test.ts                    (~150 LOC)
tests/integrations/llm/budget-narrative.test.ts    (~120 LOC)
```

**Budget agent surface**:

```ts
export type BudgetAgent = Readonly<{
  estimate: (input: { candidateDestinations: readonly string[]; dates: FlightDates }) => Promise<{ runId: string }>;
  compareDestinations: (runId: string) => Promise<Partial<BookingState>>;
  pickDestination: (runId: string, destination: string) => Promise<void>;
  summarise: (runId: string) => Promise<void>;
  alertOnOverage: (runId: string, capUsd: number) => Promise<void>;
}>;
```

**estimate flow**:
1. Read all booking rows from Sheets (via `sheets.readAllRows` — needs adding if absent).
2. Group by `departureCity`.
3. For each `(departureCity, candidateDestination)` pair: call `duffel.searchFlights` with concurrency cap 5 (more aggressive than Search's 3 since the load is one-shot).
4. Filter + sort identical to Search (extract `topThree` helper to share).
5. Pick the cheapest non-stop / cheapest 1-stop pair per route; the cheapest goes into `budget_lines.est_per_person_usd`.
6. Compute `total_est_usd`, `cost_per_person_usd` per destination.
7. Persist `budget_runs` + `budget_lines`.
8. Call `llm.generateBudgetNarrative(rows)` → store narrative.

**compareDestinations**: builds a Slack block-kit DM for the coordinator with 2–3 destinations side by side. Interactive buttons "Pick A / B / C / Re-run".

**pickDestination**: writes to `config` table `selected_destination` key. Audit. Sheet-sync uses this to feed downstream booking processing (no automatic re-routing; coordinator decides next step).

**summarise**: writes the `Budget summary` Sheets tab via `sheets-budget.ts`. Updates incrementally when a `Purchased` transition fires (new audit-event subscription in the budget module — listens for `purchaseDetected` events).

**alertOnOverage**: Slack DM to coordinator if `total_est_usd > capUsd`. Cap pulled from Sheets `Config` tab (key `BUDGET_CAP_USD`).

**Out-of-scope simplifications** (documented):
- Single-coordinator picking only — no approval chain.
- No automatic re-budgeting when bookings change.
- Re-run is manually triggered by setting `trigger=budget` again.

**Tests** (~25 cases across agent + helpers): grouping, cross-product Duffel calls, threshold alert, narrative happy path, run persistence, comparison DM blocks, pickDestination config write, audit events emitted.

### PR 8 — Runtime wiring + smoke

**Files:**
- `src/index.ts` — full agent dep graph wiring
- `tests/index.smoke.test.ts` — minimal integration that boots `buildPorts(testEnv)`, builds all agents with fake clients, dispatches a fake Slack action through the graph
- `package.json` (potentially adjust `pnpm dev` script if needed)

**Wiring sketch**:

```ts
const env = loadEnv();
const db = openSqlite(env.SQLITE_PATH);
const queue = buildQueues(env);
const slackApp = buildSlackApp(env);
const ports = buildPorts({ env, db, slackApp, duffel, sherpa, gmail, sheets, queues: queue });
const audit = buildAuditModule({ db, sheets: ports.sheets, clock, logger });
const agents = buildAgentNodes(logger, {
  orchestrator: { db, queries, sheets: ports.sheets, slack: ports.slack, stateMachine, audit, logger },
  confirmation: { db, queries, slack: ports.slack, jobs: ports.jobs, llm: ports.llm, stateMachine, ids, clock, audit, logger },
  search: { db, queries, duffel: ports.duffel, resolver, llm: ports.llm, stateMachine, ids, clock, audit, logger },
  compliance: { db, queries, sherpa: ports.sherpa, slack: ports.slack, jobs: ports.jobs, stateMachine, clock, audit, logger },
  presentation: { db, queries, slack: ports.slack, jobs: ports.jobs, llm: ports.llm, search: { refresh: agents.search.refresh }, stateMachine, ids, clock, audit, logger },
  purchase: { db, queries, slack: ports.slack, gmail: ports.gmail, jobs: ports.jobs, llm: ports.llm, search: { refresh: agents.search.refresh }, stateMachine, ids, clock, audit, logger },
  escalation: { db, queries, slack: ports.slack, llm: ports.llm, stateMachine, ids, clock, audit, logger },
  budget: { db, queries, duffel: ports.duffel, sheets: ports.sheets, slack: ports.slack, llm: ports.llm, ids, clock, audit, logger },
});
const graph = buildGraph(agents);
wireSlackHandlers(slackApp, graph, agents);
wireBullMqWorkers(queue, graph, agents);
await fastify.listen({ port: env.PORT });
```

(Note the self-reference `agents.search.refresh` — fix via two-pass construction or by passing a thunk.)

**Smoke test**: boot the wiring with all clients faked (`createPortsFake()`); inject a `Pending` booking; assert orchestrator → confirmation flow runs through the LangGraph.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Audit-event taxonomy churns | Land taxonomy first (PR 1); subsequent PRs only add helpers per new event class. Type system catches missed call sites. |
| Resolver async migration breaks Search | Resolver shifts from sync `resolve(input)` to async `resolve(deps, input)`. Search's call site is one line; update in PR 2 in lockstep. Cover with the existing 23 resolver tests + new LLM cases. |
| LLM resolver cost spike | Cache table dedupes repeats; static catalogue covers ~95% of common inputs. Worst case: one Anthropic call per unique city per offsite (~30 calls). |
| Sherpa real-API rate limits | Existing fallback already covers — Track 4 just adds audit attribution. |
| Manual-trigger reactivation loop | Dedupe key in Redis (60s TTL) prevents the worker from re-enqueueing the orchestrator on consecutive sheet polls. |
| Coordinator escalation parse hallucinates `updateParameters` fields | Zod schema constrains `BookingPatch` field names; passport-country writes explicitly rejected. |
| Budget agent times out on large fleets | Concurrency cap 5; if `(departureCities × candidateDestinations) > 50`, sequence by city instead of cross-product. |
| Decline-guard false positives | Two-layer detection (button + LLM); LLM prompt is conservative ("treat as decline ONLY if employee clearly says no, not when they're discussing other options"). |
| Per-leg baggage filter rejects too many flights | Add a `relaxedFiltering: boolean` config flag for the cohort where carry-on-only is acceptable. Defaults to strict. |
| Runtime wiring exposes hidden coupling | Smoke test in PR 8 catches the obvious wiring bugs. Manual `pnpm dev` against dev sandboxes catches the rest. |

## Sequencing & PR plan

Nine PRs total (PR 0 is the carry-over groundwork; PR 8 is the runtime wiring smoke):

| # | Branch | Ticket(s) | Depends on | Notes |
|---|---|---|---|---|
| 0 | `track4-carryover` | (none — Track 3 deferrals) | Track 3 merged | Per-leg baggage + airport-change filter. Smallest PR. |
| 1 | `tba-14-audit` | TBA-14 | 0 | Audit taxonomy + per-agent call-site edits. Foundation for PR 4–7. |
| 2 | `tba-21-resolver-llm` | TBA-21 | 1 | LLM fallback + cache table. Resolver becomes async. |
| 3 | `tba-22-decline-guard` | TBA-22 | 1 | Global decline detection + new state-machine edges. |
| 4 | `tba-2-sherpa-audit` | TBA-2 | 1 | Compliance audit hook + sandbox test. Smallest PR after 0. |
| 5 | `tba-13-manual-trigger` | TBA-13 | 1, 4 | Sheet-sync enhancement + reactivation edge. |
| 6 | `tba-8-coordinator-handler` | TBA-8 | 1, 5 | Escalation agent + LLM helper + booking-patch path. |
| 7 | `tba-23-budget` | TBA-23 | 2 (resolver), 6 (escalation pattern reuse) | Largest PR — budget agent + migration + LLM narrative. |
| 8 | `track4-runtime-wiring` | (none — Track 3+4 deferral) | All Track 4 PRs | `src/index.ts` end-to-end + smoke test. |

Parallelism: PRs 2, 3, 4 can run concurrently after PR 1 lands (they touch disjoint surface). PR 6 can run in parallel with PR 5 if the coordinator-handler doesn't depend on the manual-trigger reactivation edge.

**Week-scale estimate**: ~3 weeks at the current cadence (one PR per 1–2 days for the small ones, 3–4 days for PR 7).

## Decisions taken 2026-05-14

1. **Track 3 deferrals (per-leg baggage, runtime wiring) land in Track 4** rather than Track 5 — keeps Track 5 focused on hardening (TBA-15/16/17/28).
2. **Resolver signature shifts from sync to async** in PR 2 — accept the migration cost rather than carry a second sync-only path.
3. **`confidence: 'unresolved'`** remains in the resolver type as the final sentinel (deviation from PRD's `'exact' | 'fuzzy' | 'llm'` triple). PRD assumes LLM always succeeds; in practice we keep the sentinel for the model-says-unknown case.
4. **Budget agent is single-coordinator-pick for v1** — no multi-coordinator approval, no automatic re-budgeting.
5. **Audit-log Sheets-side append is best-effort** — Sheets failure logs but does not throw. Audit is for visibility, not state correctness.

## Open questions

1. **Audit-event partitioning**: should we emit one event per agent step, or batch (e.g. one `searchExecuted` per refresh + per initial)? Recommend: one per step; the audit table is append-only and growth isn't a concern at the fleet size.
2. **Budget agent re-run policy**: when bookings change mid-budget-run, do we re-aggregate? Recommend: no; current run is a snapshot. Coordinator re-triggers if needed.
3. **Coordinator updateParameters write to Sheets**: should the patch propagate to the Sheets row (so the coordinator sees their edit reflected)? Recommend: yes for the writable columns; flag if not writable (per `AGENT_WRITABLE_COLUMNS`).
4. **Decline-guard LLM cost**: every employee DM triggers an LLM call to check for decline language. At fleet scale, this could be expensive. Recommend: pre-filter with a regex check for decline keywords (`не поеду|cancel|decline|not attending|i'm out`) and only invoke LLM if the regex hits or the agent-specific handler returns `kind: 'modify'` (which is the ambiguity case). Document the trade-off.
