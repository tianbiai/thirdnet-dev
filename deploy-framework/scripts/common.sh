#!/usr/bin/env bash
# Shared helpers for the deploy-framework Linux scripts. Source this file; do not execute it.
# JSON, state and locking are plain Bash: a target only needs coreutils, tar and curl.

ALLOWED_APP_TYPES="linux-docker linux-static linux-systemd windows-iis windows-service"

# Reason of the failure in progress, whether it is already in the history file, and the staging
# directory a running deploy has not published yet (removed on exit if it is still there).
DEPLOY_FAIL_REASON=""
FAIL_RECORDED=0
CURRENT_STAGE=""
_GNU_TIMEOUT=""

log() {
  printf '[deploy] %s\n' "$*" >&2
}

die() {
  DEPLOY_FAIL_REASON=$*
  printf '[deploy][ERROR] %s\n' "$*" >&2
  exit 1
}

now_iso() {
  date -u +%Y-%m-%dT%H:%M:%SZ
}

json_escape() {
  local s=${1:-}
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\n'/\\n}
  s=${s//$'\r'/\\r}
  s=${s//$'\t'/\\t}
  printf '%s' "$s"
}

# _json_unescape <string content> — decode the JSON string escapes, left to right.
_json_unescape() {
  local s=$1 out='' i=0 n=${#1} c nxt
  while (( i < n )); do
    c=${s:i:1}
    if [[ "$c" == '\' ]] && (( i + 1 < n )); then
      nxt=${s:i+1:1}
      case "$nxt" in
        '"') out+='"' ;;
        '\') out+='\' ;;
        '/') out+='/' ;;
        'b') out+=$'\b' ;;
        'f') out+=$'\f' ;;
        'n') out+=$'\n' ;;
        'r') out+=$'\r' ;;
        't') out+=$'\t' ;;
        *) out+="$c$nxt" ;;
      esac
      i=$(( i + 2 ))
    else
      out+="$c"
      i=$(( i + 1 ))
    fi
  done
  printf '%s' "$out"
}

