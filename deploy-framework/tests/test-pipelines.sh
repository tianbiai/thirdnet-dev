#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/helpers.sh"

# Static checks on the four Pipeline templates. They cannot be executed here (no Jenkins), so
# these pin the decisions that matter for safety and correctness and guard against a truncated
# or mistyped block. Runtime behaviour has to be verified on a real Jenkins during the pilot
# (deploy-framework/tests/manual/lab).

BUILD="$FRAMEWORK_DIR/templates/project/ci/Jenkinsfile"
DEPLOY="$FRAMEWORK_DIR/pipelines/deploy.Jenkinsfile"
ROLLBACK="$FRAMEWORK_DIR/pipelines/rollback.Jenkinsfile"
UPLOAD="$FRAMEWORK_DIR/pipelines/upload.Jenkinsfile"

for f in "$BUILD" "$DEPLOY" "$ROLLBACK" "$UPLOAD"; do
  [ -f "$f" ] || fail "missing pipeline template: $f"
done

assert_contains() {
  local file=$1 pattern=$2
  grep -qF -- "$pattern" "$file" || fail "$(basename "$file") missing: $pattern"
}

assert_absent() {
  local file=$1 pattern=$2
  if grep -qF -- "$pattern" "$file"; then fail "$(basename "$file") must not contain: $pattern"; fi
}

assert_absent_regex() {
  local file=$1 pattern=$2
  if grep -qE -- "$pattern" "$file"; then fail "$(basename "$file") must not match: $pattern"; fi
}

# Braces stay balanced outside // comment lines (no Groovy compiler is assumed here).
balanced() {
  node -e '
    const fs = require("fs");
    for (const f of process.argv.slice(1)) {
      const src = fs.readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
      const open = (src.match(/\{/g) || []).length;
      const close = (src.match(/\}/g) || []).length;
      if (open !== close) { console.error(`${f}: ${open} opening vs ${close} closing braces`); process.exit(1); }
    }' "$@"
}
balanced "$BUILD" "$DEPLOY" "$ROLLBACK" "$UPLOAD"

# No pipeline interpolates values into script text (everything reaches scripts through env vars).
for f in "$BUILD" "$DEPLOY" "$ROLLBACK" "$UPLOAD"; do
  assert_absent_regex "$f" '^\s*(sh|powershell|bat) "'
  assert_absent_regex "$f" '(sh|powershell)\(script: "'
  assert_absent_regex "$f" '^\s*(sh|powershell) """'
  if grep -iE 'password\s*=|BEGIN (RSA|OPENSSH) PRIVATE KEY' "$f"; then
    fail "pipeline templates must not contain credentials"
  fi
done

# ---- build template ----
for token in BRANCH REVISION BUILD_ENV REMARK 'svn info --show-item revision' FRAMEWORK_SVN_URL '/tags/' \
  'deploy/project.json' 'COMPONENT_DIR' 'PROJECT_JSON' 'validate-project-config.mjs' 'write-release-meta.mjs' \
  'archiveArtifacts' 'Pipeline Utility Steps' 'withEnv([' \
  "defaultValue: '/trunk'" '--remark "${RELEASE_REMARK:-}"' '--version "${RELEASE_VERSION:-}"' \
  "project.frontendConfigMode == 'build-time' && params.BUILD_ENV == 'none'" 'build/version.txt'; do
  assert_contains "$BUILD" "$token"
