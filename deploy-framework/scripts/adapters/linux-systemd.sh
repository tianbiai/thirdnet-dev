#!/usr/bin/env bash
# linux-systemd adapter: versioned release directories, `current` link, unit restart.

_systemd_conf() {
  json_get "$CONF_FILE" "$1" || true
}

_systemd_load_conf() {
  CONF_FILE=$1
  [ -f "$CONF_FILE" ] || die "project.json not found: $CONF_FILE"
  SYSTEMD_UNIT=$(_systemd_conf unit) || die "project.json missing systemd.unit"
  [[ "$SYSTEMD_UNIT" =~ ^[A-Za-z0-9][A-Za-z0-9._@:-]*\.service$ ]] || die "unsafe systemd.unit: '$SYSTEMD_UNIT'"
  KEEP=$(_systemd_conf keepReleases)
  KEEP=${KEEP:-10}
}

_systemd_health() {
  local url cmd timeout interval
  url=$(_systemd_conf url)
  cmd=$(_systemd_conf command)
  timeout=$(_systemd_conf timeoutSeconds)
  interval=$(_systemd_conf intervalSeconds)
  health_check "$url" "$cmd" "${timeout:-120}" "${interval:-5}"
}

_systemd_stop() {
  systemctl stop "$SYSTEMD_UNIT" || log "could not stop $SYSTEMD_UNIT"
}

# _systemd_unwind <action> <build> <fallback-build> <reason> — undo a failed deploy or rollback:
# switch back to the fallback build and restart onto it, or stop the unit when nothing ran before.
# Then record the failure and exit non-zero.
_systemd_unwind() {
  local action=$1 build=$2 fallback=$3 reason=$4
  local rdir="$ROOT/releases/$COMPONENT"
  if [ -n "$fallback" ] && [ "$fallback" != "$build" ] && [ -d "$rdir/$fallback" ]; then
    switch_current_link "$ROOT" "$COMPONENT" "$fallback"
    systemctl restart "$SYSTEMD_UNIT" || log "could not restart $SYSTEMD_UNIT on build $fallback"
  elif [ -z "$fallback" ]; then
    _systemd_stop
    rm -rf "$rdir/current" "$rdir/.current-build"
  fi
  fail_action "$action" "$ROOT" "$COMPONENT" "$ENV" "$build" "$fallback" "$reason"
}

adapter_deploy() {
  _systemd_load_conf "$DEPLOY_BUNDLE/project.json"

  local rdir="$ROOT/releases/$COMPONENT"
  local release_dir="$rdir/$BUILD"
  clean_stage_dirs "$ROOT" "$COMPONENT"
  mkdir -p "$rdir" "$ROOT/work/$COMPONENT"

  local prev
  prev=$(current_build "$ROOT" "$COMPONENT")

  # Re-deploying the build that is already live does not touch its files.
  if [ "$BUILD" = "$prev" ] && [ -n "$(ls -A "$release_dir" 2>/dev/null)" ]; then
    log "build $BUILD is already current; keeping its files"
  else
    CURRENT_STAGE=$(new_stage_dir "$ROOT" "$COMPONENT" "$BUILD")
    mkdir -p "$CURRENT_STAGE"
    tar -xzf "$ARTIFACT" -C "$CURRENT_STAGE" || die "failed to extract artifact (corrupt or not a tar.gz): $ARTIFACT"
    [ -n "$(ls -A "$CURRENT_STAGE")" ] || die "artifact is empty: $ARTIFACT"
    mkdir -p "$CURRENT_STAGE/deploy"
    cp -a "$DEPLOY_BUNDLE/." "$CURRENT_STAGE/deploy/" || die "failed to copy the deploy bundle"
    cp -f "$RELEASE_JSON" "$CURRENT_STAGE/release.json" || die "failed to copy release.json"
    publish_stage_dir "$CURRENT_STAGE" "$release_dir"
  fi

  switch_current_link "$ROOT" "$COMPONENT" "$BUILD"

  if ! systemctl restart "$SYSTEMD_UNIT"; then
    log "systemctl restart failed for $SYSTEMD_UNIT"
    _systemd_unwind deploy "$BUILD" "$prev" "systemctl restart failed"
  fi

  if ! _systemd_health; then
    log "health check failed for $COMPONENT build $BUILD"
    _systemd_unwind deploy "$BUILD" "$prev" "health check failed"
  fi

  write_state "$ROOT" "$COMPONENT" "$BUILD" "$prev" "$APP_TYPE"
  append_history "$ROOT" "$COMPONENT" deploy "$ENV" "$BUILD" "$prev" success "${DEPLOY_REMARK:-}"
  prune_release_dirs "$ROOT" "$COMPONENT" "$KEEP"
}

adapter_rollback() {
  local rdir="$ROOT/releases/$COMPONENT"
  local release_dir="$rdir/$BUILD"
  [ -d "$release_dir" ] || die "release build $BUILD not found for component $COMPONENT"
  [ -n "$(ls -A "$release_dir")" ] || die "release build $BUILD is empty"
  _systemd_load_conf "$release_dir/deploy/project.json"

  local cur
  cur=$(current_build "$ROOT" "$COMPONENT")

  switch_current_link "$ROOT" "$COMPONENT" "$BUILD"

  if ! systemctl restart "$SYSTEMD_UNIT"; then
    log "systemctl restart failed during rollback to $COMPONENT build $BUILD"
    _systemd_unwind rollback "$BUILD" "$cur" "systemctl restart failed during rollback"
  fi

  if ! _systemd_health; then
    log "health check failed during rollback to $COMPONENT build $BUILD"
    _systemd_unwind rollback "$BUILD" "$cur" "health check failed during rollback"
  fi

  write_state "$ROOT" "$COMPONENT" "$BUILD" "$cur" "$APP_TYPE"
  append_history "$ROOT" "$COMPONENT" rollback "$ENV" "$BUILD" "$cur" success "${REASON:-}"
  prune_release_dirs "$ROOT" "$COMPONENT" "$KEEP"
}

adapter_list() {
  local cur prev
  cur=$(current_build "$ROOT" "$COMPONENT")
  prev=$(prev_build "$ROOT" "$COMPONENT")
  printf 'CURRENT build=%s prev=%s component=%s env=%s\n' "${cur:--}" "${prev:--}" "$COMPONENT" "$ENV"
  if [ -f "$ROOT/state/$COMPONENT-history.jsonl" ]; then
    cat "$ROOT/state/$COMPONENT-history.jsonl" || true
  fi
}
