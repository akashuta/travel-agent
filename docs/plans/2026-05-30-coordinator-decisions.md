# Coordinator Decision Buttons — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax. End every commit message with the repo's `Co-Authored-By` trailer.

**Goal:** Add coordinator buttons (price/visa Approve+Decline, Mark purchased, Mark reimbursed) to the four Slack channel cards and route each click through the already-wired `app.action` to the matching agent method, then resume/send.

**Architecture:** Coordinator decisions are deterministic, so they reuse the employee-button machinery: new `action_id`s in `SLACK_ACTIONS`, buttons on the four card builders, six handlers in `buildActionHandlers`. Decline / mark-purchased / mark-reimbursed land on terminal states (the agent methods send their own side effects) → plain `resumeBooking`. A price/visa **approve** that clears compliance returns `currentAgent: 'presentation.send'` but the orchestrator parks `Awaiting employee` at `presentation.awaitReply`, so the approve handler sends the options DM itself via `presentation.send` with options reconstructed by `loadPersistedFlightOptions` (PR #24).

**Tech Stack:** TypeScript (NodeNext, strict), Slack Bolt socket mode, better-sqlite3, Vitest, pino.

Spec: `docs/specs/2026-05-30-coordinator-decisions.md`. Branch: `feat/coordinator-decisions`.

---

### Task 1: Coordinator `SLACK_ACTIONS` + `buildCoordinatorActions` helper

**Files:**
- Modify: `src/integrations/slack-blocks.ts`
- Create: `tests/integrations/slack-blocks-coordinator.test.ts`

- [ ] **Step 1: Write the failing test** (`tests/integrations/slack-blocks-coordinator.test.ts`):

```ts
import { describe, expect, it } from 'vitest';
import { SLACK_ACTIONS, buildCoordinatorActions } from '../../src/integrations/slack-blocks.js';

const actionIds = (block: Record<string, unknown>): string[] =>
  ((block.elements as { action_id: string }[]) ?? []).map((e) => e.action_id);

const values = (block: Record<string, unknown>): string[] =>
  ((block.elements as { value: string }[]) ?? []).map((e) => e.value);

describe('buildCoordinatorActions', () => {
  it('price → approve + decline buttons carrying the bookingId', () => {
    const block = buildCoordinatorActions('price', 'bk_1') as Record<string, unknown>;
    expect(block.type).toBe('actions');
    expect(actionIds(block)).toEqual([SLACK_ACTIONS.priceApprove, SLACK_ACTIONS.priceDecline]);
    expect(values(block)).toEqual(['bk_1', 'bk_1']);
  });

  it('visa → approve + decline', () => {
    const block = buildCoordinatorActions('visa', 'bk_2') as Record<string, unknown>;
    expect(actionIds(block)).toEqual([SLACK_ACTIONS.visaApprove, SLACK_ACTIONS.visaDecline]);
  });

  it('purchase → single mark-purchased button', () => {
    const block = buildCoordinatorActions('purchase', 'bk_3') as Record<string, unknown>;
    expect(actionIds(block)).toEqual([SLACK_ACTIONS.markPurchased]);
  });

  it('reimbursement → single mark-reimbursed button', () => {
    const block = buildCoordinatorActions('reimbursement', 'bk_4') as Record<string, unknown>;
    expect(actionIds(block)).toEqual([SLACK_ACTIONS.markReimbursed]);
  });
});
```

- [ ] **Step 2: Run to verify failure.** `pnpm vitest run tests/integrations/slack-blocks-coordinator.test.ts` — FAIL (no `buildCoordinatorActions` / `priceApprove` export).

- [ ] **Step 3: Extend `SLACK_ACTIONS`** in `src/integrations/slack-blocks.ts` (add the six keys to the frozen object):

```ts
export const SLACK_ACTIONS = Object.freeze({
  confirmBooking: 'booking:confirm',
  changeDetails: 'booking:change_details',
  notAttending: 'booking:not_attending',
  pickOption: (idx: number) => `flight:option_${idx + 1}`,
  selfPurchase: 'flight:self_purchase',
  noneOfThese: 'flight:none',
  priceApprove: 'coord:price_approve',
  priceDecline: 'coord:price_decline',
  visaApprove: 'coord:visa_approve',
  visaDecline: 'coord:visa_decline',
  markPurchased: 'coord:mark_purchased',
  markReimbursed: 'coord:mark_reimbursed',
});
```

- [ ] **Step 4: Add the exported helper** (after `buildEscalationBlocks`, before `export type { SlackBlock }`). It reuses the existing module-private `actionsRow`:

```ts
export type CoordinatorActionKind = 'price' | 'visa' | 'purchase' | 'reimbursement';

export const buildCoordinatorActions = (
  kind: CoordinatorActionKind,
  bookingId: string,
): SlackBlock => {
  if (kind === 'price') {
    return actionsRow([
      { text: '✅ Approve', actionId: SLACK_ACTIONS.priceApprove, value: bookingId, style: 'primary' },
      { text: '❌ Decline', actionId: SLACK_ACTIONS.priceDecline, value: bookingId, style: 'danger' },
    ]);
  }
  if (kind === 'visa') {
    return actionsRow([
      { text: '✅ Approve', actionId: SLACK_ACTIONS.visaApprove, value: bookingId, style: 'primary' },
      { text: '❌ Decline', actionId: SLACK_ACTIONS.visaDecline, value: bookingId, style: 'danger' },
    ]);
  }
  if (kind === 'purchase') {
    return actionsRow([
      { text: '🎫 Mark purchased', actionId: SLACK_ACTIONS.markPurchased, value: bookingId, style: 'primary' },
    ]);
  }
  return actionsRow([
    { text: '💸 Mark reimbursed', actionId: SLACK_ACTIONS.markReimbursed, value: bookingId, style: 'primary' },
  ]);
};
```

- [ ] **Step 5: Run tests.** `pnpm vitest run tests/integrations/slack-blocks-coordinator.test.ts` → PASS (4). `pnpm typecheck` → clean.

- [ ] **Step 6: Commit.** `git add -A && git commit -m "feat(slack): coordinator action ids + buildCoordinatorActions helper"`

---

### Task 2: Attach buttons to the four coordinator cards

**Files:**
- Modify: `src/agents/compliance/check.ts` (`coordinatorPriceBlocks`)
- Modify: `src/agents/compliance/coordinator-visa.ts` (`buildCoordinatorVisaBlocks`)
- Modify: `src/agents/purchase/blocks.ts` (`buildCoordinatorPurchaseBlocks`, `buildReceiptParsedBlocks`)
- Create: `tests/agents/coordinator-cards.test.ts`

- [ ] **Step 1: Write the failing test** (`tests/agents/coordinator-cards.test.ts`):

```ts
import { describe, expect, it } from 'vitest';
import { SLACK_ACTIONS } from '../../src/integrations/slack-blocks.js';
import { buildCoordinatorVisaBlocks } from '../../src/agents/compliance/coordinator-visa.js';
import { buildCoordinatorPurchaseBlocks, buildReceiptParsedBlocks } from '../../src/agents/purchase/blocks.js';
import type { Booking } from '../../src/graph/state.js';
import type { VisaCheckOutcome } from '../../src/integrations/sherpa.js';

const b = {
  bookingId: 'bk_1', employeeId: 'U1', destination: 'Lisbon', passportCountry: 'UA',
  baggageOutbound: 'carry-on', baggageReturn: 'none', dates: { from: '2026-07-01' },
} as unknown as Booking;

const actionIdsIn = (blocks: readonly Record<string, unknown>[]): string[] =>
  blocks
    .filter((bl) => bl.type === 'actions')
    .flatMap((bl) => ((bl.elements as { action_id: string }[]) ?? []).map((e) => e.action_id));

describe('coordinator cards carry decision buttons', () => {
  it('visa card has visa approve/decline', () => {
    const outcome = { requirement: 'visa_required', notes: null, source: 'sqlite', sourceUrl: null, confidence: 'high' } as unknown as VisaCheckOutcome;
    expect(actionIdsIn(buildCoordinatorVisaBlocks(b, outcome))).toEqual([
      SLACK_ACTIONS.visaApprove, SLACK_ACTIONS.visaDecline,
    ]);
  });

  it('purchase card has mark-purchased', () => {
    const fresh = { id: 'o1', carrier: 'LOT', priceUsd: 500, durationMinutes: 200, segments: 1, summary: 'KBP-LIS' };
    expect(actionIdsIn(buildCoordinatorPurchaseBlocks(b, fresh))).toEqual([SLACK_ACTIONS.markPurchased]);
  });

  it('receipt-parsed card has mark-reimbursed', () => {
    const data = { amountUsd: 480, currency: 'USD', vendor: 'Iberia', capturedAt: '2026-05-12' };
    expect(actionIdsIn(buildReceiptParsedBlocks(b, data))).toEqual([SLACK_ACTIONS.markReimbursed]);
  });
});
```

(The price card `coordinatorPriceBlocks` is module-private in `check.ts`; it is covered indirectly by the e2e in Task 5 and by the Task 1 helper test. Do not export it solely for testing.)

- [ ] **Step 2: Run to verify failure.** `pnpm vitest run tests/agents/coordinator-cards.test.ts` — FAIL (no actions blocks yet).

- [ ] **Step 3: Add buttons to the visa card** (`src/agents/compliance/coordinator-visa.ts`): import the helper and append the actions block:

```ts
import { buildCoordinatorActions } from '../../integrations/slack-blocks.js';
```
```ts
export const buildCoordinatorVisaBlocks = (
  b: StateBooking,
  outcome: VisaCheckOutcome,
): readonly SlackBlock[] => [
  section(composeText(b, outcome)),
  buildCoordinatorActions('visa', b.bookingId),
];
```

- [ ] **Step 4: Add buttons to the purchase + receipt cards** (`src/agents/purchase/blocks.ts`): import the helper, append to both builders:

```ts
import { buildCoordinatorActions } from '../../integrations/slack-blocks.js';
```
Append `buildCoordinatorActions('purchase', b.bookingId)` as the last element of `buildCoordinatorPurchaseBlocks`'s returned array, and `buildCoordinatorActions('reimbursement', b.bookingId)` as the last element of `buildReceiptParsedBlocks`'s returned array.

- [ ] **Step 5: Add buttons to the price card** (`src/agents/compliance/check.ts`): import the helper and append to `coordinatorPriceBlocks`:

```ts
import { buildCoordinatorActions } from '../../integrations/slack-blocks.js';
```
```ts
const coordinatorPriceBlocks = (
  b: StateBooking,
  priceUsd: number,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Price flag* — booking \`${b.bookingId}\` (employee \`${b.employeeId}\`)\n• Route: *${b.departureCity}* → *${b.destination}*\n• Dates: ${b.dates.from}${b.dates.return ? ` / ${b.dates.return}` : ''}\n• Cheapest: *$${priceUsd}* (over $${PRICE_THRESHOLD_USD})`,
    },
  },
  buildCoordinatorActions('price', b.bookingId),
];
```

- [ ] **Step 6: Run tests + typecheck.** `pnpm vitest run tests/agents/coordinator-cards.test.ts` → PASS. `pnpm typecheck` → clean. Also re-run the existing compliance/purchase suites (`pnpm vitest run tests/agents/`) — they assert card text via `JSON.stringify(blocks)`/`toContain`, so the added blocks won't break them; if any asserts an exact block-array length, update it.

- [ ] **Step 7: Commit.** `git add -A && git commit -m "feat(slack): coordinator decision buttons on the four channel cards"`

---

### Task 3: `SlackActionHandlers` + dispatch for coordinator actions

**Files:**
- Modify: `src/integrations/slack-events.ts`
- Create: `tests/integrations/slack-events-coordinator.test.ts`

- [ ] **Step 1: Write the failing test** (`tests/integrations/slack-events-coordinator.test.ts`):

```ts
import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { registerActionHandlers } from '../../src/integrations/slack-events.js';
import { SLACK_ACTIONS } from '../../src/integrations/slack-blocks.js';
import type { SlackApp } from '../../src/slack/app.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const capture = () => {
  const calls: ((a: { ack: () => Promise<void>; body: unknown }) => Promise<void>)[] = [];
  const app = { action: (_re: RegExp, fn: (typeof calls)[number]) => calls.push(fn) } as unknown as SlackApp;
  return { app, fire: (body: unknown) => calls[0]!({ ack: async () => undefined, body }) };
};

