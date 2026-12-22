#!/usr/bin/env bash
# 试验台公共函数：Jenkins 调用封装、groovy 执行、就绪等待。只给 up.sh / pilot.sh / down.sh 用。
# 试验台的凭据都是本机临时值，落在本目录 .secrets/ 下（已被 .gitignore 排除）。

export MSYS_NO_PATHCONV=1
# 交互 shell 里的 grep 可能是包装了 ugrep 的函数（不认长正则、按 .gitignore 跳过文件），脚本里一律用系统 grep
unset -f grep 2>/dev/null || true

# Git Bash 下用 cygpath -m 得到 E:/… 形式：禁用路径转换后，docker.exe 与原生 curl 都只认这种写法；Linux 上没有 cygpath，直接用 pwd
_self=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if command -v cygpath >/dev/null 2>&1 && cygpath -m "$_self" >/dev/null 2>&1; then LAB_DIR=$(cygpath -m "$_self"); else LAB_DIR=$_self; fi
JENKINS_URL=${JENKINS_URL:-http://127.0.0.1:18080}
SECRETS_DIR="$LAB_DIR/.secrets"
TMP_DIR="$LAB_DIR/.tmp"
ADMIN_ENV="$SECRETS_DIR/admin.env"
COOKIE_JAR="$TMP_DIR/cookies.txt"
COMPOSE=(docker compose --project-directory "$LAB_DIR")
RUNTIME_ENV="$LAB_DIR/.runtime.env"

mkdir -p "$SECRETS_DIR" "$TMP_DIR"

step() { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }

env_value() { # env_value <file> <key>
  [ -f "$1" ] || return 0
  grep -E "^$2=" "$1" | head -1 | cut -d= -f2-
}

# 管理员 basic 认证（API Token 免 CSRF crumb）
admin_curl() {
  local user token
  user=$(env_value "$ADMIN_ENV" JENKINS_ADMIN_USER)
  token=$(env_value "$ADMIN_ENV" JENKINS_ADMIN_TOKEN)
  curl -sS -u "${user:?admin.env 里没有 JENKINS_ADMIN_USER}:${token:?admin.env 里没有 JENKINS_ADMIN_TOKEN}" "$@"
}

# 有管理员令牌就用管理员认证，没有（启用安全之前）就用匿名
jenkins_get() {
  if [ -f "$ADMIN_ENV" ]; then admin_curl "$@"; else curl -sS "$@"; fi
}

# 启用安全之前的匿名 POST：带 cookie 的 crumb
anon_post() {
  local crumb
  crumb=$(curl -sS -c "$COOKIE_JAR" "$JENKINS_URL/crumbIssuer/api/json" | sed -n 's/.*"crumb":"\([^"]*\)".*/\1/p')
  curl -sS -b "$COOKIE_JAR" -c "$COOKIE_JAR" -H "Jenkins-Crumb: $crumb" "$@"
}

http_code() { curl -sS -o "$TMP_DIR/curl-body.out" -w '%{http_code}' "$@" 2>/dev/null || true; }

wait_jenkins() {
  local i=0
  until [ "$(http_code -m 5 "$JENKINS_URL/login")" = "200" ]; do
    i=$((i + 1))
    [ "$i" -lt 120 ] || { echo "Jenkins 180 秒内没有就绪" >&2; return 1; }
    sleep 3
  done
  # /login 通了之后 API 可能还要几秒才响应：版本号取不到就再等
  local ver="" j=0
  while [ -z "$ver" ] && [ "$j" -lt 20 ]; do
    ver=$(curl -sS -m 10 "$JENKINS_URL/api/json" 2>/dev/null | sed -n 's/.*"X-Jenkins":"\([^"]*\)".*/\1/p')
    j=$((j + 1)); [ -n "$ver" ] || sleep 3
  done
  note "Jenkins 就绪：$JENKINS_URL（$ver）"
}

# groovy_run <admin|anon> <脚本路径>：POST /scriptText；输出里有异常或拒绝访问即判失败
groovy_run() {
  local who=$1 file=$2 out
  if [ "$who" = admin ]; then
    out=$(admin_curl -X POST --data-urlencode "script@$file" "$JENKINS_URL/scriptText" 2>&1)
  else
    out=$(anon_post -X POST --data-urlencode "script@$file" "$JENKINS_URL/scriptText" 2>&1)
  fi
  printf '%s\n' "$out"
  if printf '%s' "$out" | grep -qE 'Exception|^[[:space:]]*at [A-Za-z0-9_.$]+\(|AccessDenied|No valid crumb|does not exist|unable to resolve'; then
    return 1
  fi
}

# 更新站数据没自动加载时（镜像站偶发一次失败后 Jenkins 的重试间隔很长），同步拉一次
refresh_update_site() {
  local script="$TMP_DIR/uc-refresh.groovy"
  cat > "$script" <<'EOF'
import jenkins.model.Jenkins
// 2.541 的签名是 updateDirectlyNow(boolean)：同步拉取更新站数据，返回 FormValidation；条数从 site 上读
def site = Jenkins.get().getUpdateCenter().getById('default')
def ok = site.updateDirectlyNow(false)
println 'UPDATE_SITE_OK availables=' + site.getAvailables().size() + ' kind=' + ok.kind
EOF
  if [ -f "$ADMIN_ENV" ]; then admin_curl -X POST --data-urlencode "script@$script" "$JENKINS_URL/scriptText"
  else anon_post -X POST --data-urlencode "script@$script" "$JENKINS_URL/scriptText"; fi
  rm -f "$script"
}

# 等更新站的 availables 出现：wait_for_availables <最多尝试次数>
wait_for_availables() {
  local n=0
  until jenkins_get -g -m 15 "$JENKINS_URL/updateCenter/byId/default/api/json?tree=availables[name]" -o "$TMP_DIR/uc.json" 2>/dev/null \
      && node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit((j.availables||[]).length?0:1)' "$TMP_DIR/uc.json"; do
    n=$((n + 1))
    [ "$n" -lt "$1" ] || return 1
    sleep 3
  done
}

# plugins_ensure <plugin...>：从更新站解析依赖闭包，POST /pluginManager/install（body: plugin.<id>=<version>），
# 轮询 UpdateCenter 任务，必要时重启 Jenkins，最后核对所有插件已生效。启用安全前用匿名 + crumb，之后用管理员 token。
plugins_ensure() {
  local wanted=("$@") uc="$TMP_DIR/uc.json" jobs="$TMP_DIR/ucjobs.json" pm="$TMP_DIR/plugins.json"
  local missing closure line name version code i=0 body=()
  jenkins_get "$JENKINS_URL/pluginManager/api/json?depth=1" -o "$pm"
  missing=$(node "$LAB_DIR/plugins-ensure.mjs" missing "$pm" "${wanted[@]}")
  if [ -z "$missing" ]; then
    note "插件已全部生效（${#wanted[@]} 个），跳过"
    return 0
  fi
  note "缺少插件：$missing"
  # 更新站数据是启动后异步加载的，等 availables 出现；60 秒还没有就同步拉一次再等 120 秒
  if ! wait_for_availables 20; then
    note "更新站数据 60 秒内没有加载，同步拉一次"
    refresh_update_site | sed 's/^/    /'
    wait_for_availables 40 || { echo "更新站数据仍然没有加载（检查试验台容器能否访问 updates.jenkins.io）" >&2; return 1; }
  fi
  jenkins_get -g -m 60 "$JENKINS_URL/updateCenter/byId/default/api/json?tree=availables[name,version,dependencies]" -o "$uc"
  closure=$(node "$LAB_DIR/plugins-ensure.mjs" closure "$uc" $missing) || return 1
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    name=${line%%=*}; version=${line#*=}
    body+=(--data-urlencode "plugin.$name=$version")
  done <<< "$closure"
  note "安装闭包：$(printf '%s\n' "$closure" | tr '\n' ' ')"
  if [ -f "$ADMIN_ENV" ]; then
    code=$(admin_curl -o "$TMP_DIR/install.out" -w '%{http_code}' -X POST "${body[@]}" "$JENKINS_URL/pluginManager/install")
  else
    code=$(anon_post -o "$TMP_DIR/install.out" -w '%{http_code}' -X POST "${body[@]}" "$JENKINS_URL/pluginManager/install")
  fi
  case "$code" in 200|302) note "安装请求已受理（HTTP $code）" ;; *) echo "pluginManager/install 返回 HTTP $code"; cat "$TMP_DIR/install.out"; return 1 ;; esac
  i=0
  while :; do
    sleep 3
    curl -g -sS -m 20 "$JENKINS_URL/updateCenter/api/json?depth=1" -o "$jobs"
    local st
    st=$(node "$LAB_DIR/plugins-ensure.mjs" status "$jobs" $missing)
    case "$st" in
      ok) break ;;
      fail*) echo "插件安装失败：$st" >&2; return 1 ;;
      pending*) i=$((i + 1)); [ "$i" -lt 80 ] || { echo "插件安装 240 秒内未完成：$st" >&2; return 1; } ;;
    esac
  done
  note "插件下载完成，重启 Jenkins 使其生效"
  "${COMPOSE[@]}" restart jenkins
  wait_jenkins
  jenkins_get "$JENKINS_URL/pluginManager/api/json?depth=1" -o "$pm"
  missing=$(node "$LAB_DIR/plugins-ensure.mjs" missing "$pm" "${wanted[@]}")
  if [ -n "$missing" ]; then
    echo "重启后仍有插件未生效：$missing" >&2
    return 1
  fi
}

