#!/usr/bin/env bash
# tool-jenkins-release：Jenkins 发布触发、等待、状态、日志、待审批查询。
# 只做发布侧动作；不审批（不调用 input 的 proceed），不管理 Job/插件/凭据。
#
# 凭据：JENKINS_URL / JENKINS_USER / JENKINS_TOKEN，环境变量优先于 ~/.config/thirdnet/jenkins-release.env
# （建议专用 release-engineers 账号的 API Token；令牌通过 curl 配置的标准输入传入，不出现在命令行参数里）。
#
# 退出码：0 成功；1 用法/连接错误；2 构建失败/不稳定/中止；10 挂起等待人工审批；11 等待超时。
set -euo pipefail
unset -f grep 2>/dev/null || true
# Git Bash 下关闭参数路径转换：提交给 curl / node 的 SVN 路径（如 /trunk）不能被改写成 Windows 盘符路径
export MSYS_NO_PATHCONV=1
umask 077

TMP_WORK=$(mktemp -d)
if command -v cygpath >/dev/null 2>&1 && cygpath -m "$TMP_WORK" >/dev/null 2>&1; then TMP_WORK=$(cygpath -m "$TMP_WORK"); fi
trap 'rm -rf "$TMP_WORK"' EXIT

die() { echo "错误：$*" >&2; exit 1; }
note() { printf '%s\n' "$*"; }
# 轮询间隔（秒）；测试时可调小
POLL=${JENKINS_RELEASE_POLL:-2}

load_env() {
  local file="${JENKINS_RELEASE_ENV_FILE:-$HOME/.config/thirdnet/jenkins-release.env}"
  if [ -f "$file" ]; then
    local line k v
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in ''|'#'*) continue ;; esac
      k=${line%%=*}; v=${line#*=}
      case "$k" in
        JENKINS_URL|JENKINS_USER|JENKINS_TOKEN)
          if [ -z "${!k:-}" ]; then export "$k=$v"; fi ;;
      esac
    done < "$file"
  fi
  JENKINS_URL=${JENKINS_URL:-http://127.0.0.1:8080}
  export JENKINS_URL
}
load_env

require_creds() {
  # 只检查、不 exit：这个函数会在 $(...) 命令替换里被 rel_curl 调到，那里的 exit 只结束子 shell，外层会带着
  # 错误的地址继续发请求。所以这里只返回非零，由调用处决定怎么办；主流程在分发命令前会先调一次，那里才 die。
  local problem=""
  # 允许 HTTP（内网 Jenkins 常用）：令牌走 HTTP Basic，明文传输的风险由使用方承担。只拒绝写错的协议（ftp://、漏写协议等）。
  case "$JENKINS_URL" in
    http://*|https://*) ;;
    *) problem="JENKINS_URL 必须是 http:// 或 https:// 地址：$JENKINS_URL" ;;
  esac
  if [ -z "$problem" ] && { [ -z "${JENKINS_USER:-}" ] || [ -z "${JENKINS_TOKEN:-}" ]; }; then
    problem="缺少 JENKINS_USER / JENKINS_TOKEN（环境变量或 ${JENKINS_RELEASE_ENV_FILE:-$HOME/.config/thirdnet/jenkins-release.env}；使用 release-engineers 账号的 API Token）"
  fi
  [ -z "$problem" ] && return 0
  echo "错误：$problem" >&2
  return 1
}
rel_curl() {
  require_creds || return 1
  printf 'user = "%s:%s"\n' "$JENKINS_USER" "$JENKINS_TOKEN" | curl -sS -K - "$@"
}
api_code() { local out=$1; shift; rel_curl -o "$out" -w '%{http_code}' "$@" || true; }

parse_kv() { # parse_kv <file> <js-expression over j>
  node -e 'const fs=require("fs");let j;try{j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"))}catch(e){process.stdout.write("");process.exit(0)};const v=eval(process.argv[2]);process.stdout.write(v===undefined||v===null?"":String(v))' "$1" "$2"
}

# 表单编码交给 node 按 UTF-8 做，curl 只拿纯 ASCII 的编码结果：
# Git Bash 把命令行参数交给 curl.exe 时会转成本地代码页（中文变 GBK），--data-urlencode 会把 GBK 字节当成参数值发出去，
# Jenkins 按 UTF-8 解码后备注就成了乱码。参数之间用 NUL 分隔，值里可以带换行。
form_body() { # form_body K=V ... → a=1&b=2
  printf '%s\0' "$@" | node -e '
const chunks = []
process.stdin.on("data", c => chunks.push(c)).on("end", () => {
  const items = Buffer.concat(chunks).toString("utf8").split("\0").filter(Boolean)
  process.stdout.write(items.map(kv => {
    const i = kv.indexOf("=")
    if (i < 0) throw new Error("参数必须写成 K=V：" + kv)
    return encodeURIComponent(kv.slice(0, i)) + "=" + encodeURIComponent(kv.slice(i + 1))
  }).join("&"))
})'
}

