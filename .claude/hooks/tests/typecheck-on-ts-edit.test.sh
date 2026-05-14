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
