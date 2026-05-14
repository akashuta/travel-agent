# Claude Code Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Arrange the Claude Code harness for the travel-agent repo (CLAUDE.md, settings.json, three hooks, two subagents, two slash commands, .gitignore) so every future session inherits the project's facts, invariants, and discipline.

**Architecture:** Lean pointer-style `CLAUDE.md`; deterministic hooks for secret-file edits, push-to-main, and TS edits; two cross-cutting reviewer subagents (state-machine, secrets/PII); two scaffolding commands. Hooks are Node ESM scripts that parse JSON tool input from stdin. Subagents and slash commands are markdown with YAML frontmatter. Each hook has a self-contained shell test under `.claude/hooks/tests/`.

**Tech Stack:** Node 22 (built-in modules only), POSIX shell for hook tests, `jq` *not* required.

**Spec:** `docs/specs/2026-05-14-claude-code-harness-design.md`

---

## File Structure

| Will create | Responsibility |
|---|---|
| `.claude/hooks/block-secret-edits.mjs` | PreToolUse(Write\|Edit) — refuse edits to `.env*` (not templates), `secrets/`, `*.sqlite*`, `credentials/`, `*.pem`, `*.key`. |
| `.claude/hooks/confirm-push-to-main.mjs` | PreToolUse(Bash) — refuse `git push` to `main` or any `git push --force`. |
| `.claude/hooks/typecheck-on-ts-edit.mjs` | PostToolUse(Write\|Edit) — run `pnpm typecheck` after `.ts`/`.tsx` edits if `package.json` and the `typecheck` script exist. |
| `.claude/hooks/tests/block-secret-edits.test.sh` | Verify the secret-edits hook by piping fake JSON inputs and asserting exit codes. |
| `.claude/hooks/tests/confirm-push-to-main.test.sh` | Verify the push hook. |
| `.claude/hooks/tests/typecheck-on-ts-edit.test.sh` | Verify the typecheck hook's skip conditions (does NOT cover the actual pnpm invocation — that lands when TBA-25 does). |
| `.claude/hooks/tests/run-all.sh` | Run every `*.test.sh` and exit non-zero if any fails. |
| `.claude/settings.json` | Wire hooks; permission allowlist for safe read-only commands; deny secret/state reads; project env. |
| `.claude/agents/state-machine-reviewer.md` | Subagent that audits booking-status changes (self-skips until `src/services/state-machine.ts` exists). |
| `.claude/agents/secrets-and-pii-auditor.md` | Subagent that audits for card data, passport overshare, raw secrets, pino redaction, unsanitized LLM inputs. |
| `.claude/commands/new-agent.md` | `/new-agent <kebab-name>` — scaffold a LangGraph agent + vitest stub + graph wiring. |
| `.claude/commands/add-status.md` | `/add-status <name>` — walk through adding a `BookingStatus` value + transitions + timeout + audit + tests. |
| `.gitignore` | Standard Node + TS + SQLite + secrets patterns; preserves `.env.example`. |
| `CLAUDE.md` | Lean pointer doc (~95 lines): stack, FP code rules, domain invariants, paths, workflow pointers. |

---

## Task 1: Bootstrap the hook test runner

**Files:**
- Create: `.claude/hooks/tests/run-all.sh`

- [ ] **Step 1: Verify the directory structure**

Run: `ls -la .claude 2>/dev/null || echo "missing"`
Expected: `missing` (we have no `.claude/` yet)

- [ ] **Step 2: Create the test runner**

Create `.claude/hooks/tests/run-all.sh` with mode 755:

```bash
#!/usr/bin/env bash
# Runs every *.test.sh in this directory. Exits non-zero if any test fails.
set -uo pipefail

dir="$(cd "$(dirname "$0")" && pwd)"
shopt -s nullglob
tests=("$dir"/*.test.sh)

if [ "${#tests[@]}" -eq 0 ]; then
  echo "no tests found in $dir"
  exit 0
fi

failed=0
for t in "${tests[@]}"; do
  echo "==> $(basename "$t")"
  if bash "$t"; then
    echo "    OK"
  else
    echo "    FAIL"
    failed=$((failed + 1))
  fi
  echo ""
done

if [ "$failed" -ne 0 ]; then
  echo "$failed test file(s) failed"
  exit 1
fi
echo "all hook tests passed"
```

