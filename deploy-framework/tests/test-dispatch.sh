#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/helpers.sh"

# Refusal and integrity paths of the dispatcher: bad names, bad metadata, a corrupt or substituted
# artifact, or a root that would mix environments must be refused before anything is switched.
# Refusals after the target root is known also write a failed history row and release the lock.

SCRIPTS="$FRAMEWORK_DIR/scripts"
ROOT="$TMP/root"

sha() { sha256sum "$1" | cut -d' ' -f1; }

mkdir -p "$TMP/b-static" "$TMP/b-docker" "$TMP/art" "$TMP/art-noindex"
cat > "$TMP/b-static/project.json" <<'EOF'
{"project":"demo","component":"web","appType":"linux-static","frameworkVersion":"2026.12.1","keepReleases":10,"healthcheck":{"url":"","command":"true","timeoutSeconds":0,"intervalSeconds":0}}
EOF
cat > "$TMP/b-docker/project.json" <<'EOF'
{"project":"demo","component":"web","appType":"linux-docker","frameworkVersion":"2026.12.1","keepReleases":10,"healthcheck":{"url":"","command":"true","timeoutSeconds":0,"intervalSeconds":0},"docker":{"service":"web","composeFile":"docker-compose.yml","imageRepository":"demo-web","artifactKind":"image-tar"}}
EOF
printf 'v1\n' > "$TMP/art/index.html"
tar -czf "$TMP/a1.tar.gz" -C "$TMP/art" .
printf 'not a tar archive at all\n' > "$TMP/a-corrupt.tar.gz"
printf 'no entry\n' > "$TMP/art-noindex/readme.txt"
tar -czf "$TMP/a-noindex.tar.gz" -C "$TMP/art-noindex" .
tar -czf "$TMP/bundle.tar.gz" -C "$TMP/b-static" .

# mk_rel <file> <project> <component> <build> <appType> [artifact] [bundle-archive]
mk_rel() {
  local extra=""
  if [ -n "${6:-}" ]; then extra="$extra, \"sha256\": \"$(sha "$6")\""; fi
  if [ -n "${7:-}" ]; then extra="$extra, \"deployBundleSha256\": \"$(sha "$7")\""; fi
  printf '{"project":"%s","component":"%s","build":%s,"appType":"%s","branch":"/trunk","svnRevision":"100","frameworkVersion":"2026.12.1"%s}\n' \
    "$2" "$3" "$4" "$5" "$extra" > "$1"
}

mk_rel "$TMP/rel-ok.json" demo web 1 linux-static "$TMP/a1.tar.gz"
mk_rel "$TMP/rel-bundle.json" demo web 1 linux-static "$TMP/a1.tar.gz" "$TMP/bundle.tar.gz"
mk_rel "$TMP/rel-comp.json" demo other 1 linux-static "$TMP/a1.tar.gz"
mk_rel "$TMP/rel-build.json" demo web 2 linux-static "$TMP/a1.tar.gz"
mk_rel "$TMP/rel-traversal.json" demo web 1 '../../etc/passwd' "$TMP/a1.tar.gz"
mk_rel "$TMP/rel-nosha.json" demo web 1 linux-static
mk_rel "$TMP/rel-corrupt.json" demo web 1 linux-static "$TMP/a-corrupt.tar.gz"
mk_rel "$TMP/rel-wrongsha.json" demo web 1 linux-static "$TMP/a-noindex.tar.gz"
mk_rel "$TMP/rel-bundlewrong.json" demo web 1 linux-static "$TMP/a1.tar.gz" "$TMP/a-noindex.tar.gz"

deploy() {
  "$SCRIPTS/deploy.sh" --project demo --component web --env prod "$@" --root "$ROOT"
}

history_rows() {
  if [ -f "$ROOT/state/web-history.jsonl" ]; then
    wc -l < "$ROOT/state/web-history.jsonl" | tr -d ' '
  else
    printf '0'
  fi
}

assert_untouched() {
  local label=$1
  [ ! -e "$ROOT/state/web-current.build" ] || fail "$label must not set a current version"
  [ ! -e "$ROOT/releases/web/current" ] || fail "$label must not switch the current link"
  [ ! -e "$ROOT/state/.lock-web" ] || fail "$label must release the lock"
}

# Refused before the target root is known: there is nothing to attach a history row to.
expect_refused_early() {
  local label=$1
  shift
  if "$@" >/dev/null 2>&1; then fail "$label must be refused"; fi
  assert_untouched "$label"
}

