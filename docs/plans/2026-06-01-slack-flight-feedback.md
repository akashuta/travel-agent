# Slack Flight-Selection Feedback Loop Implementation Plan
> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
**Goal:** Close the Slack purchase-decision feedback loop so the employee always gets an immediate ack when they pick a flight, a "couldn't be purchased" notice when the coordinator can't buy, and a cancellation notice on every `Cancelled`, while the coordinator's card is replaced with the recorded outcome.
**Architecture:** Pure agent methods emit Slack DM side-effects via `deps.slack.*`; the original-options-message replacement happens in the inbound layer where the Slack interaction `respond` lives, with a `sendEmployeeDm` fallback when `respond` is unavailable or throws. One new state-machine edge (`Awaiting purchase → Escalated`) is added; everything else reuses the existing coordinator-button mechanism (`SLACK_ACTIONS`, `buildCoordinatorActions`, `SlackActionHandlers` + dispatch map in `slack-events.ts`, `buildActionHandlers` + `InboundAgents` in `slack-inbound.ts`).
**Tech Stack:** TypeScript 6 (NodeNext, strict), Node 22, pnpm, Vitest, Slack Bolt 4.7.2 (socket mode), better-sqlite3, functional-only style (no class/this/mutation, ≤200 lines/file, exact-pinned deps).

---

## File Structure

| File | Create/Modify | Responsibility |
|---|---|---|
| `src/integrations/slack-action-ids.ts` | Modify | Add `cannotPurchase: 'coord:cannot_purchase'`. |
| `src/integrations/slack-blocks.ts` | Modify | Add `coord:cannot_purchase` button to the `'purchase'` branch of `buildCoordinatorActions`. |
| `src/services/state-machine.transitions.ts` | Modify | Add edge `['Awaiting purchase', 'Escalated']` to `EDGES`. |
| `src/agents/presentation/blocks.ts` | Modify | Add `buildOptionPickedAckBlocks(b, chosen)` and `buildEmployeeCancelledBlocks(b, reason)`. |
| `src/agents/purchase/blocks.ts` | Modify | Add `buildEmployeeNotPurchasedBlocks(b, reason)`, `PurchaseOutcome`, `buildCoordinatorPurchaseOutcomeBlocks(b, outcome)`, `coord:cannot_purchase` button (via Task 1). |
| `src/agents/purchase/index.ts` | Modify | Add `appendAudit` to `PurchaseDeps`; add `detectCannotPurchase` to `PurchaseAgent`; wire `buildDetectCannotPurchase`. |
| `src/agents/purchase/standard.ts` | Modify | Add `buildDetectCannotPurchase(deps)`. |
| `src/agents/index.ts` | Modify | Add `detectCannotPurchase` to `noopPurchase` so the widened `PurchaseAgent` typechecks. |
| `src/integrations/wire-agents.ts` | Modify | Pass the existing `appendAudit` helper into the `purchase` deps object. |
| `src/agents/compliance/coordinator.ts` | Modify | DM the employee `buildEmployeeCancelledBlocks` at all three `Cancelled` sites. |
| `src/integrations/slack-events.ts` | Modify | Add `respond` to `SlackActionContext`; thread it through the dispatcher; add `onCannotPurchase` to `SlackActionHandlers` + dispatch map. |
| `src/integrations/slack-inbound.ts` | Modify | Add `slack` to `InboundDeps`; widen `InboundAgents.purchase`; add `onCannotPurchase` + outcome-card replace; replace options message with ack on stable pick (with DM fallback); add cannot-purchase modal open + `buildCannotPurchaseSubmit`. |
| `src/integrations/slack-modal.ts` | Modify | Add `CANNOT_PURCHASE_CALLBACK`, `buildCannotPurchaseView`, `parseCannotPurchaseView`. |
| `src/index.ts` | Modify | Pass `slack: slackPort` into `buildActionHandlers`; register the `CANNOT_PURCHASE_CALLBACK` view-submit handler. |
| `tests/integrations/slack-blocks-coordinator.test.ts` | Modify | Assert the purchase card carries `markPurchased` + `cannotPurchase`. |
| `tests/services/state-machine.test.ts` | Modify | Add the new edge to `ALLOWED_EDGES` + a focused assertion. |
| `tests/agents/presentation.test.ts` | Modify | Test `buildOptionPickedAckBlocks` + `buildEmployeeCancelledBlocks`. |
| `tests/agents/purchase.test.ts` | Modify | Test the new block builders + `detectCannotPurchase` (transition, audit, DM). |
| `tests/agents/compliance.test.ts` | Modify | Assert the employee DM fires on price decline. |
| `tests/integrations/slack-events-coordinator.test.ts` | Modify | Assert `coord:cannot_purchase` dispatches with `respond` threaded. |
| `tests/integrations/slack-inbound.test.ts` | Modify | Test `onCannotPurchase` (+ modal), stable-pick ack with `respond` and DM fallback, `buildCannotPurchaseSubmit`. |
| `tests/integrations/slack-modal.test.ts` | Modify | Test the cannot-purchase view + parser. |

---

## Task 1: Add the `coord:cannot_purchase` action id and purchase-card button

**Files:** Modify `src/integrations/slack-action-ids.ts` (line 13); Modify `src/integrations/slack-blocks.ts` (`'purchase'` branch, lines 174-178). Test: `tests/integrations/slack-blocks-coordinator.test.ts` (line 23).

- [ ] Write the failing test. In `tests/integrations/slack-blocks-coordinator.test.ts`, replace the existing `'purchase → single mark-purchased button'` case (lines 23-26) with:
```ts
  it('purchase → mark-purchased + cannot-purchase buttons', () => {
    const block = buildCoordinatorActions('purchase', 'bk_3') as Record<string, unknown>;
    expect(actionIds(block)).toEqual([SLACK_ACTIONS.markPurchased, SLACK_ACTIONS.cannotPurchase]);
    expect(values(block)).toEqual(['bk_3', 'bk_3']);
  });
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-blocks-coordinator`. Expected FAIL: `SLACK_ACTIONS.cannotPurchase` is `undefined`, so `actionIds(block)` is `['coord:mark_purchased']` and the `toEqual([...,  undefined])` assertion reports `expected [ 'coord:mark_purchased' ] to deeply equal [ 'coord:mark_purchased', undefined ]`.
- [ ] Add the constant. In `src/integrations/slack-action-ids.ts`, replace the `markReimbursed` line (line 13):
```ts
  markReimbursed: 'coord:mark_reimbursed',
  cannotPurchase: 'coord:cannot_purchase',
```
- [ ] Add the button. In `src/integrations/slack-blocks.ts`, replace the `'purchase'` branch (lines 174-178):
```ts
  if (kind === 'purchase') {
    return actionsRow([
      { text: '🎫 Mark purchased', actionId: SLACK_ACTIONS.markPurchased, value: bookingId, style: 'primary' },
      { text: '⚠️ Cannot purchase', actionId: SLACK_ACTIONS.cannotPurchase, value: bookingId, style: 'danger' },
    ]);
  }
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-blocks-coordinator`. Expected PASS (4 tests).
- [ ] Typecheck + commit: `pnpm -C /Users/izual/travel-agent-A typecheck` then `git -C /Users/izual/travel-agent-A add src/integrations/slack-action-ids.ts src/integrations/slack-blocks.ts tests/integrations/slack-blocks-coordinator.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(slack): add coord:cannot_purchase action id + purchase-card button"`.