cmd_probe() {
  local headers="$TMP_WORK/probe.headers" body="$TMP_WORK/probe.json" code
  code=$(api_code "$body" -D "$headers" "$JENKINS_URL/api/json") || true
  [ "$code" = "200" ] || { echo "无法访问 Jenkins：$JENKINS_URL/api/json（HTTP $code）" >&2; return 1; }
  local ver; ver=$(tr -d '\r' < "$headers" | sed -n 's/^[Xx]-[Jj]enkins: *//p' | head -1)
  local who="$TMP_WORK/who.json"; local wcode; wcode=$(api_code "$who" "$JENKINS_URL/whoAmI/api/json") || true
  local user; user=$(parse_kv "$who" 'j.name')
  if [ "$wcode" = "200" ] && [ -n "$user" ] && [ "$(parse_kv "$who" 'j.anonymous')" = "false" ]; then
    note "Jenkins $ver：$JENKINS_URL，发布账号 $user 认证通过"
    return 0
  fi
  echo "发布账号认证失败（/whoAmI HTTP $wcode）" >&2
  return 1
}

# 框架 Pipeline 头部的 parameters 声明会在 Job 运行后覆盖 Jenkins 里预填的默认值（deploy/rollback 的 PROJECT、COMPONENT
# 默认是空串），所以发布侧触发一律显式传参，不依赖 Job 默认值。返回该 Job 的必填参数名。
required_params() { # required_params <job>
  case "$1" in
    *-deploy) echo 'PROJECT COMPONENT ENV BUILD_NUMBER REMARK' ;;
    *-rollback) echo 'PROJECT COMPONENT ENV BUILD_NUMBER REASON' ;;
    # 小程序上传 Job：没有目标机、没有审批，ENV 决定 ci 机器人编号；备注可省
    *-upload) echo 'PROJECT COMPONENT ENV BUILD_NUMBER' ;;
    # 构建 Job 必须显式带 REVISION：Jenkinsfile 里它的默认值是 HEAD，不传就会构建默认分支的最新代码，「按固定修订号发布」
    # 与回执对账都无从保证。REMARK 可省（框架 2026.12.2 起备注留空不再失败）
    *-build) echo 'REVISION' ;;
  esac
}

param_value() { # param_value <name> K=V...
  local name=$1 kv; shift
  for kv in "$@"; do
    case "$kv" in "$name="*) printf '%s' "${kv#*=}"; return 0 ;; esac
  done
  return 1
}

