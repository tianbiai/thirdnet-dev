#!/usr/bin/env bash
# tool-jenkins-admin：Jenkins 与控制器侧供给（只做管理与供给，不触发项目发布、不审批）。
# 写操作默认只出计划，加 --yes 才执行；每次执行后核对结果；不打印任何密码/令牌。
#
# 凭据：JENKINS_URL / JENKINS_ADMIN_USER / JENKINS_ADMIN_TOKEN，从环境变量或 ~/.config/thirdnet/jenkins-admin.env 读取
# （环境变量优先；令牌通过 curl 配置的标准输入传入，不出现在命令行参数里）。
set -euo pipefail
unset -f grep 2>/dev/null || true
# Git Bash 下关闭参数路径转换：提交给 curl / node 的 SVN 路径（如 /trunk）不能被改写成 Windows 盘符路径
export MSYS_NO_PATHCONV=1
umask 077

ADMIN_SKILL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
if command -v cygpath >/dev/null 2>&1 && cygpath -m "$ADMIN_SKILL_DIR" >/dev/null 2>&1; then ADMIN_SKILL_DIR=$(cygpath -m "$ADMIN_SKILL_DIR"); fi
HELPERS="$ADMIN_SKILL_DIR/scripts/admin-helpers.mjs"
JOB_CONFIG="$ADMIN_SKILL_DIR/scripts/job-config.mjs"
SNAPSHOT_GROOVY="$ADMIN_SKILL_DIR/assets/groovy/snapshot.groovy"
REQUIRED_PLUGINS="workflow-aggregator subversion copyartifact lockable-resources pipeline-utility-steps role-strategy credentials-binding"
DEFAULT_FRAMEWORK_ROOT="/opt/ci/deploy-framework"

# 若以 POSIX 形式（/e/...）或相对路径给出，转成原生可读路径（Git Bash 下 node/curl 需要 E:/... 形式）
native_path() {
  local p=$1
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$p" 2>/dev/null || printf '%s' "$p"; else printf '%s' "$p"; fi
}

die() { echo "错误：$*" >&2; exit 1; }
note() { printf '%s\n' "$*"; }

TMP_WORK=$(mktemp -d)
TMP_WORK=$(native_path "$TMP_WORK")
cleanup() { rm -rf "$TMP_WORK"; }
trap cleanup EXIT

load_env() {
  local file="${JENKINS_ADMIN_ENV_FILE:-$HOME/.config/thirdnet/jenkins-admin.env}"
  if [ -f "$file" ]; then
    local line k v
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in ''|'#'*) continue ;; esac
      k=${line%%=*}; v=${line#*=}
      case "$k" in
        JENKINS_URL|JENKINS_ADMIN_USER|JENKINS_ADMIN_TOKEN)
          if [ -z "${!k:-}" ]; then export "$k=$v"; fi ;;
      esac
    done < "$file"
  fi
  JENKINS_URL=${JENKINS_URL:-http://127.0.0.1:8080}
  export JENKINS_URL
}
load_env

require_admin() {
  if [ -z "${JENKINS_ADMIN_USER:-}" ] || [ -z "${JENKINS_ADMIN_TOKEN:-}" ]; then
    die "缺少 JENKINS_ADMIN_USER / JENKINS_ADMIN_TOKEN（环境变量或 ${JENKINS_ADMIN_ENV_FILE:-$HOME/.config/thirdnet/jenkins-admin.env}；先准备管理员 API Token）"
  fi
}
admin_curl() {
  require_admin
  printf 'user = "%s:%s"\n' "$JENKINS_ADMIN_USER" "$JENKINS_ADMIN_TOKEN" | curl -sS -K - "$@"
}
api_code() { # api_code <out-body-file> <curl args...>
  local out=$1; shift
  admin_curl -o "$out" -w '%{http_code}' "$@"
}
groovy_text() { # groovy_text <inline script>：先落成 UTF-8 文件再发，中文不会在命令行里被转码
  local file="$TMP_WORK/inline.groovy"
  printf '%s\n' "$1" > "$file"
  groovy_file "$file"
}
groovy_file() { # groovy_file <path>：失败时只打印异常行与出错位置之前的几行，不倾倒整屏堆栈
  local out
  out=$(admin_curl -X POST --data-urlencode "script@$1" "$JENKINS_URL/scriptText" 2>&1)
  if printf '%s' "$out" | grep -qE 'Exception|^[[:space:]]+at [A-Za-z0-9_.$]+\(|AccessDenied|No valid crumb'; then
    printf '%s\n' "$out" | sed -n '1,/^[[:space:]]*at /p' | head -20 >&2
    return 1
  fi
  printf '%s\n' "$out"
}
groovy_quote() { printf '%s' "$1" | sed "s/\\\\/\\\\\\\\/g; s/'/\\\\'/g"; }