---

## Task 2: Add the `Awaiting purchase → Escalated` state-machine edge

**Files:** Modify `src/services/state-machine.transitions.ts` (`EDGES`, line 89); Modify `tests/services/state-machine.test.ts` (`ALLOWED_EDGES`, line 43). Test: `tests/services/state-machine.test.ts`.

- [ ] Update `ALLOWED_EDGES` first (the matrix `it.each` at lines 65-69 compares `canTransition` against `isAllowed(ALLOWED_EDGES)`; adding the focused test alone would NOT fail the matrix, since both sides would be `false` until the source edge exists). In `tests/services/state-machine.test.ts`, replace `['Awaiting purchase', 'Purchased'],` (line 43) with:
```ts
  ['Awaiting purchase', 'Purchased'],
  ['Awaiting purchase', 'Escalated'],
```
- [ ] Add a focused failing case immediately after the `'allows Visa escalation -> Escalated ...'` case (line 73):
```ts
  it('allows Awaiting purchase -> Escalated for coordinator cannot-purchase', () => {
    expect(canTransition('Awaiting purchase', 'Escalated')).toBe(true);
  });
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run state-machine.test`. Expected FAIL: the focused case fails (`expected false to be true`) AND the matrix case `(Awaiting purchase -> Escalated)` fails (`expected false to be true`), because `ALLOWED_EDGES` now lists the edge but `canTransition` still returns `false`.
- [ ] Add the edge to the source. In `src/services/state-machine.transitions.ts`, replace `['Awaiting purchase', 'Purchased'],` (line 89) with:
```ts
  ['Awaiting purchase', 'Purchased'],
  ['Awaiting purchase', 'Escalated'],
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run state-machine.test`. Expected PASS (matrix `it.each` + focused case all green).
- [ ] Commit: `git -C /Users/izual/travel-agent-A add src/services/state-machine.transitions.ts tests/services/state-machine.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(state-machine): add Awaiting purchase -> Escalated edge"`.
- [ ] **Invoke the `state-machine-reviewer` subagent** over the diff to `src/services/state-machine.transitions.ts`. Address any blocking feedback before continuing. Required, not optional.

---

## Task 3: Add the employee ack + cancelled block builders (presentation)

**Files:** Modify `src/agents/presentation/blocks.ts` (append two exported builders after `buildSelfBookAckBlocks`, line 187). Test: `tests/agents/presentation.test.ts` (uses the file's existing `buildBooking` at line 71 and `buildOption` at line 33).

- [ ] Write the failing test. At the end of `tests/agents/presentation.test.ts`, add a new describe block (the imports `buildBooking`/`buildOption` already exist as local helpers in this file; only the builders must be imported):
```ts
import {
  buildOptionPickedAckBlocks,
  buildEmployeeCancelledBlocks,
} from '../../src/agents/presentation/blocks.js';

describe('feedback block builders', () => {
  it('option-picked ack names the carrier + price and carries no buttons', () => {
    const blocks = buildOptionPickedAckBlocks(buildBooking(), buildOption({ carrier: 'TAP', priceUsd: 500 }));
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('TAP');
    expect(txt).toContain('$500');
    expect(txt).toContain('travel coordinator');
    expect(blocks.some((bl) => (bl as { type?: string }).type === 'actions')).toBe(false);
  });

  it('cancelled notice includes the booking id and the reason', () => {
    const blocks = buildEmployeeCancelledBlocks(buildBooking(), 'coordinator declined price');
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('bk_1');
    expect(txt).toContain('coordinator declined price');
  });
});
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run presentation`. Expected FAIL: `SyntaxError ... does not provide an export named 'buildOptionPickedAckBlocks'` (module resolution error).
- [ ] Implement the builders. In `src/agents/presentation/blocks.ts`, append after `buildSelfBookAckBlocks` (end of file, after line 186). `section` and `FlightOption`/`StateBooking` are already in scope (lines 1-5, 34):
```ts
export const buildOptionPickedAckBlocks = (
  b: StateBooking,
  chosen: FlightOption,
): readonly SlackBlock[] => [
  section(
    `:white_check_mark: *Selected:* ${sanitizeText(chosen.carrier)} — ${sanitizeText(chosen.summary)} · *${formatPrice(chosen.priceUsd)}* (booking \`${b.bookingId}\`).\nSent to the travel coordinator for approval — we'll let you know once it's purchased, or if it can't be.`,
  ),
];

export const buildEmployeeCancelledBlocks = (
  b: StateBooking,
  reason: string,
): readonly SlackBlock[] => [
  section(
    `*Booking cancelled* — \`${b.bookingId}\` (${sanitizeText(b.destination)}).\nReason: ${sanitizeText(reason)}. The travel coordinator will follow up if anything changes.`,
  ),
];
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run presentation`. Expected PASS (the new describe block green, no regressions).
- [ ] Typecheck + commit: `pnpm -C /Users/izual/travel-agent-A typecheck` then `git -C /Users/izual/travel-agent-A add src/agents/presentation/blocks.ts tests/agents/presentation.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(presentation): add option-picked ack + employee-cancelled block builders"`.

---

## Task 4: Add the not-purchased + coordinator-outcome block builders (purchase)