- [ ] **Step 3: Make the runner executable**

Run: `chmod +x .claude/hooks/tests/run-all.sh`

- [ ] **Step 4: Run the empty runner**

Run: `bash .claude/hooks/tests/run-all.sh`
Expected: `no tests found in <path>` and exit code `0`.

- [ ] **Step 5: Commit**

```bash
git add .claude/hooks/tests/run-all.sh
git commit -m "harness: add hook test runner skeleton

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: `block-secret-edits.mjs` (TDD)

**Files:**
- Create: `.claude/hooks/tests/block-secret-edits.test.sh`
- Create: `.claude/hooks/block-secret-edits.mjs`

- [ ] **Step 1: Write the failing test**

Create `.claude/hooks/tests/block-secret-edits.test.sh`:

```bash
#!/usr/bin/env bash
# Verifies block-secret-edits.mjs refuses secret/state files while allowing templates.
set -uo pipefail

hook=".claude/hooks/block-secret-edits.mjs"
pass=0
fail=0
total=0

assert_exit() {
  local name="$1" expected="$2" actual="$3"
  total=$((total + 1))
  if [ "$actual" -eq "$expected" ]; then
    pass=$((pass + 1))
    echo "  PASS: $name"
  else
    fail=$((fail + 1))
    echo "  FAIL: $name (expected exit=$expected, got exit=$actual)"
  fi
}

run() {
  echo "$1" | node "$hook" >/dev/null 2>&1
  echo $?
}

# blocked: any real .env file
assert_exit "blocks .env"               2 "$(run '{"tool_input":{"file_path":".env"}}')"
assert_exit "blocks .env.local"         2 "$(run '{"tool_input":{"file_path":".env.local"}}')"
assert_exit "blocks src/.env.production" 2 "$(run '{"tool_input":{"file_path":"src/.env.production"}}')"
assert_exit "blocks secrets/foo.json"   2 "$(run '{"tool_input":{"file_path":"secrets/foo.json"}}')"
assert_exit "blocks data/agent.sqlite"  2 "$(run '{"tool_input":{"file_path":"data/agent.sqlite"}}')"
assert_exit "blocks data/agent.sqlite-wal" 2 "$(run '{"tool_input":{"file_path":"data/agent.sqlite-wal"}}')"
assert_exit "blocks credentials/key.json" 2 "$(run '{"tool_input":{"file_path":"credentials/key.json"}}')"
assert_exit "blocks tls/server.pem"     2 "$(run '{"tool_input":{"file_path":"tls/server.pem"}}')"
assert_exit "blocks signing.key"        2 "$(run '{"tool_input":{"file_path":"signing.key"}}')"

# allowed: env templates, regular source
assert_exit "allows .env.example"       0 "$(run '{"tool_input":{"file_path":".env.example"}}')"
assert_exit "allows .env.sample"        0 "$(run '{"tool_input":{"file_path":".env.sample"}}')"
assert_exit "allows .env.template"      0 "$(run '{"tool_input":{"file_path":".env.template"}}')"
assert_exit "allows src/agents/foo.ts"  0 "$(run '{"tool_input":{"file_path":"src/agents/foo.ts"}}')"
assert_exit "allows missing path"       0 "$(run '{"tool_input":{}}')"

echo ""
echo "  $pass/$total passed"
[ "$fail" -eq 0 ]
```

- [ ] **Step 2: Make the test executable and run it (expect fail)**

Run:
```bash
chmod +x .claude/hooks/tests/block-secret-edits.test.sh
bash .claude/hooks/tests/run-all.sh
```
Expected: every assert is `FAIL` because the hook file doesn't exist yet; the runner exits `1`.

- [ ] **Step 3: Write the hook**

Create `.claude/hooks/block-secret-edits.mjs`:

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

- [ ] **Step 4: Re-run the test (expect pass)**

Run: `bash .claude/hooks/tests/run-all.sh`
Expected: every assert is `PASS`; runner exits `0`.

- [ ] **Step 5: Commit**

```bash
git add .claude/hooks/block-secret-edits.mjs .claude/hooks/tests/block-secret-edits.test.sh
git commit -m "harness: add block-secret-edits hook

