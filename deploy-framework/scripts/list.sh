#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$SCRIPT_DIR/common.sh"

PROJECT=""
COMPONENT=""
ENV=""
ROOT_ARG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT=${2:-}; shift 2 ;;
    --component) COMPONENT=${2:-}; shift 2 ;;
    --env) ENV=${2:-}; shift 2 ;;
    --root) ROOT_ARG=${2:-}; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -n "$PROJECT" ] || die "missing --project"
[ -n "$COMPONENT" ] || die "missing --component"
[ -n "$ENV" ] || die "missing --env"

if [ -n "$ROOT_ARG" ]; then
  ROOT=$ROOT_ARG
else
  ROOT=$(resolve_root "$PROJECT" "$ENV")
fi

CUR=$(current_build "$ROOT" "$COMPONENT")
PREV=$(prev_build "$ROOT" "$COMPONENT")
printf 'CURRENT build=%s prev=%s component=%s env=%s\n' "${CUR:--}" "${PREV:--}" "$COMPONENT" "$ENV"

HIST="$ROOT/state/$COMPONENT-history.jsonl"
if [ -f "$HIST" ]; then
  cat "$HIST" || true
fi
