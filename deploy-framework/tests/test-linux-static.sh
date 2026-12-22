#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/helpers.sh"

SCRIPTS="$FRAMEWORK_DIR/scripts"
ROOT="$TMP/root"

make_bundle() {
  local dir=$1 cmd=$2 keep=${3:-10}
  mkdir -p "$dir"
  cat > "$dir/project.json" <<EOF
{
  "project": "demo",
  "component": "web",
  "appType": "linux-static",
  "frameworkVersion": "2026.12.1",
  "keepReleases": $keep,
  "frontendConfigMode": null,
  "healthcheck": { "url": "", "command": "$cmd", "timeoutSeconds": 0, "intervalSeconds": 0 }
}
EOF
}

make_artifact() {
  local file=$1 marker=$2
  local d="$TMP/art-$(basename "$file" .tar.gz)"
  rm -rf "$d"
  mkdir -p "$d"
  printf '%s\n' "$marker" > "$d/index.html"
  tar -czf "$file" -C "$d" .
}

make_release_json() {
  local file=$1 build=$2 artifact=$3
  printf '{"project":"demo","component":"web","build":%s,"appType":"linux-static","branch":"/trunk","svnRevision":"100","frameworkVersion":"2026.12.1","sha256":"%s"}\n' \
    "$build" "$(sha256sum "$artifact" | cut -d' ' -f1)" > "$file"
}

deploy_build() {  # deploy_build <root> <build> <bundle> [marker]
  local root=$1 build=$2 bundle=$3 marker=${4:-v$2}
  make_artifact "$TMP/a$build.tar.gz" "$marker"
  make_release_json "$TMP/r$build.json" "$build" "$TMP/a$build.tar.gz"
  "$SCRIPTS/deploy.sh" --project demo --component web --env prod --build "$build" \
    --artifact "$TMP/a$build.tar.gz" --release-json "$TMP/r$build.json" \
    --deploy-bundle "$bundle" --root "$root"
}

current() { cat "$1/state/web-current.build"; }
prev() { cat "$1/state/web-prev.build"; }
served() { cat "$1/releases/web/current/index.html"; }

make_bundle "$TMP/b1" "true" 10

# 1) first deploy succeeds
deploy_build "$ROOT" 1 "$TMP/b1" >/dev/null
assert_eq "$(current "$ROOT")" "1"
grep -q '"result":"success"' "$ROOT/state/web-history.jsonl"
"$SCRIPTS/list.sh" --project demo --component web --env prod --root "$ROOT" | grep -q 'build=1'
assert_eq "$(served "$ROOT")" "v1"
[ -f "$ROOT/releases/web/1/release.json" ] || fail "release metadata must be kept with the release"

# 2) second deploy, then a repeat deploy of the same build keeps the rollback target
deploy_build "$ROOT" 2 "$TMP/b1" >/dev/null
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(prev "$ROOT")" "1"
deploy_build "$ROOT" 2 "$TMP/b1" >/dev/null
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(prev "$ROOT")" "1"
assert_eq "$(served "$ROOT")" "v2"

# 3) failed health check leaves current at 2 and records failure
make_bundle "$TMP/b-fail" "false" 10
if deploy_build "$ROOT" 3 "$TMP/b-fail" >/dev/null 2>&1; then
  fail "deploy 3 with failing health check must fail"
fi
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(served "$ROOT")" "v2"
grep -q '"build":"3".*"reason":"health check failed".*"result":"failed"' "$ROOT/state/web-history.jsonl"

# 4) rollback to 1 succeeds; rolling back to the build that is already current changes nothing
"$SCRIPTS/rollback.sh" --project demo --component web --env prod --build 1 --reason "test rollback" --root "$ROOT" >/dev/null
assert_eq "$(current "$ROOT")" "1"
assert_eq "$(prev "$ROOT")" "2"
assert_eq "$(served "$ROOT")" "v1"
grep -q '"action":"rollback".*"result":"success"' "$ROOT/state/web-history.jsonl"
"$SCRIPTS/rollback.sh" --project demo --component web --env prod --build 1 --reason "no-op" --root "$ROOT" >/dev/null
assert_eq "$(current "$ROOT")" "1"
assert_eq "$(prev "$ROOT")" "2"