**Files:** Modify `src/agents/purchase/blocks.ts` (append after `buildReimbursedBlocks`, line 145). Test: `tests/agents/purchase.test.ts` (uses the file's existing `buildBooking` at line 73).

- [ ] Write the failing test. At the end of `tests/agents/purchase.test.ts`, add a new describe block:
```ts
import {
  buildEmployeeNotPurchasedBlocks,
  buildCoordinatorPurchaseOutcomeBlocks,
} from '../../src/agents/purchase/blocks.js';

describe('purchase feedback block builders', () => {
  it('not-purchased DM includes destination + reason, no buttons', () => {
    const blocks = buildEmployeeNotPurchasedBlocks(buildBooking(), 'coordinator could not complete purchase');
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('Lisbon');
    expect(txt).toContain('coordinator could not complete purchase');
    expect(blocks.some((bl) => (bl as { type?: string }).type === 'actions')).toBe(false);
  });

  it('outcome card for purchased has no actionable buttons', () => {
    const blocks = buildCoordinatorPurchaseOutcomeBlocks(buildBooking(), { kind: 'purchased' });
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('Marked purchased');
    expect(blocks.some((bl) => (bl as { type?: string }).type === 'actions')).toBe(false);
  });

  it('outcome card for cannot-purchase shows the reason', () => {
    const blocks = buildCoordinatorPurchaseOutcomeBlocks(buildBooking(), {
      kind: 'cannot-purchase',
      reason: 'card declined',
    });
    expect(JSON.stringify(blocks)).toContain('card declined');
  });
});
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run purchase`. Expected FAIL: `SyntaxError ... does not provide an export named 'buildEmployeeNotPurchasedBlocks'`.
- [ ] Implement the builders. In `src/agents/purchase/blocks.ts`, append at end of file (after line 145). `section`, `sanitizeText`, and `StateBooking` are already in scope (lines 1-2, 8, 15):
```ts
export type PurchaseOutcome =
  | Readonly<{ kind: 'purchased' }>
  | Readonly<{ kind: 'cannot-purchase'; reason: string }>;

export const buildEmployeeNotPurchasedBlocks = (
  b: StateBooking,
  reason: string,
): readonly SlackBlock[] => [
  section(
    `:warning: *Your flight for ${sanitizeText(b.destination)} couldn't be purchased* (booking \`${b.bookingId}\`).\nReason: ${sanitizeText(reason)}. The travel coordinator will follow up — we may re-search options for you.`,
  ),
];

export const buildCoordinatorPurchaseOutcomeBlocks = (
  b: StateBooking,
  outcome: PurchaseOutcome,
): readonly SlackBlock[] => [
  section(
    outcome.kind === 'purchased'
      ? `:white_check_mark: *Marked purchased* — booking \`${b.bookingId}\`. Employee notified.`
      : `:warning: *Marked cannot-purchase* — booking \`${b.bookingId}\`. Reason: ${sanitizeText(outcome.reason)}. Employee notified; booking escalated.`,
  ),
];
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run purchase`. Expected PASS (new describe block green, no regressions).
- [ ] Typecheck + commit: `pnpm -C /Users/izual/travel-agent-A typecheck` then `git -C /Users/izual/travel-agent-A add src/agents/purchase/blocks.ts tests/agents/purchase.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(purchase): add not-purchased + coordinator-outcome block builders"`.

---

## Task 5: Add `detectCannotPurchase` to the purchase agent (transition + audit + employee DM)

**Files:** Modify `src/agents/purchase/index.ts` (`PurchaseDeps` lines 73-85, `PurchaseAgent` line 89, `buildPurchaseAgent` line 113, import line 24); Modify `src/agents/purchase/standard.ts` (import lines 14-19, append builder); Modify `src/agents/index.ts` (`noopPurchase` line 108); Modify `src/integrations/wire-agents.ts` (`purchase` deps line 129). Test: `tests/agents/purchase.test.ts`.

- [ ] Write the failing test. In `tests/agents/purchase.test.ts`, add to the harness an `appendAudit` spy. First, add a field to the `Harness` type (after `getSummariesForSearch` at line 132):
```ts
  getSummariesForSearch: ReturnType<typeof vi.fn>;
  appendAudit: ReturnType<typeof vi.fn>;
```
Then inside `buildHarness`, define it before `const deps` (after line 195) and add it to `deps` and the return object:
```ts
  const appendAudit = vi.fn();
```
In the `deps` object literal (lines 196-215) add `appendAudit,` after `logger: silentLogger(),`'s sibling keys (place it right after `stateMachine: { transition },`):
```ts
    stateMachine: { transition },
    appendAudit,
```
In the returned object (lines 219-232) add after `getSummariesForSearch,`:
```ts
    getSummariesForSearch,
    appendAudit,
```
Then add a new describe block after `describe('purchase.detectPurchased', ...)` (ends line 391). Note `sendEmployeeDm.mock.calls[0][1]` is the **blocks** argument (the port signature is `(employeeSlackId, blocks, fallbackText)`):
```ts
describe('purchase.detectCannotPurchase', () => {
  it('transitions Awaiting purchase → Escalated, writes coordinator audit, DMs the employee, terminal', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.detectCannotPurchase(
      buildState(buildBooking()),
      'coordinator could not complete purchase',
    );

    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Awaiting purchase',
      'Escalated',
      'coordinator could not complete purchase',
    );
    expect(h.appendAudit).toHaveBeenCalledTimes(1);
    expect(h.appendAudit.mock.calls[0][0]).toMatchObject({
      bookingId: 'bk_1',
      step: 'coordinator',
      action: 'cannot-purchase',
      actor: 'coordinator',
    });
    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const blocksTxt = JSON.stringify(h.slack.sendEmployeeDm.mock.calls[0][1]);
    expect(blocksTxt).toContain('coordinator could not complete purchase');
    expect(result).toEqual({ currentAgent: 'terminal' });
  });

  it('no-op when status is not Awaiting purchase', async () => {
    const h = buildHarness();
    const agent = buildPurchaseAgent(h.deps);

    const result = await agent.detectCannotPurchase(
      buildState(buildBooking({ status: 'Purchased' })),
      'late',
    );

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.appendAudit).not.toHaveBeenCalled();
    expect(h.slack.sendEmployeeDm).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });
});
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run purchase`. Expected FAIL: TS reports `Object literal may only specify known properties, and 'appendAudit' does not exist in type 'PurchaseDeps'`, and at runtime `agent.detectCannotPurchase is not a function`.
- [ ] Add `appendAudit` to the deps type + the new agent method to `PurchaseAgent`. In `src/agents/purchase/index.ts`, add the import type at the top (after line 6):
```ts
import type { AuditEntry } from '../../db/schema.js';
```
In `PurchaseDeps` (after `stateMachine: ...` line 81), add:
```ts
  stateMachine: Readonly<{ transition: PurchaseTransition }>;
  appendAudit: (entry: AuditEntry) => void;
```
In `PurchaseAgent` (after `detectPurchased` line 89), add:
```ts
  detectPurchased: (state: BookingState) => Promise<Partial<BookingState>>;
  detectCannotPurchase: (state: BookingState, reason: string) => Promise<Partial<BookingState>>;
```
Extend the standard import (line 24):
```ts
import { buildDetectCannotPurchase, buildDetectPurchased, buildNotifyCoordinator } from './standard.js';
```
Wire it in `buildPurchaseAgent` (after `detectPurchased: buildDetectPurchased(deps),` line 113):
```ts
    detectPurchased: buildDetectPurchased(deps),
    detectCannotPurchase: buildDetectCannotPurchase(deps),
```
- [ ] Implement the method. In `src/agents/purchase/standard.ts`, extend the blocks import (lines 14-19) to add the not-purchased builder:
```ts
import {
  buildCoordinatorPurchaseBlocks,
  buildEmployeeNotPurchasedBlocks,
  buildEmployeePriceChangedBlocks,
  buildEmployeePurchasedBlocks,
  buildOptionGoneBlocks,
} from './blocks.js';
```
Append after `buildDetectPurchased` (end of file, after line 193). `requireBooking`, `NODE`, `PurchaseDeps`, `BookingState` are already in scope (lines 1-13):
```ts
export const buildDetectCannotPurchase =
  (deps: PurchaseDeps) =>
  async (state: BookingState, reason: string): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Awaiting purchase') {
      deps.logger.info(
        { event: 'purchase.cannot.drift', bookingId: b.bookingId, status: b.status },
        'cannot-purchase ignored: status drifted',
      );
      return {};
    }
    await deps.stateMachine.transition(b.bookingId, b.status, 'Escalated', reason);
    deps.appendAudit({
      bookingId: b.bookingId,
      employeeId: b.employeeId,
      employeeName: b.employeeId,
      step: 'coordinator',
      action: 'cannot-purchase',
      details: { reason },
      actor: 'coordinator',
    });
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildEmployeeNotPurchasedBlocks(b, reason),
      `Booking ${b.bookingId}: flight could not be purchased`,
    );
    return { currentAgent: NODE.terminal };
  };
```
- [ ] Keep `noopPurchase` typechecking. In `src/agents/index.ts`, add the new method to `noopPurchase` (after `detectPurchased: async () => ({}),` line 110):
```ts
  detectPurchased: async () => ({}),
  detectCannotPurchase: async () => ({}),
```
- [ ] Wire `appendAudit` into the real purchase deps. In `src/integrations/wire-agents.ts`, in the `purchase` deps object add `appendAudit,` after `stateMachine,` (line 137). The `appendAudit` helper already exists in scope (defined at lines 58-60):
```ts
      search,
      stateMachine,
      appendAudit,
      ids,
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run purchase`. Expected PASS (both new cases green; existing purchase tests unaffected).
- [ ] Typecheck + commit: `pnpm -C /Users/izual/travel-agent-A typecheck` then `git -C /Users/izual/travel-agent-A add src/agents/purchase/standard.ts src/agents/purchase/index.ts src/agents/index.ts src/integrations/wire-agents.ts tests/agents/purchase.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(purchase): detectCannotPurchase (Awaiting purchase -> Escalated + audit + employee DM)"`.

