#!/usr/bin/env bash
# 收掉试验台。默认连卷一起删（JENKINS_HOME、SVN 仓库、目标根目录）；
#   bash down.sh --keep-volumes   只停容器，保留数据
set -euo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

if [ "${1:-}" = --keep-volumes ]; then
  "${COMPOSE[@]}" --env-file "$RUNTIME_ENV" down --remove-orphans
else
  "${COMPOSE[@]}" --env-file "$RUNTIME_ENV" down --remove-orphans -v
  rm -f "$RUNTIME_ENV"
  rm -rf "$SECRETS_DIR"
  # SVN 仓库随卷重建后 UUID 会变，旧工作副本再也提交不了：一并删掉
  rm -rf "$TMP_DIR/demo-wc" "$TMP_DIR/miniapp-wc" "$TMP_DIR/sibling-wc" "$TMP_DIR/miniapp-upload-key.txt"
  echo "卷、Agent secret、令牌文件与工作副本已删除；下次 up.sh 会重新建用户并生成新令牌。"
fi