# 表单编码交给 node 按 UTF-8 做，curl 只拿纯 ASCII 的编码结果：
# Git Bash 把命令行参数交给 curl.exe 时会转成本地代码页（中文变 GBK），--data-urlencode 会把 GBK 字节当成参数值发出去。
form_body() { # form_body K=V ... → a=1&b=2（参数之间 NUL 分隔，值里可以带换行）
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

snapshot_to() { # snapshot_to <out-json>  → 运行只读 Groovy 快照并提取 JSON
  local raw="$TMP_WORK/snapshot.raw"
  if ! groovy_file "$SNAPSHOT_GROOVY" > "$raw"; then cat "$raw" >&2; die "读取 Jenkins 快照失败"; fi
  node "$HELPERS" snapshot-extract "$raw" > "$1" || die "快照不是合法 JSON"
}

# ---- 参数解析辅助 ----
has_flag() { local want=$1; shift; local a; for a in "$@"; do [ "$a" = "$want" ] && return 0; done; return 1; }
opt_value() { # opt_value <flag> <args...>
  local flag=$1; shift
  while [ $# -gt 0 ]; do
    if [ "$1" = "$flag" ]; then printf '%s' "${2:-}"; return 0; fi
    shift
  done
  return 0
}

# ---- doctor ----
cmd_doctor() {
  local manifest="" a
  while [ $# -gt 0 ]; do case "$1" in --manifest) manifest=$2; shift 2 ;; *) shift ;; esac; done
  # 协议校验放在最前面：任何带管理员令牌的请求发出之前就拦住写错的地址。内网 Jenkins 常用 HTTP，
  # 令牌明文传输的风险由使用方接受，所以 http:// 与 https:// 都放行，只拒绝其它协议（ftp://、漏写协议等）。
  case "$JENKINS_URL" in
    http://*|https://*) ;;
    *) echo "FAIL JENKINS_URL 必须是 http:// 或 https:// 地址：$JENKINS_URL"; return 1 ;;
  esac
  # 凭据也在主流程里先查：require_admin 的 die 发生在 $(...) 子 shell 里时只结束子 shell，外层会带着空凭据
  # 把请求发出去，再报一句「认证失败（HTTP ）」。这里没有凭据就直接说明，不发请求。
  if [ -z "${JENKINS_ADMIN_USER:-}" ] || [ -z "${JENKINS_ADMIN_TOKEN:-}" ]; then
    echo "FAIL 缺少 JENKINS_ADMIN_USER / JENKINS_ADMIN_TOKEN（环境变量或 ${JENKINS_ADMIN_ENV_FILE:-$HOME/.config/thirdnet/jenkins-admin.env}；先准备管理员 API Token）；未发出任何请求"
    return 1
  fi
  local who="$TMP_WORK/who.json" pm="$TMP_WORK/pm.json" snap="$TMP_WORK/snap.json"
  local code; code=$(api_code "$who" "$JENKINS_URL/whoAmI/api/json") || true
  if [ "$code" != "200" ]; then echo "FAIL 管理员认证失败（/whoAmI HTTP $code）"; return 1; fi
  local user; user=$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(j.name||""))' "$who")
  note "OK   管理员认证通过：$user（$JENKINS_URL）"
  local rootCode; rootCode=$(api_code "$TMP_WORK/root.json" "$JENKINS_URL/api/json") || true
  [ "$rootCode" = "200" ] || { echo "FAIL Jenkins 根 /api/json HTTP $rootCode"; return 1; }
  code=$(api_code "$pm" "$JENKINS_URL/pluginManager/api/json?depth=1") || true
  [ "$code" = "200" ] || { echo "FAIL 读取插件列表 HTTP $code"; return 1; }
  snapshot_to "$snap" || return 1
  local args=("$snap" "$pm")
  if [ -n "$manifest" ]; then args+=("$(native_path "$manifest")"); fi
  node "$HELPERS" doctor "${args[@]}"
}

# ---- 插件安装 ----
cmd_plugins() {
  local action=${1:-}; shift || true
  [ "$action" = "ensure" ] || die "用法：plugins ensure [--yes]"
  local yes=0 a; for a in "$@"; do [ "$a" = "--yes" ] && yes=1; done
  local pm="$TMP_WORK/pm.json" uc="$TMP_WORK/uc.json" missing
  [ "$(api_code "$pm" "$JENKINS_URL/pluginManager/api/json?depth=1")" = "200" ] || die "读取插件列表失败"
  missing=$(node "$HELPERS" missing "$pm" $REQUIRED_PLUGINS)
  if [ -z "$missing" ]; then note "必需插件已全部生效（7 个）"; return 0; fi
  if [ "$yes" != 1 ]; then
    note "将安装缺失插件及其依赖：$missing"
    note "加 --yes 才会安装（安装后需要 safe-restart 使插件生效）"
    return 0
  fi
  local i=0 code
  while :; do
    code=$(api_code "$uc" -g "$JENKINS_URL/updateCenter/byId/default/api/json?tree=availables[name]") || true
    if [ "$code" = "200" ] && node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit((j.availables||[]).length?0:1)' "$uc"; then break; fi
    i=$((i + 1)); [ "$i" -lt 40 ] || die "更新站数据 120 秒内没有加载"
    sleep 3
  done
  [ "$(api_code "$uc" -g "$JENKINS_URL/updateCenter/byId/default/api/json?tree=availables[name,version,dependencies]")" = "200" ] || die "读取更新站失败"
  local closure body=()
  closure=$(node "$HELPERS" closure "$uc" $missing) || die "解析插件依赖失败"
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    body+=(--data-urlencode "plugin.${line%%=*}=${line#*=}")
  done <<< "$closure"
  code=$(api_code "$TMP_WORK/install.out" -X POST "${body[@]}" "$JENKINS_URL/pluginManager/install") || true
  case "$code" in 200|302) note "安装请求已受理（HTTP $code），等待下载完成…" ;; *) cat "$TMP_WORK/install.out" >&2; die "pluginManager/install 返回 HTTP $code" ;; esac
  local jobs="$TMP_WORK/ucjobs.json" st
  i=0
  while :; do
    sleep 3
    admin_curl -g -sS -m 20 "$JENKINS_URL/updateCenter/api/json?depth=1" -o "$jobs" || true
    st=$(node "$HELPERS" status "$jobs" $missing)
    case "$st" in
      ok) break ;;
      fail*) die "插件安装失败：$st" ;;
      pending*) i=$((i + 1)); [ "$i" -lt 60 ] || die "插件安装 180 秒内未完成：$st" ;;
    esac
  done
  note "插件已下载，需要执行 safe-restart 后生效"
}

cmd_safe_restart() {
  local yes=0 a; for a in "$@"; do [ "$a" = "--yes" ] && yes=1; done
  if [ "$yes" != 1 ]; then
    note "将请求 Jenkins 安全重启（POST /safeRestart）：等正在运行的构建结束后重启，期间不能触发构建、页面短暂不可用"
    note "加 --yes 才会执行（先向用户确认）"
    return 0
  fi
  local code; code=$(api_code "$TMP_WORK/restart.out" -X POST "$JENKINS_URL/safeRestart") || true
  case "$code" in 200|302) note "已请求安全重启（HTTP $code）" ;; *) die "safeRestart 返回 HTTP $code（可能该版本路径不同，按手动清单在 Jenkins 页面重启）" ;; esac
}

# ---- 脚本批准 ----
PENDING_GROOVY='import org.jenkinsci.plugins.scriptsecurity.scripts.ScriptApproval
def sa = ScriptApproval.get()
sa.getPendingSignatures().each { println "PENDING " + it.signature }
sa.getApprovedSignatures().each { println "APPROVED " + it }
'
cmd_approvals() {
  local action=${1:-list}; shift || true
  case "$action" in
    list)
      local out; out=$(groovy_text "$PENDING_GROOVY") || { printf '%s\n' "$out" >&2; return 1; }
      local pending; pending=$(printf '%s\n' "$out" | grep '^PENDING ' | sed 's/^PENDING //' || true)
      if [ -z "$pending" ]; then note "没有待批准的脚本签名"; else printf '%s\n' "$pending" | sed 's/^/待批准：/'; fi
      return 0 ;;
    approve)
      local all=0 yes=0 sig=""
      while [ $# -gt 0 ]; do case "$1" in --all) all=1; shift ;; --signature) sig=${2:-}; shift 2 ;; --yes) yes=1; shift ;; *) shift ;; esac; done
      local out; out=$(groovy_text "$PENDING_GROOVY") || { printf '%s\n' "$out" >&2; return 1; }
      local pending; pending=$(printf '%s\n' "$out" | grep '^PENDING ' | sed 's/^PENDING //' || true)
      local targets=""
      if [ -n "$sig" ]; then targets=$sig
      elif [ "$all" = 1 ]; then targets=$pending
      else
        # 默认只放行框架 Pipeline（pipelines/deploy.Jenkinsfile、rollback.Jenkinsfile）用到的签名：
        # 取触发人的 getBuildCauses / getCause，以及把目标清单序列化成 JSON 的 JsonOutput.toJson。
        # 其它待批准签名（例如 decodeBase64）一律不碰，要看清单就自己 --signature <sig> 指定。
        targets=$(printf '%s\n' "$pending" | grep -E '^method hudson\.model\.Run getBuildCauses |^method hudson\.model\.Run getCause |^staticMethod groovy\.json\.JsonOutput toJson ' || true)
      fi
      if [ -z "$targets" ]; then
        note "没有匹配的待批准签名"
        # 沙箱里的 Pipeline 首次运行后签名才进入待批准列表：全新 Jenkins 上第一次来批，列表本来是空的
        note "全新接入时这属于预期：先运行一次 deploy Job（会被脚本安全拒绝），再回到这里 approvals approve --yes 放行，然后重试"
        return 0
      fi
      if [ "$yes" != 1 ]; then
        printf '%s\n' "$targets" | sed 's/^/将批准：/'
        note "加 --yes 才会批准（--all 批准全部待批准签名；--signature 指定单个）"
        return 0
      fi
      # 逐行写成文件再发：在双引号里拼 "\n" 得到的是字面量反斜杠 n，Groovy 会编译失败
      local script="$TMP_WORK/approve.groovy" line
      {
        printf '%s\n' "import org.jenkinsci.plugins.scriptsecurity.scripts.ScriptApproval"
        printf '%s\n' "def sa = ScriptApproval.get()"
        printf '%s\n' "def sigs = ["
        while IFS= read -r line; do [ -n "$line" ] || continue; printf "  '%s',\n" "$(groovy_quote "$line")"; done <<< "$targets"
        printf '%s\n' "]"
        printf '%s\n' "sigs.each { s -> sa.approveSignature(s); println 'APPROVED ' + s }"
      } > "$script"
      local res; res=$(groovy_file "$script") || { printf '%s\n' "$res" >&2; return 1; }
      printf '%s\n' "$res"
      return 0 ;;
    *) die "用法：approvals list | approve [--all|--signature <sig>] [--yes]" ;;
  esac
}

