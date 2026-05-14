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
assert_exit "blocks prefixed.env.example" 2 "$(run '{"tool_input":{"file_path":"path/.env.prefixed"}}')"

# allowed: env templates, regular source
assert_exit "allows .env.example"       0 "$(run '{"tool_input":{"file_path":".env.example"}}')"
assert_exit "allows .env.sample"        0 "$(run '{"tool_input":{"file_path":".env.sample"}}')"
assert_exit "allows .env.template"      0 "$(run '{"tool_input":{"file_path":".env.template"}}')"
assert_exit "allows src/agents/foo.ts"  0 "$(run '{"tool_input":{"file_path":"src/agents/foo.ts"}}')"
assert_exit "allows missing path"       0 "$(run '{"tool_input":{}}')"

echo ""
echo "  $pass/$total passed"
[ "$fail" -eq 0 ]