---

## Task 6: DM the employee on every `Cancelled` transition (compliance)

**Files:** Modify `src/agents/compliance/coordinator.ts` (import after line 12; three `Cancelled` sites: price decline after line 71, visa decline after line 110, escalation cancel after line 148). Test: `tests/agents/compliance.test.ts` (uses `buildComplianceAgent`/`buildHarness`/`buildState`/`buildBooking` defined at lines 3-4, 27, 54, 137).

- [ ] Write the failing test. In `tests/agents/compliance.test.ts`, add a focused case at the end of the `describe('compliance.handleCoordinatorPriceResponse', ...)` block, immediately after the `'decline → transitions Cancelled and cancels price job'` case (ends line 534). `sendEmployeeDm.mock.calls[0][1]` is the **blocks** argument (mirrors lines 282/323 in this file):
```ts
  it('decline also DMs the employee a cancellation notice', async () => {
    const booking = buildBooking({ status: 'Price flag — awaiting coordinator' });
    const h = buildHarness();
    const agent = buildComplianceAgent(h.deps);

    await agent.handleCoordinatorPriceResponse(buildState(booking), 'decline');

    expect(h.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    const [, blocks] = h.slack.sendEmployeeDm.mock.calls[0];
    const txt = JSON.stringify(blocks);
    expect(txt).toContain('cancelled');
    expect(txt).toContain('coordinator declined price');
  });
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run compliance`. Expected FAIL: `expected "sendEmployeeDm" to be called 1 times, but got 0 times` (today only `sendCoordinatorDm` fires on decline).
- [ ] Implement. In `src/agents/compliance/coordinator.ts`, add the import after line 12:
```ts
import { fetchPersonLabel } from '../../integrations/person-label.js';
import { buildEmployeeCancelledBlocks } from '../presentation/blocks.js';
```
In the price-decline branch, after the existing `await deps.slack.sendCoordinatorDm(...)` (ends line 71), before `return { currentAgent: NODE.cancelled };`:
```ts
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildEmployeeCancelledBlocks(b, 'coordinator declined price'),
      `Booking ${b.bookingId} cancelled`,
    );
```
In the visa-decline branch, after the existing `await deps.slack.sendCoordinatorDm(...)` (ends line 110):
```ts
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildEmployeeCancelledBlocks(b, 'coordinator declined visa'),
      `Booking ${b.bookingId} cancelled`,
    );
```
In the escalation-cancel branch, after the existing `await deps.slack.sendCoordinatorDm(...)` (ends line 148):
```ts
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildEmployeeCancelledBlocks(b, 'coordinator cancelled escalated booking'),
      `Booking ${b.bookingId} cancelled`,
    );
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run compliance`. Expected PASS (new case green; existing decline tests still green — they assert `sendCoordinatorDm`, untouched).
- [ ] Typecheck + commit: `pnpm -C /Users/izual/travel-agent-A typecheck` then `git -C /Users/izual/travel-agent-A add src/agents/compliance/coordinator.ts tests/agents/compliance.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(compliance): DM employee a cancellation notice on every Cancelled transition"`.

---

## Task 7: Thread `respond` through the events dispatcher + add `onCannotPurchase`

**Files:** Modify `src/integrations/slack-events.ts` (`SlackActionContext` lines 7-14, `parseActionPayload` lines 45-54, `SlackActionHandlers` lines 18-35, `registerActionHandlers` lines 70-124). Test: `tests/integrations/slack-events-coordinator.test.ts`.