# ---- 凭据 ----
credential_exists() { # credential_exists <id>
  local list="$TMP_WORK/creds.json" code
  code=$(api_code "$list" -g "$JENKINS_URL/credentials/store/system/domain/_/api/json?tree=credentials[id]") || true
  [ "$code" = "200" ] && node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit((j.credentials||[]).some(c=>c.id===process.argv[2])?0:1)' "$list" "$1" 2>/dev/null
}
delete_credential() { # delete_credential <id>（替换凭据前删旧的）
  local code; code=$(api_code "$TMP_WORK/del.out" -X POST "$JENKINS_URL/credentials/store/system/domain/_/credential/$1/doDelete") || true
  case "$code" in 200|302|404) ;; *) die "删除旧凭据 $1 失败 HTTP $code" ;; esac
}

cmd_credentials() {
  local action=${1:-}; shift || true
  case "$action" in
    ensure-username-password) cmd_credentials_username_password "$@" ;;
    ensure-secret-file) cmd_credentials_secret_file "$@" ;;
    *) die "用法：credentials ensure-username-password --id <id> --username <user> [--description <text>] [--update] [--yes]（密码从 stdin 读） | ensure-secret-file --id <id> --file <path> [--description <text>] [--update] [--yes]" ;;
  esac
}

cmd_credentials_username_password() {
  local id="" username="" desc="" update=0 yes=0
  while [ $# -gt 0 ]; do case "$1" in --id) id=${2:-}; shift 2 ;; --username) username=${2:-}; shift 2 ;; --description) desc=${2:-}; shift 2 ;; --update) update=1; shift ;; --yes) yes=1; shift ;; *) shift ;; esac; done
  [ -n "$id" ] && [ -n "$username" ] || die "缺少 --id 或 --username"
  [[ "$id" =~ ^[A-Za-z0-9._-]+$ ]] || die "凭据 ID 不合法"
  local existing=0 code
  if credential_exists "$id"; then existing=1; fi
  if [ "$existing" = 1 ] && [ "$update" != 1 ]; then note "凭据 $id 已存在（需要替换加 --update）"; return 0; fi
  if [ "$yes" != 1 ]; then
    note "将$([ "$existing" = 1 ] && echo "替换" || echo "创建")用户名密码凭据：id=$id username=$username"
    note "密码从标准输入读取；加 --yes 才会写入（不会回显密码）"
    return 0
  fi
  local password=""; IFS= read -r password || true
  [ -n "$password" ] || die "标准输入里没有密码"
  if [ "$existing" = 1 ]; then delete_credential "$id"; fi
  local xml="$TMP_WORK/cred.xml"
  # 密码从标准输入进 node（不出现在命令行参数里），写入仅本进程可读的临时文件后立刻删除
  node -e '
const fs=require("fs");const [f,id,u,d]=process.argv.slice(1);
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const pw=fs.readFileSync(0,"utf8").replace(/\r?\n$/,"");
fs.writeFileSync(f,`<com.cloudbees.plugins.credentials.impl.UsernamePasswordCredentialsImpl><scope>GLOBAL</scope><id>${esc(id)}</id><description>${esc(d)}</description><username>${esc(u)}</username><password>${esc(pw)}</password></com.cloudbees.plugins.credentials.impl.UsernamePasswordCredentialsImpl>`);' "$xml" "$id" "$username" "$desc" <<< "$password"
  code=$(api_code "$TMP_WORK/cred.out" -X POST -H 'Content-Type: application/xml; charset=UTF-8' --data-binary "@$xml" "$JENKINS_URL/credentials/store/system/domain/_/createCredentials") || true
  rm -f "$xml"
  case "$code" in 200|201|302) note "凭据 $id 已写入（$( [ "$existing" = 1 ] && echo 替换 || echo 创建 )）" ;; *) cat "$TMP_WORK/cred.out" >&2; die "创建凭据失败 HTTP $code" ;; esac
}

# 机密文件凭据（如小程序上传密钥）：Jenkins 的 createCredentials 表单方式对文件凭据返回 200 却不创建，
# 所以和用户名密码一样直接提交 XML（FileCredentialsImpl 的 secretBytes 是文件的 base64；试验台 2.541.3 实测，
# 写入后按内容哈希核对一致）。
cmd_credentials_secret_file() {
  local id="" file="" desc="" update=0 yes=0
  while [ $# -gt 0 ]; do case "$1" in --id) id=${2:-}; shift 2 ;; --file) file=${2:-}; shift 2 ;; --description) desc=${2:-}; shift 2 ;; --update) update=1; shift ;; --yes) yes=1; shift ;; *) shift ;; esac; done
  [ -n "$id" ] && [ -n "$file" ] || die "缺少 --id 或 --file"
  [[ "$id" =~ ^[A-Za-z0-9._-]+$ ]] || die "凭据 ID 不合法"
  [ -f "$file" ] || die "密钥文件不存在：$file"
  local size; size=$(wc -c < "$file" | tr -d ' ')
  [ "$size" -gt 0 ] || die "密钥文件是空的：$file"
  local existing=0 code
  if credential_exists "$id"; then existing=1; fi
  if [ "$existing" = 1 ] && [ "$update" != 1 ]; then note "凭据 $id 已存在（需要替换加 --update）"; return 0; fi
  if [ "$yes" != 1 ]; then
    note "将$([ "$existing" = 1 ] && echo "替换" || echo "创建")机密文件凭据：id=$id（$(basename "$file")，$size 字节；内容不回显）"
    note "加 --yes 才会写入"
    return 0
  fi
  if [ "$existing" = 1 ]; then delete_credential "$id"; fi
  local xml="$TMP_WORK/cred.xml"
  # 密钥内容只在这个 node 进程里读成 base64 写进仅本进程可读的临时文件，发完立刻删除；不经过命令行参数
  node -e '
const fs=require("fs"),path=require("path");const [f,id,d,p]=process.argv.slice(1);
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
fs.writeFileSync(f,`<org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl><scope>GLOBAL</scope><id>${esc(id)}</id><description>${esc(d)}</description><fileName>${esc(path.basename(p))}</fileName><secretBytes>${fs.readFileSync(p).toString("base64")}</secretBytes></org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl>`);' "$xml" "$id" "$desc" "$(native_path "$file")"
  code=$(api_code "$TMP_WORK/cred.out" -X POST -H 'Content-Type: application/xml; charset=UTF-8' --data-binary "@$xml" "$JENKINS_URL/credentials/store/system/domain/_/createCredentials") || true
  rm -f "$xml"
  case "$code" in 200|201|302) ;; *) cat "$TMP_WORK/cred.out" >&2; die "创建凭据失败 HTTP $code" ;; esac
  credential_exists "$id" || die "凭据 $id 写入后核对失败"
  note "凭据 $id 已写入（$( [ "$existing" = 1 ] && echo 替换 || echo 创建 )，机密文件）"
}

