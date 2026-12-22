#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/helpers.sh"

SCRIPTS="$FRAMEWORK_DIR/scripts"
ROOT="$TMP/root"
mkdir -p "$ROOT/config" "$TMP/bin"
printf 'FOO=bar\n' > "$ROOT/config/app.env"

# docker stub: records every call, remembers which image tags were loaded or built,
# and can be told to fail one verb (DOCKER_STUB_FAIL="<verb>", e.g. "load -i").
cat > "$TMP/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "${DEPLOY_IMAGE:-}|$*" >> "$DOCKER_STUB_LOG"
if [ "${DOCKER_STUB_FAIL:-}" = "$1 $2" ]; then exit 1; fi
case "$1 $2" in
  "image inspect") grep -qxF -- "$3" "$DOCKER_STUB_IMAGES" 2>/dev/null ;;
  "load -i") echo "$DEPLOY_IMAGE" >> "$DOCKER_STUB_IMAGES" ;;
  "build -t") echo "$3" >> "$DOCKER_STUB_IMAGES" ;;
  *) exit 0 ;;
esac
EOF
chmod +x "$TMP/bin/docker"
export PATH="$TMP/bin:$PATH"
export DOCKER_STUB_LOG="$TMP/docker.log"
export DOCKER_STUB_IMAGES="$TMP/docker-images.txt"
: > "$DOCKER_STUB_LOG"
: > "$DOCKER_STUB_IMAGES"

make_bundle() {
  local dir=$1 cmd=$2 kind=$3
  mkdir -p "$dir"
  local extra=""
  if [ "$kind" = "app-tar" ]; then
    extra=', "dockerfile": "Dockerfile"'
    printf 'FROM scratch\n' > "$dir/Dockerfile"
  fi
  cat > "$dir/project.json" <<EOF
{
  "project": "demo",
  "component": "api",
  "appType": "linux-docker",
  "frameworkVersion": "2026.12.1",
  "keepReleases": 10,
  "frontendConfigMode": null,
  "healthcheck": { "url": "", "command": "$cmd", "timeoutSeconds": 0, "intervalSeconds": 0 },
  "docker": {
    "service": "api",
    "composeFile": "docker-compose.yml",
    "imageRepository": "demo-api",
    "artifactKind": "$kind"$extra
  }
}
EOF
  printf 'services:\n  api:\n    image: ${DEPLOY_IMAGE}\n' > "$dir/docker-compose.yml"
}

make_artifact() {
  local file=$1 kind=$2
  local d="$TMP/art-$(basename "$file" .tar.gz)"
  rm -rf "$d"
  mkdir -p "$d"
  if [ "$kind" = "app-tar" ]; then
    mkdir -p "$d/app"
    printf 'dll\n' > "$d/app/app.dll"
  else
    printf 'image\n' > "$d/image.txt"
  fi
  tar -czf "$file" -C "$d" .
}

make_release_json() {
  local file=$1 build=$2 artifact=$3
  printf '{"project":"demo","component":"api","build":%s,"appType":"linux-docker","branch":"/trunk","svnRevision":"100","frameworkVersion":"2026.12.1","sha256":"%s"}\n' \
    "$build" "$(sha256sum "$artifact" | cut -d' ' -f1)" > "$file"
}

deploy_build() {  # deploy_build <root> <build> <bundle> <kind>
  local root=$1 build=$2 bundle=$3 kind=$4
  make_artifact "$TMP/a$build.tar.gz" "$kind"
  make_release_json "$TMP/r$build.json" "$build" "$TMP/a$build.tar.gz"
  "$SCRIPTS/deploy.sh" --project demo --component api --env prod --build "$build" \
    --artifact "$TMP/a$build.tar.gz" --release-json "$TMP/r$build.json" \
    --deploy-bundle "$bundle" --root "$root"
}

current() { cat "$1/state/api-current.build"; }
count_calls() { grep -c -- "$1" "$DOCKER_STUB_LOG" || true; }

make_bundle "$TMP/b-image" "true" "image-tar"
make_bundle "$TMP/b-app" "true" "app-tar"
make_bundle "$TMP/b-fail" "false" "image-tar"

# 1) image-tar deploy loads the image and brings up only its service
deploy_build "$ROOT" 1 "$TMP/b-image" image-tar >/dev/null
grep -q "demo-api:1|load -i $TMP/a1.tar.gz" "$DOCKER_STUB_LOG"
grep -q "demo-api:1|compose -p demo-prod -f $ROOT/releases/api/1/deploy/docker-compose.yml --env-file $ROOT/config/app.env up -d --no-deps api" "$DOCKER_STUB_LOG"
assert_eq "$(current "$ROOT")" "1"
grep -q '"result":"success"' "$ROOT/state/api-history.jsonl"

