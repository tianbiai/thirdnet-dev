#!/usr/bin/env bash
# Linux dispatcher: validate everything, verify integrity, then hand over to the adapter.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$SCRIPT_DIR/common.sh"

DISPATCH_ACTION=deploy
PROJECT=""
COMPONENT=""
ENV=""
BUILD=""
ARTIFACT=""
RELEASE_JSON=""
DEPLOY_BUNDLE=""
ROOT_ARG=""
APP_TYPE_ARG=""
ROOT=""
LOCK_HELD=0

while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT=${2:-}; shift 2 ;;
    --component) COMPONENT=${2:-}; shift 2 ;;
    --env) ENV=${2:-}; shift 2 ;;
    --build) BUILD=${2:-}; shift 2 ;;
    --artifact) ARTIFACT=${2:-}; shift 2 ;;
    --release-json) RELEASE_JSON=${2:-}; shift 2 ;;
    --deploy-bundle) DEPLOY_BUNDLE=${2:-}; shift 2 ;;
    --root) ROOT_ARG=${2:-}; shift 2 ;;
    --app-type) APP_TYPE_ARG=${2:-}; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -n "$PROJECT" ] || die "missing --project"
[ -n "$COMPONENT" ] || die "missing --component"
[ -n "$ENV" ] || die "missing --env"
[ -n "$BUILD" ] || die "missing --build"
[ -n "$ARTIFACT" ] || die "missing --artifact"
[ -n "$RELEASE_JSON" ] || die "missing --release-json"
[ -n "$DEPLOY_BUNDLE" ] || die "missing --deploy-bundle"
assert_name "$PROJECT" "project"
assert_name "$COMPONENT" "component"
assert_name "$ENV" "environment"
assert_build_number "$BUILD"

if [ -n "$ROOT_ARG" ]; then
  ROOT=$ROOT_ARG
else
  ROOT=$(resolve_root "$PROJECT" "$ENV")
  if [ -n "${DEPLOY_ROOT:-}" ] && [ "$(basename "$DEPLOY_ROOT")" != "$ENV" ] && [ "${DEPLOY_ALLOW_ANY_ROOT:-}" != "1" ]; then
    die "DEPLOY_ROOT '$DEPLOY_ROOT' does not end with '$ENV': one root must not serve two environments (override with DEPLOY_ALLOW_ANY_ROOT=1)"
  fi
fi

export PROJECT COMPONENT ENV BUILD ROOT ARTIFACT RELEASE_JSON
export DEPLOY_OPERATOR="${DEPLOY_OPERATOR:-jenkins}"
export DEPLOY_APPROVER="${DEPLOY_APPROVER:-}"
APP_TYPE=""
FRAMEWORK_VERSION=""
SVN_REVISION=""
export APP_TYPE FRAMEWORK_VERSION SVN_REVISION
trap '_dispatch_exit $?' EXIT

# Called on every exit. Releases the lock, drops an unpublished staging directory, and makes
# sure a failure that no adapter reported itself still reaches the history file.
_dispatch_exit() {
  local code=$1
  if [ "${LOCK_HELD:-0}" -eq 1 ]; then
    release_lock "$ROOT" "$COMPONENT"
    LOCK_HELD=0
  fi
  if [ -n "${CURRENT_STAGE:-}" ] && [ -d "${CURRENT_STAGE:-/nonexistent}" ]; then
    rm -rf "$CURRENT_STAGE"
  fi
  if [ "$code" -ne 0 ] && [ "${FAIL_RECORDED:-0}" -ne 1 ] && [ -n "${ROOT:-}" ] && [ -n "${COMPONENT:-}" ] && [ -d "$ROOT/state" ]; then
    append_history "$ROOT" "$COMPONENT" "$DISPATCH_ACTION" "${ENV:-}" "${BUILD:-}" \
      "$(current_build "$ROOT" "$COMPONENT")" failed "${DEPLOY_FAIL_REASON:-unexpected error, see the deploy log}"
  fi
}

ensure_layout "$ROOT"

[ -f "$RELEASE_JSON" ] || die "release json not found: $RELEASE_JSON"
[ -f "$ARTIFACT" ] || die "artifact not found: $ARTIFACT"
[ -e "$DEPLOY_BUNDLE" ] || die "deploy bundle not found: $DEPLOY_BUNDLE"