# ---- 用户与令牌 ----
cmd_users() {
  local action=${1:-}; shift || true
  [ "$action" = "ensure" ] || die "用法：users ensure --user <id> --full-name <name> [--password-stdin] [--yes]"
  local user="" full="" pwstdin=0 yes=0
  while [ $# -gt 0 ]; do case "$1" in --user) user=${2:-}; shift 2 ;; --full-name) full=${2:-}; shift 2 ;; --password-stdin) pwstdin=1; shift ;; --yes) yes=1; shift ;; *) shift ;; esac; done
  [ -n "$user" ] && [[ "$user" =~ ^[A-Za-z0-9._-]+$ ]] || die "缺少或不合法的 --user"
  if [ "$yes" != 1 ]; then note "将确保用户 $user（$full）存在$([ "$pwstdin" = 1 ] && echo '并设置密码' || echo '；已有用户不改密码')"; note "加 --yes 才会执行"; return 0; fi
  local password=""; if [ "$pwstdin" = 1 ]; then IFS= read -r password || true; [ -n "$password" ] || die "标准输入里没有密码"; fi
  local script="$TMP_WORK/users.groovy"
  cat > "$script" <<EOF
import jenkins.model.Jenkins
import hudson.security.HudsonPrivateSecurityRealm
import hudson.model.User
def j = Jenkins.get()
if (!(j.getSecurityRealm() instanceof HudsonPrivateSecurityRealm)) { j.setSecurityRealm(new HudsonPrivateSecurityRealm(false, false, null)) }
def u = User.getOrCreateByIdOrFullName('$(groovy_quote "$user")')
u.setFullName('$(groovy_quote "$full")')
if ('$(groovy_quote "$password")' != '' && u.getProperty(HudsonPrivateSecurityRealm.Details) == null) {
  u.addProperty(HudsonPrivateSecurityRealm.Details.fromPlainPassword('$(groovy_quote "$password")'))
}
u.save(); j.save(); println 'USER_OK ' + u.id
EOF
  local res; res=$(groovy_file "$script") || { rm -f "$script"; printf '%s\n' "$res" >&2; return 1; }
  rm -f "$script"
  printf '%s\n' "$res"
}

cmd_tokens() {
  local action=${1:-}; shift || true
  [ "$action" = "create" ] || die "用法：tokens create --user <id> --write-file <path> [--force] [--yes]"
  local user="" file="" force=0 yes=0
  while [ $# -gt 0 ]; do case "$1" in --user) user=${2:-}; shift 2 ;; --write-file) file=${2:-}; shift 2 ;; --force) force=1; shift ;; --yes) yes=1; shift ;; *) shift ;; esac; done
  [ -n "$user" ] && [ -n "$file" ] || die "缺少 --user 或 --write-file"
  [[ "$user" =~ ^[A-Za-z0-9._-]+$ ]] || die "用户名不合法"
  local target; target=$(native_path "$file")
  if [ -f "$target" ] && [ "$force" != 1 ]; then die "目标文件已存在：$file（令牌只写一次；要覆盖加 --force）"; fi
  if [ "$yes" != 1 ]; then
    note "将给用户 $user 生成一个新的 API Token 并写入 $file（权限 600，只写一次、不回显）"
    note "加 --yes 才会执行（先向用户确认）"
    return 0
  fi
  local script="$TMP_WORK/token.groovy"
  cat > "$script" <<EOF
import hudson.model.User
import jenkins.security.ApiTokenProperty
def u = User.getById('$(groovy_quote "$user")', false)
if (u == null) { println 'NO_USER'; return }
def p = u.getProperty(ApiTokenProperty)
if (p == null) { p = new ApiTokenProperty(); u.addProperty(p); u.save() }
def r = p.tokenStore.generateNewToken('skill')
println 'TOKEN ' + r.plainValue
EOF
  local res; res=$(groovy_file "$script") || { rm -f "$script"; return 1; }
  rm -f "$script"
  if printf '%s\n' "$res" | grep -q 'NO_USER'; then die "用户不存在：$user"; fi
  local token; token=$(printf '%s\n' "$res" | sed -n 's/^TOKEN //p' | head -1)
  [ -n "$token" ] || die "没有取得令牌（脚本输出里没有 TOKEN 行）"
  mkdir -p "$(dirname "$target")"
  printf 'JENKINS_URL=%s\nJENKINS_USER=%s\nJENKINS_TOKEN=%s\n' "$JENKINS_URL" "$user" "$token" > "$target"
  chmod 600 "$target" 2>/dev/null || true
  note "令牌已写入 $file（权限 600；不会回显）"
}

# ---- 角色 / 全局变量 ----
valid_users() { # valid_users <选项名> <逗号分隔的账号>：名单会写进 Jenkins 全局变量，发布 Pipeline 拿它当 input 的 submitter
  local u
  [ -n "$2" ] || return 0
  for u in ${2//,/ }; do
    [[ "$u" =~ ^[A-Za-z0-9][A-Za-z0-9._@-]*$ ]] || die "$1 里有不合法的账号：$u"
  done
}
groovy_entries() { # groovy_entries <逗号分隔的账号> → [PermissionEntry.user('a'), PermissionEntry.user('b')]
  local u out=""
  for u in ${1//,/ }; do
    [ -n "$u" ] || continue
    [ -z "$out" ] || out+=", "
    out+="PermissionEntry.user('$(groovy_quote "$u")')"
  done
  printf '[%s]' "$out"
}
normalized_users() { local u out=""; for u in ${1//,/ }; do [ -n "$u" ] || continue; out+="${out:+,}$u"; done; printf '%s' "$out"; }

cmd_roles() {
  local action=${1:-}; shift || true
  [ "$action" = "ensure" ] || die "用法：roles ensure [--admin-user <账号[,账号]>] [--release-user <账号[,账号]>] [--approver-user <账号[,账号]>] [--dev-user <账号[,账号]>] [--yes]"
  local admin_user="" release_user="" approver_user="" dev_user="" yes=0
  while [ $# -gt 0 ]; do case "$1" in --admin-user) admin_user=${2:-}; shift 2 ;; --release-user) release_user=${2:-}; shift 2 ;; --approver-user) approver_user=${2:-}; shift 2 ;; --dev-user) dev_user=${2:-}; shift 2 ;; --yes) yes=1; shift ;; *) shift ;; esac; done
  valid_users --admin-user "$admin_user"; valid_users --release-user "$release_user"
  valid_users --approver-user "$approver_user"; valid_users --dev-user "$dev_user"
  release_user=$(normalized_users "$release_user"); approver_user=$(normalized_users "$approver_user")
  if [ "$yes" != 1 ]; then
    note "将确保 Role-based Authorization Strategy 的角色存在（增量添加，不删除已有角色，不切换授权策略）："
    note "  global admin -> ${admin_user:-<不改动成员>}；global read -> authenticated；project developers(.*-build) -> ${dev_user:-<不改动成员>}；test-deployers(.*-deploy)；release-engineers(.*) -> ${release_user:-<不改动成员>}；release-approvers(.*) -> ${approver_user:-<不改动成员>}"
    # Jenkins 的 input 不认角色策略里的角色（只认用户名和组），所以同一条命令把两份名单写进全局变量给发布 Pipeline 用。
    note "同时写入 Jenkins 全局变量：RELEASE_ENGINEERS=${release_user:-<不变>}  RELEASE_APPROVERS=${approver_user:-<不变>}"
    note "加 --yes 才会执行；当前不是 Role-based 策略时不会自动切换"
    return 0
  fi
  local script="$TMP_WORK/roles.groovy"
  cat > "$script" <<EOF
import jenkins.model.Jenkins
import hudson.model.Item
import hudson.security.Permission
import hudson.slaves.EnvironmentVariablesNodeProperty
import com.michelin.cio.hudson.plugins.rolestrategy.RoleBasedAuthorizationStrategy
import com.michelin.cio.hudson.plugins.rolestrategy.Role
import com.synopsys.arc.jenkins.plugins.rolestrategy.RoleType
import com.michelin.cio.hudson.plugins.rolestrategy.PermissionEntry
def j = Jenkins.get()
if (!(j.getAuthorizationStrategy() instanceof RoleBasedAuthorizationStrategy)) { println 'NOT_ROLE_STRATEGY'; return }
def strategy = j.getAuthorizationStrategy()
def ctor = Role.class.getDeclaredConstructor(String.class, String.class, Set.class)
ctor.setAccessible(true)
def ensureRole = { rmap, name, pattern, perms, entries ->
  def role = rmap.getRole(name)
  if (role == null) { role = ctor.newInstance(name, pattern, new HashSet<Permission>(perms)); rmap.addRole(role); println 'ADD_ROLE ' + name }
  for (entry in entries) {
    def sids = rmap.getSidsForRole(name)
    if (sids == null || !sids.contains(entry.sid)) { rmap.assignRole(role, entry); println 'ASSIGN ' + name + ' ' + entry.sid }
  }
}
def global = strategy.getRoleMap(RoleType.Global)
def project = strategy.getRoleMap(RoleType.Project)
ensureRole(global, 'admin', '.*', Permission.getAll(), $(groovy_entries "$admin_user"))
ensureRole(global, 'read', '.*', [Jenkins.READ], [PermissionEntry.group('authenticated')])
ensureRole(project, 'developers', '.*-build', [Item.DISCOVER, Item.READ, Item.BUILD, Item.CANCEL], $(groovy_entries "$dev_user"))
ensureRole(project, 'test-deployers', '.*-deploy', [Item.DISCOVER, Item.READ, Item.BUILD], [])
ensureRole(project, 'release-engineers', '.*', [Item.DISCOVER, Item.READ, Item.BUILD, Item.CANCEL], $(groovy_entries "$release_user"))
ensureRole(project, 'release-approvers', '.*', [Item.DISCOVER, Item.READ], $(groovy_entries "$approver_user"))
def nps = j.getGlobalNodeProperties()
def gp = nps.get(EnvironmentVariablesNodeProperty.class)
if (gp == null) { gp = new EnvironmentVariablesNodeProperty(); nps.add(gp) }
// 2.541 的 EnvironmentVariablesNodeProperty：getEnv() 是 List<EnvironmentContributor>，变量表在 getEnvVars()
$( [ -n "$release_user" ] && echo "gp.getEnvVars().put('RELEASE_ENGINEERS', '$(groovy_quote "$release_user")'); println 'SET RELEASE_ENGINEERS=$release_user'" )
$( [ -n "$approver_user" ] && echo "gp.getEnvVars().put('RELEASE_APPROVERS', '$(groovy_quote "$approver_user")'); println 'SET RELEASE_APPROVERS=$approver_user'" )
j.save()
println 'ROLES_OK'
EOF
  local res; res=$(groovy_file "$script") || { rm -f "$script"; printf '%s\n' "$res" >&2; return 1; }
  rm -f "$script"
  if printf '%s\n' "$res" | grep -q 'NOT_ROLE_STRATEGY'; then die "当前不是 Role-based Authorization Strategy；本技能不切换授权策略，请先由管理员确认并切换（避免锁死）"; fi
  printf '%s\n' "$res"
}

cmd_globals() {
  local action=${1:-}; shift || true
  [ "$action" = "ensure" ] || die "用法：globals ensure [--framework-root <dir>] [--controller-agent-label <label>] [--inventory-root <dir>] [--gate-dir <dir>] [--requires-two-people true] [--set <NAME=VALUE>]... [--yes]"
  local framework_root="" controller_label="" inventory_root="" gate_dir="" two_people="" yes=0
  local sets=() a kv
  while [ $# -gt 0 ]; do
    case "$1" in
      --framework-root) framework_root=${2:-}; shift 2 ;;
      --controller-agent-label) controller_label=${2:-}; shift 2 ;;
      --inventory-root) inventory_root=${2:-}; shift 2 ;;
      --gate-dir) gate_dir=${2:-}; shift 2 ;;
      --requires-two-people) two_people=${2:-}; shift 2 ;;
      --set) kv=${2:-}; case "$kv" in [A-Z]*) ;; *) die "--set 必须写成 NAME=VALUE（NAME 大写）" ;; esac
        a=${kv%%=*}; [[ "$a" =~ ^[A-Z][A-Z0-9_]*$ ]] || die "--set 的变量名不合法：$a"
        case "$kv" in *$'\n'*) die "--set 的值不能换行" ;; esac
        sets+=("$kv"); shift 2 ;;
      --yes) yes=1; shift ;;
      *) shift ;;
    esac
  done
  local set_note=""; for kv in "${sets[@]}"; do set_note+=" ${kv%%=*}=${kv#*=}"; done
  if [ "$yes" != 1 ]; then
    note "将设置 Jenkins 全局环境变量（只增改给出的键，保留其他键）：FRAMEWORK_ROOT=${framework_root:-<不变>} CONTROLLER_AGENT_LABEL=${controller_label:-<不变>} INVENTORY_ROOT=${inventory_root:-<不变>} GATE_DIR=${gate_dir:-<不变>} REQUIRES_TWO_PEOPLE=${two_people:-<不变>}${set_note:+ 其他：$set_note}"
    note "加 --yes 才会执行"
    return 0
  fi
  local script="$TMP_WORK/globals.groovy"
  {
    cat <<EOF
import jenkins.model.Jenkins
import hudson.slaves.EnvironmentVariablesNodeProperty
def j = Jenkins.get()
def want = [:]
$( [ -n "$framework_root" ] && echo "want['FRAMEWORK_ROOT'] = '$(groovy_quote "$framework_root")'" )
$( [ -n "$controller_label" ] && echo "want['CONTROLLER_AGENT_LABEL'] = '$(groovy_quote "$controller_label")'" )
$( [ -n "$inventory_root" ] && echo "want['INVENTORY_ROOT'] = '$(groovy_quote "$inventory_root")'" )
$( [ -n "$gate_dir" ] && echo "want['GATE_DIR'] = '$(groovy_quote "$gate_dir")'" )
$( [ -n "$two_people" ] && echo "want['REQUIRES_TWO_PEOPLE'] = '$(groovy_quote "$two_people")'" )
EOF
    for kv in "${sets[@]}"; do
      printf "want['%s'] = '%s'\n" "${kv%%=*}" "$(groovy_quote "${kv#*=}")"
    done
    cat <<'EOF'
def nps = j.getGlobalNodeProperties()
def prop = nps.get(EnvironmentVariablesNodeProperty.class)
if (prop == null) { prop = new EnvironmentVariablesNodeProperty(); nps.add(prop) }
want.each { k, v -> prop.getEnvVars().put(k, v); println 'SET ' + k + '=' + v }
j.save(); println 'GLOBALS_OK'
EOF
  } > "$script"
  local res; res=$(groovy_file "$script") || { rm -f "$script"; printf '%s\n' "$res" >&2; return 1; }
  rm -f "$script"
  printf '%s\n' "$res"
}