Refuses Write/Edit on .env files (real), secrets/, *.sqlite*, credentials/,
*.pem, *.key. Allows .env.example/.sample/.template templates.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: `confirm-push-to-main.mjs` (TDD)

**Files:**
- Create: `.claude/hooks/tests/confirm-push-to-main.test.sh`
- Create: `.claude/hooks/confirm-push-to-main.mjs`

- [ ] **Step 1: Write the failing test**

Create `.claude/hooks/tests/confirm-push-to-main.test.sh`:

```bash
#!/usr/bin/env bash
set -uo pipefail

hook=".claude/hooks/confirm-push-to-main.mjs"
pass=0
fail=0
total=0

assert_exit() {
  local name="$1" expected="$2" actual="$3"
  total=$((total + 1))
  if [ "$actual" -eq "$expected" ]; then
    pass=$((pass + 1)); echo "  PASS: $name"
  else
    fail=$((fail + 1)); echo "  FAIL: $name (expected exit=$expected, got exit=$actual)"
  fi
}

run() {
  echo "$1" | node "$hook" >/dev/null 2>&1
  echo $?
}

# blocked: push to main
assert_exit "blocks 'git push origin main'"          2 "$(run '{"tool_input":{"command":"git push origin main"}}')"
assert_exit "blocks 'git push origin HEAD:main'"     2 "$(run '{"tool_input":{"command":"git push origin HEAD:main"}}')"
assert_exit "blocks short 'git push' on main branch" 2 "$(run '{"tool_input":{"command":"git push origin main:main"}}')"

# blocked: any --force or --force-with-lease push
assert_exit "blocks 'git push --force origin feature'"            2 "$(run '{"tool_input":{"command":"git push --force origin feature/x"}}')"
assert_exit "blocks 'git push --force-with-lease origin feature'" 2 "$(run '{"tool_input":{"command":"git push --force-with-lease origin feature/x"}}')"
assert_exit "blocks 'git push -f origin feature'"                 2 "$(run '{"tool_input":{"command":"git push -f origin feature/x"}}')"

# allowed: push to feature branches without force
assert_exit "allows 'git push origin feature/x'"  0 "$(run '{"tool_input":{"command":"git push origin feature/x"}}')"
assert_exit "allows 'git push origin develop'"    0 "$(run '{"tool_input":{"command":"git push origin develop"}}')"

# allowed: non-push commands
assert_exit "allows 'git status'"                 0 "$(run '{"tool_input":{"command":"git status"}}')"
assert_exit "allows 'pnpm typecheck'"             0 "$(run '{"tool_input":{"command":"pnpm typecheck"}}')"
assert_exit "allows 'echo main'"                  0 "$(run '{"tool_input":{"command":"echo main"}}')"

echo ""
echo "  $pass/$total passed"
[ "$fail" -eq 0 ]
```

- [ ] **Step 2: Make the test executable and run it (expect fail)**

Run:
```bash
chmod +x .claude/hooks/tests/confirm-push-to-main.test.sh
bash .claude/hooks/tests/run-all.sh
```
Expected: the new test file's asserts all FAIL; runner exits `1`. (The previous block-secret-edits tests still pass.)

- [ ] **Step 3: Write the hook**

Create `.claude/hooks/confirm-push-to-main.mjs`:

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

- [ ] **Step 4: Re-run all tests (expect pass)**

Run: `bash .claude/hooks/tests/run-all.sh`
Expected: every assert is `PASS`; runner exits `0`.

- [ ] **Step 5: Commit**

