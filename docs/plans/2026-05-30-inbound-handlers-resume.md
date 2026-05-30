# Inbound Slack Handlers + Resume — Implementation Plan

> **For next session.** REQUIRED SUB-SKILL: superpowers:test-driven-development per task. Steps use checkbox (`- [ ]`).

**Goal:** Register employee button handlers in `boot()` and resume the graph (status-driven re-entry) so clicking **Confirm** drives `search → compliance → presentation`, etc.

**Architecture:** `resumeBooking(id)` = reload booking + `graph.invoke(initialBookingState(booking))`; the orchestrator routes by the new status. Button handlers apply a **deterministic** intent (no LLM) then call `resumeBooking`.

Spec: `docs/specs/2026-05-30-inbound-handlers-resume.md`. Scope: deterministic employee buttons only (Confirm / Not attending / Pick option / I'll book myself). Free-text replies, Change-details, None-of-these, receipts, coordinator decisions → a later slice.

---

### Task 1: `resumeBooking` helper

**Files:** Create `src/graph/resume.ts`; Test `tests/graph/resume.test.ts`.

- [ ] **RED:** with a seeded `:memory:` booking at `Searching`, a graph built from `assembleAgentDeps` (fake ports) + a real transition, `resumeBooking({db, graph})(bookingId)` advances it (e.g. `Searching → …` and the search DM seam fires). Terminal booking → no-op (no throw).
- [ ] **GREEN:** `export const buildResumeBooking = ({db, graph}) => async (bookingId) => { const b = getBookingById(db, bookingId); if (!b) return; await graph.invoke(initialBookingState(b)); }`. (Type `graph` as the `buildGraph` return.)
- [ ] Run → pass. Commit.

### Task 2: Direct-intent agent entry points (no LLM for buttons)

**Files:** Modify `src/agents/confirmation/index.ts` + `handle-reply.ts`; `src/agents/presentation/index.ts` + `branches.ts`/`option-branch.ts`; Tests alongside.

> **Verify first (next session):** read the branch logic inside `confirmation/handle-reply.ts` and `presentation/branches.ts`/`option-branch.ts`. The intent branches (confirm/decline/modify; option/self_book/none/decline) already exist — extract the post-parse branch into a function callable with a known intent, so the button path skips `llm.parseConfirmationIntent`/`parseOptionChoice`.

- [ ] **RED/GREEN:** add to `ConfirmationAgent`: `applyConfirm(state)`, `applyDecline(state, quoted?)` that run the existing confirm/decline branches (transition + cancel jobs + DMs) without the LLM. Add to `PresentationAgent`: `applyOption(state, optionIndex)`, `applySelfBook(state)` likewise. Tests assert the same transitions as the existing `handleReply` intent tests, with no LLM fake call.
- [ ] Keep `handleReply` (free text) unchanged for the later slice. Commit.

### Task 3: `buildActionHandlers` (slack-inbound)

**Files:** Create `src/integrations/slack-inbound.ts`; Test `tests/integrations/slack-inbound.test.ts`.

- [ ] **RED:** `buildActionHandlers({db, agents, resumeBooking, logger})` returns `SlackActionHandlers` where `onConfirm({bookingId})` loads the booking, calls `agents.confirmation.applyConfirm(state)`, then `resumeBooking(bookingId)`; same for `onNotAttending → applyDecline`, `onPickOption({optionIndex}) → presentation.applyOption`, `onSelfPurchase → applySelfBook`. `onChangeDetails`/`onNoneOfThese` → log "deferred to free-text slice" (no-op). Assert each calls the right agent method + `resumeBooking` once; missing booking → safe no-op.
- [ ] **GREEN:** implement; build the booking state via `initialBookingState(getBookingById(db, bookingId))`. Commit.

### Task 4: boot registration + verify

**Files:** Modify `src/index.ts` (and maybe `wire-boot.ts` to expose `agents`); verify via full suite + live boot.

- [ ] When `SKIP_SLACK=false` and the graph is built: `const resumeBooking = buildResumeBooking({db, graph}); registerActionHandlers(slackApp, buildActionHandlers({db, agents, resumeBooking, logger}), logger); wireGlobalErrorHandler(slackApp, logger);` (`registerMessageHandler` stays out — free-text slice).
- [ ] **Verify:** `pnpm typecheck`; `REDIS_URL=… pnpm test:run` green; **live**: boot with real `.env` (Google + DB_PATH overridden inline as in this session), `POST /dev/bookings`, click **Confirm** in Slack → booking advances to `Searching` and an options DM (or escalation) follows. Commit.

---

## Self-review
- **Spec coverage:** resume helper (T1), deterministic intents (T2), action handlers (T3), boot registration (T4). Free-text / coordinator / receipts explicitly deferred.
- **Decision locked:** direct-intent methods for buttons (no LLM), per spec recommendation.
- **Risk:** T2 extraction depends on the agents' existing branch functions — confirm exact signatures before writing (the intent branches already exist; this exposes them without the LLM step).

## Live-run cheat sheet (from this session)
Real `.env` had placeholder Google creds + a non-existent `DB_PATH` dir, so boot with inline overrides:
```
SA=$(node -e 'process.stdout.write(Buffer.from(JSON.stringify({client_email:"deferred@local.iam",private_key:"deferred"})).toString("base64"))')
GOOGLE_SERVICE_ACCOUNT_JSON=$SA GMAIL_SERVICE_ACCOUNT_JSON=$SA DB_PATH=/tmp/ta-real.sqlite node dist/index.js
```
Then `POST localhost:3000/dev/bookings` with `employeeSlackId:"U0A6Q4WSNLW"`.
**Proper follow-up:** make Google env truly optional so these overrides aren't needed (env.ts currently hard-requires valid Google service-account JSON even though Sheets/Gmail are stubbed).
