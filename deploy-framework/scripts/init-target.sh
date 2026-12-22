#!/usr/bin/env bash
# Initialize a Linux target directory skeleton and install the framework runtime + local rollback tool.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
FRAMEWORK_DIR=$(cd "$SCRIPT_DIR/.." && pwd)
. "$SCRIPT_DIR/common.sh"

PROJECT=""
ENV=""
ROOT_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT=${2:-}; shift 2 ;;
    --env) ENV=${2:-}; shift 2 ;;
    --root) ROOT_ARG=${2:-}; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -n "$PROJECT" ] || die "missing --project"
[ -n "$ENV" ] || die "missing --env"
[[ "$ENV" =~ ^[a-z0-9_-]+$ ]] || die "invalid --env: $ENV"

if [ -n "$ROOT_ARG" ]; then
  ROOT=$ROOT_ARG
else
  ROOT=$(resolve_root "$PROJECT" "$ENV")
fi

ensure_layout "$ROOT"
FW_DEST="$ROOT/tools/framework"
mkdir -p "$FW_DEST/scripts/adapters"
cp -f "$FRAMEWORK_DIR/VERSION" "$FW_DEST/VERSION"
cp -f "$SCRIPT_DIR/common.sh" "$SCRIPT_DIR/deploy.sh" "$SCRIPT_DIR/rollback.sh" "$SCRIPT_DIR/list.sh" "$FW_DEST/scripts/"
cp -f "$SCRIPT_DIR/deploy.ps1" "$SCRIPT_DIR/rollback.ps1" "$SCRIPT_DIR/list.ps1" "$FW_DEST/scripts/"
cp -f "$SCRIPT_DIR"/adapters/* "$FW_DEST/scripts/adapters/"
mkdir -p "$ROOT/tools"
cp -f "$FRAMEWORK_DIR/tools/rollback-local.sh" "$ROOT/tools/rollback-local.sh"
chmod +x "$ROOT/tools/rollback-local.sh" "$FW_DEST/scripts/"*.sh 2>/dev/null || true

if [ ! -f "$ROOT/config/app.env" ] && [ ! -f "$ROOT/config/app.env.example" ]; then
  printf '# %s %s runtime config; chmod 600; never commit secrets\n' "$PROJECT" "$ENV" > "$ROOT/config/app.env.example"
fi

log "initialized target $ROOT for $PROJECT/$ENV"
