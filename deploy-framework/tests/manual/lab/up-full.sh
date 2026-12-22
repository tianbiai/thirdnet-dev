#!/usr/bin/env bash
# 试验台完整层（在 up.sh 骨架之后执行）：把框架目录发布到 lab SVN（trunk + tags/<版本>），用 tool-deploy-standard
# 生成示例项目并导入（demo：trunk 布局、linux-static；demo-miniapp：小程序），给 test-1 / prod-1 执行 init-target。
# 只准备测试数据，不触发 Jenkins 构建发布（那是 pilot.sh 的事）。可重复执行；VERSION 变了就走一遍框架升级
# （主干更新 + 打新标签，旧标签保留）。
set -euo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

FRAMEWORK_DIR=$(cd "$LAB_DIR/../../.." && pwd)
if command -v cygpath >/dev/null 2>&1; then
  FRAMEWORK_DIR=$(cygpath -m "$FRAMEWORK_DIR")
  FRAMEWORK_SRC_WIN=$(cygpath -w "$FRAMEWORK_DIR")
else
  FRAMEWORK_SRC_WIN=$FRAMEWORK_DIR
fi
SKILLS_DIR="$FRAMEWORK_DIR/../plugins/thirdnet-fullstack/skills"
VERSION=$(tr -d '\r\n' < "$FRAMEWORK_DIR/VERSION")
SVN_HOST="svn://127.0.0.1:13690"
SVN_URL_DEMO="svn://svn:3690/demo"
SVN_URL_FW="svn://svn:3690/deploy-framework"
SVN_OPTS=(--username lab --password lab-write --non-interactive)

# 导入用的临时目录必须在框架目录之外，否则 cp 会递归复制自身
STAGE_DIR=$(mktemp -d)
if command -v cygpath >/dev/null 2>&1; then STAGE_DIR=$(cygpath -m "$STAGE_DIR"); fi
trap 'rm -rf "$STAGE_DIR"' EXIT

# 提交说明一律写进 UTF-8 文件再用 -F，并带 --encoding UTF-8：Git Bash 把命令行里的中文转成本地代码页（svn 报 E125005），
# 不声明编码时 svn 又会按本地代码页解读文件，中文入库就成了乱码
svn_msg() { printf '%s\n' "$2" > "$STAGE_DIR/$1.msg"; printf '%s' "$STAGE_DIR/$1.msg"; }
svn_host() { svn "$@" "${SVN_OPTS[@]}"; }

step "1/4 框架发布到 lab SVN：deploy-framework/trunk 与 tags/$VERSION"
if svn_host ls "$SVN_HOST/deploy-framework/tags/$VERSION" >/dev/null 2>&1; then
  note "标签 tags/$VERSION 已存在，跳过"
else
  if ! svn_host ls "$SVN_HOST/deploy-framework/trunk" >/dev/null 2>&1; then
    # 首次：整个框架目录导入主干（不带试验台自身）
    import_dir="$STAGE_DIR/fw-import"
    rm -rf "$import_dir"; mkdir -p "$import_dir"
    cp -a "$FRAMEWORK_DIR/." "$import_dir/"
    rm -rf "$import_dir/tests/manual" "$import_dir/.git" 2>/dev/null || true
    svn_host import "$import_dir" "$SVN_HOST/deploy-framework/trunk" -F "$(svn_msg baseline "framework: $VERSION 基线")" --encoding UTF-8
    note "已导入 trunk"
  else
    # 框架升级：主干已存在，把当前框架目录同步进去并提交，再打新标签（旧标签不动，项目钉的旧版本仍可构建）
    wc="$STAGE_DIR/trunk-wc"
    svn_host checkout -q "$SVN_HOST/deploy-framework/trunk" "$wc"
    cp -a "$FRAMEWORK_DIR/." "$wc/"
    rm -rf "$wc/tests/manual" "$wc/.git"
    svn_host add --force --parents "$wc" >/dev/null
    ( cd "$wc" && svn status "${SVN_OPTS[@]}" | grep '^!' | awk '{print $2}' | xargs -r svn rm "${SVN_OPTS[@]}" >/dev/null ) || true
    svn_host commit "$wc" -F "$(svn_msg upgrade "framework: 升级到 $VERSION")" --encoding UTF-8 | sed 's/^/    /'
    note "主干已更新到 $VERSION"
  fi
  if ! svn_host ls "$SVN_HOST/deploy-framework/tags" >/dev/null 2>&1; then
    svn_host mkdir --parents "$SVN_HOST/deploy-framework/tags" -F "$(svn_msg tags "framework: 创建 tags 目录")" --encoding UTF-8
  fi
  svn_host copy "$SVN_HOST/deploy-framework/trunk" "$SVN_HOST/deploy-framework/tags/$VERSION" -F "$(svn_msg tag "release: 框架标签 $VERSION")" --encoding UTF-8
  note "已打标签 tags/$VERSION"
