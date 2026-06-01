# Spec — Slack flight-selection feedback loop (employee acks + coordinator decline)

> **Status:** Design approved 2026-06-01 · **Owner:** Artem · **Scope source:** this spec.
> Companion plan: `docs/plans/2026-06-01-slack-flight-feedback.md`.
> **Track:** A (of two parallel tracks; B = `2026-06-01-frontend-redesign.md`). Independent files.

## 1. Problem

When an employee picks a flight option in their Slack DM, the happy path is a **silent dead-end**:

- `presentation/option-branch.ts:handleStablePrice()` transitions `Awaiting employee → Awaiting
  purchase`, updates the DB + Sheets, and routes to `purchase.notifyCoordinator` — but sends the
  employee **no message**. The original options message is left untouched (buttons still clickable),
  and `purchase.notifyCoordinator` (`agents/purchase/standard.ts`) DMs **only the coordinator**.
- The employee therefore sees "nothing happens on the UI" until — possibly hours later — the
  coordinator clicks **🎫 Mark purchased** and `purchase.detectPurchased` finally DMs them.
- There is **no path for "not purchased"**: `buildCoordinatorPurchaseBlocks` has only a
  *Mark purchased* button, and `state-machine.transitions.ts` allows `Awaiting purchase → {Purchased}`
  **only**. If the coordinator can't buy, the booking dead-ends with no employee notification.
- Coordinator gets **no confirmation** that their click was recorded.

## 2. Goals

Close the feedback loop so both the traveler and the coordinator always know the state:

1. **Immediate acknowledgment** to the employee the moment they pick an option (happy path):
   the original options message is **replaced** with a "selection received → sent to coordinator,
   please wait" card (buttons removed, chosen option marked ✅).
2. **"Cannot purchase" decision** for the coordinator: an explicit button that records a negative
   outcome and **notifies the employee** ("not purchased yet — reason — next steps").
3. **Coordinator confirmation** after either decision (purchased / cannot-purchase): the
   coordinator card is updated to show the recorded outcome (stale button removed).
4. **Cancellation notice** to the employee whenever a booking reaches `Cancelled`, so the
   "purchased / not purchased" loop always terminates with a user-visible message.

## 3. Non-goals / out of scope (YAGNI)

- **No centralized transition→notification engine.** Notifications stay inline at the agent
  transition sites (matching the current code); we only *document* the notification map for a
  possible future refactor. (Approach A2 rejected — too invasive for this scope.)
- **No new DB columns / message-ref persistence.** Original-message updates use the Slack
  interaction payload (`body.channel`, `body.message.ts`, `respond`) already available in the
  action handler — nothing is stored.
- **No price/visa-flag approval notifications to the employee** (separate concern; this spec is the
  purchase decision loop only). Documented as a future touchpoint, not built.
