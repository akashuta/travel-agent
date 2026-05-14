# Track 3 — Core Agents (TBA-6, 7, 9, 10, 11, 12)

**Date:** 2026-05-14 (revised after review against merged Track 1 + Track 2)
**Epic:** `Travel_Booking_Agent_Epic_v3.md`
**Scope:** Orchestrator, Confirmation, Search, Compliance, Presentation, Purchase agents.
**Out of scope:** TBA-8 escalation handler, TBA-13 manual trigger end-to-end, TBA-14 audit expansion, TBA-15 sanitiser hardening, TBA-21 resolver LLM fallback, TBA-22 unprompted decline (full), TBA-23 budget, TBA-16/17 edge-case + E2E tests.

## Context

Track 1 (TBA-25..31) and Track 2 (TBA-1, 2, 3, 4, 5, 29) are **both merged on `main`** as of 2026-05-14. The existing agent files (`employee-outreach.ts`, `escalation.ts`, `plus1-handler.ts`, `receipt.ts`, `visa.ts`, plus `search.ts` and `purchase.ts`) are scaffolding stubs. Track 3 rewrites them into the six v3 agents.

Track 3 ports are **extracted from the merged Track 2 exports**, not designed speculatively. `wire.ts` wires the real clients on day 1; tests pass `vi.fn()`-backed fakes.

## Architecture overview

### Agent shape

Every Track 3 agent is a pure factory:

```
(deps: Deps) => (state: BookingState) => Promise<Partial<BookingState>>
```

`deps` is a small readonly record carrying integration ports, the logger, the state-machine `transition()`, audit-log writer, and clocks/IDs needed for determinism. No `class`, no `this`, no mutation, no inline comments, ≤200 LOC per file (per `CLAUDE.md`). Each step returns a state delta; `state-machine.transition()` is what writes `bookings.status`, audit, and Sheets sync.

**Delta-on-reject contract:** if an agent's `transition()` call throws, the agent re-throws and emits **no** partial state delta. Half-completed deltas (e.g. `recommendation` written before a rejected transition) are not checkpointed. Tests assert this.

### Port interfaces — derived from merged Track 2

New file `src/integrations/ports.ts` defines the minimum surface each agent needs. Method names and shapes match the real Track 2 exports referenced below.

```ts
export type SlackPort = Readonly<{
  sendEmployeeDm(employeeSlackId: string, blocks: KnownBlock[], fallbackText: string): Promise<SlackMessageRef>;
  sendCoordinatorDm(blocks: KnownBlock[], fallbackText: string): Promise<SlackMessageRef>;
  sendEscalation(target: string, bookingId: string, reason: string, context: string): Promise<SlackMessageRef>;
}>;

export type DuffelPort = Readonly<{
  searchFlights(params: DuffelSearchParams): Promise<DuffelSearchResult>;
}>;

export type SheetsPort = Readonly<{
  updateRow(rowNumber: number, fields: AgentWritableFields): Promise<void>;
  clearTrigger(rowNumber: number): Promise<void>;
  appendAuditLog(entry: AuditSheetEntry): Promise<void>;
}>;

export type GmailPort = Readonly<{
  sendConfirmation(to: string, details: BookingEmailDetails): Promise<{ messageId: string }>;
}>;

export type SherpaPort = Readonly<{
  checkVisa(
    passportCountry: string,
    destinationCountry: string,
    transitCountries?: readonly string[],
  ): Promise<VisaCheckOutcome>;
}>;

export type JobsPort = Readonly<{
  schedule(queue: MainQueueName, jobId: string, delayMs: number, data: JobData): Promise<void>;
  cancelByPrefix(prefix: string): Promise<void>;
}>;

export type LlmPort = Readonly<{
  parseConfirmationIntent(replyText: string): Promise<ConfirmationIntent>;
  parseOptionChoice(replyText: string, options: readonly FlightOption[]): Promise<OptionChoiceIntent>;
  extractReceipt(input: ReceiptInput): Promise<ReceiptData>;
  generateRecommendation(summaries: readonly DuffelOptionSummary[]): Promise<string>;
}>;
```

Imports: `KnownBlock` from `@slack/types`, `SlackMessageRef` from `src/integrations/slack.ts`, `DuffelSearchParams`/`DuffelSearchResult`/`DuffelOptionSummary` from `src/integrations/duffel.ts`, `BookingEmailDetails` from `src/integrations/gmail.ts`, `VisaCheckOutcome` from `src/integrations/sherpa.ts`, `AgentWritableFields`/`AuditSheetEntry` from `src/integrations/sheets-schema.ts`, `MainQueueName`/`JobData` from `src/jobs/queue-names.ts` + `src/jobs/types.ts`, `FlightOption`/`ReceiptData` from `src/graph/state.ts`.

