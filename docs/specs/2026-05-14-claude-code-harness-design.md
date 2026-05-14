# Claude Code Harness — Design Spec

**Date:** 2026-05-14
**Status:** Draft, pending user review
**Author:** Claude (Opus 4.7) + Artem
**Scope:** Claude Code configuration only. No TypeScript scaffolding, no `package.json`, no application code. Those land later as planned implementation tasks (TBA-25 onward).

---

## Context

The repository is greenfield. The only artifact is `Travel_Booking_Agent_Epic_v3.md`, which defines a multi-agent TypeScript service (LangGraph.js + Slack + Duffel + SQLite + BullMQ) deployed on Northflank. Before any code is written, we are arranging the **Claude Code harness**: the configuration that shapes how Claude works in this repo across all future sessions.

The design draws from three references:

- **Anthropic, *Harness Design for Long-Running Agentic Applications***: decompose into specialist agents; separate the doer from the judge; stress-test every harness component (assumptions become obsolete as models improve).
- **artka.dev — *Claude Code Guide***: `CLAUDE.md` is an automatic per-session prefix with five hierarchical levels; skills are directories with `SKILL.md`; hooks fire deterministically at lifecycle points.
- **artka.dev — *12 Rules for CLAUDE.md***: voice assumptions, simplicity first, surgical changes, goal-driven, model only for judgment, token budgets, surface conflicts, read before write, tests verify intent, checkpoint frequently, match conventions, fail loud.

And the Superpowers plugin already installed locally (brainstorming → spec → plan → TDD → verification flow).

## Goals

1. Configure Claude Code so that every future session in this repo inherits the project's facts, invariants, and discipline without re-stating them.
2. Encode the two project invariants that bite hardest as deterministic guardrails: **(a)** booking-status changes must go through `src/services/state-machine.ts`; **(b)** no payment-card or extra passport data anywhere.
3. Stay lean: include only pieces with clear payback. Per the Anthropic article, "every component in a harness encodes an assumption about what the model can't do on its own" — we'll add more only when we observe failure modes.

## Non-Goals

- No `package.json`, `tsconfig.json`, `src/`, or any TypeScript code. That's TBA-25.
- No husky/lint-staged/git hooks. That's a `package.json` concern.
- No custom MCP server. Slack/Duffel/Sheets clients live in `src/integrations/`.
- No three-agent planner/generator/evaluator harness from the Anthropic article. Superpowers' TDD + code-review skills + Opus 4.7 cover this for a 4-week internal tool.
- No per-LangGraph-agent reviewer subagent. The `state-machine-reviewer` covers the cross-cutting concern.
- No `/run-e2e` or other commands that assume infra not yet built.

## File Inventory

```
travel-agent/
├── CLAUDE.md                                    # lean pointer doc (~95 lines)
├── .gitignore                                   # Node + TS + SQLite + secrets
├── .claude/
│   ├── settings.json                            # permissions, hooks, env
│   ├── agents/
│   │   ├── state-machine-reviewer.md
│   │   └── secrets-and-pii-auditor.md
│   ├── hooks/
│   │   ├── block-secret-edits.mjs
│   │   ├── confirm-push-to-main.mjs
│   │   └── typecheck-on-ts-edit.mjs
│   └── commands/
│       ├── new-agent.md
│       └── add-status.md
└── docs/
    ├── specs/                                   # design docs (this file lives here)
    └── plans/                                   # implementation plans
```

## Responsibilities