# ---- 节点 ----
cmd_nodes() {
  local action=${1:-}; shift || true
  case "$action" in
    register)
      local name="" label="" executors=1 remote_fs="/home/jenkins/agent" yes=0 mode="EXCLUSIVE"
      while [ $# -gt 0 ]; do case "$1" in --name) name=${2:-}; shift 2 ;; --label) label=${2:-}; shift 2 ;; --executors) executors=${2:-}; shift 2 ;; --remote-fs) remote_fs=${2:-}; shift 2 ;; --allow-shared) mode="NORMAL"; shift ;; --yes) yes=1; shift ;; *) shift ;; esac; done
      [ -n "$name" ] && [ -n "$label" ] || die "缺少 --name 或 --label"
      [[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "节点名不合法"
      if [ "$yes" != 1 ]; then
        note "将注册 inbound 节点：name=$name label=$label executors=$executors remoteFS=$remote_fs（已存在则跳过）"
        if [ "$mode" = EXCLUSIVE ]; then
          note "用法：EXCLUSIVE（只运行标签匹配的 Job）——控制器上不带节点约束的 Job 可以在任一节点上跑，新节点若为 NORMAL 会被派去执行它们并因缺少环境而失败；确要共享时加 --allow-shared"
        else
          note "用法：NORMAL（--allow-shared：与不带节点约束的 Job 共用）——确认该节点具备那些 Job 需要的环境"
        fi
        note "加 --yes 才会执行"; return 0; fi
      local script="$TMP_WORK/node.groovy"
      cat > "$script" <<EOF
import jenkins.model.Jenkins
import hudson.model.Node
import hudson.slaves.DumbSlave
import hudson.slaves.JNLPLauncher
import hudson.slaves.RetentionStrategy
def j = Jenkins.get()
if (j.getNode('$(groovy_quote "$name")') != null) { println 'NODE_EXISTS'; return }
def node = new DumbSlave('$(groovy_quote "$name")', 'registered by tool-jenkins-admin', '$(groovy_quote "$remote_fs")', '$(groovy_quote "$executors")', Node.Mode.$(groovy_quote "$mode"), '$(groovy_quote "$label")', new JNLPLauncher(true), new RetentionStrategy.Always())
j.addNode(node); j.save(); println 'NODE_CREATED ' + node.nodeName
EOF
      local res; res=$(groovy_file "$script") || { rm -f "$script"; printf '%s\n' "$res" >&2; return 1; }
      rm -f "$script"; printf '%s\n' "$res" ;;
    secret)
      # 节点 secret 是凭据：只写进 --write-file 指定的文件（权限 600），任何输出都不带它
      local name="" file=""
      while [ $# -gt 0 ]; do case "$1" in --name) name=${2:-}; shift 2 ;; --write-file) file=${2:-}; shift 2 ;; *) shift ;; esac; done
      [ -n "$name" ] || die "用法：nodes secret --name <name> --write-file <path>"
      [ -n "$file" ] || die "缺少 --write-file（节点 secret 只写进文件，不打印到对话里）"
      local target; target=$(native_path "$file")
      if [ -e "$target" ]; then die "目标文件已存在：$file（不覆盖；换一个路径，或先把旧文件移走）"; fi
      local script="$TMP_WORK/secret.groovy"
      cat > "$script" <<EOF
import jenkins.model.Jenkins
def c = Jenkins.get().getComputer('$(groovy_quote "$name")')
if (c == null) { println 'NODE_NOT_FOUND' } else { println 'SECRET ' + c.getJnlpMac() }
EOF
      local res; res=$(groovy_file "$script") || { rm -f "$script"; return 1; }
      rm -f "$script"
      if printf '%s\n' "$res" | grep -q 'NODE_NOT_FOUND'; then die "节点不存在：$name"; fi
      local sec; sec=$(printf '%s\n' "$res" | sed -n 's/^SECRET //p' | head -1)
      [ -n "$sec" ] || die "没有取到节点 secret（脚本输出里没有 SECRET 行）"
      mkdir -p "$(dirname "$target")"
      printf '%s\n' "$sec" > "$target"
      chmod 600 "$target" 2>/dev/null || true
      note "节点 secret 已写入 $file（权限 600；不回显）——由运维放到目标机 Agent 账号可读的受限文件，用完删除这里的副本" ;;
    remove)
      local name="" confirm="" yes=0
      while [ $# -gt 0 ]; do case "$1" in --name) name=${2:-}; shift 2 ;; --confirm-name) confirm=${2:-}; shift 2 ;; --yes) yes=1; shift ;; *) shift ;; esac; done
      [ -n "$name" ] || die "缺少 --name"
      if [ "$yes" != 1 ] || [ "$confirm" != "$name" ]; then note "将删除节点 $name（需要 --confirm-name $name --yes 二次确认）"; return 0; fi
      local script="$TMP_WORK/rmnode.groovy"
      cat > "$script" <<EOF
import jenkins.model.Jenkins
def j = Jenkins.get()
def n = j.getNode('$(groovy_quote "$name")')
if (n == null) { println 'NODE_NOT_FOUND'; return }
j.removeNode(n); j.save(); println 'NODE_REMOVED ' + '$(groovy_quote "$name")'
EOF
      local res; res=$(groovy_file "$script") || { rm -f "$script"; printf '%s\n' "$res" >&2; return 1; }
      rm -f "$script"; printf '%s\n' "$res" ;;
    *) die "用法：nodes register|secret|remove ..." ;;
  esac
}

# ---- Job 供给 ----
apply_job_xml() { # apply_job_xml <name> <xmlfile> <exists 0|1>
  local name=$1 xmlfile=$2 exists=$3 code
  if [ "$exists" = 1 ]; then
    code=$(api_code "$TMP_WORK/job-post.out" -X POST -H 'Content-Type: application/xml; charset=UTF-8' --data-binary "@$xmlfile" "$JENKINS_URL/job/$name/config.xml") || true
  else
    code=$(api_code "$TMP_WORK/job-post.out" -X POST -H 'Content-Type: application/xml; charset=UTF-8' --data-binary "@$xmlfile" "$JENKINS_URL/createItem?name=$name") || true
  fi
  case "$code" in 200|201|302) return 0 ;; *) cat "$TMP_WORK/job-post.out" >&2; echo "更新/创建 Job $name 失败 HTTP $code" >&2; return 1 ;; esac
}