cmd_trigger() {
  local job="" yes=0; local params=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --job) job=${2:-}; shift 2 ;;
      --param) params+=("${2:-}"); shift 2 ;;
      --yes) yes=1; shift ;;
      *) if [[ "$1" == *=* ]]; then params+=("$1"); fi; shift ;;
    esac
  done
  [ -n "$job" ] || die "用法：trigger --job <job> [--param K=V ...] [--yes]"
  [[ "$job" =~ ^[A-Za-z0-9._-]+$ ]] || die "Job 名不合法：$job"
  local req missing="" v
  for req in $(required_params "$job"); do
    v=$(param_value "$req" "${params[@]}") || v=""
    [ -n "$v" ] || missing="$missing $req"
  done
  if [ -n "$missing" ]; then
    echo "触发 $job 缺少必填参数：$missing（Job 默认值会被 Pipeline 的 parameters 声明覆盖，必须显式传 --param 名=值）" >&2
    return 1
  fi
  if [[ "$job" == *-build ]] && ! param_value BRANCH "${params[@]}" >/dev/null; then
    note "未传 BRANCH，按 Jenkinsfile 里填的默认分支检出（接入时按项目布局写入）；要发别的分支必须显式 --param BRANCH=/<路径>"
  fi
  if [ "$yes" != 1 ]; then
    note "将触发 Job：$job"
    if [ ${#params[@]} -gt 0 ]; then for kv in "${params[@]}"; do note "  参数：$kv"; done; fi
    note "加 --yes 才会触发构建（写操作；先向用户确认）"
    return 0
  fi
  # 真正要发请求了：在主流程里校验（与上面分发处的理由相同）
  require_creds || die "凭据或 JENKINS_URL 有问题，未发出任何请求"
  local headers="$TMP_WORK/trigger.headers" body="$TMP_WORK/trigger.body" form code endpoint
  # 没有参数的 Job 调 buildWithParameters 会被 2.541 拒绝（400 "is not parameterized"），改走 /build
  if [ ${#params[@]} -gt 0 ]; then
    form=$(form_body "${params[@]}")
    endpoint="$JENKINS_URL/job/$job/buildWithParameters"
    code=$(rel_curl -D "$headers" -o "$body" -w '%{http_code}' -X POST --data "$form" "$endpoint") || true
  else
    endpoint="$JENKINS_URL/job/$job/build"
    code=$(rel_curl -D "$headers" -o "$body" -w '%{http_code}' -X POST "$endpoint") || true
  fi
  case "$code" in 200|201|302) ;; *) cat "$body" >&2; echo "触发 $job 失败 HTTP $code" >&2; return 1 ;; esac
  local loc queue; loc=$(tr -d '\r' < "$headers" | sed -n 's/^[Ll]ocation: *//p' | head -1)
  queue=$(printf '%s' "$loc" | sed -n 's#.*/queue/item/\([0-9][0-9]*\)/.*#\1#p')
  [ -n "$queue" ] || { echo "未从响应 Location 解析到队列号：$loc" >&2; return 1; }
  note "已触发：$job 队列号 $queue"
  echo "queue=$queue"
}

cmd_wait() {
  local job="" build="" queue="" timeout=600
  while [ $# -gt 0 ]; do
    case "$1" in
      --job) job=${2:-}; shift 2 ;;
      --build) build=${2:-}; shift 2 ;;
      --queue) queue=${2:-}; shift 2 ;;
      --timeout) timeout=${2:-}; shift 2 ;;
      *) shift ;;
    esac
  done
  [ -n "$job" ] || die "用法：wait --job <job> (--build <n> | --queue <id>) [--timeout 600]"
  local body="$TMP_WORK/build.json" code i=0
  if [ -z "$build" ]; then
    [ -n "$queue" ] || die "需要 --build 或 --queue"
    while :; do
      code=$(api_code "$body" -g "$JENKINS_URL/queue/item/$queue/api/json?tree=executable[number],cancelled") || true
      [ "$code" = "200" ] || { echo "查询队列 $queue 失败 HTTP $code" >&2; return 1; }
      if [ "$(parse_kv "$body" 'j.cancelled')" = "true" ]; then echo "队列 $queue 的构建已取消" >&2; return 2; fi
      build=$(parse_kv "$body" 'j.executable&&j.executable.number')
      [ -n "$build" ] && break
      i=$((i + 1)); [ "$i" -lt 30 ] || { echo "队列 $queue 等待超时" >&2; return 11; }
      sleep "$POLL"
    done
  fi
  local started; started=$(date +%s)
  while :; do
    code=$(api_code "$body" -g "$JENKINS_URL/job/$job/$build/api/json?tree=building,result,url,displayName") || true
    [ "$code" = "200" ] || { echo "查询 $job #$build 失败 HTTP $code" >&2; return 1; }
    local building result url
    building=$(parse_kv "$body" 'j.building'); result=$(parse_kv "$body" 'j.result'); url=$(parse_kv "$body" 'j.url')
    if [ "$building" = "false" ] || [ -n "$result" ]; then
      if [ "$result" = "SUCCESS" ]; then note "Job $job #$build 成功：$url"; return 0; fi
      echo "Job $job #$build 结果：${result:-未知} $url" >&2; return 2
    fi
    # 挂起等待审批：/input/ 在有待处理的 input 时返回 200（否则 404），页面里有批准表单（字段名 proceed 与界面语言无关）。
    # 刚批准/拒绝后的片刻 /input/ 可能还是 200，所以隔一个轮询间隔再确认一次，避免把已处理的审批当成仍挂起。
    local inputPage="$TMP_WORK/input.html" icode
    icode=$(api_code "$inputPage" "$JENKINS_URL/job/$job/$build/input/") || true
    if [ "$icode" = "200" ] && grep -q 'name="proceed"' "$inputPage"; then
      sleep "$POLL"
      icode=$(api_code "$inputPage" "$JENKINS_URL/job/$job/$build/input/") || true
      if [ "$icode" = "200" ] && grep -q 'name="proceed"' "$inputPage"; then
        note "等待人工审批：$url （请在 Jenkins 页面由审批人点击，本工具不代点）"
        echo "pending-input=$url"
        return 10
      fi
    fi
    if [ $(( $(date +%s) - started )) -ge "$timeout" ]; then echo "等待 $job #$build 超时（${timeout}s）" >&2; return 11; fi
    sleep "$POLL"
  done
}

