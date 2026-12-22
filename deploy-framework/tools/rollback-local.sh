#!/usr/bin/env bash
# Local emergency rollback: does not require Jenkins or the agent.
# Installed under <target-root>/tools/rollback-local.sh; also runnable from the repo layout.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if [ -f "$SCRIPT_DIR/framework/scripts/common.sh" ]; then
  FW_SCRIPTS="$SCRIPT_DIR/framework/scripts"
elif [ -f "$SCRIPT_DIR/../scripts/common.sh" ]; then
  FW_SCRIPTS=$(cd "$SCRIPT_DIR/../scripts" && pwd)
else
  echo "[deploy][ERROR] framework runtime not found next to $SCRIPT_DIR" >&2
  exit 1
fi
. "$FW_SCRIPTS/common.sh"

PROJECT=""
ENV=""
COMPONENT=""
BUILD=""
REASON=""
ROOT_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT=${2:-}; shift 2 ;;
    --env) ENV=${2:-}; shift 2 ;;
    --component) COMPONENT=${2:-}; shift 2 ;;
    --build) BUILD=${2:-}; shift 2 ;;
    --reason) REASON=${2:-}; shift 2 ;;
    --root) ROOT_ARG=${2:-}; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -n "$PROJECT" ] || die "missing --project"
[ -n "$ENV" ] || die "missing --env"
[ -n "$COMPONENT" ] || die "missing --component"

if [ -n "$ROOT_ARG" ]; then
  ROOT=$ROOT_ARG
else
  ROOT=$(resolve_root "$PROJECT" "$ENV")
fi

if [ -z "$BUILD" ]; then
  BUILD=$(prev_build "$ROOT" "$COMPONENT")
fi
[ -n "$BUILD" ] || die "no previous build available for $COMPONENT in $ROOT"
[ -n "$REASON" ] || REASON="local-emergency"

log "local rollback: $COMPONENT -> build $BUILD (reason: $REASON)"
bash "$FW_SCRIPTS/rollback.sh" --project "$PROJECT" --component "$COMPONENT" --env "$ENV" \
  --build "$BUILD" --reason "$REASON" --root "$ROOT"
