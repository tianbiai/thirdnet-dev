#!/usr/bin/env bash
# linux-static adapter: versioned static site directories with an atomically switched `current`.

_static_conf() {
  json_get "$CONF_FILE" "$1" || true
}

_static_keep() {
  local k
  k=$(_static_conf keepReleases)
  printf '%s' "${k:-10}"
}

_static_health() {
  local url cmd timeout interval
  url=$(_static_conf url)
  cmd=$(_static_conf command)
  timeout=$(_static_conf timeoutSeconds)
  interval=$(_static_conf intervalSeconds)
  health_check "$url" "$cmd" "${timeout:-120}" "${interval:-5}"
}

# _static_unwind <action> <build> <fallback-build> <reason>
# After a failed deploy or rollback: serve the fallback build again, or serve nothing when there
# was no previous build. Then record the failure and exit non-zero.
_static_unwind() {
  local action=$1 build=$2 fallback=$3 reason=$4
  local rdir="$ROOT/releases/$COMPONENT"
  if [ -n "$fallback" ] && [ "$fallback" != "$build" ] && [ -d "$rdir/$fallback" ]; then
    switch_current_link "$ROOT" "$COMPONENT" "$fallback"
  elif [ -z "$fallback" ]; then
    rm -rf "$rdir/current" "$rdir/.current-build"
  fi
  fail_action "$action" "$ROOT" "$COMPONENT" "$ENV" "$build" "$fallback" "$reason"
}

adapter_deploy() {
  CONF_FILE="$DEPLOY_BUNDLE/project.json"
  [ -f "$CONF_FILE" ] || die "project.json not found in the deploy bundle"
  local rdir="$ROOT/releases/$COMPONENT"
  local release_dir="$rdir/$BUILD"
  clean_stage_dirs "$ROOT" "$COMPONENT"
  mkdir -p "$rdir" "$ROOT/work/$COMPONENT"

  local prev
  prev=$(current_build "$ROOT" "$COMPONENT")

  # Re-deploying the build that is already live does not touch its files: the artifact of a
  # build number is immutable, and replacing a live directory could not be undone on failure.
  if [ "$BUILD" = "$prev" ] && [ -f "$release_dir/index.html" ]; then
    log "build $BUILD is already current; keeping its files"
  else
    CURRENT_STAGE=$(new_stage_dir "$ROOT" "$COMPONENT" "$BUILD")
    mkdir -p "$CURRENT_STAGE"
    tar -xzf "$ARTIFACT" -C "$CURRENT_STAGE" || die "failed to extract artifact (corrupt or not a tar.gz): $ARTIFACT"
    [ -f "$CURRENT_STAGE/index.html" ] || die "artifact is not a static site (missing index.html): $ARTIFACT"
    mkdir -p "$CURRENT_STAGE/deploy"
    cp -a "$DEPLOY_BUNDLE/." "$CURRENT_STAGE/deploy/" || die "failed to copy the deploy bundle"
    cp -f "$RELEASE_JSON" "$CURRENT_STAGE/release.json" || die "failed to copy release.json"
    publish_stage_dir "$CURRENT_STAGE" "$release_dir"
  fi

  switch_current_link "$ROOT" "$COMPONENT" "$BUILD"

  if ! _static_health; then
    log "health check failed for $COMPONENT build $BUILD"
    _static_unwind deploy "$BUILD" "$prev" "health check failed"
  fi

  write_state "$ROOT" "$COMPONENT" "$BUILD" "$prev" "$APP_TYPE"
  append_history "$ROOT" "$COMPONENT" deploy "$ENV" "$BUILD" "$prev" success "${DEPLOY_REMARK:-}"
  prune_release_dirs "$ROOT" "$COMPONENT" "$(_static_keep)"
}

adapter_rollback() {
  local rdir="$ROOT/releases/$COMPONENT"
  local release_dir="$rdir/$BUILD"
  [ -d "$release_dir" ] || die "release build $BUILD not found for component $COMPONENT"
  [ -f "$release_dir/index.html" ] || die "release build $BUILD is incomplete (missing index.html)"
  CONF_FILE="$release_dir/deploy/project.json"
  [ -f "$CONF_FILE" ] || die "project.json not found for build $BUILD"

  local cur
  cur=$(current_build "$ROOT" "$COMPONENT")
  switch_current_link "$ROOT" "$COMPONENT" "$BUILD"

  if ! _static_health; then
    log "health check failed during rollback to $COMPONENT build $BUILD"
    _static_unwind rollback "$BUILD" "$cur" "health check failed during rollback"
  fi

  write_state "$ROOT" "$COMPONENT" "$BUILD" "$cur" "$APP_TYPE"
  append_history "$ROOT" "$COMPONENT" rollback "$ENV" "$BUILD" "$cur" success "${REASON:-}"
  prune_release_dirs "$ROOT" "$COMPONENT" "$(_static_keep)"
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