# json_get <file> <key>
# First scalar value of "key" in the file: a string, number, true, false or null. Strings are
# unescaped (\" \\ \/ \b \f \n \r \t; \uXXXX is left as written). null prints an empty string and
# succeeds; a missing key fails. Keys are looked up flat, so a key the scripts read by name must
# not appear twice in one file (validate-project-config.mjs enforces this for project.json).
json_get() {
  local file=$1 key=$2 content
  [ -f "$file" ] || return 1
  content=$(<"$file")
  local pattern='"'"$key"'"[[:space:]]*:[[:space:]]*("(\\.|[^"\\])*"|-?[0-9]+(\.[0-9]+)?|true|false|null)'
  [[ "$content" =~ $pattern ]] || return 1
  local val=${BASH_REMATCH[1]}
  if [[ "$val" == \"*\" ]]; then
    # The whole quoted string matched: strip the quotes and decode the escapes inside.
    _json_unescape "${val:1:${#val}-2}"
  elif [ "$val" = "null" ]; then
    printf ''
  else
    printf '%s' "$val"
  fi
}

# ---- input validation: everything that reaches a path, a file name or a command argument ----

# assert_name <value> <label> — project, component and environment names.
# Lowercase only: the project and environment also form the Docker Compose project name.
assert_name() {
  [[ "$1" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "invalid $2: '$1' (lowercase letters, digits, '_' and '-'; must start with a letter or digit)"
}

assert_build_number() {
  [[ "$1" =~ ^[1-9][0-9]*$ ]] || die "invalid build number: '$1'"
}

# assert_app_type <value> — also the allowlist for which adapter file may be sourced.
assert_app_type() {
  local t
  for t in $ALLOWED_APP_TYPES; do
    if [ "$t" = "$1" ]; then
      return 0
    fi
  done
  die "unsupported appType: '$1'"
}

# assert_file_name <value> <label> — a plain file name that will be joined to a directory.
assert_file_name() {
  [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "unsafe $2: '$1' (letters, digits, '.', '_' and '-'; no path separators)"
}

assert_sha256() {
  [[ "$1" =~ ^[0-9a-fA-F]{64}$ ]] || die "invalid sha256 in release.json: '$1'"
}

# verify_sha256 <file> <expected>
verify_sha256() {
  local file=$1 expected=$2 actual
  command -v sha256sum >/dev/null 2>&1 || die "sha256sum is not available, so $file cannot be verified"
  actual=$(sha256sum "$file" | cut -d' ' -f1)
  expected=$(printf '%s' "$expected" | tr 'A-F' 'a-f')
  [ "$actual" = "$expected" ] || die "sha256 mismatch for $file (expected $expected, got $actual)"
}

resolve_root() {
  local project=$1 env=$2
  if [ -n "${DEPLOY_ROOT:-}" ]; then
    printf '%s' "$DEPLOY_ROOT"
  else
    printf '/opt/apps/%s/%s' "$project" "$env"
  fi
}

ensure_layout() {
  local root=$1
  mkdir -p "$root/config" "$root/incoming" "$root/work" "$root/releases" "$root/data" "$root/logs" "$root/state"
}

acquire_lock() {
  local root=$1 component=$2
  local lock="$root/state/.lock-$component"
  if ! mkdir "$lock" 2>/dev/null; then
    die "deployment already in progress (lock: $lock)"
  fi
}

release_lock() {
  local root=$1 component=$2
  rm -rf "$root/state/.lock-$component" 2>/dev/null || true
}

current_build() {
  local root=$1 component=$2
  local f="$root/state/$component-current.build"
  if [ -f "$f" ]; then
    local v
    v=$(<"$f")
    printf '%s' "$v"
  else
    printf ''
  fi
}

prev_build() {
  local root=$1 component=$2
  local f="$root/state/$component-prev.build"
  if [ -f "$f" ]; then
    local v
    v=$(<"$f")
    printf '%s' "$v"
  else
    printf ''
  fi
}

# effective_prev <root> <component> <build> <candidate>
# The build a rollback falls back to after <build> becomes current. When the transition is a
# no-op (deploying or rolling back to the build that is already current) the existing rollback
# target is kept: pointing it at the current build would make rollback-local a no-op and let
# pruning drop the real fallback.
effective_prev() {
  if [ "$3" = "$4" ]; then
    prev_build "$1" "$2"
  else
    printf '%s' "$4"
  fi
}

write_state() {
  local root=$1 component=$2 build=$3 prev=$4 app_type=$5
  prev=$(effective_prev "$root" "$component" "$build" "$prev")
  local state_dir="$root/state"
  mkdir -p "$state_dir"
  local tmp="$state_dir/$component-current.json.tmp.$$"
  printf '{"component":"%s","build":"%s","prevBuild":"%s","appType":"%s","updatedAt":"%s"}\n' \
    "$(json_escape "$component")" "$(json_escape "$build")" "$(json_escape "$prev")" \
    "$(json_escape "$app_type")" "$(now_iso)" > "$tmp"
  mv -f "$tmp" "$state_dir/$component-current.json"
  printf '%s\n' "$build" > "$state_dir/$component-current.build.tmp.$$"
  mv -f "$state_dir/$component-current.build.tmp.$$" "$state_dir/$component-current.build"
  printf '%s\n' "$prev" > "$state_dir/$component-prev.build.tmp.$$"
  mv -f "$state_dir/$component-prev.build.tmp.$$" "$state_dir/$component-prev.build"
}

# append_history <root> <component> <action> <env> <build> <prev_build> <result> [reason]
append_history() {
  local root=$1 component=$2 action=$3 env=$4 build=$5 prev=$6 result=$7 reason=${8:-}
  prev=$(effective_prev "$root" "$component" "$build" "$prev")
  local state_dir="$root/state"
  mkdir -p "$state_dir"
  printf '{"time":"%s","action":"%s","project":"%s","component":"%s","env":"%s","build":"%s","prevBuild":"%s","appType":"%s","svnRevision":"%s","frameworkVersion":"%s","operator":"%s","approver":"%s","reason":"%s","result":"%s"}\n' \
    "$(now_iso)" "$(json_escape "$action")" "$(json_escape "${PROJECT:-}")" "$(json_escape "$component")" \
    "$(json_escape "$env")" "$(json_escape "$build")" "$(json_escape "$prev")" "$(json_escape "${APP_TYPE:-}")" \
    "$(json_escape "${SVN_REVISION:-}")" "$(json_escape "${FRAMEWORK_VERSION:-}")" \
    "$(json_escape "${DEPLOY_OPERATOR:-jenkins}")" "$(json_escape "${DEPLOY_APPROVER:-}")" \
    "$(json_escape "$reason")" "$(json_escape "$result")" >> "$state_dir/$component-history.jsonl"
}

# fail_action <action> <root> <component> <env> <build> <fallback-build> <reason>
# An adapter handled a failure (it has already restored or stopped what it could): write the
# failed row, mark it recorded so the dispatcher's exit trap adds no second row, exit non-zero.
fail_action() {
  local action=$1 root=$2 component=$3 env=$4 build=$5 fallback=$6 reason=$7
  append_history "$root" "$component" "$action" "$env" "$build" "$fallback" failed "$reason"
  DEPLOY_FAIL_REASON=$reason
  FAIL_RECORDED=1
  printf '[deploy][ERROR] %s\n' "$reason" >&2
  exit 1
}

# ---- health ----

# _run_with_timeout <seconds> <command> — exit status of the command, 124 if it ran too long.
_run_with_timeout() {
  local secs=$1 command=$2
  if [ -z "$_GNU_TIMEOUT" ]; then
    if command -v timeout >/dev/null 2>&1 && timeout --version >/dev/null 2>&1; then
      _GNU_TIMEOUT=1
    else
      _GNU_TIMEOUT=0
    fi
  fi
  if [ "$_GNU_TIMEOUT" = "1" ]; then
    timeout "$secs" bash -c "$command" >/dev/null 2>&1
  else
    log "GNU timeout not found: a health command that never returns will not be cut off"
    bash -c "$command" >/dev/null 2>&1
  fi
}

# health_check <url> <command> <timeout_seconds> <interval_seconds>
# A non-empty command runs through bash -c and is healthy when it exits 0; otherwise url is
# fetched with curl. Each attempt is cut off after HEALTH_ATTEMPT_TIMEOUT seconds (default 30).
# timeout_seconds=0 means a single attempt; otherwise attempts repeat until the deadline.
health_check() {
  local url=${1:-} command=${2:-} timeout=${3:-120} interval=${4:-5}
  local attempt_timeout=${HEALTH_ATTEMPT_TIMEOUT:-30}
  local deadline=$(( $(date +%s) + timeout ))
  while :; do
    if [ -n "$command" ]; then
      if _run_with_timeout "$attempt_timeout" "$command"; then
        return 0
      fi
    elif [ -n "$url" ]; then
      if curl -fsS -o /dev/null --max-time "$attempt_timeout" "$url" >/dev/null 2>&1; then
        return 0
      fi
    else
      return 0
    fi
    local now
    now=$(date +%s)
    if [ "$timeout" -le 0 ] || [ "$now" -ge "$deadline" ]; then
      return 1
    fi
    sleep "$interval" 2>/dev/null || true
  done
}

# ---- releases ----

# switch_current_link <root> <component> <build> — make <build> the release `current` points to.
# With symbolic links: a new link is created under a temporary name and renamed over the old
# one. Without (some development environments): the release is copied to a temporary directory
# first, so a half-copied tree is never visible as `current`.
switch_current_link() {
  local root=$1 component=$2 build=$3
  local rdir="$root/releases/$component"
  local ver="$rdir/$build"
  [ -d "$ver" ] || die "release directory not found: $ver"
  mkdir -p "$rdir"
  local tmp="$rdir/.current.new.$$"
  rm -rf "$tmp"
  local linked=0
  if ln -s "$build" "$tmp" 2>/dev/null && [ -L "$tmp" ]; then
    linked=1
  fi
  if [ "$linked" -eq 1 ]; then
    if [ -e "$rdir/current" ] && [ ! -L "$rdir/current" ]; then
      rm -rf "$rdir/current"
    fi
    if ! mv -Tf "$tmp" "$rdir/current" 2>/dev/null; then
      rm -rf "$rdir/current"
      mv "$tmp" "$rdir/current"
    fi
  else
    rm -rf "$tmp"
    local copy="$rdir/.current-copy.$$"
    rm -rf "$copy"
    cp -a "$ver" "$copy"
    rm -rf "$rdir/current"
    mv "$copy" "$rdir/current"
  fi
  printf '%s\n' "$build" > "$rdir/.current-build.tmp.$$"
  mv -f "$rdir/.current-build.tmp.$$" "$rdir/.current-build"
}

# clean_stage_dirs <root> <component> — remove staging and swap leftovers of interrupted runs.
# The caller holds the component lock, so nothing else is staging this component.
clean_stage_dirs() {
  local root=$1 component=$2
  local work="$root/work/$component" rdir="$root/releases/$component"
  if [ -d "$work" ]; then
    rm -rf "$work"/.stage-* 2>/dev/null || true
  fi
  if [ -d "$rdir" ]; then
    rm -rf "$rdir"/*.tmp.* "$rdir"/*.old.* 2>/dev/null || true
  fi
}

# new_stage_dir <root> <component> <build> — a staging path under work/, never under releases/.
new_stage_dir() {
  printf '%s/%s/.stage-%s.%s' "$1/work" "$2" "$3" "$$"
}

# publish_stage_dir <stage> <release_dir> — move a finished staging directory into place.
# An existing directory is renamed away first and deleted only after the new one is in, so a
# partially copied tree is never visible at <release_dir>. Callers do not replace the build that
# is currently live (see the "already current" check in the adapters).
publish_stage_dir() {
  local stage=$1 release_dir=$2 old="$2.old.$$"
  local parent
  parent=$(dirname "$release_dir")
  mkdir -p "$parent"
  if [ -e "$release_dir" ]; then
    rm -rf "$old"
    mv "$release_dir" "$old" || rm -rf "$release_dir"
  else
    old=""
  fi
  mv "$stage" "$release_dir"
  CURRENT_STAGE=""
  if [ -n "$old" ]; then
    rm -rf "$old"
  fi
}

# prune_release_dirs <root> <component> <keep> — drop the oldest build directories beyond <keep>.
# The current build and the rollback target are never removed (so more than <keep> may remain).
prune_release_dirs() {
  local root=$1 component=$2 keep=${3:-10}
  local rdir="$root/releases/$component"
  [ -d "$rdir" ] || return 0
  local cur prev
  cur=$(current_build "$root" "$component")
  prev=$(prev_build "$root" "$component")
  local builds=()
  local d b
  for d in "$rdir"/*; do
    [ -d "$d" ] || continue
    b=$(basename "$d")
    [[ "$b" =~ ^[0-9]+$ ]] || continue
    builds+=("$b")
  done
  [ "${#builds[@]}" -eq 0 ] && return 0
  mapfile -t builds < <(printf '%s\n' "${builds[@]}" | sort -n)
  local n=${#builds[@]}
  local remove_count=$(( n - keep ))
  [ "$remove_count" -le 0 ] && return 0
  local i
  for (( i=0; i<remove_count; i++ )); do
    b=${builds[$i]}
    if [ "$b" = "$cur" ] || [ "$b" = "$prev" ]; then
      continue
    fi
    rm -rf "$rdir/$b"
    log "pruned release $component/$b"
  done
}
