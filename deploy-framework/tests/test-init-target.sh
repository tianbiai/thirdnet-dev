#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/helpers.sh"

SCRIPTS="$FRAMEWORK_DIR/scripts"
ROOT="$TMP/root"
mkdir -p "$ROOT/config"
printf 'KEEP=1\n' > "$ROOT/config/app.env"

# init target
bash "$SCRIPTS/init-target.sh" --project demo --env prod --root "$ROOT" >/dev/null
for d in config incoming work releases data logs state; do
  [ -d "$ROOT/$d" ] || fail "missing layout dir: $d"
done
[ -f "$ROOT/tools/framework/scripts/deploy.sh" ] || fail "framework runtime not installed"
[ -x "$ROOT/tools/rollback-local.sh" ] || fail "rollback-local.sh missing or not executable"
assert_eq "$(cat "$ROOT/config/app.env")" "KEEP=1"
# idempotent
bash "$SCRIPTS/init-target.sh" --project demo --env prod --root "$ROOT" >/dev/null
assert_eq "$(cat "$ROOT/config/app.env")" "KEEP=1"

# deploy builds 1 and 2 with linux-static
mkdir -p "$TMP/b1"
cat > "$TMP/b1/project.json" <<'EOF'
{"project":"demo","component":"web","appType":"linux-static","frameworkVersion":"2026.12.1","keepReleases":10,"healthcheck":{"url":"","command":"true","timeoutSeconds":0,"intervalSeconds":0}}
EOF
for b in 1 2; do
  mkdir -p "$TMP/art"
  printf 'v%s\n' "$b" > "$TMP/art/index.html"
  tar -czf "$TMP/a$b.tar.gz" -C "$TMP/art" .
  rm -rf "$TMP/art"
  printf '{"project":"demo","component":"web","build":%s,"appType":"linux-static","frameworkVersion":"2026.12.1","svnRevision":"100","sha256":"%s"}\n' \
    "$b" "$(sha256sum "$TMP/a$b.tar.gz" | cut -d' ' -f1)" > "$TMP/r$b.json"
  "$SCRIPTS/deploy.sh" --project demo --component web --env prod --build "$b" \
    --artifact "$TMP/a$b.tar.gz" --release-json "$TMP/r$b.json" \
    --deploy-bundle "$TMP/b1" --root "$ROOT" >/dev/null
done
assert_eq "$(cat "$ROOT/state/web-current.build")" "2"
assert_eq "$(cat "$ROOT/state/web-prev.build")" "1"

# local emergency rollback without Jenkins uses prev build
bash "$ROOT/tools/rollback-local.sh" --project demo --env prod --component web --root "$ROOT" >/dev/null
assert_eq "$(cat "$ROOT/state/web-current.build")" "1"
assert_eq "$(cat "$ROOT/state/web-prev.build")" "2"
grep -q '"action":"rollback".*local-emergency' "$ROOT/state/web-history.jsonl"

# no previous build -> fail, current unchanged
ROOT2="$TMP/root2"
bash "$SCRIPTS/init-target.sh" --project demo --env prod --root "$ROOT2" >/dev/null
"$SCRIPTS/deploy.sh" --project demo --component web --env prod --build 1 \
  --artifact "$TMP/a1.tar.gz" --release-json "$TMP/r1.json" \
  --deploy-bundle "$TMP/b1" --root "$ROOT2" >/dev/null
if bash "$ROOT2/tools/rollback-local.sh" --project demo --env prod --component web --root "$ROOT2" >/dev/null 2>&1; then
  fail "rollback-local without previous build must fail"
fi
assert_eq "$(cat "$ROOT2/state/web-current.build")" "1"

echo "test-init-target OK"