# 被锁在 Jenkins 外面时的逃生口：把授权策略改回 Unsecured 再重启。只在试验台用。
lockout_recover() {
  echo "!! 管理员仍无法调用 /scriptText：把授权策略恢复为 Unsecured 并重启" >&2
  "${COMPOSE[@]}" exec -u root jenkins sed -i 's#<authorizationStrategy[^>]*/>#<authorizationStrategy class="hudson.security.AuthorizationStrategy$Unsecured"/>#' /var/jenkins_home/config.xml
  "${COMPOSE[@]}" restart jenkins
  wait_jenkins
}

# ---- 示例项目（up-full.sh 首次导入、pilot.sh 对齐版本时都用这一份）----
# 构建命令在检出根执行，必须产出 build/<component>-<N>.tar.gz 与 build/deploy-<N>.tar.gz，压缩包根直接是内容
DEMO_BUILD_COMMANDS='set -eu; mkdir -p build dist; printf "<h1>demo %s rev %s</h1>\n" "$BUILD_NUMBER" "${ACTUAL_REVISION:-?}" > dist/index.html; tar -czf "build/site-${BUILD_NUMBER}.tar.gz" -C dist .; tar -czf "build/deploy-${BUILD_NUMBER}.tar.gz" -C deploy .'
# 小程序示例：造一个最小的小程序目录（app.json / project.config.json / 一个页面），顺带产出 build/version.txt 当版本号
MINIAPP_BUILD_COMMANDS="set -eu; mkdir -p build dist/pages/index; printf '%s' '{\"pages\":[\"pages/index/index\"],\"window\":{\"navigationBarTitleText\":\"demo miniapp\"}}' > dist/app.json; printf '%s' '{\"appid\":\"wx0123456789abcdef\",\"projectname\":\"demo-miniapp\",\"compileType\":\"miniprogram\",\"setting\":{\"es6\":false}}' > dist/project.config.json; printf 'App({})\n' > dist/app.js; printf 'Page({ data: { build: \"%s\" } })\n' \"\$BUILD_NUMBER\" > dist/pages/index/index.js; printf '<view>demo miniapp build %s env %s</view>\n' \"\$BUILD_NUMBER\" \"\${BUILD_ENV:-none}\" > dist/pages/index/index.wxml; printf '1.0.%s\n' \"\$BUILD_NUMBER\" > build/version.txt; tar -czf \"build/shop-\${BUILD_NUMBER}.tar.gz\" -C dist .; tar -czf \"build/deploy-\${BUILD_NUMBER}.tar.gz\" -C deploy ."
MINIAPP_PROJECT=demo-miniapp
MINIAPP_COMPONENT=shop
MINIAPP_APPID=wx0123456789abcdef
SVN_HOST_MINIAPP="svn://127.0.0.1:13690/$MINIAPP_PROJECT"