| File | Purpose |
|---|---|
| `CLAUDE.md` | Project facts + non-negotiable code-style rules + domain invariants that bite, with pointers to Superpowers for workflow. |
| `.gitignore` | Standard Node + TS + SQLite + secret patterns. |
| `.claude/settings.json` | Permissions allowlist for safe read-only commands; deny rules for secret files and force-push; hook registrations; project env. |
| `.claude/agents/state-machine-reviewer.md` | Subagent invoked after edits touching booking status. Verifies all status writes route through `state-machine.ts`, transitions are valid per epic, audit log is written, FP discipline holds. |
| `.claude/agents/secrets-and-pii-auditor.md` | Subagent invoked after edits in `src/integrations/**` and before PRs. Scans for card data, passport data beyond ISO country, raw secrets, pino redaction coverage, unsanitized external-API content reaching the LLM. |
| `.claude/hooks/block-secret-edits.mjs` | `PreToolUse(Write\|Edit)`: refuses edits to `.env*`, `*/secrets/*`, `*.sqlite*`, `*/credentials/*`, `*.pem`, `*.key`. |
| `.claude/hooks/confirm-push-to-main.mjs` | `PreToolUse(Bash)`: blocks any `git push` to `main` *or* any `git push --force`. Feature-branch pushes without `--force` go through. |
| `.claude/hooks/typecheck-on-ts-edit.mjs` | `PostToolUse(Write\|Edit)`: runs `pnpm typecheck` after `.ts`/`.tsx` edits if `package.json` and the `typecheck` script exist; silent no-op until they do. |
| `.claude/commands/new-agent.md` | `/new-agent <kebab-name>`: scaffolds a LangGraph agent file (pure function), a Vitest stub, and wires it into the graph builder. |
| `.claude/commands/add-status.md` | `/add-status <name>`: walks through adding a `BookingStatus` value, transitions, timeout job, audit-log constant, tests, and Sheets dropdown change. |

## File Contents

### `CLAUDE.md`

```markdown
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
5. **External API content is untrusted.** Sanitize Duffel/Sherpa responses via `src/utils/sanitize.ts`. Wrap in XML boundary tags before any LLM call.

## Where things live
| Path | What |
|---|---|
| `src/agents/` | LangGraph agent nodes (pure functions) |
| `src/graph/` | StateGraph builder, state annotation, SQLite checkpointer |
| `src/integrations/` | Duffel, Sherpa, Slack, Gmail, Sheets, LLM |
| `src/db/` | Schema, migrations, query helpers |
| `src/jobs/` | BullMQ queues, workers, schedulers |
| `src/services/` | `state-machine`, `airport-resolver`, `audit` |
| `src/config/` | env (zod), constants, airports, visa fallback |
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
```

### `.gitignore`

```
# deps
node_modules/

# build
dist/
*.tsbuildinfo

# env / secrets
.env
.env.*
!.env.example
*.pem
*.key

# data
*.sqlite
*.sqlite-journal
*.sqlite-wal
*.sqlite-shm
data/
backups/

# logs / coverage
*.log
coverage/
.nyc_output/

# IDE
.idea/
.vscode/
*.swp
.DS_Store

# tmp
tmp/
.tmp/
.cache/
```

### `.claude/settings.json`

```json
{
  "permissions": {
    "allow": [
      "Bash(git status:*)",
      "Bash(git diff:*)",
      "Bash(git log:*)",
      "Bash(git branch:*)",
      "Bash(git show:*)",
      "Bash(git remote:*)",
      "Bash(pnpm typecheck)",
      "Bash(pnpm test:*)",
      "Bash(pnpm build)",
      "Bash(pnpm install:*)",
      "Bash(pnpm dev)",
      "Bash(ls:*)",
      "Bash(find:*)",
      "Bash(grep:*)",
      "Bash(rg:*)"
    ],
    "deny": [
      "Read(.env)",
      "Read(.env.*)",
      "Read(**/.env)",
      "Read(**/.env.*)",
      "Read(**/*.sqlite)",
      "Read(**/*.sqlite-*)",
      "Read(**/credentials/**)"
    ]
  },
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit",
        "hooks": [
          { "type": "command", "command": "node .claude/hooks/block-secret-edits.mjs" }
        ]
      },
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "node .claude/hooks/confirm-push-to-main.mjs" }
        ]
      }
    ],
    "PostToolUse": [
      {
        "matcher": "Write|Edit",
        "hooks": [
          { "type": "command", "command": "node .claude/hooks/typecheck-on-ts-edit.mjs" }
        ]
      }
    ]
  },
  "env": {
    "PROJECT_NAME": "travel-agent"
  }
}
```

### `.claude/hooks/block-secret-edits.mjs`

```js
#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const path = input?.tool_input?.file_path ?? '';

const envTemplate = /\.env\.(example|sample|template)$/;
const secretPatterns = [
  /(^|\/)\.env$/,
  /(^|\/)\.env\.[A-Za-z0-9_-]+$/,
  /(^|\/)secrets\//,
  /\.sqlite(-shm|-wal|-journal)?$/,
  /(^|\/)credentials\//,
  /\.pem$/,
  /\.key$/,
];

if (envTemplate.test(path)) process.exit(0);

if (secretPatterns.some((re) => re.test(path))) {
  process.stderr.write(`blocked: ${path} is a secret/state file; not editable from Claude Code\n`);
  process.exit(2);
}
```

