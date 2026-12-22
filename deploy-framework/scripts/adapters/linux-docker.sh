#!/usr/bin/env bash
# linux-docker adapter: one image tag per build, brought up with docker compose.

_docker_conf() {
  json_get "$CONF_FILE" "$1" || true
}

# _docker_load_conf <project.json> — read the docker settings of one build into the globals
# the other helpers use (so restoring an older build runs with that build's own settings).
_docker_load_conf() {
  CONF_FILE=$1
  [ -f "$CONF_FILE" ] || die "project.json not found: $CONF_FILE"
  DOCKER_SERVICE=$(_docker_conf service) || die "project.json missing docker.service"
  COMPOSE_FILE=$(_docker_conf composeFile) || die "project.json missing docker.composeFile"
  IMAGE_REPO=$(_docker_conf imageRepository) || die "project.json missing docker.imageRepository"
  ARTIFACT_KIND=$(_docker_conf artifactKind) || die "project.json missing docker.artifactKind"
  DOCKERFILE=$(_docker_conf dockerfile)
  KEEP=$(_docker_conf keepReleases)
  KEEP=${KEEP:-10}
  assert_file_name "$COMPOSE_FILE" "docker.composeFile"
  [[ "$IMAGE_REPO" =~ ^[a-z0-9][A-Za-z0-9._/:-]*$ ]] || die "unsafe docker.imageRepository: '$IMAGE_REPO'"
  [[ "$DOCKER_SERVICE" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "unsafe docker.service: '$DOCKER_SERVICE'"
  case "$ARTIFACT_KIND" in
    image-tar) ;;
    app-tar)
      assert_file_name "$DOCKERFILE" "docker.dockerfile (required for app-tar)"
      ;;
    *) die "unsupported docker.artifactKind: $ARTIFACT_KIND" ;;
  esac
}

_docker_health() {
  local url cmd timeout interval
  url=$(_docker_conf url)
  cmd=$(_docker_conf command)
  timeout=$(_docker_conf timeoutSeconds)
  interval=$(_docker_conf intervalSeconds)
  health_check "$url" "$cmd" "${timeout:-120}" "${interval:-5}"
}

_docker_image_exists() {
  docker image inspect "$1" >/dev/null 2>&1
}

# _docker_prepare_image <build> <dir-holding-deploy> — make ${IMAGE_REPO}:<build> exist locally.
# An image that is already there is left alone: re-loading or re-building over a live tag could
# not be undone if the deploy then failed.
_docker_prepare_image() {
  local build=$1 rel_dir=$2
  local image="${IMAGE_REPO}:${build}"
  if _docker_image_exists "$image"; then
    log "image $image is already present; not loading or building it again"
    return 0
  fi
  if [ "$ARTIFACT_KIND" = "image-tar" ]; then
    DEPLOY_IMAGE="$image" docker load -i "$ARTIFACT" || die "docker load failed: $ARTIFACT"
  else
    local ctx="$ROOT/work/$COMPONENT/$build/app" dockerfile="$rel_dir/deploy/$DOCKERFILE"
    rm -rf "$ctx"
    mkdir -p "$ctx"
    tar -xzf "$ARTIFACT" -C "$ctx" || die "failed to extract artifact: $ARTIFACT"
    [ -f "$dockerfile" ] || die "dockerfile not found: $dockerfile"
    docker build -t "$image" -f "$dockerfile" "$ctx" || die "docker build failed for $image"
  fi
  _docker_image_exists "$image" || die "image not found after load or build: $image"
}

# _docker_compose <up|stop> <build> <dir-holding-deploy> — exit status of docker compose.
_docker_compose() {
  local verb=$1 build=$2 rel_dir=$3
  local compose_path="$rel_dir/deploy/$COMPOSE_FILE"
  [ -f "$compose_path" ] || return 1
  local args=()
  case "$verb" in
    up) args=(up -d --no-deps "$DOCKER_SERVICE") ;;
    stop) args=(stop "$DOCKER_SERVICE") ;;
    *) return 1 ;;
  esac
  DEPLOY_IMAGE="${IMAGE_REPO}:${build}" DEPLOY_ROOT="$ROOT" DEPLOY_CONFIG_DIR="$ROOT/config" \
    COMPOSE_PROJECT_NAME="${PROJECT}-${ENV}" \
    docker compose -p "${PROJECT}-${ENV}" -f "$compose_path" \
      --env-file "$ROOT/config/app.env" "${args[@]}"
}

_docker_up() {
  _docker_compose up "$1" "$2"
}

_docker_restore() {
  local target=$1
  local rdir="$ROOT/releases/$COMPONENT"
  [ -n "$target" ] || return 0
  [ -f "$rdir/$target/deploy/project.json" ] || return 0
  _docker_load_conf "$rdir/$target/deploy/project.json"
  if ! _docker_compose up -d "$target" "$rdir/$target"; then
    log "could not bring build $target back up"
  fi
}