scaffold_demo() { # scaffold_demo <项目目录> [--force]：按当前框架版本生成（或重新生成）示例项目
  local dir=$1; shift
  node "$SKILLS_DIR/tool-deploy-standard/scripts/scaffold.mjs" \
    --project demo --component site --app-type linux-static \
    --project-svn-url svn://svn:3690/demo --framework-svn-url svn://svn:3690/deploy-framework --pipeline-svn-url svn://svn:3690/deploy-framework/trunk \
    --repo-layout trunk --default-branch /trunk \
    --build-commands "$DEMO_BUILD_COMMANDS" --healthcheck-url "http://site/" \
    --framework-version "$(tr -d '\r\n' < "$FRAMEWORK_DIR/VERSION")" --project-dir "$dir" "$@"
}

# lab SVN 里没有这个仓库就补建（旧版 svn 镜像或 entrypoint 改动前起的试验台）；认证配置与别的仓库一致
ensure_svn_repo() { # ensure_svn_repo <仓库名>
  if svn ls --non-interactive "svn://127.0.0.1:13690/$1/" >/dev/null 2>&1; then return 0; fi
  docker exec df-lab-svn sh -c "svnadmin create /var/opt/svn/$1 && cp /etc/svnserve.conf /var/opt/svn/$1/conf/svnserve.conf && cp /etc/svn-passwd /var/opt/svn/$1/conf/passwd && chmod 644 /var/opt/svn/$1/conf/passwd /var/opt/svn/$1/conf/svnserve.conf"
  note "已补建仓库 $1"
}