REL_PROJECT=$(json_get "$RELEASE_JSON" project) || die "release.json missing project"
REL_COMPONENT=$(json_get "$RELEASE_JSON" component) || die "release.json missing component"
REL_BUILD=$(json_get "$RELEASE_JSON" build) || die "release.json missing build"
REL_APP_TYPE=$(json_get "$RELEASE_JSON" appType) || die "release.json missing appType"
REL_SHA256=$(json_get "$RELEASE_JSON" sha256) || die "release.json missing sha256; refusing an unverified artifact"
REL_BUNDLE_SHA256=$(json_get "$RELEASE_JSON" deployBundleSha256 || true)
REL_FRAMEWORK=$(json_get "$RELEASE_JSON" frameworkVersion || true)
REL_REVISION=$(json_get "$RELEASE_JSON" svnRevision || true)

[ "$REL_PROJECT" = "$PROJECT" ] || die "release.json project mismatch: $REL_PROJECT != $PROJECT"
[ "$REL_COMPONENT" = "$COMPONENT" ] || die "release.json component mismatch: $REL_COMPONENT != $COMPONENT"
[ "$REL_BUILD" = "$BUILD" ] || die "release.json build mismatch: $REL_BUILD != $BUILD"
if [ -n "$APP_TYPE_ARG" ] && [ "$APP_TYPE_ARG" != "$REL_APP_TYPE" ]; then
  die "appType argument mismatch: $APP_TYPE_ARG != $REL_APP_TYPE"
fi
assert_app_type "$REL_APP_TYPE"
APP_TYPE=$REL_APP_TYPE
FRAMEWORK_VERSION=$REL_FRAMEWORK
SVN_REVISION=$REL_REVISION

# Integrity: the artifact must match the hash recorded by the build. The deploy bundle may come
# as an archive (verified here, then extracted) or as a directory an upstream step already
# verified. Nothing is extracted or switched before both checks pass.
assert_sha256 "$REL_SHA256"
verify_sha256 "$ARTIFACT" "$REL_SHA256"

if [ -d "$DEPLOY_BUNDLE" ]; then
  BUNDLE_DIR=$DEPLOY_BUNDLE
else
  [ -n "$REL_BUNDLE_SHA256" ] || die "deploy bundle is a file but release.json has no deployBundleSha256"
  assert_sha256 "$REL_BUNDLE_SHA256"
  verify_sha256 "$DEPLOY_BUNDLE" "$REL_BUNDLE_SHA256"
  BUNDLE_DIR="$ROOT/work/$COMPONENT/deploy-$BUILD"
  rm -rf "$BUNDLE_DIR"
  mkdir -p "$BUNDLE_DIR"
  case "$DEPLOY_BUNDLE" in
    *.zip)
      command -v unzip >/dev/null 2>&1 || die "unzip is not available to extract $DEPLOY_BUNDLE"
      unzip -q -o "$DEPLOY_BUNDLE" -d "$BUNDLE_DIR" || die "failed to extract deploy bundle: $DEPLOY_BUNDLE"
      ;;
    *)
      tar -xzf "$DEPLOY_BUNDLE" -C "$BUNDLE_DIR" || die "failed to extract deploy bundle: $DEPLOY_BUNDLE"
      ;;
  esac
fi

BUNDLE_CONF="$BUNDLE_DIR/project.json"
[ -f "$BUNDLE_CONF" ] || die "project.json not found in the deploy bundle"
BUNDLE_APP_TYPE=$(json_get "$BUNDLE_CONF" appType) || die "project.json missing appType"
BUNDLE_PROJECT=$(json_get "$BUNDLE_CONF" project || true)
BUNDLE_COMPONENT=$(json_get "$BUNDLE_CONF" component || true)
[ "$BUNDLE_APP_TYPE" = "$APP_TYPE" ] || die "project.json appType mismatch: $BUNDLE_APP_TYPE != $APP_TYPE"
[ -z "$BUNDLE_PROJECT" ] || [ "$BUNDLE_PROJECT" = "$PROJECT" ] || die "project.json project mismatch: $BUNDLE_PROJECT != $PROJECT"
[ -z "$BUNDLE_COMPONENT" ] || [ "$BUNDLE_COMPONENT" = "$COMPONENT" ] || die "project.json component mismatch: $BUNDLE_COMPONENT != $COMPONENT"
export DEPLOY_BUNDLE="$BUNDLE_DIR"

acquire_lock "$ROOT" "$COMPONENT"
LOCK_HELD=1

ADAPTER="$SCRIPT_DIR/adapters/${APP_TYPE}.sh"
[ -f "$ADAPTER" ] || die "adapter not found for appType: $APP_TYPE"

. "$ADAPTER"
adapter_deploy
