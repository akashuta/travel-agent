# Spec — Inbound free-text DM replies (employee) + receipt upload

**Date:** 2026-05-30 · **Status:** design approved · **Depends on:** inbound buttons/resume (PR #22), Sheets intake/sync (PR #23)

## Problem

PR #22 wired **button** clicks (`registerActionHandlers`) and the graph resume, but employees can
also reply in **free text** ("yes, looks good", "option 2", "I'll book myself") and upload a
**receipt** (text or image) for self-purchase. The agent reply-methods already exist and parse via
the LLM — `confirmation.handleReply`, `presentation.handleReply`, `purchase.parseReceipt` — but
`registerMessageHandler` (`slack-events.ts`) is implemented yet **never called in `boot()`**, so a
typed DM reaches nothing and a self-purchase booking can never collect its receipt.

## Goal

Wire `registerMessageHandler` in `boot()` (when `SKIP_SLACK=false`) and route each employee DM to
the right agent reply-method by the booking's current status, then resume the graph:

| Booking status | DM routed to | Notes |
|---|---|---|
| `Awaiting confirmation` | `confirmation.handleReply(state, {text, slackMessageTs})` | confirm / decline / modify (LLM) |
| `Awaiting employee` | `presentation.handleReply(state, {text, slackMessageTs})` | option / self_book / none / decline (LLM) |
| `Self-purchase — awaiting receipt` | `purchase.parseReceipt(state, input)` | `input.kind='image'` if a file is attached, else `'text'` |

Image receipts are downloaded server-side from Slack (private files) and passed to the LLM as
base64 — Anthropic cannot fetch a Slack `url_private` (needs the bot token), and the receipt must
stay private (no public URL).

## Design (decisions locked)

**Single message handler, status-routed.** A new `buildMessageHandler` consumes a parsed
`SlackMessageContext`, finds the sender's active (non-terminal) booking via
`listBookingsByEmployee`, picks the one in a reply-expecting status, routes to the matching
agent method, then calls `resumeBooking(bookingId)`. A DM with no matching booking is a logged
no-op. Idempotency on repeat sends is already handled inside each reply-method via the
`slackMessageTs` parse-attempt dedupe.

**Image receipts: download → base64.** `ReceiptInput`/`ParseReceiptInput` image variant changes
its `url` field to `data` (base64). The inbound layer downloads the Slack file (with the bot
token, `files:read`) and hands base64 bytes to `purchase.parseReceipt`; the LLM port
(`receipt.ts`) sends an Anthropic image block with `source: { type: 'base64', media_type, data }`.
The existing size/MIME validation (`MAX_IMAGE_BYTES`, `ALLOWED_IMAGE_MIME`) is unchanged. The LLM
stays Slack-agnostic — it never sees a URL or token.

**Active-booking selection.** Among an employee's non-terminal bookings, route only if exactly one
is in a reply-expecting status (`Awaiting confirmation`, `Awaiting employee`,
`Self-purchase — awaiting receipt`); pick the most recently updated if several match. Otherwise log
and ignore (the agent guards also no-op on status drift, so a stale route is harmless).

## Components / files

- `src/integrations/slack-events.ts` — extend `parseMessageEvent` to accept `subtype === 'file_share'`
  and capture `files: readonly { urlPrivate; mimeType; bytes }[]` on `SlackMessageContext` (still
  drop bot messages and non-`im` channels).
- `src/integrations/slack-files.ts` (new) — `buildSlackFiles(botToken)` → `download(urlPrivate):
  Promise<{ data: string; mimeType: string; bytes: number }>` using `fetch` with
  `Authorization: Bearer <botToken>`; returns base64.
- `src/integrations/slack-inbound-messages.ts` (new) — `buildMessageHandler({ db, agents,
  resumeBooking, slackFiles, logger }): SlackMessageHandler`. Status-routes and resumes.
- `src/integrations/ports.ts` — `ReceiptInput` image variant: `url` → `data` (base64).
- `src/agents/purchase/self-parse-receipt.ts` — `ParseReceiptInput` image variant: `url` → `data`;
  `toReceiptInput` passes `data`.
- `src/integrations/llm/intents/receipt.ts` — image block `source: { type: 'base64', media_type:
  input.mimeType, data: input.data }`.
- `src/index.ts` — when `slackApp`: build `slackFiles` from `env.SLACK_BOT_TOKEN`, then
  `registerMessageHandler(slackApp, buildMessageHandler({ db, agents, resumeBooking, slackFiles, logger }), logger)`.

## Agent reply-methods (already implemented — reused, not changed)

- `confirmation.handleReply(state, { text, slackMessageTs })` → confirm/decline/modify branches.
- `presentation.handleReply(state, { text, slackMessageTs })` → option/self_book/none/decline.
- `purchase.parseReceipt(state, ParseReceiptInput)` → text or image; transitions to
  `Self-purchased — awaiting reimbursement` on success, escalates after 2 parse failures.

`InboundAgents` (slack-inbound.ts) is extended to also expose these three `handleReply`/
`parseReceipt` methods (it currently exposes only the direct-intent button methods).

## Slack app settings (operator must enable — not code)

App Home → **Messages Tab** + "Allow users to send messages from the messages tab"; bot scopes
**`im:history`** and **`files:read`**; event subscription **`message.im`**.

## Out of scope (later slices)

- Coordinator buttons + coordinator-channel handler (slice 3).
- Real Gmail sending (kept stubbed until the end).
- Non-`im` channel messages; thread replies semantics beyond the existing `threadTs` passthrough.

## Testing (TDD)

- `buildSlackFiles.download` — `fetch` mocked: returns base64 `data` + `mimeType` + `bytes`;
  non-OK response → throws.
- `parseMessageEvent` — `file_share` with a `files` array is parsed (text optional); bot/`subtype`
  (non-file_share)/non-`im` still dropped.
- `receipt.ts` — image path builds an Anthropic `base64` source block (update existing image test
  from `url` to `data`); text path unchanged; size/MIME validation still rejects oversize/bad MIME.
- `buildMessageHandler` — each reply-expecting status routes to the right method and calls
  `resumeBooking` once; `Self-purchase — awaiting receipt` + a file → downloads and calls
  `parseReceipt({kind:'image', data})`; same status text-only → `parseReceipt({kind:'text'})`;
  no active booking → no-op (fake agents + `:memory:` db + fake slackFiles).
- e2e — seed `Awaiting confirmation`, fire the handler with "yes" (LLM fake → confirm), assert the
  booking advances past `Awaiting confirmation` and the graph re-entry runs (mirrors
  `tests/graph/inbound-resume-e2e.test.ts`).
