#!/bin/sh
# 建好试验台的仓库后在前台运行 svnserve（demo-sibling 给同级目录布局的提交/建分支用例，demo-miniapp 给小程序上传用例）。
# 每个仓库的 conf/ 在启动时写入统一的认证配置与账号文件（password-db 相对仓库 conf 目录解析）。
set -eu

for repo in deploy-framework demo demo-sibling demo-miniapp; do
  if [ ! -d "/var/opt/svn/$repo" ]; then
    svnadmin create "/var/opt/svn/$repo"
    echo "created repository $repo"
  fi
  cp /etc/svnserve.conf "/var/opt/svn/$repo/conf/svnserve.conf"
  cp /etc/svn-passwd "/var/opt/svn/$repo/conf/passwd"
  chmod 644 "/var/opt/svn/$repo/conf/passwd" "/var/opt/svn/$repo/conf/svnserve.conf"
done

exec svnserve -d --foreground -r /var/opt/svn --listen-port 3690