# _docker_unwind <action> <build> <fallback-build> <reason> — undo a failed deploy or rollback:
# bring the fallback build back up, or stop what was just started when nothing ran before. Then
# record the failure and exit non-zero.
_docker_unwind() {
  local action=$1 build=$2 fallback=$3 reason=$4
  if [ -n "$fallback" ] && [ "$fallback" != "$build" ]; then
    _docker_restore "$fallback"
  elif [ -z "$fallback" ]; then
    local rdir="$ROOT/releases/$COMPONENT"
    if ! _docker_compose stop "$build" "$rdir/$build"; then
      log "could not stop $DOCKER_SERVICE"
    fi
  fi
  fail_action "$action" "$ROOT" "$COMPONENT" "$ENV" "$build" "$fallback" "$reason"
}

_docker_cleanup_images() {
  local rdir="$ROOT/releases/$COMPONENT"
  local before=()
  local d b
  for d in "$rdir"/*; do
    [ -d "$d" ] || continue
    b=$(basename "$d")
    [[ "$b" =~ ^[0-9]+$ ]] || continue
    before+=("$b")
  done
  prune_release_dirs "$ROOT" "$COMPONENT" "$KEEP"
  for b in "${before[@]}"; do
    if [ ! -d "$rdir/$b" ]; then
      docker image rm "${IMAGE_REPO}:${b}" >/dev/null 2>&1 || true
    fi
  done
}

adapter_deploy() {
  _docker_load_conf "$DEPLOY_BUNDLE/project.json"
  [ -f "$ROOT/config/app.env" ] || die "missing config file: $ROOT/config/app.env"

  local rdir="$ROOT/releases/$COMPONENT"
  local release_dir="$rdir/$BUILD"
  clean_stage_dirs "$ROOT" "$COMPONENT"
  mkdir -p "$rdir" "$ROOT/work/$COMPONENT"

  local prev
  prev=$(current_build "$ROOT" "$COMPONENT")

  # Re-deploying the build that is already live keeps its files and its image.
  if [ "$BUILD" = "$prev" ] && [ -f "$release_dir/deploy/$COMPOSE_FILE" ]; then
    log "build $BUILD is already current; keeping its files"
  else
    CURRENT_STAGE=$(new_stage_dir "$ROOT" "$COMPONENT" "$BUILD")
    mkdir -p "$CURRENT_STAGE/deploy"
    cp -a "$DEPLOY_BUNDLE/." "$CURRENT_STAGE/deploy/" || die "failed to copy the deploy bundle"
    cp -f "$RELEASE_JSON" "$CURRENT_STAGE/release.json" || die "failed to copy release.json"
    # The image is prepared from the staging directory, so a failed load or build publishes nothing.
    _docker_prepare_image "$BUILD" "$CURRENT_STAGE"
    publish_stage_dir "$CURRENT_STAGE" "$release_dir"
  fi

  if ! _docker_up "$BUILD" "$release_dir"; then
    log "docker compose up failed for $COMPONENT build $BUILD"
    _docker_unwind deploy "$BUILD" "$prev" "compose up failed"
  fi

  if ! _docker_health; then
    log "health check failed for $COMPONENT build $BUILD"
    _docker_unwind deploy "$BUILD" "$prev" "health check failed"
  fi

  write_state "$ROOT" "$COMPONENT" "$BUILD" "$prev" "$APP_TYPE"
  append_history "$ROOT" "$COMPONENT" deploy "$ENV" "$BUILD" "$prev" success "${DEPLOY_REMARK:-}"
  _docker_cleanup_images
}

adapter_rollback() {
  local rdir="$ROOT/releases/$COMPONENT"
  local release_dir="$rdir/$BUILD"
  [ -d "$release_dir" ] || die "release build $BUILD not found for component $COMPONENT"
  _docker_load_conf "$release_dir/deploy/project.json"
  [ -f "$ROOT/config/app.env" ] || die "missing config file: $ROOT/config/app.env"
  [ -f "$release_dir/deploy/$COMPOSE_FILE" ] || die "compose file not found for build $BUILD"
  _docker_image_exists "${IMAGE_REPO}:${BUILD}" || die "docker image not found: ${IMAGE_REPO}:${BUILD}"

  local cur
  cur=$(current_build "$ROOT" "$COMPONENT")

  if ! _docker_up "$BUILD" "$release_dir"; then
    log "docker compose up failed during rollback to $COMPONENT build $BUILD"
    _docker_unwind rollback "$BUILD" "$cur" "compose up failed during rollback"
  fi

  if ! _docker_health; then
    log "health check failed during rollback to $COMPONENT build $BUILD"
    _docker_unwind rollback "$BUILD" "$cur" "health check failed during rollback"
  fi

  write_state "$ROOT" "$COMPONENT" "$BUILD" "$cur" "$APP_TYPE"
  append_history "$ROOT" "$COMPONENT" rollback "$ENV" "$BUILD" "$cur" success "${REASON:-}"
  _docker_cleanup_images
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