# 5) rollback to a missing build fails and keeps current
if "$SCRIPTS/rollback.sh" --project demo --component web --env prod --build 99 --root "$ROOT" >/dev/null 2>&1; then
  fail "rollback to missing build must fail"
fi
assert_eq "$(current "$ROOT")" "1"

# 6) missing artifact fails and keeps current
if "$SCRIPTS/deploy.sh" --project demo --component web --env prod --build 7 \
  --artifact "$TMP/missing.tar.gz" --release-json "$TMP/r1.json" --deploy-bundle "$TMP/b1" --root "$ROOT" >/dev/null 2>&1; then
  fail "deploy with missing artifact must fail"
fi
assert_eq "$(current "$ROOT")" "1"

# 7) keepReleases=2 keeps only the latest two builds
ROOT2="$TMP/root2"
make_bundle "$TMP/b-keep" "true" 2
for b in 1 2 3 4; do
  deploy_build "$ROOT2" "$b" "$TMP/b-keep" "k$b" >/dev/null
done
[ -d "$ROOT2/releases/web/4" ] && [ -d "$ROOT2/releases/web/3" ] || fail "latest builds should remain"
[ ! -d "$ROOT2/releases/web/2" ] && [ ! -d "$ROOT2/releases/web/1" ] || fail "old builds should be pruned"

# 8) stale staging dirs are cleaned, nothing transient is left under releases/, and a health
#    command containing spaces and quotes is passed through intact
ROOT3="$TMP/root3"
mkdir -p "$ROOT3/work/web/.stage-9.999" "$ROOT3/releases/web/7.tmp.999" "$ROOT3/releases/web/8.old.1"
make_bundle "$TMP/b-quote" 'test \"x y\" = \"x y\"' 10
deploy_build "$ROOT3" 1 "$TMP/b-quote" >/dev/null
[ ! -e "$ROOT3/work/web/.stage-9.999" ] || fail "stale stage dir under work/ must be cleaned"
[ ! -e "$ROOT3/releases/web/7.tmp.999" ] || fail "stale tmp dir under releases/ must be cleaned"
[ ! -e "$ROOT3/releases/web/8.old.1" ] || fail "stale swap dir under releases/ must be cleaned"
leftover=$(ls -A "$ROOT3/releases/web" | grep -vE '^(1|current|\.current-build)$' || true)
assert_eq "$leftover" ""
assert_eq "$(current "$ROOT3")" "1"

make_bundle "$TMP/b-qfail" 'test \"x\" = \"y\"' 10
if deploy_build "$ROOT3" 2 "$TMP/b-qfail" >/dev/null 2>&1; then
  fail "a quoted health command that fails must fail the deploy"
fi
assert_eq "$(current "$ROOT3")" "1"
assert_eq "$(served "$ROOT3")" "v1"

# 9) a failed retry of the active build leaves its files and the rollback target untouched
if deploy_build "$ROOT" 1 "$TMP/b-fail" "CHANGED" >/dev/null 2>&1; then
  fail "failed retry of the active build must fail"
fi
assert_eq "$(served "$ROOT")" "v1"
assert_eq "$(current "$ROOT")" "1"
assert_eq "$(prev "$ROOT")" "2"

# 10) a failed first deploy leaves nothing active
ROOT4="$TMP/root4"
if deploy_build "$ROOT4" 1 "$TMP/b-fail" >/dev/null 2>&1; then
  fail "failing first deploy must fail"
fi
[ ! -e "$ROOT4/state/web-current.build" ] || fail "failed first deploy must not record a current version"
[ ! -e "$ROOT4/releases/web/current" ] || fail "failed first deploy must not leave a current link"
grep -q '"result":"failed"' "$ROOT4/state/web-history.jsonl"

# 11) a hanging health command is cut off per attempt instead of blocking the deploy forever
ROOT5="$TMP/root5"
make_bundle "$TMP/b-hang" 'sleep 20' 10
start=$(date +%s)
if (export HEALTH_ATTEMPT_TIMEOUT=2; deploy_build "$ROOT5" 1 "$TMP/b-hang") >/dev/null 2>&1; then
  fail "a health command that never returns must fail"
fi
elapsed=$(( $(date +%s) - start ))
[ "$elapsed" -lt 12 ] || fail "health attempt timeout not applied (took ${elapsed}s)"
grep -q '"result":"failed"' "$ROOT5/state/web-history.jsonl"

echo "test-linux-static OK"
