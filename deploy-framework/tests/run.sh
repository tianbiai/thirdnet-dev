#!/usr/bin/env bash
set -uo pipefail

FRAMEWORK_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
export FRAMEWORK_DIR
export REPO_ROOT=$(cd "$FRAMEWORK_DIR/.." && pwd)
cd "$FRAMEWORK_DIR" || exit 1

failures=0

for t in tests/test-*.sh; do
  [ -e "$t" ] || continue
  echo "== $t"
  if bash "$t"; then
    echo "PASS $t"
  else
    echo "FAILED: $t"
    failures=$((failures + 1))
  fi
done

for t in tests/*.test.mjs; do
  [ -e "$t" ] || continue
  echo "== $t"
  if node --test "$t"; then
    echo "PASS $t"
  else
    echo "FAILED: $t"
    failures=$((failures + 1))
  fi
done

PS_EXE=""
PS_FLAGS=""
if command -v pwsh >/dev/null 2>&1 && pwsh -NoProfile -Command '$PSVersionTable.PSVersion' >/dev/null 2>&1; then
  PS_EXE="pwsh"
  PS_FLAGS="-NoProfile"
elif command -v powershell.exe >/dev/null 2>&1 && powershell.exe -NoProfile -Command '$PSVersionTable.PSVersion' >/dev/null 2>&1; then
  PS_EXE="powershell.exe"
  PS_FLAGS="-NoProfile -ExecutionPolicy Bypass"
fi

if [ -n "$PS_EXE" ]; then
  for t in tests/test-*.ps1; do
    [ -e "$t" ] || continue
    echo "== $t ($PS_EXE)"
    # shellcheck disable=SC2086
    if "$PS_EXE" $PS_FLAGS -File "$t"; then
      echo "PASS $t"
    else
      echo "FAILED: $t"
      failures=$((failures + 1))
    fi
  done
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures test file(s) FAILED"
  exit 1
fi

echo "ALL TESTS PASSED"