# 2) app-tar deploy builds a slim image from the staging directory (nothing published before the build succeeds)
deploy_build "$ROOT" 2 "$TMP/b-app" app-tar >/dev/null
grep -qE "\|build -t demo-api:2 -f $ROOT/work/api/\.stage-2\.[0-9]+/deploy/Dockerfile $ROOT/work/api/2/app" "$DOCKER_STUB_LOG"
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(cat "$ROOT/state/api-prev.build")" "1"

# 2b) re-deploying the build that is already current: no rebuild, rollback target kept
builds_before=$(count_calls "build -t demo-api:2")
deploy_build "$ROOT" 2 "$TMP/b-app" app-tar >/dev/null
assert_eq "$(count_calls "build -t demo-api:2")" "$builds_before"
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(cat "$ROOT/state/api-prev.build")" "1"

# 3) a failed retry of the active build never replaces the live image and keeps both pointers
if deploy_build "$ROOT" 2 "$TMP/b-fail" image-tar >/dev/null 2>&1; then
  fail "failed retry of the active build must fail"
fi
assert_eq "$(count_calls "demo-api:2|load -i")" "0"
assert_eq "$(current "$ROOT")" "2"
assert_eq "$(cat "$ROOT/state/api-prev.build")" "1"
grep -q "demo-api:2|compose -p demo-prod -f $ROOT/releases/api/2/deploy/docker-compose.yml" "$DOCKER_STUB_LOG"
grep -q '"build":"2".*"result":"failed"' "$ROOT/state/api-history.jsonl"

# 4) a different failing build restores the previous image and keeps current at 2
if deploy_build "$ROOT" 3 "$TMP/b-fail" image-tar >/dev/null 2>&1; then
  fail "deploy 3 with failing health check must fail"
fi
assert_eq "$(current "$ROOT")" "2"
grep -q "demo-api:2|compose -p demo-prod -f $ROOT/releases/api/2/deploy/docker-compose.yml" "$DOCKER_STUB_LOG"
grep -q '"build":"3".*"reason":"health check failed".*"result":"failed"' "$ROOT/state/api-history.jsonl"

# 5) rollback to build 1 uses build 1's compose file and image
"$SCRIPTS/rollback.sh" --project demo --component api --env prod --build 1 --reason "rb" --root "$ROOT" >/dev/null
grep -q "demo-api:1|compose -p demo-prod -f $ROOT/releases/api/1/deploy/docker-compose.yml" "$DOCKER_STUB_LOG"
assert_eq "$(current "$ROOT")" "1"
assert_eq "$(cat "$ROOT/state/api-prev.build")" "2"
grep -q '"action":"rollback"' "$ROOT/state/api-history.jsonl"

# 6) rollback to a missing build fails and keeps current
if "$SCRIPTS/rollback.sh" --project demo --component api --env prod --build 99 --root "$ROOT" >/dev/null 2>&1; then
  fail "rollback to missing build must fail"
fi
assert_eq "$(current "$ROOT")" "1"

# 7) missing config/app.env fails and keeps current
mv "$ROOT/config/app.env" "$TMP/app.env.bak"
if deploy_build "$ROOT" 4 "$TMP/b-image" image-tar >/dev/null 2>&1; then
  fail "deploy without config/app.env must fail"
fi
assert_eq "$(current "$ROOT")" "1"
mv "$TMP/app.env.bak" "$ROOT/config/app.env"

# 8) a failed first deploy stops what it started and records no current version
ROOT_FIRST="$TMP/root-first"
mkdir -p "$ROOT_FIRST/config"
printf 'FOO=bar\n' > "$ROOT_FIRST/config/app.env"
if deploy_build "$ROOT_FIRST" 1 "$TMP/b-fail" image-tar >/dev/null 2>&1; then
  fail "failing first deploy must fail"
fi
grep -q "demo-api:1|compose -p demo-prod -f $ROOT_FIRST/releases/api/1/deploy/docker-compose.yml --env-file $ROOT_FIRST/config/app.env stop api" "$DOCKER_STUB_LOG"
[ ! -e "$ROOT_FIRST/state/api-current.build" ] || fail "failed first deploy must not record a current version"
grep -q '"result":"failed"' "$ROOT_FIRST/state/api-history.jsonl"

# 9) a failed image load is recorded and changes nothing
if (export DOCKER_STUB_FAIL="load -i"; deploy_build "$ROOT" 5 "$TMP/b-image" image-tar) >/dev/null 2>&1; then
  fail "failed docker load must fail the deploy"
fi
assert_eq "$(current "$ROOT")" "1"
grep -q '"build":"5".*"reason":"docker load failed[^"]*".*"result":"failed"' "$ROOT/state/api-history.jsonl"
[ ! -e "$ROOT/releases/api/5" ] || [ -z "$(ls -A "$ROOT/releases/api/5" 2>/dev/null)" ] || fail "a failed image load must not leave a published release dir"
[ -z "$(ls -A "$ROOT/releases/api" | grep -E '\.(tmp|old)\.' || true)" ] || fail "no temp dir may remain under releases/"

echo "test-linux-docker OK"