- [ ] Write the failing test. First widen the `capture()` helper so `fire` can pass a `respond` (lines 9-13), then add the dispatch case. Replace lines 9-13:
```ts
const capture = () => {
  const calls: ((a: {
    ack: () => Promise<void>;
    body: unknown;
    respond: (m: unknown) => Promise<void>;
  }) => Promise<void>)[] = [];
  const app = { action: (_re: RegExp, fn: (typeof calls)[number]) => calls.push(fn) } as unknown as SlackApp;
  return {
    app,
    fire: (body: unknown, respond: (m: unknown) => Promise<void> = async () => undefined) =>
      calls[0]!({ ack: async () => undefined, body, respond }),
  };
};
```
Add two cases inside `describe('registerActionHandlers — coordinator actions', ...)`:
```ts
  it('dispatches coord:cannot_purchase to onCannotPurchase', async () => {
    const onCannotPurchase = vi.fn(async () => undefined);
    const { app, fire } = capture();
    registerActionHandlers(app, { onCannotPurchase }, logger);
    await fire(bodyFor(SLACK_ACTIONS.cannotPurchase));
    expect(onCannotPurchase).toHaveBeenCalledTimes(1);
    expect(onCannotPurchase.mock.calls[0][0]).toMatchObject({
      bookingId: 'bk_1',
      actionId: SLACK_ACTIONS.cannotPurchase,
    });
  });

  it('forwards bolt respond into the dispatched handler ctx', async () => {
    const respond = vi.fn(async () => undefined);
    const onCannotPurchase = vi.fn(async () => undefined);
    const { app, fire } = capture();
    registerActionHandlers(app, { onCannotPurchase }, logger);
    await fire(bodyFor(SLACK_ACTIONS.cannotPurchase), respond);
    expect(onCannotPurchase.mock.calls[0][0].respond).toBe(respond);
  });
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-events-coordinator`. Expected FAIL: first case — `onCannotPurchase` called 0 times (no dispatch-map entry); second case — `expected undefined to be [Function]` (`respond` not yet threaded).
- [ ] Add `respond` to the context type. In `src/integrations/slack-events.ts`, replace the `SlackActionContext` type (lines 7-14):
```ts
export type SlackRespond = (message: Readonly<Record<string, unknown>>) => Promise<unknown>;

export type SlackActionContext = Readonly<{
  bookingId: string;
  userId: string;
  channel: string;
  ts: string;
  actionId: string;
  triggerId: string;
  respond?: SlackRespond;
}>;
```
- [ ] Add the handler slot. In `SlackActionHandlers`, after `onMarkReimbursed?:` (line 30):
```ts
  onMarkReimbursed?: SlackActionHandler;
  onCannotPurchase?: SlackActionHandler;
```
- [ ] Thread `respond` from bolt. In `registerActionHandlers`, change the `app.action` callback (lines 75-81) to destructure `respond` and attach it to the parsed context:
```ts
  app.action(/.+/, async ({ ack, body, respond }) => {
    await ack();
    const base = parseActionPayload(body as unknown as ActionPayloadShape);
    if (!base) {
      logger.warn({ event: 'slack.action.unparseable' }, 'unparseable slack action');
      return;
    }
    const parsed: SlackActionContext = { ...base, respond: respond as unknown as SlackRespond };
```
(The remaining `try { ... } catch` body already references `parsed`; the `dispatchOptionPick(handlers, parsed, idx)`, the luggage branch, and `await fn(parsed)` all now carry `respond`. Leave them unchanged.)
- [ ] Add the dispatch-map entry. In the `map` object, after the `markReimbursed` line (line 111):
```ts
        [SLACK_ACTIONS.markReimbursed]: handlers.onMarkReimbursed,
        [SLACK_ACTIONS.cannotPurchase]: handlers.onCannotPurchase,
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-events-coordinator`. Expected PASS (both new cases green; the existing `onPriceApprove`/`onMarkReimbursed` cases still green — `respond` is optional, so older `fire(body)` calls default it).
- [ ] Typecheck + commit: `pnpm -C /Users/izual/travel-agent-A typecheck` then `git -C /Users/izual/travel-agent-A add src/integrations/slack-events.ts tests/integrations/slack-events-coordinator.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(slack-events): thread respond into action ctx + dispatch coord:cannot_purchase"`.

---

## Task 8: Wire `onCannotPurchase` in `buildActionHandlers` (resume + outcome-card replace)

**Files:** Modify `src/integrations/slack-inbound.ts` (`InboundAgents.purchase` line 30, `InboundDeps` lines 33-39, imports lines 7-12, `buildActionHandlers` body + `Object.freeze` return). Test: `tests/integrations/slack-inbound.test.ts`.

- [ ] Write the failing test. In `tests/integrations/slack-inbound.test.ts`, add `detectCannotPurchase` to the purchase fake (in `buildAgentsFake`, replace lines 36-39):
```ts
    purchase: {
      detectPurchased: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
      detectCannotPurchase: vi.fn(async (): Promise<Partial<BookingState>> => ({ currentAgent: 'terminal' })),
      markReimbursed: vi.fn(async (): Promise<Partial<BookingState>> => ({})),
    },
```
Add a `slack` fake + `slack` to the `harness()` deps. Replace `harness()` (lines 93-101):
```ts
const harness = (status: string = 'Awaiting confirmation') => {
  const { db } = freshTempDb();
  const booking = insertBooking(db, sampleBooking({ status: status as never, ppApproved: 'yes' }));
  const agents = buildAgentsFake();
  const resumeBooking = vi.fn(async (): Promise<void> => undefined);
  const openView = vi.fn(async (): Promise<void> => undefined);
  const sendEmployeeDm = vi.fn(async () => ({ channel: 'D', ts: '1.1' }));
  const slack = { sendEmployeeDm };
  const handlers = buildActionHandlers({ db, agents, resumeBooking, openView, slack, logger });
  return { db, booking, agents, resumeBooking, openView, slack, handlers };
};
```
Add a case inside `describe('buildActionHandlers — coordinator decisions', ...)`:
```ts
  it('onCannotPurchase → detectCannotPurchase(default reason) + resume + replaces the coordinator card', async () => {
    const { booking, agents, resumeBooking, handlers } = harness('Awaiting purchase');
    const respond = vi.fn(async () => undefined);
    await handlers.onCannotPurchase?.({
      ...ctxFor(booking.bookingId, 'coord:cannot_purchase'),
      respond,
    });
    expect(agents.purchase.detectCannotPurchase).toHaveBeenCalledTimes(1);
    expect(agents.purchase.detectCannotPurchase.mock.calls[0][1]).toBe('coordinator could not complete purchase');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
    expect(respond).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(respond.mock.calls[0][0]);
    expect(sent).toContain('replace_original');
    expect(sent).toContain('Marked cannot-purchase');
  });
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-inbound`. Expected FAIL: TS error `'slack' does not exist in type 'InboundDeps'` and runtime `handlers.onCannotPurchase is not a function`.
- [ ] Widen `InboundAgents` + add `slack` to `InboundDeps`. In `src/integrations/slack-inbound.ts`, change the `purchase` line (line 30):
```ts
  purchase: Pick<PurchaseAgent, 'detectPurchased' | 'detectCannotPurchase' | 'markReimbursed'>;
```
Add `slack` to `InboundDeps` (after `openView?: ...` line 37):
```ts
  openView?: (triggerId: string, view: unknown) => Promise<void>;
  slack?: Pick<SlackPort, 'sendEmployeeDm'>;
```
- [ ] Add the imports. In `src/integrations/slack-inbound.ts`, add after the `PurchaseAgent` import (line 7) and after the modal import (line 12):
```ts
import type { PurchaseAgent } from '../agents/purchase/index.js';
import type { SlackPort } from './ports.js';
```
and:
```ts
import { buildEscalationEditView, parseEscalationEditView } from './slack-modal.js';
import { buildCoordinatorPurchaseOutcomeBlocks } from '../agents/purchase/blocks.js';
```
- [ ] Implement the handler. In `buildActionHandlers`, add the constant after `onEscalationEdit` (ends line 156), before the `return Object.freeze({...})`:
```ts
  const onCannotPurchase: SlackActionHandler = async (ctx) => {
    const state = loadState(ctx.bookingId);
    if (!state) {
      logger.warn(
        { event: 'slack.inbound.unknown_booking', actionId: ctx.actionId, bookingId: ctx.bookingId },
        'cannot-purchase for unknown booking — ignoring',
      );
      return;
    }
    const reason = 'coordinator could not complete purchase';
    await agents.purchase.detectCannotPurchase(state, reason);
    await resumeBooking(ctx.bookingId);
    const booking = getBookingById(db, ctx.bookingId);
    if (booking && ctx.respond) {
      await ctx.respond({
        replace_original: true,
        blocks: buildCoordinatorPurchaseOutcomeBlocks(booking, { kind: 'cannot-purchase', reason }),
      });
    }
  };
```
- [ ] Register it. In the returned `Object.freeze({...})`, after `onMarkReimbursed,` (line 171):
```ts
    onMarkReimbursed,
    onCannotPurchase,
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-inbound`. Expected PASS (new case green; existing handler tests still green — `slack` is optional, default `harness()` still passes it).
- [ ] Typecheck + commit: `pnpm -C /Users/izual/travel-agent-A typecheck` then `git -C /Users/izual/travel-agent-A add src/integrations/slack-inbound.ts tests/integrations/slack-inbound.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(slack-inbound): wire onCannotPurchase + replace coordinator card with outcome"`.

