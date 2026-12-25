#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/helpers.sh"

README="$FRAMEWORK_DIR/README.md"
MANUAL="$REPO_ROOT/docs/发布标准-接入与运维手册.md"
CHECKLIST="$REPO_ROOT/docs/发布标准-Octopus迁移盘点表.md"
SPEC="$REPO_ROOT/docs/superpowers/specs/2026-12-21-通用前后端发布标准-Jenkins替代Octopus-design.md"

# 手册、盘点表与设计文档在父仓库里。框架目录被单独拷出（没有 docs/）时这里没有东西可核对。
if [ ! -d "$REPO_ROOT/docs" ]; then
  echo "test-docs SKIP: $REPO_ROOT/docs 不存在（框架被单独拷出，没有父仓库的文档可核对）"
  exit 0
fi

for f in "$README" "$MANUAL" "$CHECKLIST" "$SPEC"; do
  [ -f "$f" ] || fail "missing doc: $f"
done

grep -q '已批准（2026-12-21）' "$SPEC" || fail "design doc status not updated to approved"

need() {
  local file=$1
  shift
  for token in "$@"; do
    grep -qF -- "$token" "$file" || fail "$(basename "$file") missing: $token"
  done
}

# README: how to run, what is supported, the rules a user can trip over, and an honest list of
# what these tests do not verify.
need "$README" 'bash deploy-framework/tests/run.sh' 'linux-docker' 'windows-iis' \
  'HEALTH_ATTEMPT_TIMEOUT' 'sha256' 'DEPLOY_ALLOW_ANY_ROOT' 'FRAMEWORK_ROOT' 'Pipeline Utility Steps' \
  '未在本机验证' 'exit 0' 'deployBundleSha256' 'testGateWaiver' 'COMPONENT_DIR' 'ci/release-manifest.json' \
  'RELEASE_APPROVERS' 'miniapp-wechat' 'upload.Jenkinsfile' 'miniapp-upload-' 'Credentials Binding' \
  'MINIPROGRAM_CI_HOME' 'build/version.txt' 'ALLOW_SELF_APPROVE_PROJECTS' 'self-approved' \
  '2026.12.3' 'svn upgrade' 'MSYS_NO_PATHCONV=1' 'E155036' \
  'Git for Windows' 'Exclusive' 'Agent 账号' 'NuGet.Config' '首次运行被沙箱拒绝'
need "$MANUAL" 'init-target' 'rollback-local' 'Jenkins 备份' 'BUILD_ENV' 'Pipeline Utility Steps' \
  '脚本批准' 'submitterParameter' '/tags/' 'SKIP_TEST_GATE' '.test-ok' 'CONTROLLER_AGENT_LABEL' \
  'FRAMEWORK_SVN_URL' 'PROJECT_BUILD_COMMANDS' 'COMPONENT_DIR' 'ci/release-manifest.json' \
  'REQUIRES_TWO_PEOPLE' 'testGateWaiver' \
  'TARGETS 中的目标不在' 'testGateWaiver: 原因' 'HEALTH_ATTEMPT_TIMEOUT' 'systemctl restart' \
  'RELEASE_APPROVERS' 'RELEASE_ENGINEERS' 'roles ensure' 'miniapp-wechat' 'ensure-secret-file' \
  'MINIPROGRAM_CI_HOME' 'IP 白名单' 'build/version.txt' '2026.12.3' 'ALLOW_SELF_APPROVE_PROJECTS' \
  'svn upgrade' 'MSYS_NO_PATHCONV=1' 'E155036' 'Git for Windows' 'Exclusive' 'Agent 账号' 'NuGet.Config' '首次运行被沙箱拒绝'
need "$CHECKLIST" '网络方向' '变量' '不抄密钥值' 'Pipeline Utility Steps'
need "$SPEC" 'RELEASE_APPROVERS' 'miniapp-wechat' 'inventory/<project>/<env>.json' '## 17. 修订记录' 'build/version.txt'

echo "test-docs OK"
