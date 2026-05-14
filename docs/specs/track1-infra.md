# Track 1 — Infrastructure (Week 1) Slice Spec

Source of truth for ticket content: `Travel_Booking_Agent_Epic_v3.md`, lines 350–541 (TBA-25 through TBA-31).
Source of truth for code style: `CLAUDE.md`.

This document captures the slice-specific decisions that sit on top of the epic. It is **not** a replacement for the epic — it records the deltas, the execution order, and what is deferred.

## In scope

| Ticket | Title | Epic lines |
|---|---|---|
| TBA-25 | Project scaffolding & LangGraph setup | 350–374 |
| TBA-26 | SQLite schema & state persistence | 378–399 |
| TBA-27 | BullMQ job queue & scheduling | 403–430 |
| TBA-30 | Docker & Northflank deployment | 486–512 |
| TBA-31 | State machine implementation | 516–539 |

Plus: `/track1-status` slash command authored as part of TBA-25 — reports AC-by-AC status of TBA-25..31 against the epic.

## Out of scope (explicitly deferred)

- **BullMQ dashboard endpoint** (TBA-27 optional AC) → moved to Track 3. User decision, 2026-05-14.
- **`forceTransition` / manual override** for reactivating `Declined by employee` → separate follow-up ticket after Track 1. User decision, 2026-05-14. Track 1 ships only the validated `transition()` path.
- TBA-28 Monitoring/alerting beyond minimal pino logging.
- TBA-29 Sherpa fallback strategy.
- Tracks 2–4 in full.

## Locked product decisions

- **`+1 — manual handling` outgoing edges** — treated as terminal-pending in the validated `transition()` path. Placed in a separate `MANUAL_HANDLING_STATUSES` set, distinct from `TERMINAL_STATUSES`. Coordinator-driven manual action via the future `forceTransition` is the only way out. Product clarification still required to confirm the eventual edges; recorded as a known open question against the epic. User decision, 2026-05-14.

## Execution plan

- **Branch:** `track1-infra` off `main`. One commit per ticket. Single PR at the end.
- **Order:**
  1. TBA-25 (sequential — blocks everything; sets up LangGraph skeleton + tsconfig + package.json + lint config).
  2. After TBA-25 lands: run `mcp__gitnexus__group_sync` to index the new tree.
  3. TBA-26, TBA-27, TBA-30 dispatched in parallel via `Agent` subagents (no file overlap).
  4. TBA-31 after TBA-26 (depends on `bookings` table).
- **Review/critique/fix loop after each batch:**
  - Plans batch → self-review for consistency, fix inline.
  - Parallel impl batch (26/27/30) → `secrets-and-pii-auditor` + generic code-review subagent in parallel; dispatch fixer if either flags.
  - TBA-31 → `state-machine-reviewer` subagent.

## Code style (delta on top of CLAUDE.md)

- ESLint + Prettier configured during TBA-25. FP-strict rules:
  - No `class`, no `this`, no `extends` (custom rules / `no-restricted-syntax`).
  - `no-param-reassign: ["error", { "props": true }]`.
  - `prefer-const: error`.
  - Ban inline comments via custom rule (`no-inline-comments`).
  - `max-lines: ["error", { "max": 200, "skipBlankLines": true, "skipComments": true }]`.
- `pnpm lint` script added; lint must pass before PR.

## Pinned dependencies

Use the exact versions in `Travel_Booking_Agent_Epic_v3.md` lines 17–48. No `^`, no `~`. `package.json` declares them flat, `pnpm-lock.yaml` is committed.

Core slice list: `@langchain/langgraph 1.3.0`, `@langchain/core 1.1.46`, `@langchain/anthropic 1.3.29`, `@anthropic-ai/sdk 0.96.0`, `langsmith 0.7.0`, `fastify 5.8.5`, `bullmq 5.76.8`, `ioredis 5.10.1`, `better-sqlite3 12.10.0`, `@slack/bolt 4.7.2`, `zod 4.4.3`, `dotenv 17.4.2`, `pino 10.3.1`, `pino-pretty 13.1.3`, `typescript 6.0.3`, `tsx 4.21.0`, `vitest 4.1.6`, `@types/better-sqlite3 7.6.13`.

## Verification gate (entry to PR)

All four must pass on `track1-infra` HEAD:

1. `pnpm typecheck`
2. `pnpm test:run`
3. `pnpm build`
4. `pnpm lint`

Plus: project subagents clean.

- `state-machine-reviewer` on final diff → no findings.
- `secrets-and-pii-auditor` on final diff → no findings.

## External docs

Primary: Context7 MCP (`mcp__context7__resolve-library-id` + `mcp__context7__query-docs`).
Fallback: `WebFetch` on demand if Context7 fails.
Skip `llm-wiki` unless reopened.