job_exists() { [ "$(api_code "$TMP_WORK/job-api.out" "$JENKINS_URL/job/$1/api/json")" = "200" ]; }

cmd_jobs() {
  local action=${1:-}; shift || true
  case "$action" in
    apply|ops-jobs)
      if [ "$action" = "ops-jobs" ]; then local sub=${1:-}; [ "$sub" = "ensure" ] && shift || true; fi
      local manifest="" project_dir="" yes=0
      while [ $# -gt 0 ]; do case "$1" in --manifest) manifest=${2:-}; shift 2 ;; --project-dir) project_dir=${2:-}; shift 2 ;; --yes) yes=1; shift ;; *) shift ;; esac; done
      local outdir="$TMP_WORK/jobs" summary="$TMP_WORK/jobs.json"
      mkdir -p "$outdir"
      if [ "$action" = "ops-jobs" ] || [ "$action" = "ensure" ]; then
        node "$JOB_CONFIG" ops-jobs --out-dir "$outdir" > "$summary" || die "生成运维 Job 配置失败"
      else
        [ -n "$manifest" ] || die "用法：jobs apply --manifest <ci/release-manifest.json> [--project-dir <dir>] [--yes]"
        local mf; mf=$(native_path "$manifest")
        local pd=${project_dir:-$(dirname "$(dirname "$manifest")")}
        node "$JOB_CONFIG" project-jobs --manifest "$mf" --project-dir "$(native_path "$pd")" --out-dir "$outdir" > "$summary" || die "生成项目 Job 配置失败"
      fi
      local count; count=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).length)' "$summary")
      local i=0
      while IFS=$'\t' read -r kind name file; do
        [ -n "$name" ] || continue
        local ex=0; if job_exists "$name"; then ex=1; fi
        if [ "$yes" != 1 ]; then note "将$([ "$ex" = 1 ] && echo "更新" || echo "创建") Job：$name（$kind）"; else
          apply_job_xml "$name" "$file" "$ex" || exit 1
          job_exists "$name" || die "Job $name 创建后核对失败"
          note "已$([ "$ex" = 1 ] && echo "更新" || echo "创建") Job：$name"
        fi
      done < <(node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const j of a)console.log(j.kind+"\t"+j.name+"\t"+j.file)' "$summary")
      if [ "$yes" != 1 ]; then note "共 $count 个 Job；加 --yes 才会写入"; return 0; fi
      # 沙箱里的 Pipeline 首次运行后签名才进入待批准列表，之前没有可批的；所以只能先跑一次再放行
      if node -e 'process.exit(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).some(j=>j.kind==="deploy")?0:1)' "$summary"; then
        note "下一步：首次运行 deploy Job 会被脚本安全拒绝，这属于预期——先运行一次，看到待批准后执行 approvals approve --yes 放行，再重试"
      fi
      ;;
    delete)
      local job="" confirm="" yes=0
      while [ $# -gt 0 ]; do case "$1" in --job) job=${2:-}; shift 2 ;; --confirm-name) confirm=${2:-}; shift 2 ;; --yes) yes=1; shift ;; *) shift ;; esac; done
      [ -n "$job" ] || die "用法：jobs delete --job <name> --confirm-name <name> --yes"
      if [ "$yes" != 1 ] || [ "$confirm" != "$job" ]; then note "将删除 Job $job（需要 --confirm-name $job --yes 二次确认）"; return 0; fi
      local code; code=$(api_code "$TMP_WORK/job-del.out" -X POST "$JENKINS_URL/job/$job/doDelete") || true
      case "$code" in 200|302) note "已删除 Job：$job" ;; *) die "删除 Job 失败 HTTP $code" ;; esac
      ;;
    *) die "用法：jobs apply --manifest ... | ops-jobs ensure | delete --job ..." ;;
  esac
}
# ops-jobs 是 jobs 子命令的别名入口（ops-jobs ensure == jobs ops-jobs ensure）
cmd_ops_jobs() {
  local action=${1:-}; shift || true
  [ "$action" = "ensure" ] || die "用法：ops-jobs ensure [--yes]"
  cmd_jobs ops-jobs ensure "$@"
}