```bash
git add .claude/hooks/confirm-push-to-main.mjs .claude/hooks/tests/confirm-push-to-main.test.sh
git commit -m "harness: add confirm-push-to-main hook

Blocks 'git push' targeting main and any --force/-f push.
Feature-branch pushes without --force go through.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: `typecheck-on-ts-edit.mjs` (TDD)

**Files:**
- Create: `.claude/hooks/tests/typecheck-on-ts-edit.test.sh`
- Create: `.claude/hooks/typecheck-on-ts-edit.mjs`

**Note:** This hook self-disables until `package.json` exists with a `typecheck` script (which will be true after TBA-25). The test only covers the skip conditions — running real `pnpm typecheck` is out of scope until then.

- [ ] **Step 1: Write the failing test**

Create `.claude/hooks/tests/typecheck-on-ts-edit.test.sh`:

```bash
#!/usr/bin/env bash
set -uo pipefail

hook=".claude/hooks/typecheck-on-ts-edit.mjs"
pass=0
fail=0
total=0

assert_exit() {
  local name="$1" expected="$2" actual="$3"
  total=$((total + 1))
  if [ "$actual" -eq "$expected" ]; then
    pass=$((pass + 1)); echo "  PASS: $name"
  else
    fail=$((fail + 1)); echo "  FAIL: $name (expected exit=$expected, got exit=$actual)"
  fi
}

run() {
  echo "$1" | node "$hook" >/dev/null 2>&1
  echo $?
}

# Skip when no package.json
assert_exit "no package.json -> exit 0 (.ts edit)"  0 "$(run '{"tool_input":{"file_path":"src/foo.ts"}}')"
assert_exit "no package.json -> exit 0 (.tsx edit)" 0 "$(run '{"tool_input":{"file_path":"src/foo.tsx"}}')"

# Skip when file is not .ts/.tsx (regardless of package.json)
assert_exit "non-ts file skipped (.md)"   0 "$(run '{"tool_input":{"file_path":"README.md"}}')"
assert_exit "non-ts file skipped (.json)" 0 "$(run '{"tool_input":{"file_path":"package.json"}}')"
assert_exit "non-ts file skipped (.sh)"   0 "$(run '{"tool_input":{"file_path":"deploy.sh"}}')"
assert_exit "missing path skipped"        0 "$(run '{"tool_input":{}}')"

# Skip when package.json exists but has no typecheck script
tmpdir="$(mktemp -d)"
trap "rm -rf '$tmpdir'" EXIT
( cd "$tmpdir" && cp -R "$OLDPWD/.claude" . 2>/dev/null || true )
( cd "$tmpdir" && mkdir -p .claude/hooks && cp "$OLDPWD/$hook" .claude/hooks/ )
( cd "$tmpdir" && echo '{"name":"x","scripts":{"build":"echo build"}}' > package.json )
out=$(cd "$tmpdir" && echo '{"tool_input":{"file_path":"src/foo.ts"}}' | node "$hook" >/dev/null 2>&1; echo $?)
assert_exit "package.json without typecheck script -> skip" 0 "$out"

echo ""
echo "  $pass/$total passed"
[ "$fail" -eq 0 ]
```

- [ ] **Step 2: Make the test executable and run it (expect fail)**

Run:
```bash
chmod +x .claude/hooks/tests/typecheck-on-ts-edit.test.sh
bash .claude/hooks/tests/run-all.sh
```
Expected: this test's asserts FAIL because the hook doesn't exist; runner exits `1`.

- [ ] **Step 3: Write the hook**

Create `.claude/hooks/typecheck-on-ts-edit.mjs`:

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

- [ ] **Step 4: Re-run all tests (expect pass)**

Run: `bash .claude/hooks/tests/run-all.sh`
Expected: every assert across all three test files is `PASS`; runner exits `0`.

- [ ] **Step 5: Commit**

```bash
git add .claude/hooks/typecheck-on-ts-edit.mjs .claude/hooks/tests/typecheck-on-ts-edit.test.sh
git commit -m "harness: add typecheck-on-ts-edit hook