const bodyFor = (actionId: string) => ({
  user: { id: 'U_coord' }, channel: { id: 'C_coord' }, message: { ts: '1.1' },
  actions: [{ action_id: actionId, value: 'bk_1' }],
});

describe('registerActionHandlers — coordinator actions', () => {
  it('dispatches coord:price_approve to onPriceApprove', async () => {
    const onPriceApprove = vi.fn(async () => undefined);
    const { app, fire } = capture();
    registerActionHandlers(app, { onPriceApprove }, logger);
    await fire(bodyFor(SLACK_ACTIONS.priceApprove));
    expect(onPriceApprove).toHaveBeenCalledTimes(1);
    expect(onPriceApprove.mock.calls[0][0]).toMatchObject({ bookingId: 'bk_1', actionId: SLACK_ACTIONS.priceApprove });
  });

  it('dispatches coord:mark_reimbursed to onMarkReimbursed', async () => {
    const onMarkReimbursed = vi.fn(async () => undefined);
    const { app, fire } = capture();
    registerActionHandlers(app, { onMarkReimbursed }, logger);
    await fire(bodyFor(SLACK_ACTIONS.markReimbursed));
    expect(onMarkReimbursed).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run to verify failure.** `pnpm vitest run tests/integrations/slack-events-coordinator.test.ts` — FAIL (handlers not in the dispatch map / type).

- [ ] **Step 3: Extend `SlackActionHandlers`** (`src/integrations/slack-events.ts`) with six optional members:

```ts
export type SlackActionHandlers = Readonly<{
  onConfirm?: SlackActionHandler;
  onChangeDetails?: SlackActionHandler;
  onNotAttending?: SlackActionHandler;
  onPickOption?: (ctx: SlackActionContext & { optionIndex: number }) => Promise<void>;
  onSelfPurchase?: SlackActionHandler;
  onNoneOfThese?: SlackActionHandler;
  onPriceApprove?: SlackActionHandler;
  onPriceDecline?: SlackActionHandler;
  onVisaApprove?: SlackActionHandler;
  onVisaDecline?: SlackActionHandler;
  onMarkPurchased?: SlackActionHandler;
  onMarkReimbursed?: SlackActionHandler;
}>;
```

- [ ] **Step 4: Add the six `action_id`s to the dispatch map** inside `registerActionHandlers` (the `map` object), alongside the existing entries:

```ts
        [SLACK_ACTIONS.priceApprove]: handlers.onPriceApprove,
        [SLACK_ACTIONS.priceDecline]: handlers.onPriceDecline,
        [SLACK_ACTIONS.visaApprove]: handlers.onVisaApprove,
        [SLACK_ACTIONS.visaDecline]: handlers.onVisaDecline,
        [SLACK_ACTIONS.markPurchased]: handlers.onMarkPurchased,
        [SLACK_ACTIONS.markReimbursed]: handlers.onMarkReimbursed,
```

- [ ] **Step 5: Run tests + typecheck.** `pnpm vitest run tests/integrations/slack-events-coordinator.test.ts` → PASS. `pnpm typecheck` → clean.

- [ ] **Step 6: Commit.** `git add -A && git commit -m "feat(slack): wire coordinator action_ids in registerActionHandlers"`

---

### Task 4: Coordinator handlers in `buildActionHandlers`

**Files:**
- Modify: `src/integrations/slack-inbound.ts`
- Modify: `tests/integrations/slack-inbound.test.ts`

- [ ] **Step 1: Write the failing tests** (append to `tests/integrations/slack-inbound.test.ts`). Extend the `buildAgentsFake`/`InboundAgents` in that file to add `compliance` + `purchase` + `presentation.send`:

```ts
// extend the fake agents object used by the harness:
//   compliance: { handleCoordinatorPriceResponse: vi.fn(async () => ({})),
//                 handleCoordinatorVisaResponse: vi.fn(async () => ({ currentAgent: 'presentation.send' })) },
//   purchase:   { detectPurchased: vi.fn(async () => ({})), markReimbursed: vi.fn(async () => ({})) },
//   presentation: { ...existing applyOption/applySelfBook..., send: vi.fn(async () => ({})) }

describe('buildActionHandlers — coordinator decisions', () => {
  it('onPriceDecline → handleCoordinatorPriceResponse(decline) + resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    await handlers.onPriceDecline?.(ctxFor(booking.bookingId, 'coord:price_decline'));
    expect(agents.compliance.handleCoordinatorPriceResponse.mock.calls[0][1]).toBe('decline');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onMarkPurchased → detectPurchased + resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    await handlers.onMarkPurchased?.(ctxFor(booking.bookingId, 'coord:mark_purchased'));
    expect(agents.purchase.detectPurchased).toHaveBeenCalledTimes(1);
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('onMarkReimbursed → markReimbursed + resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    await handlers.onMarkReimbursed?.(ctxFor(booking.bookingId, 'coord:mark_reimbursed'));
    expect(agents.purchase.markReimbursed).toHaveBeenCalledTimes(1);
    expect(resumeBooking).toHaveBeenCalledTimes(1);
  });

  it('onVisaApprove returning presentation.send → calls presentation.send, NOT plain resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    // harness seeds a Visa-escalation booking with a persisted search (see Step 1 setup note)
    await handlers.onVisaApprove?.(ctxFor(booking.bookingId, 'coord:visa_approve'));
    expect(agents.compliance.handleCoordinatorVisaResponse.mock.calls[0][1]).toBe('approve');
    expect(agents.presentation.send).toHaveBeenCalledTimes(1);
    expect(resumeBooking).not.toHaveBeenCalled();
  });

  it('onVisaDecline → handleCoordinatorVisaResponse(decline) + resume', async () => {
    const { booking, agents, resumeBooking, handlers } = harness();
    agents.compliance.handleCoordinatorVisaResponse.mockResolvedValueOnce({ currentAgent: 'terminal' });
    await handlers.onVisaDecline?.(ctxFor(booking.bookingId, 'coord:visa_decline'));
    expect(agents.compliance.handleCoordinatorVisaResponse.mock.calls[0][1]).toBe('decline');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });
});
```

> Setup note for the approve test: the harness must seed a persisted search so `loadPersistedFlightOptions` returns ≥1 option. Reuse `insertSearch` + `insertSummaries` (see `tests/agents/search/load-persisted-options.test.ts`) keyed to `booking.bookingId`, with a `rawSummaryJson` of a minimal `DuffelOptionSummary`. The `handleCoordinatorVisaResponse` fake returns `{ currentAgent: 'presentation.send' }` (the default in the extended fake).

- [ ] **Step 2: Run to verify failure.** `pnpm vitest run tests/integrations/slack-inbound.test.ts` — FAIL (coordinator handlers undefined; `agents.compliance`/`purchase`/`presentation.send` not on `InboundAgents`).

- [ ] **Step 3: Widen `InboundAgents` + deps + imports** (`src/integrations/slack-inbound.ts`):

```ts
import type { ConfirmationAgent } from '../agents/confirmation/index.js';
import type { PresentationAgent } from '../agents/presentation/index.js';
import type { ComplianceAgent, CoordinatorDecision } from '../agents/compliance/index.js';
import type { PurchaseAgent } from '../agents/purchase/index.js';
import { loadPersistedFlightOptions } from '../agents/search/shared.js';

export type InboundAgents = Readonly<{
  confirmation: Pick<ConfirmationAgent, 'applyConfirm' | 'applyDecline'>;
  presentation: Pick<PresentationAgent, 'applyOption' | 'applySelfBook' | 'send'>;
  compliance: Pick<ComplianceAgent, 'handleCoordinatorPriceResponse' | 'handleCoordinatorVisaResponse'>;
  purchase: Pick<PurchaseAgent, 'detectPurchased' | 'markReimbursed'>;
}>;
```

- [ ] **Step 4: Implement the coordinator handlers** inside `buildActionHandlers` (alongside the employee handlers). Add a shared `coordinatorDecision` helper that runs the method then either sends options (when `presentation.send` is signalled) or resumes:

```ts
  const PRESENT = 'presentation.send';

  const afterDecision = async (
    bookingId: string,
    result: Partial<BookingState>,
  ): Promise<void> => {
    if (result.currentAgent !== PRESENT) {
      await resumeBooking(bookingId);
      return;
    }
    const options = loadPersistedFlightOptions(db, bookingId);
    const booking = getBookingById(db, bookingId);
    if (options.length === 0 || !booking) {
      logger.warn(
        { event: 'slack.inbound.approve_no_options', bookingId },
        'approve cleared compliance but no persisted options — parking',
      );
      await resumeBooking(bookingId);
      return;
    }
    await agents.presentation.send({ ...initialBookingState(booking), flightOptions: options });
  };

  const coordinatorDecision = (
    apply: (state: BookingState) => Promise<Partial<BookingState>>,
  ): SlackActionHandler =>
    async (ctx) => {
      const state = loadState(ctx.bookingId);
      if (!state) {
        logger.warn(
          { event: 'slack.inbound.unknown_booking', actionId: ctx.actionId, bookingId: ctx.bookingId },
          'coordinator action for unknown booking — ignoring',
        );
        return;
      }
      const result = await apply(state);
      await afterDecision(ctx.bookingId, result);
    };
```

Then add the six handlers to the returned `Object.freeze({...})`:

```ts
    onPriceApprove: coordinatorDecision((s) => agents.compliance.handleCoordinatorPriceResponse(s, 'approve')),
    onPriceDecline: coordinatorDecision((s) => agents.compliance.handleCoordinatorPriceResponse(s, 'decline')),
    onVisaApprove: coordinatorDecision((s) => agents.compliance.handleCoordinatorVisaResponse(s, 'approve')),
    onVisaDecline: coordinatorDecision((s) => agents.compliance.handleCoordinatorVisaResponse(s, 'decline')),
    onMarkPurchased: coordinatorDecision((s) => agents.purchase.detectPurchased(s)),
    onMarkReimbursed: coordinatorDecision((s) => agents.purchase.markReimbursed(s)),
```

(`CoordinatorDecision` is the `'approve' | 'decline'` type exported from `compliance/index.ts`. `loadState`, `getBookingById`, `initialBookingState`, `resumeBooking`, `logger`, `db` are already in `buildActionHandlers`'s scope from the employee-handler implementation. Decline returns `currentAgent: 'terminal'` → `afterDecision` resumes (no-op). `detectPurchased`/`markReimbursed` return `currentAgent: 'terminal'` → resume (no-op); they send their own email+DM.)

- [ ] **Step 5: Run tests + typecheck.** `pnpm vitest run tests/integrations/slack-inbound.test.ts` → PASS. `pnpm typecheck` → clean. `agents` at boot is the full `AgentNodes`, which structurally satisfies the widened `InboundAgents` — no `index.ts` change needed; verify with `pnpm typecheck`.

> **Edge to verify during impl:** a price-approve whose visa step escalates returns a non-`presentation.send` `currentAgent` and `runVisaStep` already sent the visa card; `afterDecision` then calls `resumeBooking`, which routes `Visa escalation` → `visa.escalateIfRequired`. Confirm that node is a stub/idempotent (read `src/agents/visa.ts`); if it re-sends the visa card, gate the resume so the approve path only resumes for terminal/`Cancelled` outcomes.

- [ ] **Step 6: Commit.** `git add -A && git commit -m "feat(slack): coordinator decision handlers (price/visa/purchase/reimbursement)"`

---

### Task 5: End-to-end — coordinator approve drives options DM; mark purchased → Purchased

**Files:**
- Create: `tests/graph/coordinator-decisions-e2e.test.ts`

- [ ] **Step 1: Write the test** (`tests/graph/coordinator-decisions-e2e.test.ts`). Mirror `tests/graph/inbound-resume-e2e.test.ts` (real agents via `assembleAgentDeps` + fake ports + real `transition`), plus `buildResumeBooking` + `buildActionHandlers`. Seed via `insertSearch`/`insertSummaries` so options exist.

```ts
import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import { insertBooking, getBookingById, appendAuditEntry } from '../../src/db/queries.js';
import { insertSearch, insertSummaries } from '../../src/db/flight-search.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { resolve } from '../../src/services/airport-resolver.js';
import { buildAgentNodes } from '../../src/agents/index.js';
import { buildGraph } from '../../src/graph/builder.js';
import { type BookingStatus } from '../../src/graph/state.js';
import { assembleAgentDeps } from '../../src/integrations/wire-agents.js';
import { buildResumeBooking } from '../../src/graph/resume.js';
import { buildActionHandlers } from '../../src/integrations/slack-inbound.js';
import type { SlackActionContext } from '../../src/integrations/slack-events.js';
import { createPortsFake } from '../_fakes/index.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);
const realTransition = (db: SqliteDatabase) => async (id: string, _f: BookingStatus, to: BookingStatus, reason?: string) => {
  await smTransition({ db, appendAudit: appendAuditEntry, emitSheetSync: async () => undefined, now: () => new Date(), logger }, id, to, reason);
};
const summary = { origin: 'KBP', destination: 'LIS', carrierIata: 'LO', carrierName: 'LOT', priceAmount: 500, durationMinutes: 200, segments: 1, stops: 0, outboundDeparture: '2026-07-01T08:00:00Z', outboundArrival: '2026-07-01T11:20:00Z' };

const harness = () => {
  const { db } = freshTempDb();
  const ports = createPortsFake();
  const agents = buildAgentNodes(logger, assembleAgentDeps({ db, ports, transition: realTransition(db), resolver: { resolve }, ids: { newId: () => 'id-1' }, clock: { nowIso: () => '2026-01-01T00:00:00.000Z' }, logger }));
  const graph = buildGraph({ agents });
  const handlers = buildActionHandlers({ db, agents, resumeBooking: buildResumeBooking({ db, graph }), logger });
  return { db, ports, handlers };
};
const ctx = (bookingId: string, actionId: string): SlackActionContext => ({ bookingId, userId: 'U', channel: 'C', ts: '1.1', actionId });

describe('coordinator decisions e2e (real agents, fake ports)', () => {
  it('visa approve sends the options DM and lands on Awaiting employee', async () => {
    const { db, ports, handlers } = harness();
    const booking = insertBooking(db, sampleBooking({ status: 'Visa escalation', ppApproved: 'yes' }));
    const search = insertSearch(db, { id: 's1', bookingId: booking.bookingId, paramsJson: '[]', source: 'initial', createdAt: '2026-05-14T10:00:00.000Z' });
    insertSummaries(db, [{ id: 'o1', searchId: search.id, rank: 1, airline: 'LOT', flightNumber: 'LO', departIata: 'KBP', arriveIata: 'LIS', departAt: summary.outboundDeparture, arriveAt: summary.outboundArrival, segments: 1, baggageOutbound: 'carry-on', baggageReturn: 'none', priceUsd: 500, routeJson: JSON.stringify(['KBP', 'LIS']), rawSummaryJson: JSON.stringify(summary) }]);

    await handlers.onVisaApprove?.(ctx(booking.bookingId, 'coord:visa_approve'));

    expect(getBookingById(db, booking.bookingId)?.status).toBe('Awaiting employee');
    expect(ports.slack.sendEmployeeDm).toHaveBeenCalled();
  });

  it('mark purchased moves Awaiting purchase → Purchased', async () => {
    const { db, handlers } = harness();
    const booking = insertBooking(db, sampleBooking({ status: 'Awaiting purchase', ppApproved: 'yes' }));
    await handlers.onMarkPurchased?.(ctx(booking.bookingId, 'coord:mark_purchased'));
    expect(getBookingById(db, booking.bookingId)?.status).toBe('Purchased');
  });
});
```

- [ ] **Step 2: Run it.** `pnpm vitest run tests/graph/coordinator-decisions-e2e.test.ts` → PASS. (Visa-approve: `Visa escalation → Awaiting employee` then `presentation.send` DMs the employee; mark-purchased: `Awaiting purchase → Purchased`.)

- [ ] **Step 3: Full verification.** `pnpm typecheck`; `pnpm build`; `REDIS_URL=redis://localhost:6379 pnpm test:run` — all green.

- [ ] **Step 4: Commit.** `git add -A && git commit -m "test(slack): e2e — coordinator approve→options DM, mark purchased→Purchased"`

---

## Self-review

- **Spec coverage:** action ids + helper (T1), buttons on 4 cards (T2), dispatch wiring (T3), six handlers incl. approve→present via `loadPersistedFlightOptions`+`presentation.send` and decline/mark→resume (T4), e2e (T5). Coordinator free-text / booking-link capture / Gmail out of scope per spec.
- **Type consistency:** `SLACK_ACTIONS.{priceApprove,priceDecline,visaApprove,visaDecline,markPurchased,markReimbursed}` used in T1/T2/T3/T4; `CoordinatorDecision` ('approve'|'decline') from `compliance/index.ts`; `InboundAgents` widened with `compliance`/`purchase`/`presentation.send`; `afterDecision` keys on `currentAgent === 'presentation.send'` (NODE.toPresentation value).
- **No placeholders:** code provided for every step except the price-card-button assertion (intentionally covered by e2e, noted).
- **Risk:** T4's price-approve→visa-escalation resume edge (re-running `visa.escalateIfRequired`) — flagged to verify; gate the resume if that node isn't idempotent.

## Then
After merge, the only remaining wiring is **real Gmail** (replace `stubGmailPort` with `buildGmailClient`) so confirmation/reimbursement emails actually send.