done
# project / component / appType come from deploy/project.json, never from a second hand-kept copy
assert_absent "$BUILD" "APP_TYPE = '"
assert_absent "$BUILD" "COMPONENT = '"
# An empty value must not reach the shell as an unset variable (Jenkins drops empty env values).
assert_absent "$BUILD" '--remark "$RELEASE_REMARK"'
# 2026.12.3: Jenkins may check out an old-format working copy (global workspace Format); the svn on the node is 1.9+ and
# cannot read it (E155036). The upgrade attempt must come first and must not fail the build. SVN_REVISION from the plugin
# is the last-changed revision, not the checked-out one, so it must not replace svn info.
assert_contains "$BUILD" "sh(script: 'svn upgrade >/dev/null 2>&1 || true; svn info --show-item revision', returnStdout: true).trim()"
assert_absent "$BUILD" 'env.SVN_REVISION'
# On Windows build nodes Git Bash rewrites values that start with / (branch names like /trunk) into paths under the Git
# installation. MSYS_NO_PATHCONV=1 has to be in the very withEnv block that passes BRANCH_PARAM to the shell, because that
# is the only place a leading-slash value reaches an sh step (every other path there is relative).
MSYS_BLOCK=$(node -e '
  const src = require("fs").readFileSync(process.argv[1], "utf8");
  const i = src.indexOf("BRANCH_PARAM=");
  if (i < 0) { console.error("BRANCH_PARAM not found"); process.exit(1); }
  const start = src.lastIndexOf("withEnv([", i);
  const end = src.indexOf("]) {", i);
  const block = src.slice(start, end);
  process.exit(block.includes("\"MSYS_NO_PATHCONV=1\"") ? 0 : 1);' "$BUILD") \
  || fail "templates/project/ci/Jenkinsfile: the withEnv block with BRANCH_PARAM must also set MSYS_NO_PATHCONV=1"

# ---- deploy pipeline ----
for token in PROJECT COMPONENT ENV BUILD_NUMBER TARGETS SKIP_TEST_GATE 'submitterParameter' 'RELEASE_APPROVERS' \
  'UserIdCause' FRAMEWORK_ROOT VERSION "stash name: 'deploy-framework'" CONTROLLER_AGENT_LABEL 'lock(' \
  '.test-ok' REL_TARGET_ROOT 'testGateSkipped' 'Pipeline Utility Steps' "sh '''" "powershell '''" \
  'buildEnv' 'sha256' 'groovy.json.JsonOutput.toJson' "id: 'PROD_APPROVAL'" "id: 'SKIP_TEST_GATE'" \
  "submitterParameter: 'SKIPPED_BY'" 'timeout(time: APPROVAL_TIMEOUT_HOURS' 'APPROVAL_TIMEOUT_HOURS = ' \
  'textOrEmpty(release.buildEnv)' 'textOrEmpty(inventory.testGateWaiver)' 'textOrEmpty(t.agentLabel)' 'textOrEmpty(t.root)'; do
  assert_contains "$DEPLOY" "$token"
done
# The test gate must also work for build-time frontends: their test and prod builds are two
# build numbers of the same source, so evidence is matched by branch + svn revision as well.
# Evidence carries both; the lookup stays inside the whitelisted step API (no java.io.File).
for token in "svnRevision=" "branch=" "buildEnv == 'prod'" "findFiles(glob: '*.test-ok')" 'TEST_GATE_SOURCE' \
  'fileExists(gateDir)' 'testGateWaiver' 'TARGETS 中的目标不在'; do
  assert_contains "$DEPLOY" "$token"
done
assert_absent "$DEPLOY" 'new File('
# Role-strategy roles are not groups: input's submitter would never match them. The approvers are
# the Jenkins global variable RELEASE_APPROVERS; the approver identity comes from submitterParameter
# (documented mechanism); the trigger user comes from the build cause, not from BUILD_USER_ID
# (a placeholder on timers); Windows targets get the framework from the stash, not from a Linux path.
assert_absent "$DEPLOY" "submitter: 'release-"
assert_absent "$DEPLOY" 'release-approvers'
assert_absent "$DEPLOY" 'submittedBy'
assert_absent "$DEPLOY" 'BUILD_USER_ID'
assert_absent "$DEPLOY" '/opt/ci/deploy-framework\\scripts'
assert_absent "$DEPLOY" 'unzip'
# input returns a bare value (not a Map) when it has a single entry: never read fields off it directly.
assert_absent "$DEPLOY" 'approval.APPROVED_BY'
assert_absent "$DEPLOY" 'skip.SKIP_REASON'
# Self-approval whitelist (added 2026-12-24 to 2026.12.2): off unless the Jenkins global variable ALLOW_SELF_APPROVE_PROJECTS
# lists the project. Four eyes must stay in place for every other project, the approver must still come from
# RELEASE_APPROVERS, and a self-approved release has to be visible in the build description.
assert_contains "$DEPLOY" "env.SELF_APPROVE_PROJECTS = nameList(env.ALLOW_SELF_APPROVE_PROJECTS ?: '')"
assert_contains "$DEPLOY" 'approvedBy == env.DEPLOY_OPERATOR && !selfApproveProject'
assert_contains "$DEPLOY" 'submitter: env.REL_APPROVERS'
assert_contains "$DEPLOY" '(self-approved)'
# What the whitelist must not weaken: approvers still come from RELEASE_APPROVERS (a missing list fails the
# build before the approval page), and the four-eyes error is still there for every project not whitelisted.
assert_contains "$DEPLOY" '未配置审批人名单'
assert_contains "$DEPLOY" '四眼原则：正式发布的触发人'
assert_absent "$DEPLOY" 'release.buildEnv &&'

# ---- rollback pipeline ----
for token in PROJECT COMPONENT ENV BUILD_NUMBER REASON 'submitterParameter' 'RELEASE_ENGINEERS' 'RELEASE_APPROVERS' \
  "id: 'ROLLBACK_CONFIRM'" 'timeout(time: CONFIRM_TIMEOUT_MINUTES' "inputField(approval, 'APPROVED_BY')" \
  'tools/framework/scripts/rollback.sh' 'tools\\framework\\scripts\\rollback.ps1' "sh '''" "powershell '''" 'REL_TARGET_ROOT'; do
  assert_contains "$ROLLBACK" "$token"
done
assert_absent "$ROLLBACK" "submitter: 'release-"
assert_absent "$ROLLBACK" 'release-engineers,release-approvers'
assert_absent "$ROLLBACK" 'approval.APPROVED_BY'

# ---- upload pipeline (miniapp-wechat) ----
# Uploading only creates a development version, so there is no approval, no test gate and no target.
for token in PROJECT COMPONENT ENV BUILD_NUMBER REMARK 'miniapp-wechat' 'withCredentials([' \
  'file(credentialsId: credentialId, variable:' "'MINIAPP_UPLOAD_KEY'" 'miniapp-upload.mjs' 'sha256sum -c' \
  '--key-file "$MINIAPP_UPLOAD_KEY"' "stash name: 'deploy-framework'" 'Pipeline Utility Steps' "sh '''" \
  'release.appType)' 'textOrEmpty(release.buildEnv)'; do
  assert_contains "$UPLOAD" "$token"
done
for forbidden in 'submitter' 'input(' '.test-ok' 'rollback' 'deploy.sh' 'privateKey'; do
  assert_absent "$UPLOAD" "$forbidden"
done

echo "test-pipelines OK"