Runs 'pnpm typecheck' after .ts/.tsx edits when package.json with the
typecheck script exists. Silent no-op until TBA-25 scaffolds them.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: `.claude/settings.json`

**Files:**
- Create: `.claude/settings.json`

- [ ] **Step 1: Create the file**

Create `.claude/settings.json`:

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

- [ ] **Step 2: Verify JSON syntax**

Run: `node -e "JSON.parse(require('fs').readFileSync('.claude/settings.json','utf8')); console.log('OK')"`
Expected: `OK`.

- [ ] **Step 3: Verify hook scripts referenced exist**

Run:
```bash
node -e '
const s = JSON.parse(require("fs").readFileSync(".claude/settings.json","utf8"));
const all = [...(s.hooks.PreToolUse||[]), ...(s.hooks.PostToolUse||[])].flatMap(h => h.hooks);
const paths = all.map(h => h.command.replace(/^node\s+/, ""));
const missing = paths.filter(p => !require("fs").existsSync(p));
if (missing.length) { console.error("missing:", missing); process.exit(1); }
console.log("all hook scripts exist:", paths.join(", "));
'
```
Expected: lists the three `.mjs` paths; exit `0`.

- [ ] **Step 4: Commit**

```bash
git add .claude/settings.json
git commit -m "harness: add .claude/settings.json

Permissions: allow safe read-only git/pnpm/ls/find/grep/rg.
Deny: Read on .env*, *.sqlite*, credentials/.
Hooks: wire block-secret-edits, confirm-push-to-main, typecheck-on-ts-edit.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: `state-machine-reviewer` subagent

**Files:**
- Create: `.claude/agents/state-machine-reviewer.md`

- [ ] **Step 1: Create the subagent**

Create `.claude/agents/state-machine-reviewer.md`:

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

- [ ] **Step 2: Verify the frontmatter parses**

Run:
```bash
node -e '
const fs = require("fs");
const text = fs.readFileSync(".claude/agents/state-machine-reviewer.md","utf8");
const m = text.match(/^---\n([\s\S]+?)\n---/);
if (!m) { console.error("no frontmatter"); process.exit(1); }
const lines = m[1].split("\n");
const required = ["name", "description"];
for (const k of required) {
  if (!lines.some(l => l.startsWith(k + ":"))) { console.error("missing:", k); process.exit(1); }
}
console.log("frontmatter OK");
'
```
Expected: `frontmatter OK`.

- [ ] **Step 3: Verify the skip-clause is present**

Run: `grep -q "SKIP — state machine not yet implemented" .claude/agents/state-machine-reviewer.md && echo "skip clause OK"`
Expected: `skip clause OK`.

- [ ] **Step 4: Commit**

```bash
git add .claude/agents/state-machine-reviewer.md
git commit -m "harness: add state-machine-reviewer subagent

Audits booking-status changes for invariants from
Travel_Booking_Agent_Epic_v3.md. Self-skips until
src/services/state-machine.ts exists.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: `secrets-and-pii-auditor` subagent

**Files:**
- Create: `.claude/agents/secrets-and-pii-auditor.md`

- [ ] **Step 1: Create the subagent**

Create `.claude/agents/secrets-and-pii-auditor.md`:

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

- [ ] **Step 2: Verify the frontmatter parses**

Run:
```bash
node -e '
const fs = require("fs");
const text = fs.readFileSync(".claude/agents/secrets-and-pii-auditor.md","utf8");
const m = text.match(/^---\n([\s\S]+?)\n---/);
if (!m) { console.error("no frontmatter"); process.exit(1); }
const lines = m[1].split("\n");
for (const k of ["name","description"]) {
  if (!lines.some(l => l.startsWith(k + ":"))) { console.error("missing:", k); process.exit(1); }
}
console.log("frontmatter OK");
'
```
Expected: `frontmatter OK`.

- [ ] **Step 3: Commit**

