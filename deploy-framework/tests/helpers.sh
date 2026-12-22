#!/usr/bin/env bash

if [ -z "${FRAMEWORK_DIR:-}" ]; then
  FRAMEWORK_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
fi
if [ -z "${REPO_ROOT:-}" ]; then
  REPO_ROOT=$(cd "$FRAMEWORK_DIR/.." && pwd)
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

assert_eq() {
  local actual=$1
  local expected=$2
  if [ "$actual" != "$expected" ]; then
    fail "expected [$expected] got [$actual]"
  fi
}