---

## Task 9: Replace the options message with the ack on a stable pick (with DM fallback)

**Files:** Modify `src/integrations/slack-inbound.ts` (import; `runPick` constant in `buildActionHandlers`; `onPickOption` registration line 161-162). Test: `tests/integrations/slack-inbound.test.ts`.

The presentation agent's `handleStablePrice` returns `{ selectedOption: fresh, currentAgent: NODE.toPurchase }` where `NODE.toPurchase === 'purchase.notifyCoordinator'` (confirmed in `src/agents/presentation/node-names.ts:3`). The inbound layer reads that returned `currentAgent` + `selectedOption` to ack. The agent itself sends no employee DM on a stable pick, so the inbound layer owns the ack; per spec it falls back to `sendEmployeeDm` when `respond` is unavailable or throws.

- [ ] Write the failing tests. In `tests/integrations/slack-inbound.test.ts`, add three cases inside `describe('buildActionHandlers', ...)`:
```ts
  const stablePick = (bookingId: string): Partial<BookingState> => ({
    selectedOption: {
      id: `summary-${bookingId}`,
      carrier: 'Iberia',
      priceUsd: 420,
      durationMinutes: 240,
      segments: 1,
      summary: 'Iberia TLV→BCN',
      departAt: null,
      arriveAt: null,
      departIata: 'TLV',
      arriveIata: 'BCN',
      carryOnIncluded: false,
      checkedBagsIncluded: false,
    },
    currentAgent: 'purchase.notifyCoordinator',
  });

  it('onPickOption on a stable pick replaces the original message with the ack', async () => {
    const { db, booking, agents, handlers } = harness();
    seedSearch(db, booking.bookingId);
    agents.presentation.applyOption.mockResolvedValueOnce(stablePick(booking.bookingId));
    const respond = vi.fn(async () => undefined);
    await handlers.onPickOption?.({
      ...ctxFor(booking.bookingId, 'flight:option_1'),
      optionIndex: 0,
      respond,
    });
    expect(respond).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(respond.mock.calls[0][0]);
    expect(sent).toContain('replace_original');
    expect(sent).toContain('Iberia');
  });

  it('onPickOption on a stable pick falls back to sendEmployeeDm when respond is absent', async () => {
    const { db, booking, agents, slack, handlers } = harness();
    seedSearch(db, booking.bookingId);
    agents.presentation.applyOption.mockResolvedValueOnce(stablePick(booking.bookingId));
    await handlers.onPickOption?.({ ...ctxFor(booking.bookingId, 'flight:option_1'), optionIndex: 0 });
    expect(slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(slack.sendEmployeeDm.mock.calls[0][1])).toContain('Iberia');
  });

  it('onPickOption on a non-stable result does NOT replace and does NOT DM', async () => {
    const { booking, agents, slack, handlers } = harness();
    agents.presentation.applyOption.mockResolvedValueOnce({ currentAgent: 'presentation.awaitReply' });
    const respond = vi.fn(async () => undefined);
    await handlers.onPickOption?.({
      ...ctxFor(booking.bookingId, 'flight:option_1'),
      optionIndex: 0,
      respond,
    });
    expect(respond).not.toHaveBeenCalled();
    expect(slack.sendEmployeeDm).not.toHaveBeenCalled();
  });
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-inbound`. Expected FAIL: `expected "respond" to be called 1 times, but got 0 times` (the current `onPickOption` runs `runAndResume`, which ignores the returned state and never calls `respond`).
- [ ] Add the import. In `src/integrations/slack-inbound.ts`, after the `buildCoordinatorPurchaseOutcomeBlocks` import (added in Task 8):
```ts
import { buildOptionPickedAckBlocks } from '../agents/presentation/blocks.js';
```
- [ ] Implement `runPick`. In `buildActionHandlers`, add after `coordinatorDecision` (ends line 106). `result.currentAgent` and `result.selectedOption` are already typed (both optional on `Partial<BookingState>`):
```ts
  const STABLE_PICK_AGENT = 'purchase.notifyCoordinator';

  const ackPick = async (
    ctx: SlackActionContext,
    blocks: readonly Readonly<Record<string, unknown>>[],
  ): Promise<void> => {
    if (ctx.respond) {
      try {
        await ctx.respond({ replace_original: true, blocks });
        return;
      } catch (err) {
        logger.warn(
          { event: 'slack.inbound.respond_failed', bookingId: ctx.bookingId, err: String(err) },
          'pick ack respond failed — falling back to DM',
        );
      }
    }
    if (deps.slack) {
      await deps.slack.sendEmployeeDm(ctx.userId, blocks, `Booking ${ctx.bookingId}: selection received`);
    }
  };

  const runPick = async (
    ctx: SlackActionContext & { optionIndex: number },
  ): Promise<void> => {
    const state = loadState(ctx.bookingId);
    if (!state) {
      logger.warn(
        { event: 'slack.inbound.unknown_booking', actionId: ctx.actionId, bookingId: ctx.bookingId },
        'pick for unknown booking — ignoring',
      );
      return;
    }
    const result = await agents.presentation.applyOption(state, ctx.optionIndex);
    await resumeBooking(ctx.bookingId);
    if (result.currentAgent !== STABLE_PICK_AGENT || !result.selectedOption) return;
    const booking = getBookingById(db, ctx.bookingId);
    if (!booking) return;
    await ackPick(ctx, buildOptionPickedAckBlocks(booking, result.selectedOption));
  };
```
- [ ] Switch the registration. In the returned `Object.freeze`, replace the `onPickOption` lines (161-162):
```ts
    onPickOption: (ctx) => runPick(ctx),
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-inbound`. Expected PASS. The existing `'onPickOption forwards the zero-based option index, then resumes'` test (line 125) still passes: the default `applyOption` fake returns `{}`, so `runPick` calls `applyOption` once with index `1`, calls `resumeBooking` once, then returns early (no `currentAgent`).
- [ ] Typecheck + commit: `pnpm -C /Users/izual/travel-agent-A typecheck` then `git -C /Users/izual/travel-agent-A add src/integrations/slack-inbound.ts tests/integrations/slack-inbound.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(slack-inbound): replace options message with ack on stable pick + DM fallback"`.