```bash
git add .claude/agents/secrets-and-pii-auditor.md
git commit -m "harness: add secrets-and-pii-auditor subagent

Scans for card data, passport overshare, raw secrets, pino redaction
gaps, and unsanitized external content reaching LLM calls.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: `/new-agent` slash command

**Files:**
- Create: `.claude/commands/new-agent.md`

- [ ] **Step 1: Create the command**

Create `.claude/commands/new-agent.md`:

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

- [ ] **Step 2: Verify the frontmatter and `$1` references**

Run:
```bash
node -e '
const fs = require("fs");
const text = fs.readFileSync(".claude/commands/new-agent.md","utf8");
const m = text.match(/^---\n([\s\S]+?)\n---/);
if (!m) { console.error("no frontmatter"); process.exit(1); }
if (!/description:/.test(m[1])) { console.error("missing description"); process.exit(1); }
if (!/argument-hint:/.test(m[1])) { console.error("missing argument-hint"); process.exit(1); }
if (!/\$1/.test(text)) { console.error("missing $1 reference in body"); process.exit(1); }
console.log("command OK");
'
```
Expected: `command OK`.

- [ ] **Step 3: Commit**

```bash
git add .claude/commands/new-agent.md
git commit -m "harness: add /new-agent slash command

Scaffolds a LangGraph agent file (pure-function shape), a Vitest stub,
and graph wiring. Enforces kebab-case names and the FP rules.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 9: `/add-status` slash command

**Files:**
- Create: `.claude/commands/add-status.md`

- [ ] **Step 1: Create the command**

Create `.claude/commands/add-status.md`:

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

- [ ] **Step 2: Verify the frontmatter and `$1` references**

Run:
```bash
node -e '
const fs = require("fs");
const text = fs.readFileSync(".claude/commands/add-status.md","utf8");
const m = text.match(/^---\n([\s\S]+?)\n---/);
if (!m) { console.error("no frontmatter"); process.exit(1); }
if (!/description:/.test(m[1])) { console.error("missing description"); process.exit(1); }
if (!/argument-hint:/.test(m[1])) { console.error("missing argument-hint"); process.exit(1); }
if (!/\$1/.test(text)) { console.error("missing $1 reference in body"); process.exit(1); }
console.log("command OK");
'
```
Expected: `command OK`.

- [ ] **Step 3: Commit**

```bash
git add .claude/commands/add-status.md
git commit -m "harness: add /add-status slash command

Walks through BookingStatus additions: enum update, transition map,
BullMQ timeout job, audit constant, tests, Sheets dropdown.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 10: `.gitignore`

**Files:**
- Create: `.gitignore`

- [ ] **Step 1: Create the file**

Create `.gitignore` at the repo root:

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

- [ ] **Step 2: Verify ignore rules behave correctly**

Run:
```bash
set -e
ignored() { git check-ignore -q "$1" && echo "ignored: $1" || { echo "NOT ignored: $1 (FAIL)"; exit 1; }; }
not_ignored() { git check-ignore -q "$1" && { echo "ignored: $1 (FAIL, should be tracked)"; exit 1; } || echo "tracked: $1"; }

ignored .idea/workspace.xml
ignored node_modules/foo
ignored .env
ignored .env.local
ignored data/agent.sqlite
ignored data/agent.sqlite-wal
ignored signing.key
ignored deploy.log
not_ignored .env.example
not_ignored src/agents/orchestrator.ts
not_ignored docs/specs/2026-05-14-claude-code-harness-design.md
echo "gitignore verified"
```
Expected: every `ignored:` and `tracked:` line prints; finishes with `gitignore verified`.

- [ ] **Step 3: Confirm `.idea/` drops out of `git status`**

Run: `git status --short`
Expected: `.idea/` no longer appears (it's now ignored). Only `.gitignore` and any other staged changes are visible.

- [ ] **Step 4: Commit**

```bash
git add .gitignore
git commit -m "harness: add .gitignore

Excludes node_modules, dist, .env (not .env.example), *.sqlite*,
coverage, IDE folders, logs, tmp/cache.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 11: `CLAUDE.md`

**Files:**
- Create: `CLAUDE.md`

- [ ] **Step 1: Create the file**

Create `CLAUDE.md` at the repo root:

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

