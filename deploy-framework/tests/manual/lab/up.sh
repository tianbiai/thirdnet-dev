#!/usr/bin/env bash
# 拉起试验台骨架：Jenkins + SVN + nginx → 装插件 → 建用户 → 切 RBAC → 控制器配置 → 建三个节点 → 起 Agent。
# 可重复执行（已存在的用户、节点会跳过；令牌只在第一次生成）。
#
#   bash up.sh            骨架（到三个节点上线为止）
#   bash up.sh full       骨架 + 导入框架 SVN 标签与示例项目 + 目标机 init-target（阶段 4 起提供）
#
# 用法见 README.md。
set -euo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

PLUGINS="workflow-aggregator subversion copyartifact lockable-resources pipeline-utility-steps role-strategy credentials-binding"

# 入站 Agent 的 secret：用 Groovy getJnlpMac() 取（2.541 的节点页面已经抓不到稳定的 -secret 字样）
node_secret() { # node_secret <名称>
  local script="$TMP_DIR/node-secret.groovy" res
  printf '%s\n' "import jenkins.model.Jenkins
def c = Jenkins.get().getComputer('$1')
if (c == null) { println 'NODE_NOT_FOUND' } else { println 'SECRET ' + c.getJnlpMac() }" > "$script"
  res=$(admin_curl -X POST --data-urlencode "script@$script" "$JENKINS_URL/scriptText" 2>&1) || { printf '%s\n' "$res" >&2; return 1; }
  rm -f "$script"
  printf '%s\n' "$res" | tr -d '\r' | sed -n 's/^SECRET //p' | head -1
}

write_tokens() { # write_tokens：把 01-users.groovy 的输出收进 .secrets/*.env
  local out=$1 tok
  mkdir -p "$SECRETS_DIR"
  for pair in "admin:admin" "rel-eng:release" "rel-approver:approver" "dev1:dev"; do
    local user=${pair%%:*} file=${pair##*:}
    tok=$(printf '%s\n' "$out" | awk -v u="$user" '$1 == "TOKEN" && $2 == u {print $3}')
    [ -n "$tok" ] || { echo "没有拿到 $user 的令牌" >&2; return 1; }
    {
      echo "JENKINS_URL=$JENKINS_URL"
      if [ "$file" = admin ]; then
        echo "JENKINS_ADMIN_USER=$user"
        echo "JENKINS_ADMIN_TOKEN=$tok"
      else
        echo "JENKINS_USER=$user"
        echo "JENKINS_TOKEN=$tok"
      fi
    } > "$SECRETS_DIR/$file.env"
    chmod 600 "$SECRETS_DIR/$file.env"
    note "已写入 .secrets/$file.env"
  done
}

step "1/8 起 Jenkins、SVN、两个 nginx（只绑 127.0.0.1）"
"${COMPOSE[@]}" up -d --build jenkins svn nginx-test nginx-prod

step "2/8 等 Jenkins 就绪"
wait_jenkins

step "3/8 安装插件（REST，从更新站解析依赖闭包）"
plugins_ensure $PLUGINS
note "已生效：$(jenkins_get "$JENKINS_URL/pluginManager/api/json?depth=1" | grep -o '"shortName":"[^"]*"' | wc -l) 个插件"

step "4/8 建用户并生成 API Token（授权策略此时仍是 Unsecured）"
if [ -f "$ADMIN_ENV" ]; then
  note "已存在 $ADMIN_ENV，跳过（令牌只在第一次生成）"
else
  users_out=$(groovy_run anon "$LAB_DIR/groovy/01-users.groovy") || { printf '%s\n' "$users_out"; exit 1; }
  printf '%s\n' "$users_out" | grep -v '^TOKEN '
  write_tokens "$users_out"
fi
code=$(admin_curl -o "$TMP_DIR/curl-body.out" -w '%{http_code}' "$JENKINS_URL/whoAmI/api/json")
[ "$code" = "200" ] || { echo "管理员 basic 认证失败 HTTP $code" >&2; exit 1; }
note "管理员 basic 认证可用"

step "5/8 切到 Role-based Authorization Strategy"
groovy_run admin "$LAB_DIR/groovy/02-rbac.groovy"
if [ "$(admin_curl -o "$TMP_DIR/curl-body.out" -w '%{http_code}' -X POST --data-urlencode 'script=println "ok"' "$JENKINS_URL/scriptText")" != "200" ] \
   || [ "$(admin_curl -X POST --data-urlencode 'script=println "ok"' "$JENKINS_URL/scriptText")" != "ok" ]; then
  lockout_recover
  exit 1
fi
note "RBAC 已生效，管理员仍可执行脚本"
note "匿名访问 /api/json → HTTP $(http_code "$JENKINS_URL/api/json")（应为 403）"

step "6/8 控制器配置（执行器、根 URL、FRAMEWORK_ROOT）"
groovy_run admin "$LAB_DIR/groovy/03-controller.groovy"
docker exec -u root df-lab-jenkins mkdir -p /opt/ci/deploy-framework
docker exec -u root df-lab-jenkins chown -R jenkins:jenkins /opt/ci/deploy-framework
note "FRAMEWORK_ROOT=/opt/ci/deploy-framework 已建好（jenkins 用户可写）"

step "7/8 建三个节点"
groovy_run admin "$LAB_DIR/groovy/04-nodes.groovy"
for n in build-agent test-1 prod-1; do
  sec=$(node_secret "$n")
  [ -n "$sec" ] || { echo "取不到节点 $n 的 secret" >&2; exit 1; }
  if [ "$n" = build-agent ]; then echo "BUILD_AGENT_SECRET=$sec"
  elif [ "$n" = test-1 ]; then echo "TEST_1_SECRET=$sec"
  else echo "PROD_1_SECRET=$sec"; fi
done > "$RUNTIME_ENV"
chmod 600 "$RUNTIME_ENV"
note "Agent secret 已写入 .runtime.env"

step "8/8 起 Agent 并等三个节点上线"
"${COMPOSE[@]}" --env-file "$RUNTIME_ENV" up -d --build build-agent test-1 prod-1
i=0
until [ "$(admin_curl -g "$JENKINS_URL/computer/api/json?tree=computer[offline]" | grep -o '"offline":false' | wc -l)" -ge 4 ]; do
  i=$((i + 1))
  [ "$i" -lt 60 ] || { echo "Agent 3 分钟内没有全部上线" >&2; admin_curl -g "$JENKINS_URL/computer/api/json?tree=computer[displayName,offline]"; exit 1; }
  sleep 3
done
admin_curl -g "$JENKINS_URL/computer/api/json?tree=computer[displayName,offline]" | grep -o '"displayName":"[^"]*","offline":[a-z]*'

if [ "${1:-}" = full ]; then
  # 阶段 4 起提供：导入框架 SVN 标签与示例项目、目标机 init-target
  bash "$LAB_DIR/up-full.sh"
fi

step "试验台骨架就绪"
echo "Jenkins   : $JENKINS_URL   管理员 admin（令牌在 .secrets/admin.env）"
echo "发布账号  : rel-eng（.secrets/release.env）    审批人: rel-approver（.secrets/approver.env）    开发: dev1"
echo "SVN       : svn://127.0.0.1:13690/<repo>      账号见 svn/passwd"
echo "下一层    : bash up.sh full（导入框架标签与示例项目、初始化目标机）"
