#!/usr/bin/env bash
# 整条链路实跑：发布动作只走技能脚本（tool-svn-release / tool-config-export / tool-jenkins-admin / tool-jenkins-release）。
#
#   正向：对齐框架版本 → 提交得修订号 → 按需建发布分支 → 配置导出（填写件 / 检查 / 交接单）→ Jenkins 供给（运维 Job、审批名单、
#         框架版本、环境清单、项目 Job）→ 构建（钉修订号，BUILD_ENV=test）→ 部署 test → 门槛证据 → 环境无关包一次构建晋升 test/prod
#         → 同修订号 BUILD_ENV=prod 重建 → 部署 prod（挂起审批）→ 审批后完成 → 再发一版 → 回滚（prod 回滚 Job、本地应急回滚、
#         test 回滚 Job）→ 小程序构建与上传（test / prod 两个机器人）
#   负向：同人触发并审批被拒（四眼）、自审白名单（白名单里是别的项目仍被拒；列入本项目后放行并标 self-approved）、
#         非审批人提交批准被拒、门槛未过被拒、紧急跳过通道只对审批人开放、提交被密钥文件阻断
#   另：同级目录布局跑一遍提交与建分支
#
# 试验台专用辅助（技能里没有这个动作）：审批步骤由名单里的普通账号提交 input 表单——rel-approver 是审批人名单
# （RELEASE_APPROVERS）里的账号，rel-eng 是发布工程师名单（RELEASE_ENGINEERS）里的账号，和真实环境里审批人在页面点击
# 走的是同一条路径；只有四眼负向用例与自审白名单用例用管理员触发并批准。
#
#   bash pilot.sh            全部（可重复跑：每次提交新的修订号）
#   bash pilot.sh positive   只跑正向
#   bash pilot.sh negative   只跑负向与同级布局（要先跑过 positive，且有一个带 test 证据的 prod 构建）
set -uo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

FRAMEWORK_DIR=$(cd "$LAB_DIR/../../.." && pwd)
if command -v cygpath >/dev/null 2>&1; then FRAMEWORK_DIR=$(cygpath -m "$FRAMEWORK_DIR"); fi
SKILLS_DIR="$FRAMEWORK_DIR/../plugins/thirdnet-fullstack/skills"
SVN_R=(node "$SKILLS_DIR/tool-svn-release/scripts/svn-release.mjs")
CE=(node "$SKILLS_DIR/tool-config-export/scripts/config-export.mjs")
export JENKINS_ADMIN_ENV_FILE="$SECRETS_DIR/admin.env"
export JENKINS_RELEASE_ENV_FILE="$SECRETS_DIR/release.env"
JA=(bash "$SKILLS_DIR/tool-jenkins-admin/scripts/jenkins-admin.sh")
JR=(bash "$SKILLS_DIR/tool-jenkins-release/scripts/jenkins.sh")
WC="$TMP_DIR/demo-wc"
WC_M="$TMP_DIR/miniapp-wc"
SVN_HOST_DEMO="svn://127.0.0.1:13690/demo"
SVN_HOST_SIBLING="svn://127.0.0.1:13690/demo-sibling"
MJ="$MINIAPP_PROJECT-$MINIAPP_COMPONENT"                 # 小程序组件的 Job 名前缀
MINIAPP_CRED="miniapp-upload-$MJ"                        # 上传密钥的机密文件凭据（默认 ID）
MINIAPP_KEY="$TMP_DIR/miniapp-upload-key.txt"            # 假的上传密钥：只给机密文件凭据与替身的哈希比对用
TODAY=$(date +%Y%m%d)
PASS=0; FAILED=0; QUEUE="" OUT="" RC=0 REV="" BRANCH=""

ok() { PASS=$((PASS + 1)); printf '    ✔ %s\n' "$*"; }
bad() { FAILED=$((FAILED + 1)); printf '    ✘ %s\n' "$*"; }
# run <命令...>：输出进 OUT、退出码进 RC（脚本不开 errexit，逐项断言）
run() { OUT=$("$@" 2>&1); RC=$?; return 0; }
show() { printf '%s\n' "$OUT" | sed 's/^/        /'; }
# expect_rc <期望退出码> <实际退出码> <说明>
expect_rc() { if [ "$1" = "$2" ]; then ok "$3（退出码 $2）"; else bad "$3（期望退出码 $1，实际 $2）"; printf '%s\n' "$OUT" | tail -8 | sed 's/^/        /'; fi; }
# expect_has <内容> <子串> <说明>；expect_not_has 反之
expect_has() { if printf '%s' "$1" | grep -qF -- "$2"; then ok "$3"; else bad "$3（没有找到「$2」）"; printf '%s\n' "$1" | tail -8 | sed 's/^/        /'; fi; }
expect_not_has() { if printf '%s' "$1" | grep -qF -- "$2"; then bad "$3（出现了「$2」）"; else ok "$3"; fi; }

