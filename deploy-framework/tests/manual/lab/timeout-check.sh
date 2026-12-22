#!/usr/bin/env bash
# 单独验证「审批等待上限」的机制：input 外面的 timeout 到点后构建被中止、没有任何人批准。
#
# 框架 Pipeline 里主审批等 2 小时、紧急跳过与回滚确认各等 30 分钟，pilot.sh 不可能等这么久；这里用一个 1 分钟的
# 替身 Job 验证同一个机制（timeout 包住带 submitter 的 input），它用的是与 deploy.Jenkinsfile 相同的写法。
# 框架里那两个时长本身没有实测过——只验证了「到点会中止」，这一点写文档时要如实说。
# 不改框架 SVN；临时 Job 跑完即删。用法：bash timeout-check.sh（试验台已 up）
set -uo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

JOB=df-lab-timeout-check
PASS=0; FAILED=0
ok() { PASS=$((PASS + 1)); printf '    ✔ %s\n' "$*"; }
bad() { FAILED=$((FAILED + 1)); printf '    ✘ %s\n' "$*"; }
cleanup() {
  admin_curl -o /dev/null -w '' -X POST "$JENKINS_URL/job/$JOB/doDelete" 2>/dev/null || true
  rm -f "$TMP_DIR/timeout-check.xml" "$TMP_DIR/timeout-check-console.txt"
}
trap cleanup EXIT

step "审批等待上限（替身 Job，1 分钟）"
if curl -sS -o /dev/null -w '%{http_code}' "$JENKINS_URL/job/$JOB/api/json" 2>/dev/null | grep -q 200; then cleanup; fi
cat > "$TMP_DIR/timeout-check.xml" <<'EOF'
<?xml version='1.1' encoding='UTF-8'?>
<flow-definition plugin="workflow-job">
  <description>试验台临时 Job：验证 input 的 timeout，跑完即删</description>
  <keepDependencies>false</keepDependencies>
  <definition class="org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition" plugin="workflow-cps">
    <script>def APPROVAL_TIMEOUT_MINUTES = 1
pipeline {
  agent none
  stages {
    stage('Approve') {
      steps {
        script {
          def approval = timeout(time: APPROVAL_TIMEOUT_MINUTES, unit: 'MINUTES') {
            input(id: 'PROD_APPROVAL', submitter: 'rel-approver', submitterParameter: 'APPROVED_BY', message: 'lab: 不会有人批准的审批')
          }
          echo "approvedBy=${approval[APPROVED_BY]}"
        }
      }
    }
  }
}
    </script>
    <sandbox>true</sandbox>
  </definition>
  <triggers/>
  <disabled>false</disabled>
</flow-definition>
EOF
code=$(admin_curl -o "$TMP_DIR/timeout-check.out" -w '%{http_code}' -X POST -H 'Content-Type: application/xml; charset=UTF-8' --data-binary "@$TMP_DIR/timeout-check.xml" "$JENKINS_URL/createItem?name=$JOB") || true
[ "$code" = 200 ] && ok "创建临时 Job（HTTP 200）" || { bad "创建临时 Job（HTTP $code）"; cat "$TMP_DIR/timeout-check.out" | head -c 400; exit 1; }

# 用发布账号触发（没有参数的 Job 走 /build）；发布账号对这个临时 Job 没有权限时改用管理员——这一步验证的是超时，不是四眼
u=$(env_value "$SECRETS_DIR/release.env" JENKINS_USER); t=$(env_value "$SECRETS_DIR/release.env" JENKINS_TOKEN)
who=rel-eng
queue=$(curl -sS -u "$u:$t" -o /dev/null -w '%{http_code} %{redirect_url}' -X POST "$JENKINS_URL/job/$JOB/build" 2>/dev/null) || true
case "$queue" in 201*) ;; *)
  who=admin
  u=$(env_value "$ADMIN_ENV" JENKINS_ADMIN_USER); t=$(env_value "$ADMIN_ENV" JENKINS_ADMIN_TOKEN)
  queue=$(curl -sS -u "$u:$t" -o /dev/null -w '%{http_code} %{redirect_url}' -X POST "$JENKINS_URL/job/$JOB/build" 2>/dev/null) || true ;;
esac
case "$queue" in 201*) ok "用 $who 触发（HTTP 201）" ;; *) bad "触发失败（$queue）"; exit 1 ;; esac

# 等构建开始并挂起在 input 上
n="" i=0
while [ $i -lt 60 ]; do
  n=$(admin_curl "$JENKINS_URL/job/$JOB/lastBuild/api/json?tree=number" 2>/dev/null | tr -d '\r\n' | sed -n 's/.*"number":\([0-9][0-9]*\).*/\1/p')
  [ -n "$n" ] && break; i=$((i + 1)); sleep 2
