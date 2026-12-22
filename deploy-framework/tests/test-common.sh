#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/helpers.sh"
. "$FRAMEWORK_DIR/scripts/common.sh"

unset DEPLOY_ROOT
assert_eq "$(resolve_root proj prod)" "/opt/apps/proj/prod"
assert_eq "$(DEPLOY_ROOT=/tmp/x resolve_root proj prod)" "/tmp/x"

f="$TMP/json.json"
printf '{"project":"demo","keepReleases":10,"healthcheck":{"url":"http://127.0.0.1:5000/ready"}}\n' > "$f"
assert_eq "$(json_get "$f" project)" "demo"
assert_eq "$(json_get "$f" keepReleases)" "10"
assert_eq "$(json_get "$f" url)" "http://127.0.0.1:5000/ready"
if json_get "$f" missing >/dev/null 2>&1; then fail "missing key should fail"; fi
assert_eq "$(json_escape 'a"b\c')" 'a\"b\\c'

f2="$TMP/json-esc.json"
printf '{"healthcheck":{"command":"test \\"a b\\" = \\"a b\\"","path":"a\\\\b","note":"line1\\nline2"}}\n' > "$f2"
assert_eq "$(json_get "$f2" command)" 'test "a b" = "a b"'
assert_eq "$(json_get "$f2" path)" 'a\b'
assert_eq "$(json_get "$f2" note)" "$(printf 'line1\nline2')"

root="$TMP/root"
ensure_layout "$root"
acquire_lock "$root" api
if (acquire_lock "$root" api) >/dev/null 2>&1; then fail "double lock must fail"; fi
release_lock "$root" api
acquire_lock "$root" api && release_lock "$root" api

write_state "$root" api 2 1 linux-static
assert_eq "$(current_build "$root" api)" "2"
assert_eq "$(prev_build "$root" api)" "1"
# A no-op transition (re-deploy or rollback to the build that is already current) keeps the rollback target.
write_state "$root" api 2 2 linux-static
assert_eq "$(current_build "$root" api)" "2"
assert_eq "$(prev_build "$root" api)" "1"
PROJECT=demo APP_TYPE=linux-static SVN_REVISION=3467 FRAMEWORK_VERSION=2026.12.1 \
  append_history "$root" api deploy prod 2 1 success "备注"
grep -q '"result":"success"' "$root/state/api-history.jsonl"
grep -q '"prevBuild":"1"' "$root/state/api-history.jsonl"

health_check "" "true" 0 0
if health_check "" "false" 0 0; then fail "false health check must fail"; fi

mkdir -p "$root/releases/api/1" "$root/releases/api/2" "$root/releases/api/3"
switch_current_link "$root" api 3
assert_eq "$(cat "$root/releases/api/.current-build")" "3"
[ -d "$root/releases/api/current" ] || fail "current dir must exist after switch"
write_state "$root" api 3 2 linux-static
prune_release_dirs "$root" api 2
[ -d "$root/releases/api/3" ] && [ -d "$root/releases/api/2" ] && [ ! -d "$root/releases/api/1" ] || fail "prune keep=2 failed"

echo "test-common OK"
