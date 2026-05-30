# Spec — Coordinator decision buttons (price / visa / purchase / reimbursement)

**Date:** 2026-05-30 · **Status:** design approved · **Depends on:** inbound buttons/resume (PR #22), Sheets (PR #23), free-text (PR #24), `loadPersistedFlightOptions` (PR #24)

## Problem

The coordinator (HR) is notified in the shared Slack channel for four decisions, but the channel
cards are **text-only** and there is **no inbound path** to the agent methods that already
implement those decisions:

- `compliance.handleCoordinatorPriceResponse(state, 'approve'|'decline')` — Price flag.
- `compliance.handleCoordinatorVisaResponse(state, 'approve'|'decline')` — Visa escalation.
- `purchase.detectPurchased(state)` — mark a coordinator-bought ticket Purchased.
- `purchase.markReimbursed(state)` — mark a self-purchase reimbursed → Purchased.

`SLACK_ACTIONS` has only employee buttons; the coordinator cards (`coordinatorPriceBlocks`,
`buildCoordinatorVisaBlocks`, `buildCoordinatorPurchaseBlocks`, `buildReceiptParsedBlocks`) carry
no buttons. So a Price-flag / Visa-escalation / Awaiting-purchase / Awaiting-reimbursement booking
dead-ends until a human intervenes out of band.

## Goal

Add coordinator **buttons** to the four channel cards and route each click (via the already-wired
`registerActionHandlers` / `app.action`) to the matching agent method, then resume the graph. No
new Slack scopes, no LLM, no channel free-text.

| Card | Button(s) | action_id | Agent call |
|---|---|---|---|
| Price flag | Approve / Decline | `coord:price_approve` / `coord:price_decline` | `compliance.handleCoordinatorPriceResponse(state, decision)` |
| Visa escalation | Approve / Decline | `coord:visa_approve` / `coord:visa_decline` | `compliance.handleCoordinatorVisaResponse(state, decision)` |
| Ready for purchase | Mark purchased | `coord:mark_purchased` | `purchase.detectPurchased(state)` |
| Receipt parsed | Mark reimbursed | `coord:mark_reimbursed` | `purchase.markReimbursed(state)` |

Every button's `value` is the `bookingId`.

## Design (decisions locked)

**Buttons + app.action.** Coordinator decisions are deterministic, so they reuse the employee-button
mechanism: `registerActionHandlers(app, …)` already dispatches `app.action(/.+/)` by `action_id`.
We add the six coordinator `action_id`s to `SLACK_ACTIONS`, attach buttons to the four card
builders, extend `SlackActionHandlers` + the dispatch map, and implement the handlers in
`buildActionHandlers` (the same builder used for employee buttons). `InboundAgents` gains
`compliance` (price/visa response) and `purchase` (detectPurchased/markReimbursed).

**Decline / mark-purchased / mark-reimbursed → plain resume.** These land on terminal-ish states and
the agent methods send their own Slack/email side effects:
- decline → `Cancelled` (the method DMs the cancel notice); resume routes `Cancelled` → `terminal`.
- detectPurchased / markReimbursed → `Purchased` (the methods send the confirmation email + DM
  directly); resume routes `Purchased` → `terminal`.

So the handler is: load booking → `initialBookingState` → call the agent method → `resumeBooking`.

**Approve → present options (the one non-trivial path).** A price/visa **approve** that clears
compliance transitions the booking to `Awaiting employee` and the agent method returns
`currentAgent: 'presentation.send'`. But the orchestrator routes `Awaiting employee` →
`presentation.awaitReply` (a park node), so a plain `resumeBooking` would **not** send the options
DM. Therefore the approve handler inspects the agent method's returned `currentAgent`:

- if `'presentation.send'` → reconstruct options via `loadPersistedFlightOptions(db, bookingId)`
  (from PR #24) and call `presentation.send({ ...state, flightOptions })` to send the options DM
  (it also reschedules the employee reminder/escalation jobs and parks at `Awaiting employee`). If
  the reconstruction yields no options (should not happen — a search ran before the escalation),
  log and fall back to `resumeBooking`.
- otherwise (visa-escalation card already sent by `runVisaStep`, or `Escalated`, or `Cancelled`) →
  `resumeBooking`.

`recommendation` and `visaStatus` are graph-state (not persisted), so the re-sent options DM has an
empty recommendation and no visa note — acceptable; the option list itself is intact.

Rejected: (B) sending options from inside compliance (couples compliance↔presentation); (C) a
general "resume from a specific node" graph change (too invasive).

## Components / files

- `src/integrations/slack-blocks.ts` — add the six coordinator `action_id`s to `SLACK_ACTIONS`; add
  an exported `buildCoordinatorActions(kind, bookingId)` helper returning the right `actions` block
  (reusing the existing `actionsRow` builder).
- `src/agents/compliance/check.ts` — append the price-card buttons to `coordinatorPriceBlocks`.
- `src/agents/compliance/coordinator-visa.ts` — append the visa-card buttons to `buildCoordinatorVisaBlocks`.
- `src/agents/purchase/blocks.ts` — append the buttons to `buildCoordinatorPurchaseBlocks`
  (mark-purchased) and `buildReceiptParsedBlocks` (mark-reimbursed).
- `src/integrations/slack-events.ts` — `SlackActionHandlers` += the six handlers; the dispatch map
  in `registerActionHandlers` += the six `action_id`s.
- `src/integrations/slack-inbound.ts` — `InboundAgents` += `compliance` (Pick handleCoordinator*)
  + `purchase` (Pick detectPurchased/markReimbursed); `buildActionHandlers` += the six handlers,
  with the approve→present handling above.
- `src/index.ts` — no change beyond passing the already-available `agents` (full `AgentNodes`
  satisfies the widened `InboundAgents`).

## Out of scope

- Coordinator free-text in the channel (decisions are buttons only).
- Capturing a booking link / PNR when marking purchased (buttons only; a later free-text slice).
- Real Gmail sending (kept stubbed).

## Testing (TDD)

- Card builders: each of the four cards includes the expected button `action_id`(s) with
  `value === bookingId` (assert on the block JSON).
- `buildActionHandlers` (fake agents + `:memory:` booking):
  - `onPriceDecline` → `handleCoordinatorPriceResponse(state,'decline')` + `resumeBooking`.
  - `onVisaDecline` → `handleCoordinatorVisaResponse(state,'decline')` + `resumeBooking`.
  - `onMarkPurchased` → `detectPurchased(state)` + `resumeBooking`.
  - `onMarkReimbursed` → `markReimbursed(state)` + `resumeBooking`.
  - `onVisaApprove` when the method returns `currentAgent:'presentation.send'` → calls
    `presentation.send` (with reconstructed flightOptions), NOT a plain resume; when it returns
    anything else → `resumeBooking`.
  - missing booking → safe no-op.
- `registerActionHandlers`: a `coord:*` action_id dispatches to the matching handler (extend the
  existing slack-events action test).
- e2e (real agents, fake ports, `:memory:`): seed `Visa escalation` with a persisted search, fire
  `onVisaApprove` → booking reaches `Awaiting employee` and `slack.sendEmployeeDm` (options DM) is
  called; seed `Awaiting purchase`, fire `onMarkPurchased` → `Purchased`.