done
[ -n "$n" ] && ok "构建 #$n 开始" || { bad "构建没有开始"; exit 1; }
pending=""; i=0
while [ $i -lt 30 ]; do
  code=$(curl -sS -u "$u:$t" -o /dev/null -w '%{http_code}' "$JENKINS_URL/job/$JOB/$n/input/" 2>/dev/null) || true
  [ "$code" = 200 ] && { pending=1; break; }; i=$((i + 1)); sleep 2
done
[ -n "$pending" ] && ok "挂起在审批上（/input/ 返回 200）" || bad "没有等到 input"
page=$(curl -sS -u "$u:$t" "$JENKINS_URL/job/$JOB/$n/input/" 2>/dev/null | grep -o 'name="PROD_APPROVAL"' | head -1)
[ -n "$page" ] && ok "表单 id 是 PROD_APPROVAL" || bad "页面上没有 PROD_APPROVAL 表单"
note "不批准，等 timeout 到点（约 60 秒）…"

# 等结束：超时后 Jenkins 把构建标成 ABORTED
result="" i=0
while [ $i -lt 150 ]; do
  result=$(admin_curl "$JENKINS_URL/job/$JOB/$n/api/json?tree=building,result" 2>/dev/null | tr -d '\r\n' | sed -n 's/.*"result":"\([A-Z_]*\)".*/\1/p')
  [ -n "$result" ] && break; i=$((i + 1)); sleep 2
done
[ "$result" = ABORTED ] && ok "到点后构建被中止（result=ABORTED）" || bad "构建结果不是 ABORTED，而是 '${result:-还在跑}'"
admin_curl "$JENKINS_URL/job/$JOB/$n/consoleText" > "$TMP_DIR/timeout-check-console.txt" 2>/dev/null || true
if grep -q "Timeout set to expire in 1 min" "$TMP_DIR/timeout-check-console.txt"; then ok "日志记了超时时限"; else bad "日志里没有超时时限"; fi
if grep -qiE "timeout|timed out" "$TMP_DIR/timeout-check-console.txt" && grep -q "ABORTED" "$TMP_DIR/timeout-check-console.txt"; then ok "日志显示因超时中止"; else bad "日志里没有超时中止的记录"; tail -n 5 "$TMP_DIR/timeout-check-console.txt" | sed 's/^/        /'; fi
if grep -q "approvedBy=" "$TMP_DIR/timeout-check-console.txt"; then bad "超时之后居然走到了批准后的步骤"; else ok "没有走到批准后的步骤"; fi
# 中止后 input 页面可能还在：关键是这时提交批准也不会生效（框架 Pipeline 里超时在 input 之后没有后续步骤）
sleep 5
code=$(curl -sS -u "$u:$t" -o "$TMP_DIR/timeout-input.html" -w '%{http_code}' "$JENKINS_URL/job/$JOB/$n/input/" 2>/dev/null) || true
if [ "$code" = 200 ] && grep -q 'name="proceed"' "$TMP_DIR/timeout-input.html"; then
  note "中止后 /input/ 仍返回 200 且有表单：用审批人账号提交，确认不会被接受"
  action=$(grep -o 'action="PROD_APPROVAL/submit"' "$TMP_DIR/timeout-input.html" | head -1 | sed 's/action="//; s/"$//')
  au=$(env_value "$SECRETS_DIR/approver.env" JENKINS_USER); at=$(env_value "$SECRETS_DIR/approver.env" JENKINS_TOKEN)
  pcode=$(curl -sS -u "$au:$at" -o "$TMP_DIR/timeout-proceed.out" -w '%{http_code}' -X POST --data-urlencode "proceed=Proceed" "$JENKINS_URL/job/$JOB/$n/input/$action" 2>/dev/null) || true
  if [ "$pcode" = 302 ]; then bad "中止后提交批准返回 HTTP $pcode（被接受了）"; else ok "中止后提交批准被拒绝（HTTP $pcode）"; fi
  grep -o '<title>[^<]*</title>' "$TMP_DIR/timeout-proceed.out" | head -1 | sed 's/<[^>]*>//g; s/^/        页面标题：/' || true
else
  ok "中止后没有可提交的审批表单（HTTP $code）"
fi
admin_curl "$JENKINS_URL/job/$JOB/$n/consoleText" > "$TMP_DIR/timeout-check-console2.txt" 2>/dev/null || true
if grep -q "approvedBy=" "$TMP_DIR/timeout-check-console2.txt"; then bad "提交之后构建居然继续执行了"; else ok "提交之后构建没有继续执行"; fi
rm -f "$TMP_DIR/timeout-input.html" "$TMP_DIR/timeout-proceed.out" "$TMP_DIR/timeout-check-console2.txt"

printf '\n==> 结果：通过 %d 项，失败 %d 项\n' "$PASS" "$FAILED"
[ "$FAILED" = 0 ]
