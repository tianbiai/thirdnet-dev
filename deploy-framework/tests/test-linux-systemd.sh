#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/helpers.sh"

SCRIPTS="$FRAMEWORK_DIR/scripts"
ROOT="$TMP/root"
mkdir -p "$TMP/bin"

cat > "$TMP/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$SYSTEMCTL_LOG"
exit 0
EOF
chmod +x "$TMP/bin/systemctl"
export PATH="$TMP/bin:$PATH"
export SYSTEMCTL_LOG="$TMP/systemctl.log"
: > "$SYSTEMCTL_LOG"

make_bundle() {
  local dir=$1 cmd=$2
  mkdir -p "$dir"
  cat > "$dir/project.json" <<EOF
{
  "project": "demo",
  "component": "svc",
  "appType": "linux-systemd",
  "frameworkVersion": "2026.12.1",
  "keepReleases": 10,
  "healthcheck": { "url": "", "command": "$cmd", "timeoutSeconds": 0, "intervalSeconds": 0 },
  "systemd": { "unit": "demo.service" }
}
EOF
}

make_artifact() {
  local file=$1
  local d="$TMP/art-$(basename "$file" .tar.gz)"
  rm -rf "$d"
  mkdir -p "$d/app"
  printf 'dll\n' > "$d/app/app.dll"
  tar -czf "$file" -C "$d" .
}

make_release_json() {
  local file=$1 build=$2 artifact=$3
  printf '{"project":"demo","component":"svc","build":%s,"appType":"linux-systemd","branch":"/trunk","svnRevision":"100","frameworkVersion":"2026.12.1","sha256":"%s"}\n' \
    "$build" "$(sha256sum "$artifact" | cut -d' ' -f1)" > "$file"
}

deploy_build() {  # deploy_build <root> <build> <bundle>
  local root=$1 build=$2 bundle=$3
  make_artifact "$TMP/a$build.tar.gz"
  make_release_json "$TMP/r$build.json" "$build" "$TMP/a$build.tar.gz"
  "$SCRIPTS/deploy.sh" --project demo --component svc --env prod --build "$build" \
    --artifact "$TMP/a$build.tar.gz" --release-json "$TMP/r$build.json" \
    --deploy-bundle "$bundle" --root "$root"
}

current() { cat "$1/state/svc-current.build"; }
last_restart_count() { grep -c "restart demo.service" "$SYSTEMCTL_LOG" || true; }

make_bundle "$TMP/b1" "true"
make_bundle "$TMP/b-fail" "false"

# deploy 1
deploy_build "$ROOT" 1 "$TMP/b1" >/dev/null
grep -q "restart demo.service" "$SYSTEMCTL_LOG"
[ -f "$ROOT/releases/svc/1/app/app.dll" ] || fail "release files missing"
assert_eq "$(current "$ROOT")" "1"

# deploy 2
deploy_build "$ROOT" 2 "$TMP/b1" >/dev/null
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(cat "$ROOT/state/svc-prev.build")" "1"

# re-deploying the build that is already current keeps the rollback target
deploy_build "$ROOT" 2 "$TMP/b1" >/dev/null
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(cat "$ROOT/state/svc-prev.build")" "1"

# a failed retry of the active build keeps its files and both pointers, and restarts back onto it
if deploy_build "$ROOT" 2 "$TMP/b-fail" >/dev/null 2>&1; then
  fail "failed retry of the active build must fail"
fi
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(cat "$ROOT/state/svc-prev.build")" "1"
[ -f "$ROOT/releases/svc/current/app/app.dll" ] || fail "active build files must survive a failed retry"

# deploy 3 with failing health check restores previous and restarts it
: > "$SYSTEMCTL_LOG"
if deploy_build "$ROOT" 3 "$TMP/b-fail" >/dev/null 2>&1; then
  fail "deploy 3 with failing health check must fail"
fi
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(cat "$ROOT/releases/svc/current/app/app.dll")" "dll"
assert_eq "$(last_restart_count)" "2"
grep -q '"build":"3".*"reason":"health check failed".*"result":"failed"' "$ROOT/state/svc-history.jsonl"

# rollback to 1
"$SCRIPTS/rollback.sh" --project demo --component svc --env prod --build 1 --root "$ROOT" >/dev/null
assert_eq "$(current "$ROOT")" "1"
assert_eq "$(cat "$ROOT/state/svc-prev.build")" "2"

# rollback missing build fails
if "$SCRIPTS/rollback.sh" --project demo --component svc --env prod --build 99 --root "$ROOT" >/dev/null 2>&1; then
  fail "rollback to missing build must fail"
fi
assert_eq "$(current "$ROOT")" "1"

# a failed first deploy stops the unit and records no current version
ROOT_FIRST="$TMP/root-first"
: > "$SYSTEMCTL_LOG"
if deploy_build "$ROOT_FIRST" 1 "$TMP/b-fail" >/dev/null 2>&1; then
  fail "failing first deploy must fail"
fi
assert_eq "$(tail -1 "$SYSTEMCTL_LOG")" "stop demo.service"
[ ! -e "$ROOT_FIRST/state/svc-current.build" ] || fail "failed first deploy must not record a current version"
[ ! -e "$ROOT_FIRST/releases/svc/current" ] || fail "failed first deploy must not leave a current link"
grep -q '"result":"failed"' "$ROOT_FIRST/state/svc-history.jsonl"

[ -z "$(ls -A "$ROOT/releases/svc" | grep -E '\.(tmp|old)\.' || true)" ] || fail "no temp dir may remain under releases/"

echo "test-linux-systemd OK"