fi

step "2/4 示例项目：demo（linux-static）与 demo-miniapp（小程序）导入 lab SVN"
if svn_host ls "$SVN_HOST/demo/trunk" >/dev/null 2>&1; then
  note "demo/trunk 已存在，跳过导入"
else
  demo="$STAGE_DIR/demo-import"
  rm -rf "$demo"; mkdir -p "$demo"
  scaffold_demo "$demo" >/dev/null
  cat > "$demo/deploy/.env.example" <<'EOF'
# ============================================================================
# demo 静态站点部署配置示例
# ----------------------------------------------------------------------------
# 用法：复制为本目录的 .env 后填写真实值；.env 不入库，权限 chmod 600。
# ============================================================================

# ============ 一、生产必填 ============

# 用途：站点标题
# 必填 / 可选：必填（页面标题）
# 对应 appsettings：Site:Title
# 来源：deploy/project.json 配套配置
# 敏感：否
# 沿用：可重新生成
Site__Title=Demo Site

# 用途：站点对外地址（只写占位符）
# 必填 / 可选：必填（构建与访问都需要）
# 对应 appsettings：Site:PublicBaseUrl
# 来源：项目配置
# 敏感：是
# 沿用：必须沿用旧值（换域名要改配置）
Site__PublicBaseUrl=<SITE_PUBLIC_URL>

# ============ 二、按现场可选 ============

# 用途：时区
# 必填 / 可选：可选（默认 Asia/Shanghai）
# 敏感：否
# 沿用：可重新生成
#TZ=Asia/Shanghai
EOF
  cat > "$demo/changelog.md" <<'EOF'
# changelog

- 新增 demo 静态站点接入发布标准
EOF
  node "$SKILLS_DIR/tool-deploy-standard/scripts/check-onboarding.mjs" --dir "$demo" > "$STAGE_DIR/demo-check.log" 2>&1 || { cat "$STAGE_DIR/demo-check.log"; exit 1; }
  sed 's/^/    /' "$STAGE_DIR/demo-check.log"
  svn_host import "$demo" "$SVN_HOST/demo/trunk" -F "$(svn_msg demo "feat: 初始化 demo 静态站点")" --encoding UTF-8 >/dev/null
  note "已导入 demo/trunk"
fi
ensure_miniapp_project

step "3/4 在目标容器执行 init-target（test-1 / prod-1；已初始化过就跳过）"
for pair in "df-lab-test-1:test" "df-lab-prod-1:prod"; do
  c=${pair%%:*}; e=${pair##*:}
  if ! docker ps --format '{{.Names}}' | grep -qx "$c"; then
    note "容器 $c 未运行（先 bash up.sh 起骨架）"; exit 1
  fi
  if docker exec "$c" test -d "/opt/apps/demo/$e/tools"; then
    note "$c：/opt/apps/demo/$e 已初始化，跳过"
    continue
  fi
  docker exec -u root "$c" mkdir -p /tmp/df-framework
  docker cp "$FRAMEWORK_SRC_WIN/." "$c:/tmp/df-framework/" >/dev/null
  docker exec -u root "$c" bash /tmp/df-framework/scripts/init-target.sh --project demo --env "$e" >/dev/null
  docker exec -u root "$c" chown -R jenkins:jenkins "/opt/apps/demo/$e"
  note "$c：已初始化 /opt/apps/demo/$e 并交给 jenkins 用户"
done

step "4/4 完整层就绪"
echo "SVN（宿主）  : $SVN_HOST/demo/trunk ；$SVN_HOST/$MINIAPP_PROJECT/trunk ；框架 $SVN_HOST/deploy-framework/tags/$VERSION"
echo "SVN（容器内）: $SVN_URL_DEMO/trunk ；框架 $SVN_URL_FW/tags/$VERSION"
echo "示例项目     : demo/trunk、$MINIAPP_PROJECT/trunk 已导入；工作副本由 pilot.sh 检出到 .tmp/ 下"
echo "下一步       : bash pilot.sh all（其中包含 framework install $VERSION 与项目 Job 的供给）"
