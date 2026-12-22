#!/usr/bin/env bash
# Install a Jenkins inbound agent (outbound WebSocket to Jenkins) as a systemd service on Linux.
# Usage:
#   sudo bash install-linux-agent.sh --jenkins-url https://jenkins.example/ \
#     --node-name deploy-01 --secret-file /path/to/secret
# Options: --work-dir DIR --install-dir DIR --java BIN --user NAME --group NAME --dry-run
# The service runs as an unprivileged system account (default jenkins-agent); give that account
# only what deploys need (for example membership of the docker group, or scoped sudo rules).
# The secret never appears in the output and is stored in a root-only EnvironmentFile.
set -euo pipefail

die() { printf '[agent][ERROR] %s\n' "$*" >&2; exit 1; }

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
JENKINS_URL=""
NODE_NAME=""
SECRET_FILE=""
WORK_DIR="/var/lib/jenkins-agent"
INSTALL_DIR="/opt/jenkins-agent"
JAVA_BIN="${JAVA_BIN:-java}"
AGENT_USER="jenkins-agent"
AGENT_GROUP=""
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --jenkins-url) JENKINS_URL=${2:-}; shift 2 ;;
    --node-name) NODE_NAME=${2:-}; shift 2 ;;
    --secret-file) SECRET_FILE=${2:-}; shift 2 ;;
    --work-dir) WORK_DIR=${2:-}; shift 2 ;;
    --install-dir) INSTALL_DIR=${2:-}; shift 2 ;;
    --java) JAVA_BIN=${2:-}; shift 2 ;;
    --user) AGENT_USER=${2:-}; shift 2 ;;
    --group) AGENT_GROUP=${2:-}; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -n "$JENKINS_URL" ] || die "missing --jenkins-url"
[ -n "$NODE_NAME" ] || die "missing --node-name"
[ -n "$SECRET_FILE" ] || die "missing --secret-file"
[ -f "$SECRET_FILE" ] || die "secret file not found: $SECRET_FILE"
SECRET=$(tr -d '\r\n' < "$SECRET_FILE")
[ -n "$SECRET" ] || die "secret file is empty: $SECRET_FILE"
[[ "$AGENT_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || die "invalid --user: '$AGENT_USER'"
[ -n "$AGENT_GROUP" ] || AGENT_GROUP=$AGENT_USER

JENKINS_URL=${JENKINS_URL%/}
AGENT_JAR="$INSTALL_DIR/agent.jar"
ENV_FILE="/etc/jenkins-agent/agent.env"
TEMPLATE="$SCRIPT_DIR/jenkins-agent.service.template"
[ -f "$TEMPLATE" ] || die "service template not found: $TEMPLATE"

UNIT=$(<"$TEMPLATE")
UNIT=${UNIT//'{{JAVA_BIN}}'/$JAVA_BIN}
UNIT=${UNIT//'{{AGENT_JAR}}'/$AGENT_JAR}
UNIT=${UNIT//'{{JENKINS_URL}}'/$JENKINS_URL}
UNIT=${UNIT//'{{NODE_NAME}}'/$NODE_NAME}
UNIT=${UNIT//'{{WORK_DIR}}'/$WORK_DIR}
UNIT=${UNIT//'{{SECRET_FILE}}'/$ENV_FILE}
UNIT=${UNIT//'{{AGENT_USER}}'/$AGENT_USER}
UNIT=${UNIT//'{{AGENT_GROUP}}'/$AGENT_GROUP}

if [ "$DRY_RUN" -eq 1 ]; then
  echo "=== systemd unit (/etc/systemd/system/jenkins-agent.service) ==="
  printf '%s\n' "$UNIT"
  echo "# dry-run: would download $JENKINS_URL/jnlpJars/agent.jar to $AGENT_JAR"
  echo "# dry-run: would write env file $ENV_FILE (root:root, 600) holding the agent secret"
  echo "# dry-run: would make sure the system account $AGENT_USER:$AGENT_GROUP exists and owns $WORK_DIR"
  echo "# dry-run: systemctl daemon-reload && systemctl enable --now jenkins-agent"
  exit 0
fi

[ "$(id -u)" -eq 0 ] || die "must run as root (or use --dry-run)"
command -v curl >/dev/null 2>&1 || die "curl is required"
command -v systemctl >/dev/null 2>&1 || die "systemctl is required"

if ! id "$AGENT_USER" >/dev/null 2>&1; then
  if command -v useradd >/dev/null 2>&1; then
    useradd --system --home-dir "$WORK_DIR" --no-create-home --shell /usr/sbin/nologin "$AGENT_USER"
  else
    die "user $AGENT_USER does not exist and useradd is not available; create it and re-run"
  fi
fi

mkdir -p "$INSTALL_DIR" "$(dirname "$ENV_FILE")" "$WORK_DIR"
curl -fsSL "$JENKINS_URL/jnlpJars/agent.jar" -o "$AGENT_JAR" || die "failed to download agent.jar"
printf 'JENKINS_AGENT_SECRET=%s\n' "$SECRET" > "$ENV_FILE"
chown root:root "$ENV_FILE"
chmod 600 "$ENV_FILE"
chown -R "$AGENT_USER:$AGENT_GROUP" "$WORK_DIR" "$INSTALL_DIR"
printf '%s\n' "$UNIT" > /etc/systemd/system/jenkins-agent.service
systemctl daemon-reload
systemctl enable --now jenkins-agent
echo "[agent] installed jenkins-agent.service (node: $NODE_NAME, user: $AGENT_USER) -> $JENKINS_URL"