- **No card-data / passport handling** changes — the coordinator card already keeps card + passport
  off-system; we preserve that exactly (domain rule #1, #2).
- **No change to the self-purchase / reimbursement path.**

## 4. Confirmed decisions (2026-06-01)

| Decision | Choice |
|---|---|
| Notification architecture | **A1** — inline at agent transition points (no engine) |
| Ack delivery on pick | **Replace the original options message** via `respond({replace_original:true})` (fallback: new DM) — single action both removes stale buttons and acknowledges |
| "Not purchased" mechanism | **Explicit coordinator button "⚠️ Cannot purchase"** (`coord:cannot_purchase`) |
| State-machine target for cannot-purchase | **`Awaiting purchase → Escalated`** (new edge) — preserves re-search/cancel flexibility; Escalated already → {Searching, Cancelled} |
| Reason capture | **Two-step:** (1) button → default reason "coordinator could not complete purchase"; (2) layer a Slack **modal** (`views.open` + `view_submission`) to capture a short free-text reason |
| Coordinator confirmation | **Update the coordinator card** (replace) to show outcome + remove the acted button |
| Employee notice on Cancelled | **Always DM** the employee on transition into `Cancelled` |

## 5. Architecture

No new service. We extend the existing Slack interaction wiring (the same mechanism documented in
`docs/specs/2026-05-30-coordinator-decisions.md`) and add one state-machine edge.

```
EMPLOYEE picks option  (Slack button flight:option_N)
  slack-events.ts (action handler)  ── has body.channel, body.message.ts, respond, client ──┐
    → onPickOption → runAndResume → presentation.applyOption → handleOption                  │
        → handleStablePrice: transition Awaiting employee → Awaiting purchase (unchanged)    │
  on success, the INBOUND layer replaces the original message ◄───────────────────────────--┘
    respond({replace_original:true, blocks: buildOptionPickedAckBlocks(chosen)})
    → resumeBooking → purchase.notifyCoordinator (coordinator card, unchanged)

COORDINATOR clicks  ⚠️ Cannot purchase  (coord:cannot_purchase)
    → buildActionHandlers handler → purchase.detectCannotPurchase(state, reason)
        → transition Awaiting purchase → Escalated  (NEW edge)
        → DM employee: buildEmployeeNotPurchasedBlocks(reason)
    → update coordinator card (outcome recorded)
    [step 2] open modal for reason → view_submission → same handler with typed reason

ANY → Cancelled
    → employee DM: buildEmployeeCancelledBlocks(reason)   (close the loop)
```

**Purity preserved:** agent methods stay pure and emit side-effects only via `deps.slack.*`. The
**original-message replacement** (which needs the Slack interaction context) happens in the
inbound/events layer, not inside the pure agent — consistent with where `ack()`/`respond` already
live (`slack-events.ts`).

## 6. Components / files

All functional (no classes/mutations), ≤200 lines/file, exact-pinned deps, no inline comments.

### Block builders
- **`src/agents/presentation/blocks.ts`** — add `buildOptionPickedAckBlocks(b, chosen)`:
  "✅ Selected: {carrier}, {route}, {price}. Sent to the travel coordinator for approval —
  we'll let you know once it's purchased (or if it can't be)." No buttons.
- **`src/agents/purchase/blocks.ts`** —
  - add `buildEmployeeNotPurchasedBlocks(b, reason)`: "⚠️ Your flight for {dest} couldn't be
    purchased. Reason: {reason}. The travel coordinator will follow up / we'll re-search."
  - add `buildCoordinatorPurchaseOutcomeBlocks(b, outcome)`: a read-only card replacing the
    actioned coordinator card ("✅ Marked purchased" / "⚠️ Marked cannot-purchase: {reason}").
  - add the **"⚠️ Cannot purchase"** button to `buildCoordinatorPurchaseBlocks` alongside
    *Mark purchased* (via the existing `buildCoordinatorActions`/`actionsRow` helper).
- **`src/integrations/slack-blocks.ts`** — add `coord:cannot_purchase` to `SLACK_ACTIONS`; extend
  `buildCoordinatorActions(kind, bookingId)` for the purchase card's two buttons.
- **`src/agents/presentation/blocks.ts`** + **`src/agents/.../cancelled` site** — add
  `buildEmployeeCancelledBlocks(b, reason)` and emit it wherever a booking transitions to
  `Cancelled` (coordinator price/visa decline already exists — add the **employee** DM there).

### Agent methods
- **`src/agents/purchase/standard.ts`** —
  - `buildDetectCannotPurchase(deps)`: loads booking, `stateMachine.transition(Awaiting purchase →
    Escalated, reason)`, appends audit `{step:'coordinator', action:'cannot-purchase'}`, DMs the
    employee `buildEmployeeNotPurchasedBlocks`, returns `{currentAgent: NODE.terminal}`.
  - `buildDetectPurchased` (existing): after the employee DM, additionally signal the inbound layer
    to update the coordinator card (return enough for the handler to post the outcome card).
- **`src/agents/index.ts` / purchase index** — export `detectCannotPurchase` on the purchase agent.

### State machine
- **`src/services/state-machine.transitions.ts`** — add edge `Awaiting purchase → Escalated` to
  `EDGES`. Reviewed by the **`state-machine-reviewer`** subagent. Audit is written automatically by
  `state-machine.ts`; Sheets sync fires automatically. `Escalated → {Searching, Cancelled}` already
  exists, so the coordinator can later re-search or cancel.

### Inbound wiring
- **`src/integrations/slack-action-ids.ts`** — `coord:cannot_purchase` constant.
- **`src/integrations/slack-events.ts`** — `SlackActionHandlers` += `onCannotPurchase`; dispatch map
  += `coord:cannot_purchase`. For the **employee pick** path, capture `respond`/`body` and, on a
  successful stable-price selection, call `respond({replace_original:true, blocks:
  buildOptionPickedAckBlocks(chosen)})` (fallback to `sendEmployeeDm` on failure).
- **`src/integrations/slack-inbound.ts`** — `buildActionHandlers` += `onCannotPurchase` →
  `coordinatorDecision`-style: `agents.purchase.detectCannotPurchase(state, reason)` then resume;
  after success, replace the coordinator card with `buildCoordinatorPurchaseOutcomeBlocks`.
  `InboundAgents.purchase` already includes purchase methods (from PR #25) — widen to add
  `detectCannotPurchase`.

### Reason modal (step 2)
- **`src/integrations/slack-events.ts`** — on `coord:cannot_purchase`, `client.views.open(trigger_id,
  cannotPurchaseModal(bookingId))`; register a `view_submission` handler that reads the reason and
  calls the same `onCannotPurchase` path. If modal infra is deemed heavy, ship step 1 (default
  reason) first; the modal is additive and does not change the transition/notification code.

## 7. Testing (TDD)

- **Unit (Vitest):** every new block builder (snapshot/shape); `detectCannotPurchase` transitions
  and DMs (mock `deps.slack` + `deps.stateMachine`); `Awaiting purchase → Escalated` is a valid
  edge and `Awaiting purchase → <other>` still rejected; employee DM fires on `Cancelled`.
- **Inbound:** `onCannotPurchase` dispatches by action_id and resumes; the pick handler calls
  `respond({replace_original:true})` on stable price and falls back to a DM on `respond` failure.
- **No-regression:** existing `detectPurchased` happy path still DMs the employee + email.
- **`secrets-and-pii-auditor`** on all touched Slack send paths (no card data; passport only ISO-2).
- **`superpowers:verification-before-completion`** before claiming done: run `pnpm typecheck` +
  `pnpm test:run`, paste output.

## 8. Notification map (documented; basis for future A2 refactor)

| Transition | Employee | Coordinator |
|---|---|---|
| pick → Awaiting purchase | **NEW** replace-original ack | (unchanged) purchase card |
| Awaiting purchase → Purchased | purchased DM + email (existing) | **NEW** outcome card |
| Awaiting purchase → Escalated (cannot-purchase) | **NEW** not-purchased DM | **NEW** outcome card |
| any → Cancelled | **NEW** cancelled DM | (existing decline card where applicable) |

## 9. Out of scope / future

- Employee notification when coordinator **approves** a price/visa flag ("your booking is moving
  forward") — separate touchpoint, not built here.
- Coordinator DM failure handling (deleted channel) — logged today; hardening deferred.
- Timeout/SLA on `Awaiting purchase` (coordinator inaction) — no timeout configured today; deferred.