# Refused once the target root is known: recorded as a failed deployment.
expect_refused() {
  local label=$1
  shift
  local before after
  before=$(history_rows)
  if "$@" >/dev/null 2>&1; then fail "$label must be refused"; fi
  assert_untouched "$label"
  after=$(history_rows)
  [ "$after" -gt "$before" ] || fail "$label must record a failed history row"
  tail -n "$((after - before))" "$ROOT/state/web-history.jsonl" | grep -q '"result":"failed"' || fail "$label history row must be failed"
}

OK="--artifact $TMP/a1.tar.gz"
expect_refused_early "uppercase project" "$SCRIPTS/deploy.sh" --project Demo --component web --env prod --build 1 --artifact "$TMP/a1.tar.gz" --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-static" --root "$ROOT"
expect_refused_early "path in component" "$SCRIPTS/deploy.sh" --project demo --component '../x' --env prod --build 1 --artifact "$TMP/a1.tar.gz" --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-static" --root "$ROOT"
expect_refused_early "space in project" "$SCRIPTS/deploy.sh" --project 'demo x' --component web --env prod --build 1 --artifact "$TMP/a1.tar.gz" --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-static" --root "$ROOT"
expect_refused_early "build zero" "$SCRIPTS/deploy.sh" --project demo --component web --env prod --build 0 --artifact "$TMP/a1.tar.gz" --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-static" --root "$ROOT"
expect_refused_early "build with shell characters" "$SCRIPTS/deploy.sh" --project demo --component web --env prod --build '1;id' --artifact "$TMP/a1.tar.gz" --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-static" --root "$ROOT"
expect_refused_early "invalid env name" "$SCRIPTS/deploy.sh" --project demo --component web --env 'Prod X' --build 1 --artifact "$TMP/a1.tar.gz" --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-static" --root "$ROOT"

expect_refused "missing release json" deploy --build 1 $OK --release-json "$TMP/missing.json" --deploy-bundle "$TMP/b-static"
expect_refused "component mismatch" deploy --build 1 $OK --release-json "$TMP/rel-comp.json" --deploy-bundle "$TMP/b-static"
expect_refused "build mismatch" deploy --build 1 $OK --release-json "$TMP/rel-build.json" --deploy-bundle "$TMP/b-static"
expect_refused "bundle appType mismatch" deploy --build 1 $OK --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-docker"
expect_refused "app-type argument mismatch" deploy --build 1 $OK --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-static" --app-type linux-docker
expect_refused "appType outside the allowlist" deploy --build 1 $OK --release-json "$TMP/rel-traversal.json" --deploy-bundle "$TMP/b-static"
expect_refused "release.json without sha256" deploy --build 1 $OK --release-json "$TMP/rel-nosha.json" --deploy-bundle "$TMP/b-static"
expect_refused "artifact sha256 mismatch" deploy --build 1 $OK --release-json "$TMP/rel-wrongsha.json" --deploy-bundle "$TMP/b-static"
expect_refused "corrupt artifact with a matching sha256" deploy --build 1 --artifact "$TMP/a-corrupt.tar.gz" --release-json "$TMP/rel-corrupt.json" --deploy-bundle "$TMP/b-static"
expect_refused "bundle archive sha256 mismatch" deploy --build 1 $OK --release-json "$TMP/rel-bundlewrong.json" --deploy-bundle "$TMP/bundle.tar.gz"
expect_refused "artifact without index.html" deploy --build 1 --artifact "$TMP/a-noindex.tar.gz" --release-json "$TMP/rel-wrongsha.json" --deploy-bundle "$TMP/b-static"

# A deploy bundle supplied as an archive is verified and extracted by the dispatcher itself.
deploy --build 1 $OK --release-json "$TMP/rel-bundle.json" --deploy-bundle "$TMP/bundle.tar.gz" >/dev/null
assert_eq "$(cat "$ROOT/state/web-current.build")" "1"
[ -d "$ROOT/work/web/deploy-1" ] || fail "bundle archive must be extracted under work/"

# DEPLOY_ROOT serves one environment unless explicitly overridden.
SHARED="$TMP/shared-root"
if (export DEPLOY_ROOT="$SHARED"; "$SCRIPTS/deploy.sh" --project demo --component web --env prod --build 1 --artifact "$TMP/a1.tar.gz" --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-static") >/dev/null 2>&1; then
  fail "a DEPLOY_ROOT not named after the environment must be refused"
fi
[ ! -e "$SHARED" ] || fail "a refused DEPLOY_ROOT must not be created"
ENV_ROOT="$TMP/env-root/prod"
(export DEPLOY_ROOT="$ENV_ROOT"; "$SCRIPTS/deploy.sh" --project demo --component web --env prod --build 1 --artifact "$TMP/a1.tar.gz" --release-json "$TMP/rel-ok.json" --deploy-bundle "$TMP/b-static") >/dev/null
assert_eq "$(cat "$ENV_ROOT/state/web-current.build")" "1"

echo "test-dispatch OK"