**ReceiptInput** is a new type carrying either `{ kind: 'text'; text: string }` or `{ kind: 'image'; url: string; mimeType: string; bytes: number }`. Slack image attachments arrive by URL; the LLM helper fetches and inlines them with a 5 MB size cap.

Each port has a `vi.fn()`-backed test fake in `tests/_fakes/`. Tests use `onTestFinished` for cleanup — never push-array patterns.

### Status changes

Every booking-status write goes through `src/services/state-machine.ts` `transition()`. Signature (from current code) is:

```ts
transition(bookingId: string, from: BookingStatus, to: BookingStatus, reason?: string): Promise<void>
```

Throughout this spec, `transition('To', 'reason')` is shorthand for `stateMachine.transition(state.booking.bookingId, state.booking.status, 'To', 'reason')`. The state machine validates the edge, updates SQLite, writes the audit-log entry, and triggers the Sheets sync. Agents never `UPDATE bookings SET status = ...` directly.

**One state-machine change:** add edge `['Visa escalation', 'Escalated']` to `EDGES` in `src/services/state-machine.transitions.ts`. Required by TBA-10 visa-timeout. Alternative considered (route timeout to `Cancelled`) — rejected because the timeout is an absence of coordinator action, not a deliberate cancellation.

### LLM surface

New module `src/integrations/llm/intents.ts` exports per-intent helpers built on Anthropic tool use + Zod. No new dependencies — Anthropic SDK, `@langchain/anthropic`, and Zod are already pinned exact-version in `package.json`. The retired `claude-opus-4-5` literal at `src/integrations/llm.ts:13` is replaced with `claude-sonnet-4-6` (intent parsing) and `claude-opus-4-7` (receipt extraction) as part of PR 1a.

**Sanitisation (per call):**

| Helper | External input | Sanitisation step |
|---|---|---|
| `parseConfirmationIntent` | Slack reply text | `sanitizeText(reply, { maxLen: 4096 })` + `wrapForLlm('employee_reply', sanitised)` |
| `parseOptionChoice` | Slack reply text | Same as above, wrapped in `wrapForLlm('employee_reply', ...)` |
| `extractReceipt` | text or image URL | Text → `sanitizeText`; image bytes pass through; both wrapped in `wrapForLlm('receipt', ...)` |
| `generateRecommendation` | Duffel summary JSON | `sanitizeJson(summaries)` + `wrapForLlm('duffel_results', ...)` |

`sanitizeText`, `sanitizeJson`, and `wrapForLlm` already exist in `src/utils/sanitize.ts`. Full hardening is TBA-15.

**ReceiptData Zod schema** mirrors the existing `state.ts:26` shape (`amountUsd`, `currency`, `vendor`, `capturedAt`) and **explicitly excludes** any field that could carry passport number, full name, or card data. The prompt instructs the model to refuse extraction of those fields. PR 6 includes a sanitiser test that injects a passport block into a receipt fixture and asserts the schema/Zod parse rejects it.

### Agent file layout

Track 3 reshapes the scaffolding stubs:

| Track 1 stub | Track 3 disposition | `src/graph/builder.ts` follow-up |
|---|---|---|
| `employee-outreach.ts` | Fold into `confirmation.ts` + `presentation.ts` | Remove `employeeOutreach.*` node names |
| `escalation.ts` | Fold helper into `src/agents/_escalation.ts` (small shared module) | Update `escalation.toCoordinator` node ref |
| `plus1-handler.ts` | Fold into `orchestrator.ts` +1 branch | Remove `plus1Handler.handle` node ref |
| `receipt.ts` | Fold into `purchase.ts` | Remove `receipt.*` node refs |
| `visa.ts` | Fold into `compliance.ts` | Remove `visa.*` node ref |
| `search.ts` (stub) | Rewrite as real `search.ts` (split, see below) | Rename `search.searchFlights` → `search.search` |
| `purchase.ts` (stub) | Rewrite (split, see below) | Rename `purchase.confirm` → `purchase.notifyCoordinator`; `purchase.markPurchased` → `purchase.detectPurchased` |

New files: `src/agents/orchestrator.ts`, `confirmation.ts`, `compliance.ts`, `presentation.ts`. To stay under the 200-LOC ceiling, `search.ts` and `purchase.ts` are split:

```
src/agents/search/index.ts        # re-exports + step factories
src/agents/search/build-params.ts # airport + date expansion
src/agents/search/filter-sort.ts  # 1-stop filter, non-stop preference, price/duration sort
src/agents/search/refresh.ts      # refresh() variant

src/agents/purchase/index.ts      # re-exports
src/agents/purchase/standard.ts   # notifyCoordinator, detectPurchased
src/agents/purchase/self.ts       # requestReceipt, parseReceipt, markReimbursed, timeout ticks
```