# ---- 触发并等待 Job（框架安装 / 清单写入 / 备份用）----
trigger_and_wait() { # trigger_and_wait <job> <timeout_seconds> <param=value...>
  local job=$1 timeout=$2; shift 2
  local headers="$TMP_WORK/trigger.headers" body="$TMP_WORK/trigger.body" code form
  form=$(form_body "$@")
  code=$(admin_curl -D "$headers" -o "$body" -w '%{http_code}' -X POST --data "$form" "$JENKINS_URL/job/$job/buildWithParameters") || true
  case "$code" in 200|201|302) ;; *) cat "$body" >&2; echo "触发 $job 失败 HTTP $code" >&2; return 1 ;; esac
  local loc queue
  loc=$(tr -d '\r' < "$headers" | sed -n 's/^[Ll]ocation: *//p' | head -1)
  queue=$(printf '%s' "$loc" | sed -n 's#.*/queue/item/\([0-9][0-9]*\)/.*#\1#p')
  [ -n "$queue" ] || { echo "没有从 Location 解析到队列号：$loc" >&2; return 1; }
  local i=0 build=""
  while :; do
    admin_curl -g -sS "$JENKINS_URL/queue/item/$queue/api/json?tree=executable[number],cancelled" -o "$body" || true
    build=$(node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(j.executable?.number||""))}catch(e){}' "$body")
    [ -n "$build" ] && break
    i=$((i + 1)); [ "$i" -lt 40 ] || { echo "队列 $queue 等待超时" >&2; return 1; }
    sleep 2
  done
  i=0
  while :; do
    admin_curl -g -sS "$JENKINS_URL/job/$job/$build/api/json?tree=building,result,url" -o "$body" || true
    local res; res=$(node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write((j.building?"BUILDING":String(j.result||"?"))+" "+String(j.url||""))}catch(e){process.stdout.write("?")}' "$body")
    case "$res" in BUILDING*) ;; SUCCESS*) echo "Job $job #$build 成功：${res#SUCCESS }"; return 0 ;; *) echo "Job $job #$build 结果：$res" >&2; return 1 ;; esac
    i=$((i + 1)); [ "$i" -le "$timeout" ] || { echo "Job $job #$build 等待超时（$timeout 秒）" >&2; return 1; }
    sleep 2
  done
}

cmd_framework() {
  local action=${1:-}; shift || true
  [ "$action" = "install" ] || die "用法：framework install --version <v> --framework-svn-url <url> [--manifest <ci/release-manifest.json>] [--svn-credentials-id <id>] [--yes]"
  # 凭据 ID 的优先级：--svn-credentials-id > --manifest 里的 svnCredentialsId > svn-readonly。
  # 写死默认值时，项目清单里改过凭据 ID 的项目装框架会用到它没有的那个凭据而失败。
  local version="" fwurl="" cred="" cred_given=0 manifest="" yes=0
  while [ $# -gt 0 ]; do case "$1" in --version) version=${2:-}; shift 2 ;; --framework-svn-url) fwurl=${2:-}; shift 2 ;; --svn-credentials-id) cred=${2:-}; cred_given=1; shift 2 ;; --manifest) manifest=${2:-}; shift 2 ;; --yes) yes=1; shift ;; *) shift ;; esac; done
  [ -n "$version" ] || die "缺少 --version"
  [[ "$version" =~ ^[0-9]{4}\.[0-9]{2}\.[0-9]+$ ]] || die "版本不合法：$version"
  [ -n "$fwurl" ] || die "缺少 --framework-svn-url"
  if [ "$cred_given" != 1 ]; then
    cred="svn-readonly"
    if [ -n "$manifest" ]; then
      [ -f "$manifest" ] || die "manifest 不存在：$manifest"
      local from_manifest; from_manifest=$(node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(j.svnCredentialsId?String(j.svnCredentialsId):"")}catch(e){process.stderr.write("manifest 无法解析："+e.message+"\n");process.exit(1)}' "$(native_path "$manifest")") || die "manifest 无法读取：$manifest"
      [ -n "$from_manifest" ] || die "manifest 里没有 svnCredentialsId：$manifest（或显式给 --svn-credentials-id）"
      cred=$from_manifest
    fi
  fi
  if [ "$yes" != 1 ]; then
    note "将通过 ops-framework-install 安装框架 $version 到控制器 FRAMEWORK_ROOT（检出 $fwurl/tags/$version，凭据 $cred）；加 --yes 才执行"
    if [ -n "$manifest" ] && [ "$cred_given" != 1 ]; then note "凭据 ID 取自 manifest 的 svnCredentialsId"; fi
    return 0
  fi
  job_exists ops-framework-install || die "缺少 ops-framework-install Job（先 ops-jobs ensure --yes）"
  trigger_and_wait ops-framework-install 90 "FRAMEWORK_VERSION=$version" "FRAMEWORK_SVN_URL=$fwurl" "SVN_CREDENTIALS_ID=$cred"
}

cmd_inventory() {
  local action=${1:-}; shift || true
  [ "$action" = "put" ] || die "用法：inventory put --project <p> --env <env> --file <json> [--yes]"
  local project="" env="" file="" yes=0
  while [ $# -gt 0 ]; do case "$1" in --project) project=${2:-}; shift 2 ;; --env) env=${2:-}; shift 2 ;; --file) file=${2:-}; shift 2 ;; --yes) yes=1; shift ;; *) shift ;; esac; done
  [ -n "$project" ] && [ -n "$env" ] && [ -n "$file" ] || die "缺少 --project / --env / --file"
  [ -f "$file" ] || die "文件不存在：$file"
  if [ "$yes" != 1 ]; then note "将通过 ops-inventory-put 写入 inventory/$project/$env.json（$(wc -c < "$file" | tr -d ' ') 字节）；加 --yes 才执行"; return 0; fi
  job_exists ops-inventory-put || die "缺少 ops-inventory-put Job（先 ops-jobs ensure --yes）"
  local content; content=$(node -e 'const fs=require("fs");const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(JSON.stringify(j))' "$(native_path "$file")")
  trigger_and_wait ops-inventory-put 60 "PROJECT=$project" "ENV=$env" "INVENTORY_CONTENT=$content"
}

cmd_backup() {
  local action=${1:-status}; shift || true
  case "$action" in
    setup)
      note "备份 Job 是 ops-backup，由 ops-jobs ensure 创建；这里检查它是否存在"
      job_exists ops-backup && note "ops-backup 已存在" || note "ops-backup 不存在：先运行 ops-jobs ensure --yes" ;;
    run)
      local dir="/var/jenkins_home/backups" yes=0
      while [ $# -gt 0 ]; do case "$1" in --backup-dir) dir=${2:-}; shift 2 ;; --yes) yes=1; shift ;; *) shift ;; esac; done
      if [ "$yes" != 1 ]; then note "将触发 ops-backup 备份 JENKINS_HOME 到 $dir；加 --yes 才执行"; return 0; fi
      job_exists ops-backup || die "缺少 ops-backup Job（先 ops-jobs ensure --yes）"
      trigger_and_wait ops-backup 120 "BACKUP_DIR=$dir" ;;
    status)
      local body="$TMP_WORK/lastbuild.json" code
      code=$(api_code "$body" -g "$JENKINS_URL/job/ops-backup/lastBuild/api/json?tree=number,result,url,timestamp") || true
      if [ "$code" != "200" ]; then note "ops-backup 还没有构建记录或 Job 不存在（HTTP $code）"; return 0; fi
      node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(`最近备份：#${j.number} 结果=${j.result||"(运行中)"} ${j.url||""}`)' "$body" ;;
    *) die "用法：backup setup|run [--backup-dir <dir>] --yes | backup status" ;;
  esac
}