svn_r() { "${SVN_R[@]}" "$@" --path "$WC"; }
artifact() { admin_curl "$JENKINS_URL/job/$1/$2/artifact/build/$3/*view*/"; }
json_field() { node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{const j=JSON.parse(d);const v=eval(process.argv[1]);process.stdout.write(v===undefined||v===null?"":String(v))}catch(e){process.stdout.write("")}})' "$1"; }
site_page() { docker exec "df-lab-$1" curl -sS -m 5 http://site/; }
last_history() { docker exec "df-lab-$1" sh -c "tail -1 /opt/apps/demo/$2/state/site-history.jsonl"; }
last_ci_record() { docker exec df-lab-build-agent cat /tmp/miniapp-ci-last.json 2>/dev/null; }

# ---- 触发与等待（发布账号）----
jr_trigger() { # jr_trigger <job> [K=V ...] → QUEUE
  local job=$1 kv; shift
  local args=(); for kv in "$@"; do args+=(--param "$kv"); done
  run "${JR[@]}" trigger --job "$job" "${args[@]}" --yes
  [ "$RC" = 0 ] || { show; return 1; }
  QUEUE=${OUT##*queue=}
}
last_build_of() { admin_curl "$JENKINS_URL/job/$1/lastBuild/api/json?tree=number" | json_field 'j.number'; }

# 全新 Jenkins 上框架 Pipeline 头几次运行会被沙箱拒绝（需要脚本批准的签名）：看整份日志判断，管理员放行框架签名后重试，
# 最多三轮；退出码单独保存，不被读日志的返回值覆盖。最后结果在 OUT / RC。
run_with_approvals() { # run_with_approvals <job> [K=V ...]
  local job=$1; shift
  local rc=1 out="" attempt
  for attempt in 1 2 3; do
    jr_trigger "$job" "$@" || return 1
    run jr_wait_queue "$job" 400; rc=$RC; out=$OUT
    [ "$rc" != 0 ] || break
    run "${JR[@]}" console --job "$job" --build "$(last_build_of "$job")"
    printf '%s\n' "$OUT" | grep -q "RejectedAccessException" || break
    note "第 $attempt 次运行被沙箱拒绝，管理员放行框架用到的签名后重试："
    printf '%s\n' "$OUT" | grep "Scripts not permitted" | sed 's/^/        /'
    run "${JA[@]}" approvals list; show
    run "${JA[@]}" approvals approve --yes; show; expect_rc 0 "$RC" "approvals approve（第 $attempt 轮）"
  done
  OUT=$out; RC=$rc
}

# ---- 试验台专用：提交 input 表单（技能不提供审批动作）----
# 2.541 的表单：POST /job/<job>/<build>/input/<表单id>/submit，带参数时字段 json={"parameter":{"name":..,"value":..}}，
# 不带参数也要带 json={}，再加 proceed=Proceed；缺 proceed 会被当成拒绝（日志记 Rejected by <user>）。
# 上一个 input 刚提交时下一个表单要隔几秒才出现，所以最多等 40 秒。
# 页面对所有能看构建的账号都渲染，表单的 action 是相对路径（action="<表单id>/submit"）；账号在不在名单里由服务端在提交时判断。
lab_user() { if [ "$1" = admin ]; then env_value "$ADMIN_ENV" JENKINS_ADMIN_USER; else env_value "$SECRETS_DIR/$1.env" JENKINS_USER; fi; }
lab_token() { if [ "$1" = admin ]; then env_value "$ADMIN_ENV" JENKINS_ADMIN_TOKEN; else env_value "$SECRETS_DIR/$1.env" JENKINS_TOKEN; fi; }
lab_input_action() { # lab_input_action <账号> <令牌> <job> <build> <表单id> → 表单的 action；等不到输出「无」
  local user=$1 token=$2 job=$3 build=$4 want=$5 page="$TMP_DIR/lab-input.html" action="" i
  for i in $(seq 1 20); do
    curl -sS -L -u "$user:$token" -o "$page" "$JENKINS_URL/job/$job/$build/input/" 2>/dev/null || true
    action=$(grep -o "action=\"[^\"]*${want}/submit\"" "$page" 2>/dev/null | head -1 | sed 's/action="//; s/"$//')
    [ -n "$action" ] && break
    sleep 2
  done
  printf '%s' "$action"
}
lab_approve() { # lab_approve <admin|release|approver> <job> <build> <表单id> [参数名 说明]
  local who=$1 job=$2 build=$3 want=$4 name=${5:-} value=${6:-}
  local user token action code fields=() form
  user=$(lab_user "$who"); token=$(lab_token "$who")
  [ -n "$user" ] && [ -n "$token" ] || { echo "没有 $who 的令牌文件"; return 1; }
  action=$(lab_input_action "$user" "$token" "$job" "$build" "$want")
  [ -n "$action" ] || { echo "没有等到 $want 的表单：$job #$build"; return 1; }
  if [ -n "$name" ]; then fields=("json={\"parameter\":{\"name\":\"$name\",\"value\":\"$value\"}}" "proceed=Proceed"); else fields=("json={}" "proceed=Proceed"); fi
  form=$(printf '%s\0' "${fields[@]}" | node -e '
const c = []
process.stdin.on("data", x => c.push(x)).on("end", () => {
  process.stdout.write(Buffer.concat(c).toString("utf8").split("\0").filter(Boolean).map(kv => { const i = kv.indexOf("="); return encodeURIComponent(kv.slice(0, i)) + "=" + encodeURIComponent(kv.slice(i + 1)) }).join("&"))
})')
  code=$(curl -sS -u "$user:$token" -o "$TMP_DIR/lab-proceed.out" -w '%{http_code}' -X POST --data "$form" "$JENKINS_URL/job/$job/$build/input/$action") || true
  [ "$code" = 302 ] || { echo "用 $who 提交 $want 返回 HTTP $code"; node -e 'const h=require("fs").readFileSync(process.argv[1],"utf8").replace(/<[^>]+>/g," ").replace(/\s+/g," ");console.log(h.slice(0,300))' "$TMP_DIR/lab-proceed.out"; return 1; }
}
# 用指定账号提交批准（不带参数），输出「HTTP 码 页面摘要」：给“不该批的人”用例
lab_proceed_as() { # lab_proceed_as <admin|release|approver> <job> <build> <表单id>
  local user token action code
  user=$(lab_user "$1"); token=$(lab_token "$1")
  action=$(lab_input_action "$user" "$token" "$2" "$3" "$4")
  [ -n "$action" ] || { echo "000 没有等到 $4 的表单"; return 1; }
  code=$(curl -sS -u "$user:$token" -o "$TMP_DIR/lab-proceed-$1.out" -w '%{http_code}' -X POST --data-urlencode "proceed=Proceed" "$JENKINS_URL/job/$2/$3/input/$action") || true
  printf '%s %s\n' "$code" "$(node -e 'const h=require("fs").readFileSync(process.argv[1],"utf8").replace(/<script[\s\S]*?<\/script>/g,"").replace(/<[^>]+>/g," ").replace(/\s+/g," ");const m=/Error (.*)/.exec(h);console.log(m?m[1].slice(0,160):h.slice(0,160))' "$TMP_DIR/lab-proceed-$1.out")"
}

# 提交一次：往 changelog.md 顶部加一条 → commit plan → commit apply --yes；修订号进 REV
commit_change() { # commit_change <changelog 条目>
  printf '%s\n' "- $1" > "$TMP_DIR/changelog.new"
  cat "$WC/changelog.md" >> "$TMP_DIR/changelog.new"
  cp "$TMP_DIR/changelog.new" "$WC/changelog.md"
  run svn_r commit plan; show; expect_rc 0 "$RC" "commit plan 无阻断项"
  run svn_r commit apply --yes; show; expect_rc 0 "$RC" "commit apply --yes"
  REV=$(printf '%s\n' "$OUT" | sed -n 's/^已提交修订号 r\([0-9][0-9]*\).*/\1/p')
  if [ -n "$REV" ]; then ok "拿到修订号 r$REV"; else bad "没有拿到修订号"; return 1; fi
}

positive() {
  step "1/12 准备：发布账号探测、工作副本、项目钉的框架版本对齐"
  run "${JR[@]}" probe; show; expect_rc 0 "$RC" "probe"
  # 工作副本记录的版本库 UUID 和现在的版本库不一致（down 重建过仓库）就重新检出
  if [ -d "$WC/.svn" ] && [ "$(svn info --show-item repos-uuid "$WC" 2>/dev/null)" != "$(svn info --non-interactive --show-item repos-uuid "$SVN_HOST_DEMO/trunk" 2>/dev/null)" ]; then
    rm -rf "$WC"
    note "工作副本对应的版本库已重建（UUID 变了），重新检出"
  fi
  if [ ! -d "$WC/.svn" ]; then
    svn checkout --non-interactive "$SVN_HOST_DEMO/trunk" "$WC" >/dev/null
    note "已检出 $SVN_HOST_DEMO/trunk → $WC"
  fi
  run svn_r status; show
  # 框架升级演练：示例项目钉的版本与当前框架不同时，用接入脚手架重新生成接入文件并提交（真实项目升级也走这一步）
  local fw_version; fw_version=$(tr -d '\r\n' < "$FRAMEWORK_DIR/VERSION")
  run scaffold_demo "$WC" --force; show
  if svn status --non-interactive "$WC" | grep -q '^M'; then
    note "项目钉的框架版本对齐到 $fw_version，提交接入文件"
    commit_change "升级：项目钉的框架版本对齐到 $fw_version" || return 1
    run node "$SKILLS_DIR/tool-deploy-standard/scripts/check-onboarding.mjs" --dir "$WC"; show; expect_rc 0 "$RC" "check-onboarding（升级后）"
    expect_has "$(cat "$WC/deploy/project.json")" "\"frameworkVersion\": \"$fw_version\"" "project.json 钉的版本是 $fw_version"
    expect_has "$(cat "$WC/ci/Jenkinsfile")" '--version "${RELEASE_VERSION:-}"' "ci/Jenkinsfile 已是当前模板"
  else
    ok "示例项目已钉当前框架版本 $fw_version"
  fi

  step "2/12 忽略规则：check → ensure --yes（属性改动随提交入库）"
  run svn_r ignores check
  [ "$RC" = 0 ] && note "忽略规则已齐全（之前跑过）" || note "check 退出码 $RC：有缺失，执行 ensure"
  run svn_r ignores ensure --yes; show

  step "3/12 改动 + 提交：commit plan → commit apply --yes → 修订号"
  node -e 'const fs=require("fs");const f=process.argv[1];const m=JSON.parse(fs.readFileSync(f,"utf8"));if(!m.pipelineSvnUrl){m.pipelineSvnUrl=m.frameworkSvnUrl+"/trunk";fs.writeFileSync(f,JSON.stringify(m,null,2)+"\n");console.log("    manifest 补 pipelineSvnUrl")}' "$WC/ci/release-manifest.json"
  commit_change "配置：试验台实跑 ${TODAY} $(date +%H%M%S)（部署 Pipeline 路径写入接入清单）"
  run svn_r ignores check; expect_rc 0 "$RC" "提交后 ignores check"
  local msg; msg=$(svn log --xml --non-interactive -r "$REV" "$SVN_HOST_DEMO" | tr -d '\r\n' | grep -o '<msg>[^<]*</msg>')
  expect_has "$msg" "配置：试验台实跑" "svn log 里的提交说明中文无乱码"

  step "4/12 按需建发布分支：branch list → branch create --yes → branch list"
  run svn_r branch list; show
  if printf '%s\n' "$OUT" | grep -qx "$BRANCH"; then
    note "分支 $BRANCH 已存在（今天建过），跳过创建"
  else
    run svn_r branch create --name "$BRANCH"; show
    run svn_r branch create --name "$BRANCH" --yes; show
  fi
  run svn_r branch list; expect_has "$OUT" "$BRANCH" "发布分支 $BRANCH 存在"

  step "5/12 配置导出：gen → 填写（真实环境在编辑器里填，值不进对话）→ check → handover"
  local env
  for env in test prod; do
    run "${CE[@]}" gen --env "$env" --dir "$WC"; show
    # 试验台把填写件填成本环境的非敏感占位值
    sed -i "s#^Site__Title=.*#Site__Title=Demo Site#; s#^Site__PublicBaseUrl=.*#Site__PublicBaseUrl=http://site/#" "$WC/config/env/$env/app.env"
    run "${CE[@]}" check --env "$env" --dir "$WC"; show; expect_rc 0 "$RC" "config-export check --env $env"
    run "${CE[@]}" handover --env "$env" --dir "$WC" --out "deploy/config-handover-$env.md"; show
    expect_not_has "$(cat "$WC/deploy/config-handover-$env.md")" "http://site/" "交接单 $env 不含配置值"
  done
  run svn_r status; show
  expect_not_has "$OUT" "config/env" "填写件 config/env/ 被忽略，不在待提交里"

  step "6/12 Jenkins 供给（管理员）：凭据 → 运维 Job → 名单 → 框架版本 → 环境清单 → doctor → 项目 Job"
  # SVN 只读凭据（密码经 stdin，不进命令行）
  if ! "${JA[@]}" doctor 2>&1 | grep -q "SVN 只读凭据 svn-readonly 已存在"; then
    printf '%s\n' lab-readonly | "${JA[@]}" credentials ensure-username-password --id svn-readonly --username svn-readonly --yes | sed 's/^/        /'
  fi
  run "${JA[@]}" ops-jobs ensure --yes; show; expect_rc 0 "$RC" "ops-jobs ensure"
  # 角色与名单：Jenkins 的 input 不认角色，发布 Pipeline 按 RELEASE_APPROVERS / RELEASE_ENGINEERS 两份名单认审批人
  run "${JA[@]}" roles ensure --release-user rel-eng --approver-user rel-approver --yes; show; expect_rc 0 "$RC" "roles ensure（角色 + 名单）"
  expect_has "$OUT" "SET RELEASE_APPROVERS=rel-approver" "全局变量 RELEASE_APPROVERS 写入"
  expect_has "$OUT" "SET RELEASE_ENGINEERS=rel-eng" "全局变量 RELEASE_ENGINEERS 写入"
  run "${JA[@]}" globals ensure --set MINIPROGRAM_CI_HOME=/opt/ci-modules --yes; show; expect_rc 0 "$RC" "globals ensure --set MINIPROGRAM_CI_HOME"
  local fw_version; fw_version=$(tr -d '\r\n' < "$FRAMEWORK_DIR/VERSION")
  run "${JA[@]}" framework install --version "$fw_version" --framework-svn-url svn://svn:3690/deploy-framework --yes; show; expect_rc 0 "$RC" "framework install $fw_version"
  local inv_env inv_name
  for pair in "test:test-1" "prod:prod-1"; do
    inv_env=${pair%%:*}; inv_name=${pair##*:}
    printf '{\n  "targets": [\n    { "name": "%s", "agentLabel": "agent=deploy && target=%s", "os": "linux" }\n  ]\n}\n' "$inv_name" "$inv_name" > "$TMP_DIR/inventory-$inv_env.json"
    run "${JA[@]}" inventory put --project demo --env "$inv_env" --file "$TMP_DIR/inventory-$inv_env.json" --yes; show; expect_rc 0 "$RC" "inventory put $inv_env"
  done
  run "${JA[@]}" jobs apply --manifest "$WC/ci/release-manifest.json" --project-dir "$WC" --yes; show; expect_rc 0 "$RC" "jobs apply"
  expect_has "$(admin_curl "$JENKINS_URL/job/demo-site-deploy/config.xml")" "<remote>svn://svn:3690/deploy-framework/trunk</remote>" "deploy Job 的 SCM 指向框架主干"
  run "${JA[@]}" doctor --manifest "$WC/ci/release-manifest.json"; show; expect_rc 0 "$RC" "doctor（供给后）"
  expect_has "$OUT" "审批人名单与角色 release-approvers 的成员一致" "doctor：审批人名单与角色成员一致"

  step "7/12 构建（钉修订号 r$REV，BUILD_ENV=test）→ 部署 test → 门槛证据"
  jr_trigger demo-site-build "BRANCH=/trunk" "REVISION=$REV" "BUILD_ENV=test" "REMARK=试验台测试环境构建" || return 1
  run jr_wait_queue demo-site-build 300; show; expect_rc 0 "$RC" "构建（test）"
  local TB; TB=$(last_build_of demo-site-build)
  expect_has "$(artifact demo-site-build "$TB" "release-$TB.json")" "\"svnRevision\": \"$REV\"" "构建 #$TB 的 release.json.svnRevision = $REV"
  run_with_approvals demo-site-deploy "PROJECT=demo" "COMPONENT=site" "ENV=test" "BUILD_NUMBER=$TB" "REMARK=试验台测试环境部署"
  show; expect_rc 0 "$RC" "部署 test"
  jr_trigger ops-inspect || return 1
  run jr_wait_queue ops-inspect 120; expect_rc 0 "$RC" "ops-inspect"
  run "${JR[@]}" console --job ops-inspect --build "$(last_build_of ops-inspect)"
  expect_has "$OUT" "$TB.test-ok" "测试门槛证据 $TB.test-ok"
  expect_has "$(site_page test-1)" "demo $TB rev $REV" "test-1 页面是构建 $TB"

  step "7b/12 环境无关包：BUILD_ENV=none、备注留空 → 同一构建号晋升 test 与 prod"
  # 备注留空在框架 2026.12.1 会让构建直接失败（RELEASE_REMARK: parameter not set）；环境无关包也不能部署
  jr_trigger demo-site-build "BRANCH=/trunk" "REVISION=$REV" "BUILD_ENV=none" || return 1
  run jr_wait_queue demo-site-build 300; show; expect_rc 0 "$RC" "构建（none，备注留空）"
  local NB; NB=$(last_build_of demo-site-build)
  expect_has "$(artifact demo-site-build "$NB" "release-$NB.json")" '"buildEnv": null' "构建 #$NB 的 release.json.buildEnv = null"
  run_with_approvals demo-site-deploy "PROJECT=demo" "COMPONENT=site" "ENV=test" "BUILD_NUMBER=$NB" "REMARK=试验台环境无关包部署 test"
  show; expect_rc 0 "$RC" "环境无关包部署 test"
  expect_has "$(site_page test-1)" "demo $NB rev $REV" "test-1 页面是构建 $NB"
  jr_trigger demo-site-deploy "PROJECT=demo" "COMPONENT=site" "ENV=prod" "BUILD_NUMBER=$NB" "REMARK=试验台环境无关包晋升 prod" || return 1
  run jr_wait_queue demo-site-deploy 90; show; expect_rc 10 "$RC" "环境无关包晋升 prod 同样挂起审批"
  local ND; ND=$(last_build_of demo-site-deploy)
  lab_approve approver demo-site-deploy "$ND" PROD_APPROVAL APPROVAL_REASON "lab approver approves promotion"
  run jr_wait_build demo-site-deploy "$ND" 300; show; expect_rc 0 "$RC" "环境无关包晋升 prod"
  expect_has "$(site_page prod-1)" "demo $NB rev $REV" "prod-1 页面是构建 $NB（与 test 同一个构建号）"

  step "8/12 同修订号 BUILD_ENV=prod 重建 → 部署 prod（挂起审批）"
  jr_trigger demo-site-build "BRANCH=/trunk" "REVISION=$REV" "BUILD_ENV=prod" "REMARK=试验台正式环境构建（同修订号）" || return 1
  run jr_wait_queue demo-site-build 300; expect_rc 0 "$RC" "构建（prod）"
  local PB; PB=$(last_build_of demo-site-build)
  expect_has "$(artifact demo-site-build "$PB" "release-$PB.json")" "\"buildEnv\": \"prod\"" "构建 #$PB 的 release.json.buildEnv = prod"
  jr_trigger demo-site-deploy "PROJECT=demo" "COMPONENT=site" "ENV=prod" "BUILD_NUMBER=$PB" "REMARK=试验台正式环境发布" || return 1
  run jr_wait_queue demo-site-deploy 90; show; expect_rc 10 "$RC" "部署 prod 挂起等待审批"
  expect_has "$OUT" "pending-input=" "wait 输出 pending-input 地址"
  local DEPLOY1; DEPLOY1=$(last_build_of demo-site-deploy)
  run "${JR[@]}" pending-input --job demo-site-deploy; show; expect_rc 0 "$RC" "pending-input"

  step "9/12 审批（试验台：审批人名单里的普通账号提交；真实环境由审批人在页面点击）→ 部署完成"
  expect_has "$(lab_proceed_as release demo-site-deploy "$DEPLOY1" PROD_APPROVAL)" "You need to be rel-approver" "不在名单里的账号提交批准被拒"
  lab_approve approver demo-site-deploy "$DEPLOY1" PROD_APPROVAL APPROVAL_REASON "lab approver approves"
  run jr_wait_build demo-site-deploy "$DEPLOY1" 300; show; expect_rc 0 "$RC" "prod 部署"
  run "${JR[@]}" status --job demo-site-deploy --build "$DEPLOY1"; expect_has "$OUT" "approvedBy=rel-approver" "构建描述记录审批人"
  expect_has "$(site_page prod-1)" "demo $PB rev $REV" "prod-1 页面是构建 $PB"
  expect_has "$(last_history prod-1 prod)" "\"approver\":\"rel-approver\"" "目标机历史记录审批人"

  step "10/12 再发一版（同修订号新构建）→ 回滚到上一版"
  jr_trigger demo-site-build "BRANCH=/trunk" "REVISION=$REV" "BUILD_ENV=prod" "REMARK=试验台正式环境第二次发布" || return 1
  run jr_wait_queue demo-site-build 300; expect_rc 0 "$RC" "构建（prod，第二次）"
  local PB2; PB2=$(last_build_of demo-site-build)
  jr_trigger demo-site-deploy "PROJECT=demo" "COMPONENT=site" "ENV=prod" "BUILD_NUMBER=$PB2" "REMARK=试验台正式环境第二次发布" || return 1
  run jr_wait_queue demo-site-deploy 90; expect_rc 10 "$RC" "第二次 prod 部署同样挂起审批"
  local DEPLOY2; DEPLOY2=$(last_build_of demo-site-deploy)
  lab_approve approver demo-site-deploy "$DEPLOY2" PROD_APPROVAL APPROVAL_REASON "lab approver approves second release"
  run jr_wait_build demo-site-deploy "$DEPLOY2" 300; expect_rc 0 "$RC" "第二次 prod 部署"
  expect_has "$(site_page prod-1)" "demo $PB2 rev $REV" "prod-1 页面是构建 $PB2"

  step "10b/12 回滚：prod 的回滚 Job（发布工程师确认）→ 目标机本地应急回滚 → test 的回滚 Job"
  # prod 回滚的确认人是 RELEASE_ENGINEERS ∪ RELEASE_APPROVERS：触发人本人（发布账号）也能确认，故障恢复不被卡住
  jr_trigger demo-site-rollback "PROJECT=demo" "COMPONENT=site" "ENV=prod" "BUILD_NUMBER=$PB" "REASON=试验台回滚演练" || return 1
  run jr_wait_queue demo-site-rollback 90; expect_rc 10 "$RC" "prod 回滚挂起确认"
  local RB; RB=$(last_build_of demo-site-rollback)
  lab_approve release demo-site-rollback "$RB" ROLLBACK_CONFIRM
  run jr_wait_build demo-site-rollback "$RB" 300; show; expect_rc 0 "$RC" "prod 的回滚 Job"
  run "${JR[@]}" status --job demo-site-rollback --build "$RB"; expect_has "$OUT" "confirmedBy=rel-eng" "构建描述记录确认人"
  expect_has "$(site_page prod-1)" "demo $PB rev $REV" "回滚后 prod-1 页面回到构建 $PB"
  # 应急通道：目标机上 init-target 安装的 rollback-local.sh（不依赖 Jenkins），回到上一版
  run docker exec -u jenkins df-lab-prod-1 /opt/apps/demo/prod/tools/rollback-local.sh --project demo --env prod --component site --reason "lab local rollback"
  show; expect_rc 0 "$RC" "目标机本地 rollback-local.sh"
  expect_has "$(site_page prod-1)" "demo $PB2 rev $REV" "本地回滚后 prod-1 页面回到构建 $PB2"
  expect_has "$(last_history prod-1 prod)" '"action":"rollback"' "目标机历史记录回滚"
  # test 环境的回滚 Job 没有 prod 的确认环节：经 Jenkins 回滚到 test 构建号
  jr_trigger demo-site-rollback "PROJECT=demo" "COMPONENT=site" "ENV=test" "BUILD_NUMBER=$TB" "REASON=lab test rollback" || return 1
  run jr_wait_queue demo-site-rollback 300; show; expect_rc 0 "$RC" "test 的回滚 Job"
  expect_has "$(site_page test-1)" "demo $TB rev $REV" "回滚后 test-1 页面回到构建 $TB"
  expect_has "$(last_history test-1 test)" '"action":"rollback"' "test 目标机历史记录回滚"

  step "10c/12 小程序：上传密钥凭据 → build + upload Job → 构建时配置强制 BUILD_ENV → 上传 test / prod"
  if [ ! -d "$WC_M/.svn" ]; then svn checkout --non-interactive "$SVN_HOST_MINIAPP/trunk" "$WC_M" >/dev/null; fi
  [ -f "$MINIAPP_KEY" ] || printf 'lab-fake-upload-key-%s\n' "$(date +%s)" > "$MINIAPP_KEY"
  run "${JA[@]}" credentials ensure-secret-file --id "$MINIAPP_CRED" --file "$MINIAPP_KEY" --yes; show; expect_rc 0 "$RC" "credentials ensure-secret-file（上传密钥，机密文件）"
  expect_not_has "$OUT" "$(cat "$MINIAPP_KEY")" "命令输出不含密钥内容"
  run "${JA[@]}" jobs apply --manifest "$WC_M/ci/release-manifest.json" --project-dir "$WC_M" --yes; show; expect_rc 0 "$RC" "jobs apply（小程序）"
  expect_has "$OUT" "Job：$MJ-upload" "小程序组件创建 upload Job"
  expect_not_has "$OUT" "Job：$MJ-deploy" "小程序组件没有 deploy / rollback Job"
  expect_has "$(admin_curl "$JENKINS_URL/job/$MJ-upload/config.xml")" "<scriptPath>pipelines/upload.Jenkinsfile</scriptPath>" "upload Job 的 Pipeline 是框架主干的 upload.Jenkinsfile"
  run "${JA[@]}" doctor --manifest "$WC_M/ci/release-manifest.json"; show; expect_rc 0 "$RC" "doctor（小程序）"
  expect_has "$OUT" "上传密钥凭据 $MINIAPP_CRED 已存在" "doctor：上传密钥凭据存在"
  # 构建时注入环境差异的小程序必须选 BUILD_ENV：none 的包带着开发配置，却能上传到任何环境
  jr_trigger "$MJ-build" "BRANCH=/trunk" "BUILD_ENV=none" || return 1
  run jr_wait_queue "$MJ-build" 300; expect_rc 2 "$RC" "BUILD_ENV=none 的构建被拒"
  run "${JR[@]}" console --job "$MJ-build" --build "$(last_build_of "$MJ-build")"
  expect_has "$OUT" "frontendConfigMode=build-time" "日志说明必须选 BUILD_ENV=test 或 prod"
  local MB MB2 record
  # 不传 BRANCH：按 Jenkinsfile 里填的默认分支检出（接入脚手架按项目布局写入；Pipeline 的 parameters 声明会覆盖 Job 上预填的值）
  jr_trigger "$MJ-build" "BUILD_ENV=test" "REMARK=小程序测试环境构建" || return 1
  run jr_wait_queue "$MJ-build" 300; show; expect_rc 0 "$RC" "小程序构建（test）"
  MB=$(last_build_of "$MJ-build")
  run "${JR[@]}" status --job "$MJ-build" --build "$MB"; expect_has "$OUT" "BRANCH=/trunk" "不传 BRANCH 时用 Jenkinsfile 里的默认分支"
  expect_has "$(artifact "$MJ-build" "$MB" "release-$MB.json")" "\"version\": \"1.0.$MB\"" "release.json 的 version 取自 build/version.txt"
  docker exec df-lab-build-agent rm -f /tmp/miniapp-ci-last.json
  run_with_approvals "$MJ-upload" "PROJECT=$MINIAPP_PROJECT" "COMPONENT=$MINIAPP_COMPONENT" "ENV=test" "BUILD_NUMBER=$MB"
  show; expect_rc 0 "$RC" "上传 test"
  run "${JR[@]}" status --job "$MJ-upload" --build "$(last_build_of "$MJ-upload")"
  expect_has "$OUT" "uploaded appid=$MINIAPP_APPID robot=2 version=1.0.$MB" "构建描述记录上传结果（test 用 2 号机器人）"
  record=$(last_ci_record)
  expect_has "$record" "\"robot\":2" "替身收到 robot=2"
  expect_has "$record" "\"appid\":\"$MINIAPP_APPID\"" "替身收到 project.json 里的 appid"
  expect_has "$record" "\"exists\":true" "替身运行时密钥文件存在"
  expect_has "$record" "\"sha256\":\"$(sha256sum "$MINIAPP_KEY" | cut -d' ' -f1)\"" "密钥文件内容与录入的一致"
  expect_has "$record" "\"hasProjectConfig\":true" "解开的制品根目录是小程序目录（有 project.config.json）"
  local key_path; key_path=$(printf '%s' "$record" | json_field 'j.keyPath')
  [ -n "$key_path" ] && run docker exec df-lab-build-agent test ! -e "$key_path"
  expect_rc 0 "$RC" "上传结束后临时密钥文件已删除"
  expect_not_has "$(docker exec df-lab-build-agent sh -c "grep -rl '$(cat "$MINIAPP_KEY")' /home/jenkins/agent 2>/dev/null | head -1")" "$(cat "$MINIAPP_KEY")" "构建节点的工作区里没有留下密钥"
  # test 的包不能上传到 prod
  jr_trigger "$MJ-upload" "PROJECT=$MINIAPP_PROJECT" "COMPONENT=$MINIAPP_COMPONENT" "ENV=prod" "BUILD_NUMBER=$MB" || return 1
  run jr_wait_queue "$MJ-upload" 200; expect_rc 2 "$RC" "test 构建的包上传到 prod 被拒"
  run "${JR[@]}" console --job "$MJ-upload" --build "$(last_build_of "$MJ-upload")"
  expect_has "$OUT" "buildEnv=test 不能上传到 ENV=prod" "日志说明需按目标环境分别构建"
  jr_trigger "$MJ-build" "BRANCH=/trunk" "BUILD_ENV=prod" "REMARK=小程序正式环境构建" || return 1
  run jr_wait_queue "$MJ-build" 300; expect_rc 0 "$RC" "小程序构建（prod）"
  MB2=$(last_build_of "$MJ-build")
  run_with_approvals "$MJ-upload" "PROJECT=$MINIAPP_PROJECT" "COMPONENT=$MINIAPP_COMPONENT" "ENV=prod" "BUILD_NUMBER=$MB2" "REMARK=小程序正式环境上传"
  show; expect_rc 0 "$RC" "上传 prod（不设审批）"
  run "${JR[@]}" status --job "$MJ-upload" --build "$(last_build_of "$MJ-upload")"
  expect_has "$OUT" "uploaded appid=$MINIAPP_APPID robot=1 version=1.0.$MB2" "构建描述记录上传结果（prod 用 1 号机器人）"
  expect_has "$(last_ci_record)" "\"robot\":1" "替身收到 robot=1"

  step "11/12 发布日志素材：log --from r1 --to r$REV"
  run svn_r log --from r1 --to "r$REV"; show
}

negative() {
  local out rc pb b nb db rev2 before after both sib wc2 stage sb
  step "N1 同人触发并审批被拒（四眼）：管理员触发 prod 部署，再由管理员批准"
  # 管理员令牌走发布脚本：临时生成 JENKINS_USER/JENKINS_TOKEN 形式的凭据文件（只在试验台 .secrets 下）
  both="$SECRETS_DIR/admin-as-release.env"
  { echo "JENKINS_URL=$JENKINS_URL"; echo "JENKINS_USER=$(env_value "$SECRETS_DIR/admin.env" JENKINS_ADMIN_USER)"; echo "JENKINS_TOKEN=$(env_value "$SECRETS_DIR/admin.env" JENKINS_ADMIN_TOKEN)"; } > "$both"; chmod 600 "$both"
  # 用最近的 prod 构建：拿 test 构建去发 prod 会先在 buildEnv 校验处被拒，走不到审批，测不到四眼
  local pb="" n
  for n in $(admin_curl -g "$JENKINS_URL/job/demo-site-build/api/json?tree=builds[number]{0,8}" | json_field 'j.builds.map(b=>b.number).join(" ")'); do
    if artifact demo-site-build "$n" "release-$n.json" | grep -q '"buildEnv": "prod"'; then pb=$n; break; fi
  done
  [ -n "$pb" ] || { bad "没有找到 prod 构建（先跑 positive）"; return 1; }
  note "用 prod 构建 #$pb 做四眼用例"
  run env JENKINS_RELEASE_ENV_FILE="$both" "${JR[@]}" trigger --job demo-site-deploy --param PROJECT=demo --param COMPONENT=site --param ENV=prod --param "BUILD_NUMBER=$pb" --param "REMARK=lab four-eyes case" --yes
  show; expect_rc 0 "$RC" "管理员触发 prod 部署"
  run env JENKINS_RELEASE_ENV_FILE="$both" "${JR[@]}" wait --job demo-site-deploy --queue "${OUT##*queue=}" --timeout 90
  expect_rc 10 "$RC" "管理员触发的 prod 部署挂起审批"
  b=$(last_build_of demo-site-deploy)
  lab_approve admin demo-site-deploy "$b" PROD_APPROVAL APPROVAL_REASON "same person approves"
  run jr_wait_build demo-site-deploy "$b" 300; expect_rc 2 "$RC" "同人审批后构建失败"
  run "${JR[@]}" console --job demo-site-deploy --build "$b" --tail 12
  expect_has "$OUT" "四眼原则" "日志含「四眼原则」拒绝"

  step "N1b 自审白名单（别的项目）：ALLOW_SELF_APPROVE_PROJECTS 里没有本项目 → 同人触发并审批仍被拒"
  run "${JA[@]}" globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=not-demo --yes; show; expect_rc 0 "$RC" "globals ensure 写入自审白名单（不含 demo）"
  expect_has "$OUT" "SET ALLOW_SELF_APPROVE_PROJECTS=not-demo" "自审白名单写入的值回显"
  run env JENKINS_RELEASE_ENV_FILE="$both" "${JR[@]}" trigger --job demo-site-deploy --param PROJECT=demo --param COMPONENT=site --param ENV=prod --param "BUILD_NUMBER=$pb" --param "REMARK=lab whitelist: other project" --yes
  show; expect_rc 0 "$RC" "管理员触发 prod 部署"
  run env JENKINS_RELEASE_ENV_FILE="$both" "${JR[@]}" wait --job demo-site-deploy --queue "${OUT##*queue=}" --timeout 90
  expect_rc 10 "$RC" "挂起审批"
  b=$(last_build_of demo-site-deploy)
  lab_approve admin demo-site-deploy "$b" PROD_APPROVAL APPROVAL_REASON "same person, other project whitelisted"
  run jr_wait_build demo-site-deploy "$b" 300; expect_rc 2 "$RC" "白名单里是别的项目，同人审批后仍失败"
  run "${JR[@]}" console --job demo-site-deploy --build "$b" --tail 12
  expect_has "$OUT" "不在 ALLOW_SELF_APPROVE_PROJECTS 白名单中" "日志说明该项目不在白名单里"

  step "N1c 自审白名单（本项目）：ALLOW_SELF_APPROVE_PROJECTS=demo → 同人触发并审批放行，构建描述标 (self-approved)"
  run "${JA[@]}" globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=demo --yes; show; expect_rc 0 "$RC" "globals ensure 把 demo 列入自审白名单"
  run env JENKINS_RELEASE_ENV_FILE="$both" "${JR[@]}" trigger --job demo-site-deploy --param PROJECT=demo --param COMPONENT=site --param ENV=prod --param "BUILD_NUMBER=$pb" --param "REMARK=lab whitelist: demo" --yes
  show; expect_rc 0 "$RC" "管理员触发 prod 部署"
  run env JENKINS_RELEASE_ENV_FILE="$both" "${JR[@]}" wait --job demo-site-deploy --queue "${OUT##*queue=}" --timeout 90
  expect_rc 10 "$RC" "自审也要人工点批准，仍挂起审批"
  b=$(last_build_of demo-site-deploy)
  lab_approve admin demo-site-deploy "$b" PROD_APPROVAL APPROVAL_REASON "same person, project whitelisted"
  run jr_wait_build demo-site-deploy "$b" 300; show; expect_rc 0 "$RC" "白名单项目的自审发布完成"
  run "${JR[@]}" status --job demo-site-deploy --build "$b"; expect_has "$OUT" "(self-approved)" "构建描述标记自审"
  run "${JR[@]}" console --job demo-site-deploy --build "$b"; expect_has "$OUT" "自审说明" "日志写自审说明"
  expect_has "$(last_history prod-1 prod)" "\"approver\":\"$(lab_user admin)\"" "目标机历史记录审批人是触发人本人"
  expect_has "$(site_page prod-1)" "demo $pb rev" "prod-1 页面是构建 $pb"
  # 用例跑完把白名单清空：后面的用例与重跑都回到默认四眼
  run "${JA[@]}" globals ensure --set ALLOW_SELF_APPROVE_PROJECTS= --yes; show; expect_rc 0 "$RC" "清空自审白名单"

  step "N2 门槛未过被拒：新修订号只做 prod 构建、没有 test 部署记录"
  commit_change "新增 门槛负向用例的修订号 $(date +%H%M%S)" || return 1
  rev2=$REV
  jr_trigger demo-site-build "BRANCH=/trunk" "REVISION=$rev2" "BUILD_ENV=prod" "REMARK=lab gate negative case" || return 1
  run jr_wait_queue demo-site-build 300; expect_rc 0 "$RC" "构建（prod，无 test 证据）"
  nb=$(last_build_of demo-site-build)
  jr_trigger demo-site-deploy "PROJECT=demo" "COMPONENT=site" "ENV=prod" "BUILD_NUMBER=$nb" "REMARK=lab gate negative case" || return 1
  run jr_wait_queue demo-site-deploy 200; expect_rc 2 "$RC" "没有 test 证据的 prod 部署失败"
  db=$(last_build_of demo-site-deploy)
  run "${JR[@]}" console --job demo-site-deploy --build "$db" --tail 12
  expect_has "$OUT" "testGate 未通过" "日志含「testGate 未通过」"

  step "N2b 紧急跳过通道：SKIP_TEST_GATE=true → 只有审批人能跳过 → 跳过人与原因留痕"
  jr_trigger demo-site-deploy "PROJECT=demo" "COMPONENT=site" "ENV=prod" "BUILD_NUMBER=$nb" "SKIP_TEST_GATE=true" "REMARK=lab emergency channel" || return 1
  run jr_wait_queue demo-site-deploy 90; expect_rc 10 "$RC" "紧急通道挂起在「跳过测试门槛」确认"
  sb=$(last_build_of demo-site-deploy)
  expect_has "$(lab_proceed_as release demo-site-deploy "$sb" SKIP_TEST_GATE)" "You need to be rel-approver" "发布工程师不能替审批人跳过门槛"
  lab_approve approver demo-site-deploy "$sb" SKIP_TEST_GATE SKIP_REASON "lab emergency skip: test environment unavailable"
  lab_approve approver demo-site-deploy "$sb" PROD_APPROVAL APPROVAL_REASON "lab approver approves after skip"
  run jr_wait_build demo-site-deploy "$sb" 300; show; expect_rc 0 "$RC" "紧急通道发布完成"
  run "${JR[@]}" status --job demo-site-deploy --build "$sb"
  expect_has "$OUT" "testGateSkipped by rel-approver: lab emergency skip" "构建描述记录跳过人与原因"
  expect_has "$(site_page prod-1)" "demo $nb rev" "prod-1 页面是构建 $nb"
  expect_has "$(last_history prod-1 prod)" "\"approver\":\"rel-approver\"" "目标机历史记录审批人"

  step "N3 提交被密钥文件阻断：新目录里放私钥（含小程序上传密钥）、deploy/ 下放生产配置，plan 与 apply 都拒绝"
  mkdir -p "$WC/deploy/ssl" "$WC/ci/keys"
  printf '%s\n' '-----BEGIN RSA PRIVATE KEY-----' 'MIIEowIBAAKCAQEA0fakefakefake' '-----END RSA PRIVATE KEY-----' > "$WC/deploy/ssl/server.key"
  cp "$MINIAPP_KEY" "$WC/ci/keys/private.$MINIAPP_APPID.key"
  printf '%s\n' '{"ConnectionStrings": {"Default": "Server=db;Password=not-a-real-secret"}}' > "$WC/deploy/appsettings.Production.json"
  before=$(svn info --non-interactive --show-item last-changed-revision "$SVN_HOST_DEMO/trunk")
  run svn_r status; show
  expect_has "$OUT" "拒绝：deploy/ssl/server.key" "status 提示新目录里的私钥文件"
  expect_has "$OUT" "private.$MINIAPP_APPID.key" "status 提示新目录里的小程序上传密钥"
  expect_not_has "$OUT" "$(cat "$MINIAPP_KEY")" "status 不输出密钥内容"
  expect_not_has "$OUT" "appsettings.Production.json" "appsettings.Production.json 被全局忽略规则挡住，不在待提交里"
  run svn_r commit plan; show; expect_rc 2 "$RC" "commit plan 有阻断项"
  expect_has "$OUT" "deploy/ssl/server.key" "计划列出私钥文件"
  expect_has "$OUT" "private.$MINIAPP_APPID.key" "计划列出小程序上传密钥"
  expect_not_has "$OUT" "not-a-real-secret" "计划没有输出密钥值"
  run svn_r commit apply --yes; expect_rc 2 "$RC" "commit apply --yes 也被拒绝"
  after=$(svn info --non-interactive --show-item last-changed-revision "$SVN_HOST_DEMO/trunk")
  if [ "$before" = "$after" ]; then ok "版本库里 trunk 的修订号未变（r$after，没有提交）"; else bad "修订号变了（r$before → r$after）"; fi
  rm -rf "$WC/deploy/ssl" "$WC/ci/keys" "$WC/deploy/appsettings.Production.json"

  step "N4 同级目录布局：status 自动识别 → 提交 → 建分支"
  wc2="$TMP_DIR/sibling-wc"
  # 第三个仓库（同级目录布局示例）；旧版 svn 镜像没带它时在这里补建
  ensure_svn_repo demo-sibling
  if ! svn ls --non-interactive "$SVN_HOST_SIBLING/Demo" >/dev/null 2>&1; then
    stage=$(mktemp -d); if command -v cygpath >/dev/null 2>&1; then stage=$(cygpath -m "$stage"); fi
    mkdir -p "$stage/Demo"
    local f; for f in changelog.md ci config deploy; do cp -r "$WC/$f" "$stage/Demo/"; done
    rm -rf "$stage/Demo/config/env" "$stage"/Demo/deploy/config-handover-*.md
    printf '%s\n' "feat: 初始化同级目录布局示例" > "$stage/msg.txt"
    svn import --non-interactive "$stage/Demo" "$SVN_HOST_SIBLING/Demo" -F "$stage/msg.txt" --encoding UTF-8 | sed 's/^/        /'
    rm -rf "$stage"
  fi
  rm -rf "$wc2"; svn checkout --non-interactive "$SVN_HOST_SIBLING/Demo" "$wc2" >/dev/null
  sib=(node "${SVN_R[@]:1}" --path "$wc2")
  run "${sib[@]}" status; show; expect_has "$OUT" "同级目录" "status 识别为同级目录布局"
  printf '%s\n' "- 文档 同级目录布局提交验证 $(date +%H%M%S)" > "$TMP_DIR/changelog.new"; cat "$wc2/changelog.md" >> "$TMP_DIR/changelog.new"; cp "$TMP_DIR/changelog.new" "$wc2/changelog.md"
  run "${sib[@]}" commit plan; show; expect_has "$OUT" "可提交" "同级布局 commit plan 可提交"
  run "${sib[@]}" commit apply --yes; show; expect_has "$OUT" "已提交修订号" "同级布局提交成功"
  run "${sib[@]}" branch list
  if printf '%s\n' "$OUT" | grep -q "Demo.Release-$TODAY"; then
    note "同级布局分支已存在，跳过创建"
  else
    run "${sib[@]}" branch create --name "$BRANCH" --yes; show
  fi
  expect_has "$(svn ls --non-interactive "$SVN_HOST_SIBLING/")" "Demo.Release-$TODAY" "同级布局发布分支 Demo.Release-$TODAY 存在"
}

jr_wait_queue() { "${JR[@]}" wait --job "$1" --queue "$QUEUE" --timeout "${2:-400}"; }
jr_wait_build() { "${JR[@]}" wait --job "$1" --build "$2" --timeout "${3:-400}"; }

main() {
  BRANCH="release-$TODAY"
  case "${1:-all}" in
    positive) positive ;;
    negative) REV=$(svn info --show-item last-changed-revision "$WC"); negative ;;
    all) positive; negative ;;
    *) echo "用法：bash pilot.sh [all|positive|negative]" >&2; exit 1 ;;
  esac
  step "结果：通过 $PASS 项，失败 $FAILED 项"
  [ "$FAILED" = 0 ]
}
main "$@"
