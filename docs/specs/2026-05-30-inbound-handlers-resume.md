# Spec — Inbound Slack Handlers + Status-Driven Resume (P0)

**Date:** 2026-05-30 · **Status:** design approved (variant A) · **Depends on:** agent-deps wiring (PR #20, merged)

## Problem

The deps-wiring slice made the outbound DM real (verified live: a booking now sends a real "Trip confirmation" DM with Confirm / Change details / Not attending buttons). But **inbound events reach nothing**: `registerActionHandlers` / `registerMessageHandler` / `wireGlobalErrorHandler` (`src/integrations/slack-events.ts`) exist and are tested but are never called in `boot()`, and the graph parks at its `*.awaitReply` nodes with no re-entry. So clicking a button does nothing — a booking can't advance past the first DM.

## Goal

Register the Slack inbound handlers in `boot()` (when `SKIP_SLACK=false`) and route each **employee button click** to the right agent reply-method, then **resume the graph**. After this slice, clicking **Confirm** drives `Searching → search → compliance → presentation` (options DM), **pick option** drives `→ Awaiting purchase → purchase.notifyCoordinator`, etc.

## Design — variant A: status-driven re-entry (no LangGraph checkpointer)

The graph's `orchestrator` routes by `booking.status`; agent reply-methods (`handleReply`, `detectPurchased`, …) update status **outside** the graph. So "resume" is just **re-entering the graph from `orchestrator`** after a reply-method changes the status:

```
button click → app.action handler → agent reply-method (status changes in DB)
            → resumeBooking(bookingId) = reload booking + graph.invoke(initialBookingState(booking))
            → orchestrator routes by NEW status → next node runs → parks again
```

A single **`resumeBooking(bookingId): Promise<void>`** helper (reload + `graph.invoke`) is the only re-entry point, shared by every handler. This fits the existing architecture, needs no checkpointer, and is low-risk.

## Scope — this slice (deterministic employee buttons only)

`SLACK_ACTIONS` (`slack-blocks.ts`) defines only **employee** buttons; clicks arrive via `app.action` (Socket-Mode interactivity — **no extra scopes / no Messages tab needed**). Wire the deterministic ones:

| Button | Handler → agent method | Resulting status |
|---|---|---|
| Confirm | `confirmation` → confirm intent | `Searching` → resume drives search/compliance/presentation |
| Not attending | `confirmation` → decline intent | `Declined by employee` (terminal) |
| Pick option N | `presentation` → option intent (index N) | re-confirm / `Awaiting purchase` |
| I'll book myself | `presentation` → self_book intent | `Self-purchase — awaiting receipt` |

Each handler: parse the action payload (`bookingId` is the button `value`), load the booking, apply the intent, `resumeBooking`.

## Out of scope → next slice ("inbound free-text + coordinator")

- **Change details** and **None of these** — these imply **free-text** follow-up (the `modify` intent needs which fields; `none` needs the free text). Needs the agents' LLM parse path + the **Messages tab enabled** in the Slack app (the live test showed *"Sending messages to this app has been turned off"*). 
- **Free-text DM replies** in general (`registerMessageHandler` / `message.im` + `im:history`).
- **Receipt upload** (text/image) → `purchase.parseReceipt`.
- **Coordinator decisions** (price/visa approve/decline) — there are **no coordinator buttons** in `SLACK_ACTIONS`; these arrive as messages in the coordinator **channel**, needing channel-message events + `channels:history`. → its own slice.

## Key open decision (resolve at implementation)

`confirmation.handleReply(state, {text, slackMessageTs})` and `presentation.handleReply(...)` take **free text** and parse intent via the LLM. Buttons give a **known, deterministic** intent — re-deriving it through the LLM is wasteful and can misfire. Two options:

- **(rec) Add direct-intent entry points** to the agents — e.g. `confirmation.applyConfirm/applyDecline(state)`, `presentation.applyOption(state, idx)/applySelfBook(state)` — that run the existing branch logic without the LLM. Deterministic; small additions to the agent modules; keeps `handleReply` for the free-text slice.
- **(alt) Synthesize canonical text per button** (`"confirm"`, `"not attending"`, …) and reuse `handleReply`. Zero agent-API change, but one LLM call per click + tiny misclassification risk.

Lean toward the direct-intent path for buttons; finalize in the plan.

## Components / files

- `src/integrations/slack-inbound.ts` (new) — build the `SlackActionHandlers` from `{db, agents, resumeBooking, queries, logger}`; each handler maps a parsed action → agent method → `resumeBooking`.
- `src/index.ts` — when `SKIP_SLACK=false`, after the Slack app is built: define `resumeBooking` (closes over the compiled graph + db), then `registerActionHandlers(slackApp, buildActionHandlers(...), logger)` + `wireGlobalErrorHandler(slackApp, logger)`. (`registerMessageHandler` deferred to the free-text slice.)
- (decision-dependent) small direct-intent additions to `src/agents/confirmation/*` and `src/agents/presentation/*`.

## Testing (TDD)

- `tests/integrations/slack-inbound.test.ts` — each handler, given a fake `agents` + seeded `:memory:` booking, calls the right agent method and then `resumeBooking`; idempotent on repeat clicks (reuse the `slackMessageTs` dedupe).
- An e2e-style graph test: seed `Awaiting confirmation`, fire the "confirm" handler, assert the booking reaches `Searching` and the graph re-entry advances it (search DM seam fires) — mirroring `tests/graph/wired-e2e.test.ts`.
- Resume helper test: `resumeBooking` reloads + invokes and is a no-op-safe when the booking is terminal.

## Slack app settings needed (for the later free-text slice, not this one)
Enable **App Home → Messages Tab** and *"Allow users to send Slash commands and messages from the messages tab"*, and add bot scope **`im:history`** + event **`message.im`** — so `registerMessageHandler` receives DM text.