cmd_export() {
  local action=${1:-}; shift || true
  case "$action" in
    snapshot)
      local out="" ; while [ $# -gt 0 ]; do case "$1" in --out) out=${2:-}; shift 2 ;; *) shift ;; esac; done
      [ -n "$out" ] || die "用法：export snapshot --out <file>"
      local snap="$TMP_WORK/snap.json"; snapshot_to "$snap"
      local native; native=$(native_path "$out"); mkdir -p "$(dirname "$native")"; cp "$snap" "$native"
      node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(`已导出配置快照：${process.argv[2]}（Job ${j.jobs.length} 个、节点 ${j.nodes.length} 个、插件 ${j.plugins.length} 个、凭据 ID ${j.credentials.length} 个、角色 ${j.roles.length} 个、框架版本 ${j.frameworkVersions.length} 个）`)' "$snap" "$out" ;;
    diff)
      local base=""; while [ $# -gt 0 ]; do case "$1" in --baseline) base=${2:-}; shift 2 ;; *) shift ;; esac; done
      [ -n "$base" ] || die "用法：export diff --baseline <file>"
      [ -f "$base" ] || die "基线文件不存在：$base"
      local snap="$TMP_WORK/snap.json"; snapshot_to "$snap"
      node "$HELPERS" snapshot-diff "$(native_path "$base")" "$snap" ;;
    *) die "用法：export snapshot --out <file> | export diff --baseline <file>" ;;
  esac
}

cmd_prereqs() {
  local action=${1:-}; shift || true
  [ "$action" = "ensure" ] || die "用法：prereqs ensure [--yes]"
  local yes=0 a; for a in "$@"; do [ "$a" = "--yes" ] && yes=1; done
  if [ "$yes" != 1 ]; then
    note "将做的前置条件：确保控制器 built-in 至少 1 个执行器；FRAMEWORK_ROOT 可写（由 ops 目录/镜像准备）；全局变量由 globals ensure 单独设置"
    note "加 --yes 才会执行"
    return 0
  fi
  local snap="$TMP_WORK/snap.json"; snapshot_to "$snap"
  # frameworkRootWritable 为 null：Prepare 阶段不在控制器上（CONTROLLER_AGENT_LABEL 不是 built-in），
  # 控制器上的快照测不出 FRAMEWORK_ROOT 在那个节点上是否可写——不阻断，提示到该节点上验证。false 才是真的不可写。
  local writable; writable=$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(j.frameworkRootWritable===false?"false":j.frameworkRootWritable===true?"true":"unknown")' "$snap")
  case "$writable" in
    false) die "FRAMEWORK_ROOT 对 Jenkins 不可写，请运维先创建/授权 $DEFAULT_FRAMEWORK_ROOT" ;;
    unknown) note "FRAMEWORK_ROOT 可写性未检查：Prepare 阶段在 CONTROLLER_AGENT_LABEL 指定的节点上，请到该节点以 Agent 账号验证 $DEFAULT_FRAMEWORK_ROOT 可写" ;;
  esac
  local code; code=$(api_code "$TMP_WORK/exec.out" -X POST --data-urlencode 'script=Jenkins.get().setNumExecutors(Math.max(1, Jenkins.get().getNumExecutors())); Jenkins.get().save(); println "EXECUTORS=" + Jenkins.get().getNumExecutors()' "$JENKINS_URL/scriptText") || true
  if [ "$code" = "200" ] && grep -q 'EXECUTORS=' "$TMP_WORK/exec.out"; then cat "$TMP_WORK/exec.out"; else die "调整控制器执行器失败（HTTP $code）"; fi
}

usage() {
  cat <<'TXT'
用法：jenkins-admin.sh <命令> [参数]
  doctor [--manifest <ci/release-manifest.json>]
  prerequisites:
    prereqs ensure [--yes]
    plugins ensure [--yes]
    safe-restart [--yes]   （不带 --yes 只出计划）
    approvals list | approve [--signature <sig>|--all] [--yes]
    credentials ensure-username-password --id <id> --username <user> [--description <text>] [--update] [--yes]   （密码从 stdin）
    credentials ensure-secret-file --id <id> --file <path> [--description <text>] [--update] [--yes]   （机密文件，如小程序上传密钥）
    users ensure --user <id> --full-name <name> [--password-stdin] [--yes]
    tokens create --user <id> --write-file <path> [--force] [--yes]   （生成 API Token 并写一次凭据文件，不回显）
    roles ensure [--admin-user <账号[,账号]>] [--release-user <账号[,账号]>] [--approver-user <账号[,账号]>] [--dev-user <账号[,账号]>] [--yes]
      （同时把两份名单写入全局变量 RELEASE_ENGINEERS / RELEASE_APPROVERS，发布 Pipeline 的审批按名单认人）
    globals ensure [--framework-root <dir>] [--controller-agent-label <label>] [--inventory-root <dir>] [--gate-dir <dir>] [--requires-two-people true] [--set NAME=VALUE]... [--yes]
    ops-jobs ensure [--yes]
    nodes register --name <n> --label <label> [--executors 1] [--remote-fs <dir>] [--allow-shared] [--yes]   （默认 EXCLUSIVE：只运行标签匹配的 Job）
    nodes secret --name <n> --write-file <path>   （只写进权限 600 的文件，不打印）
    nodes remove --name <n> --confirm-name <n> --yes
  project:
    jobs apply --manifest <ci/release-manifest.json> [--project-dir <dir>] [--yes]
    jobs delete --job <name> --confirm-name <name> --yes
    framework install --version <v> --framework-svn-url <url> [--manifest <ci/release-manifest.json>] [--svn-credentials-id <id>] [--yes]
    inventory put --project <p> --env <env> --file <inventory.json> [--yes]
  maintenance:
    backup setup | run [--backup-dir <dir>] [--yes] | status
    export snapshot --out <file>
    export diff --baseline <file>
TXT
}

cmd=${1:-}; [ -n "$cmd" ] && shift || true
case "$cmd" in
  doctor) cmd_doctor "$@" ;;
  prereqs) cmd_prereqs "$@" ;;
  plugins) cmd_plugins "$@" ;;
  safe-restart) cmd_safe_restart "$@" ;;
  approvals) cmd_approvals "$@" ;;
  credentials) cmd_credentials "$@" ;;
  users) cmd_users "$@" ;;
  tokens) cmd_tokens "$@" ;;
  roles) cmd_roles "$@" ;;
  globals) cmd_globals "$@" ;;
  ops-jobs) cmd_ops_jobs "$@" ;;
  nodes) cmd_nodes "$@" ;;
  jobs) cmd_jobs "$@" ;;
  framework) cmd_framework "$@" ;;
  inventory) cmd_inventory "$@" ;;
  backup) cmd_backup "$@" ;;
  export) cmd_export "$@" ;;
  help|-h|--help|'') usage ;;
  *) echo "未知命令：$cmd" >&2; usage >&2; exit 1 ;;
esac
