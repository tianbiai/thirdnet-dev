# 试验台用的 Jenkins Agent：构建节点与目标节点共用一个镜像。
# 构建节点要 svn 命令行、node、sh（手册 2.1 的前置条件）；目标节点要 bash / coreutils / tar / curl / unzip。
FROM jenkins/inbound-agent:latest-jdk17

USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends subversion nodejs curl unzip ca-certificates \
 && rm -rf /var/lib/apt/lists/*
USER jenkins
