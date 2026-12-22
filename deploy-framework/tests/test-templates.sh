#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/helpers.sh"

cd "$FRAMEWORK_DIR"

for f in \
  agent/install-linux-agent.sh \
  agent/jenkins-agent.service.template \
  agent/install-windows-agent.ps1 \
  templates/project/deploy/project.json \
  templates/project/deploy/README.md \
  templates/project/deploy/runtime/docker-compose.yml.example \
  templates/project/config/app.env.example \
  templates/project/config/config.json.example \
  templates/inventory/env.json.example; do
  [ -f "$f" ] || fail "missing template file: $f"
done

out=$(node scripts/validate-project-config.mjs templates/project/deploy/project.json)
assert_eq "$out" "ok"

bash -n agent/install-linux-agent.sh

SECRET_MARKER='SECRET-MARKER-7f3a9c'
printf '%s\n' "$SECRET_MARKER" > "$TMP/secret"
agent_out=$(bash agent/install-linux-agent.sh --jenkins-url https://jenkins.example/ --node-name deploy-01 --secret-file "$TMP/secret" --dry-run)
echo "$agent_out" | grep -qF -- '-webSocket' || fail "agent dry-run output missing -webSocket"
echo "$agent_out" | grep -qF -- '-name deploy-01' || fail "agent dry-run output missing -name deploy-01"
echo "$agent_out" | grep -qF -- '[Unit]' || fail "agent dry-run output missing systemd unit"
# The agent must not run as root, and the secret must never be echoed.
echo "$agent_out" | grep -qF -- 'User=jenkins-agent' || fail "unit must run as the default unprivileged account"
if echo "$agent_out" | grep -qF -- "$SECRET_MARKER"; then fail "agent dry-run output must not contain the secret"; fi
agent_out=$(bash agent/install-linux-agent.sh --jenkins-url https://jenkins.example/ --node-name deploy-01 --secret-file "$TMP/secret" --user deploy-agent --dry-run)
echo "$agent_out" | grep -qF -- 'User=deploy-agent' || fail "unit must honour --user"
if bash agent/install-linux-agent.sh --jenkins-url https://jenkins.example/ --node-name deploy-01 --secret-file "$TMP/secret" --user 'bad user; rm -rf /' --dry-run >/dev/null 2>&1; then
  fail "an unsafe --user must be refused"
fi
# every placeholder in the unit template is one the installer replaces
for ph in '{{JAVA_BIN}}' '{{AGENT_JAR}}' '{{JENKINS_URL}}' '{{NODE_NAME}}' '{{WORK_DIR}}' '{{SECRET_FILE}}' '{{AGENT_USER}}' '{{AGENT_GROUP}}'; do
  if echo "$agent_out" | grep -qF -- "$ph"; then fail "placeholder $ph was not replaced"; fi
done

grep -qF '${DEPLOY_IMAGE}' templates/project/deploy/runtime/docker-compose.yml.example || fail "compose template missing DEPLOY_IMAGE"
grep -qF '${DEPLOY_CONFIG_DIR}/app.env' templates/project/deploy/runtime/docker-compose.yml.example || fail "compose template missing config env_file"
grep -qF "COMPONENT_DIR = ''" templates/project/ci/Jenkinsfile || fail "build template must default COMPONENT_DIR to empty"
if grep -qE 'Wechat__|Sync__' templates/project/config/app.env.example; then
  fail "app.env.example must use generic key names only"
fi
if grep -qE "PROJECT_SVN_URL = 'svn|FRAMEWORK_SVN_URL = 'svn" templates/project/ci/Jenkinsfile; then
  fail "build template must keep SVN URLs as REPLACE_ME placeholders"
fi

if grep -riE 'password[[:space:]]*=[[:space:]]*[^[:space:]#]+' templates/; then
  fail "template contains a non-empty password assignment"
fi

PS_EXE=""
PS_FLAGS=""
if command -v pwsh >/dev/null 2>&1 && pwsh -NoProfile -Command '$PSVersionTable.PSVersion' >/dev/null 2>&1; then
  PS_EXE="pwsh"; PS_FLAGS="-NoProfile"
elif command -v powershell.exe >/dev/null 2>&1 && powershell.exe -NoProfile -Command '$PSVersionTable.PSVersion' >/dev/null 2>&1; then
  PS_EXE="powershell.exe"; PS_FLAGS="-NoProfile -ExecutionPolicy Bypass"
fi
if [ -n "$PS_EXE" ]; then
  WIN_SCRIPT=$(cygpath -w "$FRAMEWORK_DIR/agent/install-windows-agent.ps1")
  # shellcheck disable=SC2086
  "$PS_EXE" $PS_FLAGS -Command "\$tokens=\$null; \$errs=\$null; [void][System.Management.Automation.Language.Parser]::ParseFile('$WIN_SCRIPT',[ref]\$tokens,[ref]\$errs); if (\$errs.Count -gt 0) { \$errs | ForEach-Object { Write-Output \$_.Message }; exit 1 }" \
    || fail "install-windows-agent.ps1 has syntax errors"
  WIN_SECRET=$(cygpath -w "$TMP/secret")
  # shellcheck disable=SC2086
  win_out=$("$PS_EXE" $PS_FLAGS -File "$WIN_SCRIPT" -JenkinsUrl https://jenkins.example/ -NodeName deploy-win-1 -SecretFile "$WIN_SECRET" -WhatIf 2>&1)
  echo "$win_out" | grep -qF -- '-webSocket' || fail "windows WhatIf output missing -webSocket"
  echo "$win_out" | grep -qF -- '***' || fail "windows WhatIf output must mask the secret"
  if echo "$win_out" | grep -qF -- "$SECRET_MARKER"; then fail "windows WhatIf output must not contain the secret"; fi
fi

echo "test-templates OK"