# 小程序示例项目（trunk 布局、appType miniapp-wechat、构建时注入环境差异）：版本库里没有就生成并导入
ensure_miniapp_project() {
  local stage
  ensure_svn_repo "$MINIAPP_PROJECT"
  if svn ls --non-interactive "$SVN_HOST_MINIAPP/trunk" >/dev/null 2>&1; then return 0; fi
  stage=$(mktemp -d); if command -v cygpath >/dev/null 2>&1; then stage=$(cygpath -m "$stage"); fi
  mkdir -p "$stage/miniapp"
  node "$SKILLS_DIR/tool-deploy-standard/scripts/scaffold.mjs" \
    --project "$MINIAPP_PROJECT" --component "$MINIAPP_COMPONENT" --app-type miniapp-wechat --appid "$MINIAPP_APPID" \
    --project-svn-url "svn://svn:3690/$MINIAPP_PROJECT" --framework-svn-url svn://svn:3690/deploy-framework --pipeline-svn-url svn://svn:3690/deploy-framework/trunk \
    --repo-layout trunk --default-branch /trunk --frontend-config-mode build-time \
    --build-commands "$MINIAPP_BUILD_COMMANDS" \
    --framework-version "$(tr -d '\r\n' < "$FRAMEWORK_DIR/VERSION")" --project-dir "$stage/miniapp" >/dev/null
  printf '%s\n' '# changelog' '' '- 新增小程序示例，接入发布标准' > "$stage/miniapp/changelog.md"
  node "$SKILLS_DIR/tool-deploy-standard/scripts/check-onboarding.mjs" --dir "$stage/miniapp" > "$stage/check.log" 2>&1 || { cat "$stage/check.log"; return 1; }
  printf "%s
" "feat: 初始化小程序示例" > "$stage/msg.txt"   # UTF-8 文件，避免命令行中文被转码
  svn import --non-interactive "$stage/miniapp" "$SVN_HOST_MINIAPP/trunk" -F "$stage/msg.txt" --encoding UTF-8 >/dev/null
  rm -rf "$stage"
  note "已导入 $SVN_HOST_MINIAPP/trunk（appType miniapp-wechat）"
}