`src/graph/orchestrator.ts` is renamed to `src/graph/routing.ts` (just the status → node table). Same PR updates `src/graph/builder.ts` to use the new node names; `src/agents/index.ts` is rewritten to expose `orchestrator`, `confirmation`, `search`, `compliance`, `presentation`, `purchase`.

### State annotation extension

`BookingStateAnnotation` (in `src/graph/state.ts`) gains three fields in the TBA-9 PR:

```ts
recommendation: Annotation<string | null>({ reducer: replaceScalar, default: () => null }),
presentationSentAt: Annotation<string | null>({ reducer: replaceScalar, default: () => null }),
reConfirmCycleCount: Annotation<number>({ reducer: (_c, n) => n, default: () => 0 }),
```

`replaceScalar` is promoted from module-local (`state.ts:51`) to an exported helper so the new fields can share it.

`VisaCheckResult` (already in `state.ts:20`) is widened with `status?: VisaStatus` (from `sherpa.ts:5`). Compliance writes `{ required, source, notes, status }`; Presentation reads `status` to choose between "no visa", "e-visa info", "visa-on-arrival" copy.

## Per-ticket designs

### TBA-6 — Orchestrator Agent

**File:** `src/agents/orchestrator.ts`.

**Deps:** `{ db: BookingQueries, sheets: SheetsPort, stateMachine, audit, logger }`.

**Behaviour (in order):**

