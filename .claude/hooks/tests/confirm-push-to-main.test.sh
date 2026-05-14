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

# blocked: bare or under-specified push (could implicitly push current branch, which may be main)
assert_exit "blocks bare 'git push'"               2 "$(run '{"tool_input":{"command":"git push"}}')"
assert_exit "blocks 'git push origin' (no branch)" 2 "$(run '{"tool_input":{"command":"git push origin"}}')"
assert_exit "blocks 'git push --tags'"             2 "$(run '{"tool_input":{"command":"git push --tags"}}')"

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