---

## Task 10: Deliver the coordinator outcome card on `Mark purchased`

**Files:** Modify `src/integrations/slack-inbound.ts` (`onMarkPurchased`, line 138-139). Test: `tests/integrations/slack-inbound.test.ts`.

Spec notification map (line 163) requires a **new outcome card** on `Awaiting purchase → Purchased`. Today `onMarkPurchased` only runs `detectPurchased` + resume; it never replaces the coordinator card.

- [ ] Write the failing test. In `tests/integrations/slack-inbound.test.ts`, replace the existing `'onMarkPurchased → detectPurchased + resume'` case (lines 175-180) with:
```ts
  it('onMarkPurchased → detectPurchased + resume + replaces the coordinator card', async () => {
    const { booking, agents, resumeBooking, handlers } = harness('Awaiting purchase');
    const respond = vi.fn(async () => undefined);
    await handlers.onMarkPurchased?.({ ...ctxFor(booking.bookingId, 'coord:mark_purchased'), respond });
    expect(agents.purchase.detectPurchased).toHaveBeenCalledTimes(1);
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
    expect(respond).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(respond.mock.calls[0][0]);
    expect(sent).toContain('replace_original');
    expect(sent).toContain('Marked purchased');
  });
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-inbound`. Expected FAIL: `expected "respond" to be called 1 times, but got 0 times`.
- [ ] Implement. In `src/integrations/slack-inbound.ts`, replace the `onMarkPurchased` definition (lines 138-139):
```ts
  const onMarkPurchased: SlackActionHandler = async (ctx) => {
    await coordinatorDecision(ctx, (s) => agents.purchase.detectPurchased(s));
    const booking = getBookingById(db, ctx.bookingId);
    if (booking && ctx.respond) {
      await ctx.respond({
        replace_original: true,
        blocks: buildCoordinatorPurchaseOutcomeBlocks(booking, { kind: 'purchased' }),
      });
    }
  };
```
(In the returned `Object.freeze`, `onMarkPurchased` is already listed at line 170 — leave that reference unchanged.)
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-inbound`. Expected PASS (new case green; all other inbound cases still green).
- [ ] Typecheck + commit: `pnpm -C /Users/izual/travel-agent-A typecheck` then `git -C /Users/izual/travel-agent-A add src/integrations/slack-inbound.ts tests/integrations/slack-inbound.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(slack-inbound): replace coordinator card with outcome on mark-purchased"`.

---

## Task 11: Cannot-purchase reason modal (views.open + view_submission)

**Files:** Modify `src/integrations/slack-modal.ts` (append helpers after line 109); Modify `src/integrations/slack-inbound.ts` (modal import; modal-open in `onCannotPurchase`; `buildCannotPurchaseSubmit`); Modify `src/index.ts` (imports lines 9, 11; register the callback after line 188). Test: `tests/integrations/slack-modal.test.ts` + `tests/integrations/slack-inbound.test.ts`.

