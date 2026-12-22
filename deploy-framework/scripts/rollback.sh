#!/usr/bin/env bash
# Linux dispatcher for rollbacks: bring a build that is still on the target back into effect.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$SCRIPT_DIR/common.sh"

DISPATCH_ACTION=rollback
PROJECT=""
COMPONENT=""
ENV=""
BUILD=""
REASON=""
ROOT_ARG=""
ROOT=""
LOCK_HELD=0

while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT=${2:-}; shift 2 ;;
    --component) COMPONENT=${2:-}; shift 2 ;;
    --env) ENV=${2:-}; shift 2 ;;
    --build) BUILD=${2:-}; shift 2 ;;
    --reason) REASON=${2:-}; shift 2 ;;
    --root) ROOT_ARG=${2:-}; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -n "$PROJECT" ] || die "missing --project"
[ -n "$COMPONENT" ] || die "missing --component"
[ -n "$ENV" ] || die "missing --env"
[ -n "$BUILD" ] || die "missing --build"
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

export PROJECT COMPONENT ENV BUILD ROOT REASON
export DEPLOY_OPERATOR="${DEPLOY_OPERATOR:-jenkins}"
export DEPLOY_APPROVER="${DEPLOY_APPROVER:-}"
APP_TYPE=""
FRAMEWORK_VERSION="${FRAMEWORK_VERSION:-}"
SVN_REVISION="${SVN_REVISION:-}"
export APP_TYPE FRAMEWORK_VERSION SVN_REVISION
trap '_dispatch_exit $?' EXIT

_dispatch_exit() {
  local code=$1
  if [ "${LOCK_HELD:-0}" -eq 1 ]; then
    release_lock "$ROOT" "$COMPONENT"
    LOCK_HELD=0
  fi
  if [ "$code" -ne 0 ] && [ "${FAIL_RECORDED:-0}" -ne 1 ] && [ -n "${ROOT:-}" ] && [ -n "${COMPONENT:-}" ] && [ -d "$ROOT/state" ]; then
    append_history "$ROOT" "$COMPONENT" "$DISPATCH_ACTION" "${ENV:-}" "${BUILD:-}" \
      "$(current_build "$ROOT" "$COMPONENT")" failed "${DEPLOY_FAIL_REASON:-unexpected error, see the rollback log}"
  fi
}

ensure_layout "$ROOT"

RELEASE_DIR="$ROOT/releases/$COMPONENT/$BUILD"
[ -d "$RELEASE_DIR" ] || die "release build $BUILD not found for component $COMPONENT"
CONF_FILE="$RELEASE_DIR/deploy/project.json"
[ -f "$CONF_FILE" ] || die "project.json not found for build $BUILD"
APP_TYPE=$(json_get "$CONF_FILE" appType) || die "cannot read appType from $CONF_FILE"
assert_app_type "$APP_TYPE"

# The release metadata copied in at deploy time keeps the history rows of a rollback complete
# even when no Jenkins job is driving it.
META_FILE="$RELEASE_DIR/release.json"
if [ -f "$META_FILE" ]; then
  v=$(json_get "$META_FILE" frameworkVersion || true)
  [ -z "$v" ] || FRAMEWORK_VERSION=$v
  v=$(json_get "$META_FILE" svnRevision || true)
  [ -z "$v" ] || SVN_REVISION=$v
fi
export APP_TYPE FRAMEWORK_VERSION SVN_REVISION

acquire_lock "$ROOT" "$COMPONENT"
LOCK_HELD=1

ADAPTER="$SCRIPT_DIR/adapters/${APP_TYPE}.sh"
[ -f "$ADAPTER" ] || die "adapter not found for appType: $APP_TYPE"

. "$ADAPTER"
adapter_rollback