1. **Load booking** from SQLite by `bookingId`. Missing → throw `BookingMissingError` (already exported from `src/services/state-machine.ts:58`).
2. **Trigger check** (forward-compat for TBA-13 + fulfils PRD TBA-6 trigger AC): if Sheets row `trigger === 'start'` → `transition('Searching', 'manual trigger')`, call `sheets.clearTrigger(rowNumber)`, route to `search.search`. `clearTrigger` is a new method on `SheetsPort` that writes only the `trigger` column without going through `AGENT_WRITABLE_COLUMNS` (it's coordinator-controlled, not status-related). Track 3 PR 1a adds it as a sibling of `updateRow`.
3. **+1 check** (unconditional, per PRD L688): `travelingWithPlus1 === true` and current status is **not** terminal → `transition('+1 — manual handling', 'plus1 flag set')`, Slack-notify coordinator. Stop.
4. **Required-field validation**: missing `departureCity | destination | dates.from | passportCountry | baggageOutbound` → `transition('Escalated', 'missing required field: <name>')`. Stop.
5. **PP check** (unconditional, per PRD L686): `ppApproved !== 'yes'` and current status is not already `PP approval pending` and not terminal → `transition('PP approval pending', 'awaiting PP approval')`. Stop.
6. **Normal `Pending` → confirmation**: `transition('Awaiting confirmation', 'auto-route from Pending')`, route to `confirmation.sendInitialDM`.
7. **All other statuses**: deterministic table lookup in `src/graph/routing.ts` → route to the matching agent step. Unknown status → `OrchestratorError`.

**Outputs:** delta with `currentAgent`, `booking` reloaded post-transition. No LLM calls.

**Tests** (`tests/agents/orchestrator.test.ts`):
- One case per branch (1–7): 7+ cases.
- +1 fires from `Awaiting confirmation` (not only `Pending`) — verifies unconditional check.
- PP regression fires from `Awaiting employee` — verifies unconditional check.
- One case per non-`Pending` status routing correctly (covers the table).
- Unknown status → `OrchestratorError`.
- Missing booking → `BookingMissingError`.
- `clearTrigger` called before routing to search.

### TBA-7 — Confirmation Agent

**File:** `src/agents/confirmation.ts`.

**Deps:** `{ slack: SlackPort, jobs: JobsPort, llm: LlmPort, db, stateMachine, audit, logger }`.

**Steps:**

- `sendInitialDM(deps)(state)` — builds pre-search Slack DM (block kit: Confirm / Change details / Not attending). DM copy explicitly includes "If your preferred airport differs from default, let us know" (PRD L716). Schedules:
  - `jobs.schedule('employee-reminder', 'confirm:<bookingId>', 24h, { bookingId, cause: 'confirmation-reminder' })`
  - `jobs.schedule('employee-escalation', 'confirm:<bookingId>', 48h, { bookingId, cause: 'confirmation-escalation' })`
- `handleReply(deps)(state, reply)` — invoked by the Slack-reply worker. Sanitises reply, calls `llm.parseConfirmationIntent`. Multi-language NLU is enforced in the system prompt (RU/EN minimum, per PRD L724). Intent branches:
  - `confirm` → `transition('Searching', 'employee confirmed')`, `jobs.cancelByPrefix('confirm:<bookingId>')`.
  - `decline` → `transition('Declined by employee', quotedReply)`, cancel all jobs by prefix `<bookingId>`, coordinator DM.
  - `modify` (incl. `+1 discovered`) → `transition('Escalated', 'employee requested change: <fields>')`, coordinator DM with old + new params.
  - LLM parse fails twice → `transition('Escalated', 'reply could not be parsed')`. Retry attempts are recorded in a new `llm_parse_attempts` table (schema in TBA-9 migration block below — promoted from TBA-7 to TBA-9 because both Confirmation and Presentation use it). Logic: before each parse, query `COUNT(*) WHERE booking_id = ? AND agent = 'confirmation'` — if ≥ 1 already, this is the second attempt; on failure → escalate.
- `reminderTick(deps)(state)` — no-op if status drifted; otherwise sends reminder DM.
- `escalateOnTimeout(deps)(state)` — `transition('Escalated', '48h timeout — no employee reply')`, coordinator DM.

**Edge cases:**

- **Late reply** (after escalation, before coordinator acts): warn coordinator that the reply arrived post-escalation; do not auto-resume.
- **Idempotent reply processing**: keyed on `(bookingId, slackMessageTs)`; skip if already processed.
- **No `flightOptions` yet**: `handleReply` is only registered for `Awaiting confirmation`; never reached pre-search.
- **Slack send failure**: BullMQ worker handles retry; on final fail → `transition('Escalated', 'slack send failed')`.

**Tests** (`tests/agents/confirmation.test.ts`): one per branch (~10); LLM parse-failure (2× → escalate); late-reply path; idempotent retry; multi-language fixture (RU + EN).

### TBA-9 — Search Agent (+ resolver + schema migration)

**Schema migration** (`src/db/migrations/0002_flight_search.sql`):

```sql
CREATE TABLE flight_searches (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  params_json TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('initial','refresh')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_flight_searches_booking ON flight_searches(booking_id);

CREATE TABLE flight_search_summaries (
  id TEXT PRIMARY KEY,
  search_id TEXT NOT NULL REFERENCES flight_searches(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL,
  airline TEXT NOT NULL,
  flight_number TEXT NOT NULL,
  depart_iata TEXT NOT NULL,
  arrive_iata TEXT NOT NULL,
  depart_at TEXT NOT NULL,
  arrive_at TEXT NOT NULL,
  segments INTEGER NOT NULL,
  baggage_outbound TEXT NOT NULL,
  baggage_return TEXT NOT NULL,
  price_usd REAL NOT NULL,
  route_json TEXT NOT NULL,
  raw_summary_json TEXT NOT NULL
);
CREATE INDEX idx_flight_summaries_search ON flight_search_summaries(search_id);

CREATE TABLE llm_parse_attempts (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  agent TEXT NOT NULL CHECK (agent IN ('confirmation','presentation','purchase')),
  attempt INTEGER NOT NULL,
  raw_input_hash TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_llm_parse_attempts_booking ON llm_parse_attempts(booking_id, agent);
```

`llm_parse_attempts` records every LLM parse call across Confirmation (`parseConfirmationIntent`), Presentation (`parseOptionChoice`), and Purchase (`extractReceipt`). One row per attempt; `attempt` is 1-indexed per `(booking_id, agent)`. `raw_input_hash` is SHA-256 of the sanitised input (not the input itself — keeps PII out of the table). `error` is the Zod/parse error message on failure, NULL on success. Query helper `countParseAttempts(bookingId, agent)` in `src/db/queries.ts`. Two failures → escalate.

FK target is `bookings(id)` (matches `0001_init.sql` and `db/schema.ts`). `ON DELETE CASCADE` matches the audit-log convention. **No offer IDs stored** — Duffel offers expire in 15–30 min; only summaries persist.

**Retention:** a follow-up task (deferred — note in `tba-23` budget work, not Track 3) will TTL-prune `flight_searches` older than the booking's terminal-status date. Not implemented here, but called out so the table doesn't grow unbounded.

**Query helpers** (`src/db/queries.ts` additions): `insertSearch`, `insertSummaries`, `getLatestSearch`, `getSummariesForSearch`.

**Airport resolver** (extended static, ships here):

- `src/services/airport-resolver.ts`: `resolve(input: string): AirportResult`.
- `AirportResult = { iata: string[]; default: string | null; isMultiAirport: boolean; confidence: 'exact' | 'fuzzy' | 'unresolved'; needsCity?: boolean }`.
- Static mapping in `src/config/airports.ts`: **extended catalogue of 200+ cities** — every IATA hub > 1 M annual pax, all 27 employee-country capitals, common offsite destinations (Moscow → SVO/DME/VKO; Istanbul → IST/SAW; Bangkok → BKK/DMK; London → LHR/LGW/STN/LTN; etc.). Each entry carries: `{ canonicalName: string, aliases: readonly string[], iata: readonly string[], default: string, country: string }`. Aliases include common English + Russian spellings ("Moscow"/"Москва"/"Moskva", "Istanbul"/"Стамбул"/"İstanbul") for RU↔EN transliteration coverage.
- Resolution order: (1) exact match on `canonicalName` or any `alias` (case-insensitive, accent-folded); (2) fuzzy match — Levenshtein ≤ 2 for inputs ≥ 5 chars against all canonical names + aliases; (3) ASCII transliteration of Cyrillic input then re-match. Country-only inputs → `{ iata: [], confidence: 'unresolved', needsCity: true }`.
- **LLM fallback is TBA-21 and remains out of scope for Track 3.** Decision recorded 2026-05-14: the extended static catalogue + RU↔EN aliases + fuzzy matching is the v1 mitigation. PRD TBA-21 (L1035) `'llm'` confidence variant ships with TBA-21 itself. Track 3 returns `confidence: 'unresolved'` for the residual unrecognised cases, agent escalates with the raw input for coordinator review.
- Catalogue lives in `src/config/airports.ts` as a `const` array; size is ~5–8 KB compiled. A test fixture (`tests/services/airport-resolver.fixtures.json`) covers every employee country + offsite destination at minimum.

**Files:** `src/agents/search/index.ts` re-exports `search` and `refresh`.

**Deps:** `{ duffel: DuffelPort, db, resolver: AirportResolver, llm: LlmPort, stateMachine, audit, logger }`.

**`search(deps)(state)`:**

1. Resolve departure + return airports. Unresolved → `transition('Escalated', 'airport resolution failed: <city>')`. Stop.
2. Build Duffel search params (resolved airports × dates × 1 passenger × baggage). Date ranges → multi-day with concurrency cap 3.
3. `duffel.searchFlights(params)`. Retry 3× exponential backoff; final failure → `transition('Escalated', 'duffel error: <code>')`.
4. Filter: max 1 stopover, no airport change on stopover, baggage matches outbound + return separately, time constraints from booking row + trip config.
5. Sort: **non-stop first** (segments === 1), then price asc, then duration asc. Take top 3.
6. Persist `flight_searches` + `flight_search_summaries` with `source = 'initial'`.
7. `llm.generateRecommendation(summaries)` → short rationale. Duffel payload sanitised via `sanitizeJson` + wrapped in `wrapForLlm('duffel_results', ...)`.
8. Return `{ flightOptions, recommendation }`. **No status transition** — Compliance owns the next move.
9. No flights → `transition('Escalated', 'no flights')` with search params in reason.

Minimum audit-log fields per PRD L780: `searchParams`, `resultCount`, `priceRangeUsd: [min, max]`. Full taxonomy is TBA-14.

**`refresh(deps)(state, selected)`:**

- Same flow but called from Presentation/Purchase with a selected option signature `(carrier, departAt, route)`. Returns the closest fresh match. If price delta > 10% returns `{ priceChanged: true, oldPriceUsd, newPriceUsd, freshOption }`. If no match → `{ priceChanged: true, freshOption: null }` ("option no longer available"). Persists with `source = 'refresh'`.

**Tests** (`tests/agents/search/*.test.ts`):
- Happy path (resolves, searches, persists, recommends; no offer IDs leaked).
- Multi-airport departure city (Moscow → all three searched).
- Different return city (separate resolution).
- Country-only (`"Russia"`) → escalate with "ask employee" reason.
- No flights → escalate.
- Duffel 500 → retry 3× then escalate.
- Non-stop preference: non-stop $600 sorts above 1-stop $500.
- Refresh > 10% delta → `priceChanged: true`.
- Refresh no match → `freshOption: null`.
- Sanitiser test: Duffel payload with `<script>` → stripped before LLM call.
- Delta-on-reject: `transition` mock throws → no state delta returned.

### TBA-10 — Compliance Agent

**File:** `src/agents/compliance.ts` (new; absorbs `visa.ts` stub).

**No LLM** — pure rules.

**Deps:** `{ sherpa: SherpaPort, slack: SlackPort, jobs: JobsPort, db, stateMachine, audit, logger }`.

**Steps:**

- `check(deps)(state)`:
  1. **PP re-check**: `ppApproved !== 'yes'` → `transition('PP approval pending', 're-check failed')`. Stop. (Orchestrator step 5 is the unconditional gate; this is the in-flow re-check at Searching step boundary.)
  2. **Price check** (USD): cheapest summary `> 1500` → `transition('Price flag — awaiting coordinator', 'price $<n>')`, coordinator DM with employee name / route / dates / price / Sheets link, schedule `jobs.schedule('coordinator-timeout', 'price:<bookingId>', 48h, { bookingId, cause: 'price-timeout' })`. Stop.
  3. **Visa check**: `sherpa.checkVisa(passportCountry, destinationCountry, transitCountries)` → `VisaCheckOutcome`:
     - `status: 'no_visa'` → write `visaStatus` delta, continue.
     - `status: 'e_visa' | 'visa_on_arrival'` → write `visaStatus` (incl. apply link in `notes`, per PRD L830), continue.
     - `status: 'full_visa'` → `transition('Visa escalation', 'full visa required')`, coordinator DM, schedule `jobs.schedule('coordinator-timeout', 'visa:<bookingId>', 48h, { bookingId, cause: 'visa-timeout' })`. Stop.
     - `status: 'unknown'` (source `static-mapping` fallback miss) → `transition('Escalated', 'visa requirement could not be verified — verify manually')`.
  4. All gates pass → `transition('Awaiting employee', 'compliance ok')`, route to Presentation.

- `handleCoordinatorPriceResponse(deps)(state)`: approve → re-run visa step. Decline → `transition('Cancelled', 'coordinator declined price')`. Cancel `price:<bookingId>` job.
- `handleCoordinatorVisaResponse(deps)(state)`: approve → `transition('Awaiting employee', 'coordinator overrode visa')`. Decline → `transition('Cancelled', 'coordinator declined visa')`. Cancel `visa:<bookingId>` job.
- `priceTimeoutTick / visaTimeoutTick`: 48h → `transition('Escalated', '48h coordinator timeout')`. Requires the new `Visa escalation → Escalated` edge.

**Currency:** USD-only for v1 (PRD L809 decision documented). Non-USD destinations are out of scope.

**Constants:** `PRICE_THRESHOLD_USD = 1500` in `src/config/constants.ts`.

**Tests** (`tests/agents/compliance.test.ts`): one per branch (~10); Sherpa fallback (`source: 'static-mapping'`); coordinator-timeout escalation for both price and visa; the `Visa escalation → Escalated` edge is asserted as valid in `state-machine.transitions.test.ts`.

### TBA-11 — Presentation Agent

**File:** `src/agents/presentation.ts`.

**Deps:** `{ slack: SlackPort, search: { refresh }, jobs: JobsPort, llm: LlmPort, db, stateMachine, audit, logger }`.

**Steps:**

- `send(deps)(state)`:
  1. Block-kit Slack DM to employee via `sendOptionsDm`: recommended option + LLM rationale, then up to 3 options with airline / flight / times / airports / stopovers / baggage / price. Visa note inline (with apply link for e-visa/VoA, per PRD L830). Different return city flagged with a `:warning:` block.
  2. Interactive buttons: `Option 1 / 2 / 3 / I'll book myself / None of these`.
  3. Schedule reminder + escalation jobs:
     - `jobs.schedule('employee-reminder', 'present:<bookingId>', 24h, ...)`
     - `jobs.schedule('employee-escalation', 'present:<bookingId>', 48h, ...)`
  4. Return `{ presentationSentAt: nowIso() }`. Status is already `Awaiting employee` (Compliance owns the transition).

- `handleReply(deps)(state, reply)`:
  - **Guard:** if `state.flightOptions` is empty (race vs Compliance), log + ignore the reply (do not transition).
  - `llm.parseOptionChoice(sanitisedReply, options)`:
    - **Pick option (1/2/3)**: call `search.refresh(option)`.
      - If `freshOption === null` → re-DM employee "option no longer available" and re-send fresh top 3 (does not increment `reConfirmCycleCount`).
      - If `priceChanged: true` and `reConfirmCycleCount < 2` → increment counter, re-DM employee with delta, reset 24h/48h jobs.
      - If `priceChanged: true` and `reConfirmCycleCount >= 2` → `transition('Escalated', 'price unstable')`. (Scope-addition vs PRD; documented mitigation in Risks.)
      - If confirmed or price unchanged → `transition('Awaiting purchase', 'employee picked option <id>')`, store `selectedOption` = fresh option.
    - **Self-book**: `transition('Self-purchase — awaiting receipt', 'employee opted self-purchase')`, Slack-confirm to employee. **Does not schedule receipt jobs** — that is owned by `purchase.requestReceipt` (called from the graph node for `Self-purchase — awaiting receipt`).
    - **None of these**: `transition('Escalated', 'employee rejected all options: <free text>')`, coordinator DM.
    - **Decline**: `transition('Declined by employee', quotedReply)`, cancel jobs by prefix `<bookingId>`, coordinator DM.
    - **Ambiguous free text** (2× parse failure): `transition('Escalated', 'option choice could not be parsed')`.

- `reminderTick / escalateOnTimeout`: same shape as Confirmation.

**Tests** (`tests/agents/presentation.test.ts`): one per branch (~10); price-jump re-confirm loop with cycle-counter assertions; freshOption-null path; decline path; flightOptions-empty guard.

### TBA-12 — Purchase Agent

**Files:** `src/agents/purchase/index.ts`, `purchase/standard.ts`, `purchase/self.ts`.

**Deps:** `{ slack: SlackPort, gmail: GmailPort, search: { refresh }, llm: LlmPort, jobs: JobsPort, db, stateMachine, audit, logger }`.

**Standard purchase path:**

- `notifyCoordinator(deps)(state)`:
  1. `search.refresh(state.selectedOption)` (belt + suspenders against expiry between Presentation and coordinator action). If `priceChanged: true` → bounce to Presentation (state revert via Compliance is not needed; Presentation's `handleReply` re-DM path is reused). If `freshOption === null` → `transition('Escalated', 'option no longer available')`.
  2. Slack DM to coordinator: employee name, fresh flight details, Sheets link, baggage. Copy says **"Please enter card + passport off-system to complete."** No card/passport fields are added to our schema (CLAUDE.md rule).
  3. Status is already `Awaiting purchase`. No transition here.

- `detectPurchased(deps)(state)` — called from `sheet-sync` worker when coordinator marks the row `Purchased`:
  - Idempotency: skip if `state.booking.status === 'Purchased'` already.
  - `transition('Purchased', 'coordinator marked purchased')`.
  - `gmail.sendConfirmation(employee, flightDetails)` (returns `{ messageId }`; persist to `confirmedFlightDetails` via `sheets.updateRow`).
  - Slack confirmation DM to employee.
  - Gmail failure → log + coordinator Slack-notify; **do not undo** `Purchased` (terminal).

**Self-purchase path:**

- `requestReceipt(deps)(state)` — graph entry point for `Self-purchase — awaiting receipt`:
  - Slack DM: "Please purchase and send the receipt when done."
  - Schedule `jobs.schedule('receipt-reminder', 'receipt:<bookingId>', 48h, ...)` + `jobs.schedule('receipt-escalation', 'receipt:<bookingId>', 96h, ...)`.
- `parseReceipt(deps)(state, input)` — invoked from Slack-reply worker on image URL or text:
  - `llm.extractReceipt(sanitisedInput)` (Anthropic tool use, Zod-validated `ReceiptData`).
  - Success → persist `receiptData`, `transition('Self-purchased — awaiting reimbursement', 'receipt parsed')`, coordinator DM with parsed details + amount. Self-purchase amount logged to a new `bookings_amount_usd` audit field (lightweight stub for TBA-23 budget — minimal write only, no full budget integration).
  - Parse failure 2× → `transition('Escalated', 'receipt could not be parsed')`.
- `markReimbursed(deps)(state)` — from sheet-sync:
  - `transition('Purchased', 'reimbursement processed')`, Gmail + Slack confirmation (same tail as standard path).
- `receiptReminderTick / escalateOnReceiptTimeout`: 48h reminder, 96h → `transition('Escalated', 'receipt timeout')`.

**Tests** (`tests/agents/purchase/*.test.ts`): standard happy + Gmail failure + idempotent `detectPurchased`; self-purchase happy + receipt-parse failure escalate; receipt-timeout escalation; `markReimbursed` from sheet-sync; passport-leak fixture (receipt with passport block) → Zod rejects.

## Testing strategy

- **Per-agent unit tests** as above; all ports are `vi.fn()` fakes with `onTestFinished` for cleanup (matches Track 1's refactored style — no push-array patterns).
- **Graph-level test** (`tests/graph/track3.test.ts`): builds the LangGraph with mocked agent nodes, drives a booking through Pending → Awaiting confirmation → Searching → Awaiting employee → Awaiting purchase → Purchased. Asserts the audit-log status sequence.
- **State-machine guard:** every agent test asserts `stateMachine.transition` was called with the expected `(bookingId, from, to, reason)`. The `state-machine-reviewer` subagent runs on every Track 3 PR.
- **Delta-on-reject:** every agent test for a transition step also asserts that when `stateMachine.transition` rejects, the agent re-throws and returns no partial delta.
- **PII/secrets:** the `secrets-and-pii-auditor` subagent runs on every PR touching `src/integrations/**`, `src/utils/sanitize.ts`, audit-log writers, or Slack/Sheets/Gmail send paths.
- **Verification gate:** `pnpm typecheck && pnpm test:run` must pass before claiming any PR ready.
- **Manual smoke** (PR 6): wire real ports in `src/index.ts`, run `pnpm dev` against Duffel sandbox + Slack dev workspace.

## Sequencing & PR plan

**Six PRs** (PR 1 combines foundations + orchestrator per 2026-05-14 decision):

| # | Branch | Ticket | Depends on | Notes |
|---|---|---|---|---|
| 1 | `tba-6-orchestrator` | TBA-6 | Track 1 + Track 2 (merged) | Foundations + orchestrator in one PR: `ports.ts` + `tests/_fakes/*` + `wire.ts` + state-machine edge (`Visa escalation → Escalated`) + `state.ts` annotation additions + `replaceScalar` export + `graph/orchestrator.ts` → `routing.ts` rename + LLM model literal update + `sheets.clearTrigger` + orchestrator agent + builder rewiring. Largest single PR; flag for careful review. |
| 2 | `tba-7-confirmation` | TBA-7 | 1 | Confirmation agent + `parseConfirmationIntent`. **Can run parallel with PR 3** once PR 1 lands. |
| 3 | `tba-9-search` | TBA-9 | 1 | Search split files + extended airport resolver + `0002_flight_search.sql` (includes `flight_searches`, `flight_search_summaries`, `llm_parse_attempts`) + `generateRecommendation`. **Can run parallel with PR 2.** Largest PR after PR 1. |
| 4 | `tba-10-compliance` | TBA-10 | 3 (for visa-status delta shape) | Compliance + price/visa coordinator handlers. |
| 5 | `tba-11-presentation` | TBA-11 | 3, 4 | Presentation + `parseOptionChoice` + cycle counter wiring. |
| 6 | `tba-12-purchase` | TBA-12 | 5 | Purchase split files + `extractReceipt` + receipt Zod schema + passport-rejection test. |

PR 1 unblocks PRs 2 and 3 to run in parallel. PRs 4–6 sequence per the dependency graph.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Port shapes don't match merged Track 2 | Ports are derived from real exports in this revised spec; PR 1a verifies via type-checked `wire.ts`. |
| LLM intent parser hallucinates an option ID | `parseOptionChoice` Zod schema constrains `optionId` to the presented set; mismatches → "ambiguous → escalate". |
| Duffel re-search returns no matching option | Handled explicitly: `freshOption: null` → "option no longer available" path in Presentation. |
| Re-search loop oscillation | `reConfirmCycleCount` annotation caps at 2; third change → `transition('Escalated', 'price unstable')`. |
| Migration on existing prod DB | Additive only (two new tables + one new column). No changes to existing tables. |
| `detectPurchased` double-fire from sheet-sync | Idempotency guard checks `state.booking.status === 'Purchased'` before transition. |
| **BullMQ job-id collision** | All jobs use composite `jobId`: `<purpose>:<bookingId>` (e.g. `confirm:b123`, `present:b123`, `price:b123`, `visa:b123`, `receipt:b123`). `cancelByPrefix(bookingId)` cancels every job for that booking; `cancelByPrefix('confirm:<bookingId>')` cancels only confirmation timers. |
| **Slack-reply race during `Awaiting employee` before Presentation has sent** | `presentation.handleReply` guards on `state.flightOptions.length > 0`; replies arriving before `send()` are logged + ignored. Confirmation's `handleReply` is only registered for `Awaiting confirmation`. |
| **Delta on rejected transition** | All agents re-throw on `transition()` rejection; no `Partial<BookingState>` delta is returned. Asserted in every transition test. |
| **LLM rate-limit / cost spike during high-volume search** | `generateRecommendation` fires once per search; `extractReceipt` once per reply. With ~30 employees × ≤2 refresh cycles, peak is ~120 calls per offsite — within Anthropic tier limits. Cost monitored via LangSmith dashboard. |
| **`flight_searches` unbounded growth** | TTL prune is a known follow-up (see Open questions). Track 3 ships with `ON DELETE CASCADE` so booking deletion cleans up. |
| **TBA-15 sanitiser is "minimum"** | Sanitisation is restated at every LLM call site; receipt OCR path uses image MIME + size cap. Full hardening (prompt-injection defence in depth) is TBA-15. |

## Decisions taken 2026-05-14

1. **TBA-21 deferral confirmed.** Track 3 ships with an extended static catalogue + RU↔EN aliases + fuzzy match. LLM fallback remains TBA-21 scope. Residual `'unresolved'` cases escalate with raw input.
2. **Retry-count persistence:** dedicated `llm_parse_attempts` table (in 0002 migration). Source of truth for retry logic across Confirmation, Presentation, and Purchase.
3. **PR plan:** six PRs; PR 1 combines foundations + orchestrator agent.

## Open questions

1. **`flight_searches` retention policy** — TTL pruning is not implemented in Track 3. Pick: cron pruner, ON DELETE CASCADE only (current), or accept unbounded growth for v1.
2. **Self-purchase amount budget hook** — PR 6 writes `amountUsd` to an audit field. Confirm this is enough for v1, or move the full budget hook (TBA-23) earlier.
3. **Coordinator escalation reply parser (TBA-8)** — partial Slack reply handling lives in Compliance for price/visa. Full free-text coordinator parser is TBA-8.
4. **TBA-22 unprompted decline** — handled inline by Confirmation/Presentation `handleReply`. Decline arriving in non-handler states (e.g. during Compliance) is TBA-22 scope.
