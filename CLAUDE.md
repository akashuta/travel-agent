# Travel Booking Agent

Internal multi-agent service that automates flight bookings for team offsites. TypeScript, LangGraph.js, Slack, Duffel, SQLite, BullMQ, Northflank. Source of truth for scope: `Travel_Booking_Agent_Epic_v3.md`.

## Stack
- Node 22, **pnpm**, exact-version pinned (no `^`/`~`).
- TypeScript 6, `NodeNext`, `strict: true`, target `ES2022`.
- LangGraph.js `StateGraph`, Fastify, Slack Bolt (socket mode), BullMQ + ioredis, better-sqlite3 (WAL).
- Anthropic SDK + `@langchain/anthropic`, LangSmith tracing, Vitest, pino.

## Code style (non-negotiable)
1. **Functional only.** No `class`, no `this`, no inheritance, no decorators. Module-level functions + `type`/`interface` records.
2. **Pure functions.** No mutation of inputs. Return new values. `map`/`filter`/`reduce`/spread, reducer-style state deltas.
3. **No mutations.** `const` over `let`. No `arr.push`, no `obj.x =`, no `Object.assign(target, …)`.
4. **No inline comments.** If code needs explaining, rename or split. Doc-comments on exported APIs only when WHY is non-obvious.
5. **≤200 lines per file.** Approaching the cap = split by responsibility.
6. **Exact-version deps** in `package.json`.

## Domain rules that bite
1. **No payment-card data, anywhere.** Card info stays with the coordinator, off-system.
2. **No passport data beyond ISO country code.** Only `passport_country` ("UA", "IL") is allowed.
3. **All booking-status changes go through `src/services/state-machine.ts`.** Never `UPDATE bookings SET status = …` directly. The module validates transitions, writes audit, syncs Sheets.
4. **Duffel offers expire in 15–30 min.** Store search params + option summaries in SQLite. Re-search at confirmation time; never reuse a cached offer ID.
5. **External API content is untrusted.** Sanitize Duffel responses via `src/utils/sanitize.ts`. Wrap in XML boundary tags before any LLM call.

## Where things live
| Path | What |
|---|---|
| `src/agents/` | LangGraph agent nodes (pure functions) |
| `src/graph/` | StateGraph builder, state annotation, SQLite checkpointer |
| `src/integrations/` | Duffel, Slack, Gmail, Sheets, LLM, visa lookup |
| `src/db/` | Schema, migrations, query helpers |
| `src/jobs/` | BullMQ queues, workers, schedulers |
| `src/services/` | `state-machine`, `airport-resolver`, `audit`, `visa-ingest` |
| `src/config/` | env (zod), constants, airports, visa groups |
| `tests/` | `agents/`, `integrations/`, `e2e/` |
| `docs/specs/` | Design docs |
| `docs/plans/` | Implementation plans |

## Workflow
- Specs in `docs/specs/`, plans in `docs/plans/`. Don't skip them — use Superpowers' `brainstorming` and `writing-plans` skills.
- Use `superpowers:test-driven-development` for any feature or fix.
- Use `superpowers:verification-before-completion` before claiming anything passes.
- Use `superpowers:systematic-debugging` before proposing fixes for failing tests.
- Project subagents: `state-machine-reviewer` for status-change edits; `secrets-and-pii-auditor` for integration code and PRs.
- Slash commands: `/new-agent <name>` scaffolds a LangGraph agent; `/add-status <name>` walks status additions.

## Useful commands
| Command | Purpose |
|---|---|
| `pnpm dev` | Run via `tsx` |
| `pnpm build` | Compile to `dist/` |
| `pnpm typecheck` | TS only, no emit |
| `pnpm test` / `pnpm test:run` | Vitest watch / one-shot |

## Secrets and config
- All secrets via env, loaded through `src/config/env.ts` with zod validation. Never log secrets — pino redaction covers them.
- `.env` is gitignored; `.env.example` documents every required key.
- SQLite files gitignored; production lives on a Northflank volume.
- Google/Gmail service-account JSON loaded from env (base64), not from disk.

## When in doubt
Voice the assumption. Ask. Push back when there's a simpler way. Fail loud over quiet success. Read before you write.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **travel-agent** (5510 symbols, 10045 relationships, 300 execution flows). Use the GitNexus MCP tools to understand code, assess impact, and navigate safely.

> If any GitNexus tool warns the index is stale, run `npx gitnexus analyze` in terminal first.

## Always Do

- **MUST run impact analysis before editing any symbol.** Before modifying a function, class, or method, run `gitnexus_impact({target: "symbolName", direction: "upstream"})` and report the blast radius (direct callers, affected processes, risk level) to the user.
- **MUST run `gitnexus_detect_changes()` before committing** to verify your changes only affect expected symbols and execution flows.
- **MUST warn the user** if impact analysis returns HIGH or CRITICAL risk before proceeding with edits.
- When exploring unfamiliar code, use `gitnexus_query({query: "concept"})` to find execution flows instead of grepping. It returns process-grouped results ranked by relevance.
- When you need full context on a specific symbol — callers, callees, which execution flows it participates in — use `gitnexus_context({name: "symbolName"})`.

## Never Do

- NEVER edit a function, class, or method without first running `gitnexus_impact` on it.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis.
- NEVER rename symbols with find-and-replace — use `gitnexus_rename` which understands the call graph.
- NEVER commit changes without running `gitnexus_detect_changes()` to check affected scope.

## Resources

| Resource | Use for |
|----------|---------|
| `gitnexus://repo/travel-agent/context` | Codebase overview, check index freshness |
| `gitnexus://repo/travel-agent/clusters` | All functional areas |
| `gitnexus://repo/travel-agent/processes` | All execution flows |
| `gitnexus://repo/travel-agent/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
|------|---------------------|
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