cmd_status() {
  local job="" build=""
  while [ $# -gt 0 ]; do case "$1" in --job) job=${2:-}; shift 2 ;; --build) build=${2:-}; shift 2 ;; *) shift ;; esac; done
  [ -n "$job" ] || die "用法：status --job <job> [--build <n>]"
  local body="$TMP_WORK/status.json" url code
  if [ -n "$build" ]; then url="$JENKINS_URL/job/$job/$build/api/json"; else url="$JENKINS_URL/job/$job/lastBuild/api/json"; fi
  code=$(api_code "$body" "$url") || true
  if [ "$code" = "404" ] && [ -z "$build" ]; then note "Job $job 还没有构建记录"; return 0; fi
  [ "$code" = "200" ] || { echo "查询状态失败 HTTP $code" >&2; return 1; }
  node -e '
const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
const params=[];
for(const a of (j.actions||[])) if(Array.isArray(a.parameters)) for(const p of a.parameters) params.push(`${p.name}=${p.value}`);
console.log(`Job：${j.displayName||j.fullDisplayName||""}`);
console.log(`构建号：#${j.number}`);
console.log(`状态：${j.building?"运行中":(j.result||"未知")}`);
console.log(`时间：${j.timestamp?new Date(j.timestamp).toISOString():""}`);
console.log(`地址：${j.url||""}`);
if(j.description) console.log(`描述：${j.description}`);
if(params.length) console.log(`参数：${params.join(" ")}`);
' "$body"
}

cmd_console() {
  local job="" build="" tail_n=""
  while [ $# -gt 0 ]; do case "$1" in --job) job=${2:-}; shift 2 ;; --build) build=${2:-}; shift 2 ;; --tail) tail_n=${2:-}; shift 2 ;; *) shift ;; esac; done
  [ -n "$job" ] && [ -n "$build" ] || die "用法：console --job <job> --build <n> [--tail N]"
  local out="$TMP_WORK/console.txt" code
  code=$(api_code "$out" "$JENKINS_URL/job/$job/$build/consoleText") || true
  [ "$code" = "200" ] || { echo "读取日志失败 HTTP $code" >&2; return 1; }
  if [ -n "$tail_n" ]; then tail -n "$tail_n" "$out"; else cat "$out"; fi
}

cmd_pending_input() {
  local job="" build=""
  while [ $# -gt 0 ]; do case "$1" in --job) job=${2:-}; shift 2 ;; --build) build=${2:-}; shift 2 ;; *) shift ;; esac; done
  [ -n "$job" ] || die "用法：pending-input --job <job> [--build <n>]（不带 --build 看最近一次构建）"
  [ -n "$build" ] || build=lastBuild
  local page="$TMP_WORK/input.html" code
  code=$(api_code "$page" "$JENKINS_URL/job/$job/$build/input/") || true
  if [ "$code" = "200" ] && grep -q 'name="proceed"' "$page"; then
    note "有待审批输入：$JENKINS_URL/job/$job/$build/input/"
    note "审批只能由审批人在 Jenkins 页面点击（本工具不调用 proceed）"
    return 0
  fi
  note "没有待审批输入（HTTP $code）"
  return 0
}

usage() {
  cat <<'TXT'
用法：jenkins.sh <命令> [参数]
  probe
  trigger --job <job> [--param K=V ...] [--yes]
  wait --job <job> (--build <n> | --queue <id>) [--timeout 600]
  status --job <job> [--build <n>]
  console --job <job> --build <n> [--tail N]
  pending-input --job <job> [--build <n>]
退出码：0 成功；1 用法/连接错误；2 构建失败/不稳定/中止；10 挂起等待审批；11 等待超时
TXT
}

cmd=${1:-}; [ -n "$cmd" ] && shift || true
case "$cmd" in
  help|-h|--help|'') usage ;;
  trigger) cmd_trigger "$@" ;;   # 计划模式不需要凭据，由 cmd_trigger 在带 --yes 时自己校验
  *)
    # 其余命令一定发请求：在主流程里先校验一次，协议或凭据有问题时干净地退出（子 shell 里的 die 拦不住后续请求）
    case "$cmd" in probe|wait|status|console|pending-input) ;; *) echo "未知命令：$cmd" >&2; usage >&2; exit 1 ;; esac
    require_creds || die "凭据或 JENKINS_URL 有问题，未发出任何请求"
    case "$cmd" in
      probe) cmd_probe "$@" ;;
      wait) cmd_wait "$@" ;;
      status) cmd_status "$@" ;;
      console) cmd_console "$@" ;;
      pending-input) cmd_pending_input "$@" ;;
    esac ;;
esac
