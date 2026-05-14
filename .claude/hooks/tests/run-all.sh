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