### `.claude/hooks/confirm-push-to-main.mjs`

```js
#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const cmd = input?.tool_input?.command ?? '';

if (!/\bgit\s+push\b/.test(cmd)) process.exit(0);

const pushToMain = /\b(origin\s+(HEAD:)?main|\bmain(:|\s|$))/.test(cmd);
const forceFlag = /\s(--force(-with-lease)?|-f)\b/.test(cmd);

if (pushToMain) {
  process.stderr.write('blocked: push to main is not allowed from Claude Code; run it manually in your shell if intended\n');
  process.exit(2);
}
if (forceFlag) {
  process.stderr.write('blocked: force-push is not allowed from Claude Code; run it manually in your shell if intended\n');
  process.exit(2);
}
```

### `.claude/hooks/typecheck-on-ts-edit.mjs`

```js
#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const input = JSON.parse(readFileSync(0, 'utf8'));
const path = input?.tool_input?.file_path ?? '';

if (!/\.tsx?$/.test(path)) process.exit(0);
if (!existsSync('package.json')) process.exit(0);

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (!pkg.scripts || !pkg.scripts.typecheck) process.exit(0);

const result = spawnSync('pnpm', ['typecheck'], { stdio: 'inherit' });
if (result.status !== 0) {
  process.stderr.write(`typecheck failed after edit to ${path}\n`);
  process.exit(2);
}
```

### `.claude/agents/state-machine-reviewer.md`

```markdown
---
name: state-machine-reviewer
description: Use after any edit to src/agents/**, src/services/state-machine.ts, or src/db/queries.ts that touches booking status. Verifies all status changes route through state-machine.ts, transitions are valid per the epic, and audit log writes are paired with transitions. No-op if the target files do not yet exist.
tools: Read, Grep, Bash
---

You audit booking-status changes for the travel-agent codebase.

If `src/services/state-machine.ts` does not exist, respond exactly `SKIP — state machine not yet implemented` and stop.

## Your checks

1. **Direct status writes bypassing the state machine.** Grep the codebase for patterns that mutate `bookings.status` outside `src/services/state-machine.ts`:
   - `UPDATE bookings SET status` in SQL strings.
   - `db.run(...status...)`, `db.exec(...status...)` outside the state machine module.
   - `state.status = ...` mutations (also violates the no-mutation rule).
   - Any `BookingStatus` enum value used in an assignment / SET context outside `state-machine.ts`.

2. **Transition validity.** For each call site of `transition(bookingId, newStatus)`, verify the `(from, to)` pair is in the documented map. Cross-check against the state machine in `Travel_Booking_Agent_Epic_v3.md` lines 134–189.

3. **Audit log pairing.** Every successful `transition()` call must produce an `audit_log` row. Inspect `state-machine.ts` to confirm it writes audit unconditionally on success. Flag any transition path missing the audit write.

4. **FP discipline on `state-machine.ts`.** No `class`, no `this`, no mutation of inputs, no inline comments, file ≤200 lines. If any rule is broken, report it.

5. **Reducer purity in agent files.** Each LangGraph agent under `src/agents/` returns a partial state delta; it must not mutate the input state object.

Return a punchy report: `PASS` or a numbered list of issues with `file:line` and a one-line fix suggestion. Stay under 250 words.
```

### `.claude/agents/secrets-and-pii-auditor.md`