- [ ] **Step 2: Verify required sections present**

Run:
```bash
for h in '# Travel Booking Agent' '## Stack' '## Code style' '## Domain rules' '## Where things live' '## Workflow' '## Secrets and config'; do
  grep -qF "$h" CLAUDE.md || { echo "missing section: $h"; exit 1; }
done
echo "CLAUDE.md sections OK"
```
Expected: `CLAUDE.md sections OK`.

- [ ] **Step 3: Verify line count is within budget**

Run: `wc -l CLAUDE.md`
Expected: ≤120 lines. If higher, trim before commit.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "harness: add CLAUDE.md

Lean pointer doc: stack, FP code style (non-negotiable), domain rules
that bite, paths, workflow pointers to Superpowers skills, secrets.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 12: Final smoke and inventory check

**Files:** none created; verification only.

- [ ] **Step 1: Run the full hook test suite**

Run: `bash .claude/hooks/tests/run-all.sh`
Expected: all three test files report PASS; runner exits `0`.

- [ ] **Step 2: Verify the harness inventory matches the spec**

Run:
```bash
expected=(
  "CLAUDE.md"
  ".gitignore"
  ".claude/settings.json"
  ".claude/agents/state-machine-reviewer.md"
  ".claude/agents/secrets-and-pii-auditor.md"
  ".claude/hooks/block-secret-edits.mjs"
  ".claude/hooks/confirm-push-to-main.mjs"
  ".claude/hooks/typecheck-on-ts-edit.mjs"
  ".claude/hooks/tests/run-all.sh"
  ".claude/hooks/tests/block-secret-edits.test.sh"
  ".claude/hooks/tests/confirm-push-to-main.test.sh"
  ".claude/hooks/tests/typecheck-on-ts-edit.test.sh"
  ".claude/commands/new-agent.md"
  ".claude/commands/add-status.md"
  "docs/specs/2026-05-14-claude-code-harness-design.md"
  "docs/plans/2026-05-14-claude-code-harness-plan.md"
)
missing=0
for f in "${expected[@]}"; do
  [ -f "$f" ] && echo "  OK: $f" || { echo "  MISSING: $f"; missing=$((missing+1)); }
done
[ "$missing" -eq 0 ] && echo "inventory complete" || { echo "$missing missing"; exit 1; }
```
Expected: every file is `OK`; ends with `inventory complete`.

- [ ] **Step 3: Verify `git status` is clean**

Run: `git status --short`
Expected: empty output (nothing untracked, nothing uncommitted). If `.idea/` reappears, recheck `.gitignore`.

- [ ] **Step 4: Show the commit history**

Run: `git log --oneline`
Expected: ~12 commits total — the initial epic+spec commit plus one per harness task. Names should read like a coherent log: `harness: add hook test runner`, `harness: add block-secret-edits hook`, …, `harness: add CLAUDE.md`.

- [ ] **Step 5: (Optional) Re-index for GitNexus**

Run: `npx gitnexus analyze`
Expected: indexes the repo so the GitNexus MCP works in future sessions. Skip if it fails or hangs — the harness works without it.

- [ ] **Step 6: Report to the user**

Summarize: harness in place, all hook tests pass, inventory matches spec, commits are clean. Ready to move to TBA-25 (Project Scaffolding & LangGraph Setup) when the user is.

---

## Self-Review

Performed inline by the plan author:

1. **Spec coverage:** Every file in the spec's "File Inventory" has a task (Tasks 2–11). The spec's "Approval Checklist" item "execute the plan" is the entire purpose of this plan (Tasks 1–12).
2. **Placeholder scan:** No `TBD`, `TODO`, "add appropriate error handling", or "similar to Task N" placeholders. Every code block contains the actual code.
3. **Type/name consistency:** Hook filenames match between settings.json, the hook files themselves, and the test files. Subagent and slash-command frontmatter names match the spec.
4. **Fixed mid-plan:** caught a regex bug in the spec's `block-secret-edits.mjs` (would have blocked `.env.example`); corrected the spec and used the corrected pattern + tests in Task 2.