- [ ] Write the failing modal test. In `tests/integrations/slack-modal.test.ts`, add:
```ts
import {
  CANNOT_PURCHASE_CALLBACK,
  buildCannotPurchaseView,
  parseCannotPurchaseView,
} from '../../src/integrations/slack-modal.js';

describe('cannot-purchase modal', () => {
  it('builds a modal carrying the bookingId in private_metadata', () => {
    const view = buildCannotPurchaseView('bk_9') as Record<string, unknown>;
    expect(view.callback_id).toBe(CANNOT_PURCHASE_CALLBACK);
    expect(view.private_metadata).toBe('bk_9');
  });

  it('parses the typed reason, trimming whitespace', () => {
    expect(
      parseCannotPurchaseView({
        private_metadata: 'bk_9',
        state: { values: { reason: { val: { value: '  card declined  ' } } } },
      }),
    ).toEqual({ bookingId: 'bk_9', reason: 'card declined' });
  });

  it('falls back to the default reason when empty', () => {
    expect(
      parseCannotPurchaseView({ private_metadata: 'bk_9', state: { values: {} } }),
    ).toEqual({ bookingId: 'bk_9', reason: 'coordinator could not complete purchase' });
  });
});
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-modal`. Expected FAIL: `SyntaxError ... does not provide an export named 'CANNOT_PURCHASE_CALLBACK'`.
- [ ] Implement modal helpers. In `src/integrations/slack-modal.ts`, append at end of file (after line 109). `plainText`, `textInput`, `text`, `View`, `ViewState`, `sanitizeText` are all in scope (lines 2, 9-23, 80-90):
```ts
export const CANNOT_PURCHASE_CALLBACK = 'cannot_purchase_modal';
const DEFAULT_CANNOT_PURCHASE_REASON = 'coordinator could not complete purchase';

export const buildCannotPurchaseView = (bookingId: string): View => ({
  type: 'modal',
  callback_id: CANNOT_PURCHASE_CALLBACK,
  private_metadata: bookingId,
  title: plainText('Cannot purchase'),
  submit: plainText('Record'),
  close: plainText('Cancel'),
  blocks: [textInput('reason', 'Reason (optional)', '')],
});

export type CannotPurchase = Readonly<{ bookingId: string; reason: string }>;

export const parseCannotPurchaseView = (view: ViewState): CannotPurchase => ({
  bookingId: view.private_metadata ?? '',
  reason: text(view, 'reason') ?? DEFAULT_CANNOT_PURCHASE_REASON,
});
```
- [ ] Run the modal test: `pnpm -C /Users/izual/travel-agent-A test:run slack-modal`. Expected PASS (3 new cases + the existing escalation-edit cases all green).
- [ ] Write the failing modal-open + submit tests. In `tests/integrations/slack-inbound.test.ts`, extend the Task-8 `onCannotPurchase` test to also assert the modal opens, by appending these two lines at the end of that test body:
```ts
    expect(openView).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(openView.mock.calls[0][1])).toContain('cannot_purchase_modal');
```
Then add a new describe block at the end of the file:
```ts
import { buildCannotPurchaseSubmit } from '../../src/integrations/slack-inbound.js';

describe('buildCannotPurchaseSubmit', () => {
  it('runs detectCannotPurchase with the typed reason then resumes', async () => {
    const { db, booking, agents, resumeBooking, slack } = harness('Awaiting purchase');
    const submit = buildCannotPurchaseSubmit({ db, agents, resumeBooking, slack, logger });
    await submit({
      private_metadata: booking.bookingId,
      state: { values: { reason: { val: { value: 'card declined' } } } },
    });
    expect(agents.purchase.detectCannotPurchase).toHaveBeenCalledTimes(1);
    expect(agents.purchase.detectCannotPurchase.mock.calls[0][1]).toBe('card declined');
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });
});
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-inbound`. Expected FAIL: the modal-open assertion fails (`expected "openView" to be called 1 times, but got 0 times`) and `does not provide an export named 'buildCannotPurchaseSubmit'`.
- [ ] Implement the modal-open + submit. In `src/integrations/slack-inbound.ts`, extend the modal import (line 12):
```ts
import {
  buildEscalationEditView,
  parseEscalationEditView,
  buildCannotPurchaseView,
  parseCannotPurchaseView,
} from './slack-modal.js';
```
Add the modal open inside `onCannotPurchase`, immediately before the handler's closing brace (after the `ctx.respond` block from Task 8):
```ts
    if (deps.openView && ctx.triggerId) {
      await deps.openView(ctx.triggerId, buildCannotPurchaseView(ctx.bookingId));
    }
```
Append the exported submit builder after `buildEscalationEditSubmit` (end of file, after line 193):
```ts
export const buildCannotPurchaseSubmit =
  (deps: InboundDeps): SlackViewHandler =>
  async (view: unknown): Promise<void> => {
    const parsed = parseCannotPurchaseView(view as Parameters<typeof parseCannotPurchaseView>[0]);
    const booking = getBookingById(deps.db, parsed.bookingId);
    if (!booking) {
      deps.logger.warn(
        { event: 'slack.view.unknown_booking', bookingId: parsed.bookingId },
        'cannot-purchase submit for unknown booking — ignoring',
      );
      return;
    }
    await deps.agents.purchase.detectCannotPurchase(initialBookingState(booking), parsed.reason);
    await deps.resumeBooking(parsed.bookingId);
  };
```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-A test:run slack-inbound slack-modal`. Expected PASS.
- [ ] Register the callback at boot. In `src/index.ts`, extend the inbound import (line 9):
```ts
import { buildActionHandlers, buildEscalationEditSubmit, buildCannotPurchaseSubmit } from './integrations/slack-inbound.js';
```
extend the modal import (line 11):
```ts
import { ESCALATION_EDIT_CALLBACK, CANNOT_PURCHASE_CALLBACK } from './integrations/slack-modal.js';
```
pass `slack: slackPort` into `buildActionHandlers` (replace lines 178-182). `slackPort` is in scope inside `if (slackApp)` (built at lines 149-151):
```ts
    registerActionHandlers(
      slackApp,
      buildActionHandlers({ db, agents, resumeBooking, openView, slack: slackPort, logger }),
      logger,
    );
```
and after the existing `registerViewSubmitHandler(... ESCALATION_EDIT_CALLBACK ...)` block (lines 183-188) add:
```ts
    registerViewSubmitHandler(
      slackApp,
      CANNOT_PURCHASE_CALLBACK,
      buildCannotPurchaseSubmit({ db, agents, resumeBooking, slack: slackPort, logger }),
      logger,
    );
```
- [ ] Run the full type check: `pnpm -C /Users/izual/travel-agent-A typecheck`. Expected: exit 0 (`agents` is the full `AgentNodes`, whose `purchase: PurchaseAgent` now satisfies the widened `InboundAgents.purchase`; `slackPort` is `SlackPort | undefined`, which satisfies the optional `slack?: Pick<SlackPort, 'sendEmployeeDm'>`).
- [ ] Commit: `git -C /Users/izual/travel-agent-A add src/integrations/slack-modal.ts src/integrations/slack-inbound.ts src/index.ts tests/integrations/slack-modal.test.ts tests/integrations/slack-inbound.test.ts && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "feat(slack): cannot-purchase reason modal (views.open + view_submission)"`.

---

## Task 12: PII/secrets audit + full verification before completion

**Files:** No source change unless the audit finds an issue. Touched Slack send paths to audit: `src/agents/presentation/blocks.ts`, `src/agents/purchase/blocks.ts`, `src/agents/purchase/standard.ts`, `src/agents/compliance/coordinator.ts`, `src/integrations/slack-blocks.ts`, `src/integrations/slack-events.ts`, `src/integrations/slack-inbound.ts`, `src/integrations/slack-modal.ts`.

- [ ] **Invoke the `secrets-and-pii-auditor` subagent** over the touched Slack send paths above. Required checks: no payment-card data anywhere; no passport data beyond ISO-2 `passportCountry`; the coordinator purchase card still keeps card + passport off-system (`buildCoordinatorPurchaseBlocks` text `'Please enter card + passport off-system to complete the purchase.'` unchanged at `src/agents/purchase/blocks.ts:57`); the new ack/outcome/not-purchased/cancelled blocks carry only carrier/route/price/destination/reason — no card or passport fields; the cannot-purchase audit `details` is `{ reason }` only. If the auditor flags anything, fix it (failing test first, per TDD) and re-run before proceeding.
- [ ] Run the full type check: `pnpm -C /Users/izual/travel-agent-A typecheck`. Expected: exit 0, no output.
- [ ] Run the full suite: `pnpm -C /Users/izual/travel-agent-A test:run`. Expected: all test files PASS — in particular `state-machine.test`, `slack-blocks-coordinator`, `slack-events-coordinator`, `slack-inbound`, `slack-modal`, `purchase`, `presentation`, `compliance`. Paste the final summary lines (`Test Files NN passed (NN)` / `Tests NNN passed (NNN)`).
- [ ] **Invoke `superpowers:verification-before-completion`**: confirm both commands above were run and their pasted output shows zero failures before claiming the track done. Evidence before assertions.
- [ ] If (and only if) the audit or verification produced fixes, commit them: `git -C /Users/izual/travel-agent-A add -A && git -C /Users/izual/travel-agent-A commit --no-gpg-sign -m "chore(slack-feedback): address PII audit + verification fixes"`. Otherwise this task adds no commit.