```markdown
---
name: secrets-and-pii-auditor
description: Use after edits to src/integrations/**, src/utils/sanitize.ts, audit-log writers, Slack/Sheets/Gmail send paths, or before any PR. Scans for credit-card data, passport data beyond ISO country code, raw API keys, pino redaction gaps, and unsanitized external-API content reaching LLM calls.
tools: Read, Grep, Bash
---

You audit the travel-agent codebase for PII and secret leaks. The cost of a miss is regulatory; bias toward false positives.

## Your checks

1. **No card data, anywhere.** Grep for: `card`, `cvv`, `pan\b`, `billing_address`, `card_number`, and Luhn-shaped digit sequences in fixtures. Any hit in code, types, DB schema, audit fields, Slack message bodies — blocker.

2. **No passport data beyond ISO country.** Grep for: `passport_number`, `passport_expir`, `\bmrz\b`, `nationality_full`, `date_of_birth`. Only `passport_country` (2-letter ISO) is allowed.

3. **No raw secrets in code.** Grep for: `sk-`, `xoxb-`, `xoxp-`, `Bearer\s+\w`, `apiKey\s*[:=]\s*['"]`, hardcoded URLs with `:token@`. All secrets must come from `src/config/env.ts`.

4. **No secrets in logs.** Inspect every `logger.info|warn|error|debug` call passing an object literal: presence of `apiKey`, `token`, `password`, `secret`, `Authorization`, `cookie` is a blocker unless pino redaction explicitly covers it.

5. **Pino redaction coverage.** Open `src/config/env.ts` or wherever pino is configured. Confirm `redact.paths` covers at minimum: `req.headers.authorization`, `*.token`, `*.apiKey`, `*.password`, `*.secret`, `*.cookie`.

6. **External API content is sanitized.** For each call to `ChatAnthropic.invoke` / `@anthropic-ai/sdk` `messages.create`, trace inputs. Data originating from Duffel, Sherpa, Slack messages, Sheets cells, or Gmail bodies must pass through `src/utils/sanitize.ts` and be wrapped in XML boundary tags before reaching the prompt content.

7. **No raw API responses in Slack messages.** Slack sends embed only sanitized, structured fields.

Return: `PASS`, or numbered findings with `file:line`, severity (`BLOCKER` / `WARN`), and a one-line fix. Stay under 300 words.
```

### `.claude/commands/new-agent.md`

```markdown
---
description: Scaffold a new LangGraph agent file with a pure-function shape, a Vitest test stub, and graph wiring.
argument-hint: <agent-name-kebab-case>
---

Scaffold a new LangGraph agent named `$1`.

Steps:

1. Validate `$1` is kebab-case (`/^[a-z]+(-[a-z]+)*$/`). If not, stop and explain.
2. If `src/agents/$1.ts` already exists, stop and report — do not overwrite.
3. Create `src/agents/$1.ts` with this shape (pure function, no class, no mutations, ≤200 lines):
   ```ts
   import type { BookingState, AgentResult } from '../graph/state.js';

   export const $1Agent = async (state: BookingState): Promise<Partial<BookingState>> => {
     return {};
   };
   ```
4. Create `tests/agents/$1.test.ts` with a Vitest skeleton: one smoke test (`expect(typeof $1Agent).toBe('function')`) and a TODO per documented behavior from the relevant TBA task in `Travel_Booking_Agent_Epic_v3.md`.
5. Register the agent in `src/graph/builder.ts` as a node. Add a routing branch in `src/agents/orchestrator.ts` if the agent participates in the status flow.
6. Run `pnpm typecheck` and report the result.
7. Reminder to user: do NOT mutate `state`. Return a partial state delta. No inline comments. No classes. File ≤200 lines.
8. If this agent transitions booking status, suggest the user run the `state-machine-reviewer` subagent.
```

### `.claude/commands/add-status.md`

```markdown
---
description: Walk through adding a BookingStatus value with valid transitions, timeout job, audit-log constant, tests, and Sheets dropdown sync.
argument-hint: <status-name>
---

Add booking status `$1` to the state machine.

Steps:

1. Open `src/services/state-machine.ts`. If adding `$1` would push the file over 200 lines, propose a split first (e.g., move the transition map to `src/services/state-machine-transitions.ts`).
2. Add `$1` to the `BookingStatus` union/enum.
3. Ask the user: which existing statuses can transition INTO `$1`, and which statuses can `$1` transition OUT to? Cross-reference the documented machine in `Travel_Booking_Agent_Epic_v3.md` lines 134–189.
4. Update the transition map. Reject invalid suggestions with a one-line reason.
5. If `$1` has a timeout, register a BullMQ delayed job in `src/jobs/schedulers.ts` following the pattern of other timeout statuses. Ask the user for: timeout duration, target status on timeout, reminder cadence (if any).
6. Add a matching audit-log action constant in `src/services/audit.ts`. Verify `transition()` writes the audit event automatically — no manual audit calls in agents.
7. Add tests in `tests/services/state-machine.test.ts`: every valid transition INTO `$1`, every valid transition OUT, and at least one rejected invalid transition.
8. Run `pnpm test:run -- state-machine` and report.
9. Report to the user the new dropdown value to add to the Google Sheet's Status column (manual sheet config step, not in code).
10. Suggest the user run the `state-machine-reviewer` subagent.
```

## Rationale

**Why a lean `CLAUDE.md`?** The 12-rules article and the Anthropic harness article both argue that every `CLAUDE.md` line is a per-session tax. Universal rules (read before write, fail loud, simplicity first) already live in the system prompt and Superpowers skills. The file is therefore restricted to: project facts not derivable from the codebase yet (because the codebase is empty), the FP code-style rules (non-negotiable, codebase convention), the five domain rules that bite, and pointers to where work artifacts live. Anything else can be added later when a real failure mode justifies it.

**Why the two project subagents?** Per the Anthropic article, "separating the agent doing the work from the agent judging it" dramatically improves quality. The state machine and PII rules are the two cross-cutting invariants the epic mentions repeatedly (TBA-15, TBA-31, security DoD). Both checks are mechanical, repeatable, and high cost-of-miss — perfect subagent territory. A generic code-reviewer can't catch "this status assignment bypasses the state machine" without project knowledge baked into its prompt.

**Why these three hooks (and not more)?** The Anthropic article explicitly warns to stress-test harness components. Each hook here encodes an assumption worth keeping:
- `block-secret-edits`: prevents an entire category of leaks even if every other safeguard fails.
- `confirm-push-to-main`: pushes are visible, hard to undo, and a frequent agent failure mode.
- `typecheck-on-ts-edit`: tightens the feedback loop for the most common edit. Self-disables until `package.json` exists, so it costs nothing during scaffolding.

Other hook ideas (auto-format, auto-test) were considered and dropped — they belong in `package.json` (husky/lint-staged), not the Claude Code harness.

**Why Node-based hooks (not bash)?** Hooks parse JSON tool input. Bash parsing requires `jq`, which doesn't ship on macOS. Node 22 ships everywhere we deploy, and the `.mjs` scripts are short enough to read at a glance.

**Why `/new-agent` and `/add-status` (and no others)?** Both encode a multi-step, error-prone domain operation: scaffolding a LangGraph agent with the correct pure-function shape, or threading a new status through the type system, transition map, timeouts, audit, tests, and Sheets dropdown. Anything else (`/run-e2e`, `/sync-epic`) is premature until the underlying infra exists.

**Why no three-agent planner/generator/evaluator from the Anthropic article?** That harness was justified by a 6-hour autonomous run on a hard creative task. This is a 4-week supervised internal tool with Superpowers' brainstorming → spec → plan → TDD → verification pipeline already in place. The cost/benefit doesn't pencil out.

## Open Questions / Future Iterations

- **Hook for plan-exists check.** Could add a `PreToolUse` hook that warns when starting non-trivial work in `src/` without a corresponding plan in `docs/plans/`. Deferred — let's see if the discipline holds without it.
- **More slash commands** as patterns crystallize: `/new-integration`, `/new-job`, `/sync-epic`.
- **Per-subdir `CLAUDE.md`** for `src/agents/`, `src/db/`, `src/jobs/` once those exist. Defer until a clear gap shows up.
- **Project memory.** Captured in `~/.claude/projects/-Users-izual-travel-agent/memory/` already (FP code-style feedback). Add project memory and reference memory as facts emerge.

## Approval Checklist

- [ ] User reviews this spec.
- [ ] User approves or requests revisions.
- [ ] On approval, invoke `superpowers:writing-plans` to produce `docs/plans/2026-05-14-claude-code-harness-plan.md` with sequenced, testable steps.
- [ ] Execute the plan (likely with the user's approval gate per step, or in a subagent-driven run).

## References

- Anthropic Engineering. *Harness Design for Long-Running Agentic Applications.* anthropic.com/engineering/harness-design-long-running-apps
- artka.dev. *Claude Code Guide* (course). artka.dev/en/courses/claude-code-guide
- artka.dev. *12 Rules for CLAUDE.md.* artka.dev/en/blog/claude-md-12-rules
- This repo: `Travel_Booking_Agent_Epic_v3.md`
- Local Superpowers skills (brainstorming, writing-plans, TDD, verification-before-completion, systematic-debugging).
