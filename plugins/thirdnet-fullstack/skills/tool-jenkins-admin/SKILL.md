---
name: tool-jenkins-admin
description: >
  Jenkins 与控制器侧供给工具：体检（插件、执行器、FRAMEWORK_ROOT、凭据、节点、Job 参数、审批人名单）、安装插件与运维供给 Job、
  管凭据/用户/令牌/角色与名单/全局变量/节点、按 ci/release-manifest.json 创建项目 Job（含小程序 upload Job）、安装框架版本、写入环境清单、备份与配置快照导出。
  Jenkins 首次准备、新增项目 Job、增减节点、框架升级、漂移比对时使用。写操作先出计划并需 --yes，不触发项目发布、不审批。
license: MIT
metadata:
  version: "0.4.0"
  author: thirdnet
---

# Jenkins 管理与供给（tool-jenkins-admin）

> **定位**：把 Jenkins 侧与控制器侧的一次性配置做成可重复执行、幂等的命令。写操作默认只出计划，带 `--yes` 才执行；不提供审批 proceed，不触发项目构建/部署（那是 `tool-jenkins-release`）。

## 凭据与安全

- 管理凭据：`JENKINS_URL` / `JENKINS_ADMIN_USER` / `JENKINS_ADMIN_TOKEN`，环境变量优先于 `~/.config/thirdnet/jenkins-admin.env`（可用 `JENKINS_ADMIN_ENV_FILE` 指定）。令牌通过 `curl -K -` 的标准输入传入，不出现在命令行参数、日志与对话里。
- `JENKINS_URL` 支持 `http://` 与 `https://`，内网可用 HTTP（令牌明文传输的风险由使用方接受）；缺省密码/令牌不落盘；`credentials ensure-username-password` 的密码从标准输入读；`tokens create` 与 `nodes secret` 只写一次文件（600）且不回显。
- 机密文件（小程序代码上传密钥等）只以文件路径传入（`credentials ensure-secret-file --file`），脚本读完后用临时文件发出去、发完即删，输出只报 ID 与是否存在，不回显内容；密钥文件本身不进 SVN、不进聊天、用完删除。
- 改授权策略的操作（`roles`）先确认当前就是 Role-based Authorization Strategy，**不切换策略**（避免锁死）；增量添加、不删除已有角色。删 Job / 删节点必须 `--confirm-name <名称> --yes`。
- 共享规则（三档凭据、确认、四眼、密钥）以 [flow-release 的 shared-rules](../flow-release/references/shared-rules.md) 为准。

## 命令

脚本：用 `bash <技能目录>/scripts/jenkins-admin.sh <命令> ...`（不要用 `node` 跑）。

| 命令 | 作用 |
|---|---|
| `doctor [--manifest <ci/release-manifest.json>]` | 体检：`JENKINS_URL` 协议、管理员认证、7 个必需插件、控制器执行器 ≥1、节点在线、`FRAMEWORK_ROOT` 可写与已装版本（Prepare 不在控制器上时只提示到该节点验证）、SVN 只读凭据（带 `--manifest` 时按清单的 `svnCredentialsId` 查）、框架 Pipeline 的脚本签名是否已批准、审批人/确认人名单与角色成员是否一致、manifest 的 Job（按 `appType`，小程序看 upload 与上传密钥凭据）与预置参数、环境清单；只读 |
| `prereqs ensure [--yes]` | 确保控制器 built-in 至少有 1 个执行器（其它前置由 doctor 报） |
| `plugins ensure [--yes]` | 从更新站解析依赖闭包，`POST /pluginManager/install` 安装缺失插件；安装完需 `safe-restart`（单独命令，不自动重启） |
| `safe-restart [--yes]` | `POST /safeRestart`；不带 `--yes` 只出计划 |
| `approvals list` / `approvals approve [--signature <sig> \| --all] [--yes]` | 列出/批准待批准脚本签名；默认只放行框架 Pipeline 用到的签名（`groovy.json.JsonOutput toJson`、`getBuildCauses`/`getCause`），`--all` 需显式 `--yes`。全新接入时列表为空属预期：沙箱里的 Pipeline 首次运行后签名才进入待批准，先跑一次 deploy Job 再回来放行 |
| `credentials ensure-username-password --id <id> --username <user> [--description <t>] [--update] --yes` | 创建/替换用户名密码凭据（如 `svn-readonly`）；密码从 stdin 读 |
| `credentials ensure-secret-file --id <id> --file <path> [--description <t>] [--update] --yes` | 创建/替换机密文件凭据（如 `miniapp-upload-<project>-<component>`）；写入后核对 ID 存在，不回显内容 |
| `users ensure --user <id> --full-name <name> [--password-stdin] [--yes]` | 确保用户存在（可选设初始密码） |
| `tokens create --user <id> --write-file <path> [--force] [--yes]` | 生成 API Token 并写一次凭据文件（600），不回显 |
| `roles ensure [--admin-user <账号[,账号]>] [--release-user ...] [--approver-user ...] [--dev-user ...] [--yes]` | 增量补齐手册 §2.6 的角色与分配（成员可多个，逗号分隔），同时把 `RELEASE_ENGINEERS`、`RELEASE_APPROVERS` 两份名单写进 Jenkins 全局变量——发布 Pipeline 的 `input` 按名单认人（role-strategy 角色不算）；不删角色、不切策略 |
| `globals ensure [--framework-root <dir>] ... [--set NAME=VALUE]... [--yes]` | 设置 Jenkins 全局环境变量（`FRAMEWORK_ROOT`、`CONTROLLER_AGENT_LABEL`、`INVENTORY_ROOT`、`GATE_DIR`、`REQUIRES_TWO_PEOPLE`，其它用 `--set`，如 `MINIPROGRAM_CI_HOME`、`MINIAPP_UPLOAD_AGENT_LABEL`；自审白名单用 `--set ALLOW_SELF_APPROVE_PROJECTS=<项目,项目>` 设置，默认不配置，列入的项目允许正式发布的触发人本人审批） |
| `ops-jobs ensure [--yes]` | 创建/更新 4 个运维供给 Job：`ops-framework-install`、`ops-inventory-put`、`ops-backup`、`ops-inspect` |
| `nodes register --name <n> --label <label> [--executors 1] [--remote-fs <dir>] [--allow-shared] [--yes]` / `nodes secret --name <n> --write-file <path>` / `nodes remove --name <n> --confirm-name <n> --yes` | 节点管理：默认建成「只运行标签匹配的 Job」（EXCLUSIVE）——控制器上不带节点约束的 Job 可以在任一节点上跑，新节点若是 NORMAL 会被派去执行它们并因缺少环境而失败；确要与那些 Job 共用才加 `--allow-shared`；secret 只写进该文件，由运维放到目标机受限文件 |
| `jobs apply --manifest <ci/release-manifest.json> [--project-dir <dir>] [--yes]` | 按 manifest 与组件 `appType` 生成并创建/更新 Job：普通组件 build/deploy/rollback，微信小程序 build/upload；参数预置、Subversion SCM、Copy Artifact 授权；build 指向项目 SVN 的默认分支，其余指向 manifest 的 `pipelineSvnUrl`（缺省 `<frameworkSvnUrl>/trunk`）；写完提示下一步：首次运行 deploy Job 会被脚本安全拒绝，属预期，出现待批准后 `approvals approve --yes` 放行再重试 |
| `jobs delete --job <name> --confirm-name <name> --yes` | 删除 Job（二次确认） |
| `framework install --version <v> --framework-svn-url <url> [--manifest <ci/release-manifest.json>] [--svn-credentials-id <id>] [--yes]` | 触发 `ops-framework-install` 把框架标签装到控制器 `FRAMEWORK_ROOT/<v>/` 并等待结果。SVN 凭据 ID 的取值顺序：`--svn-credentials-id` > `--manifest` 里的 `svnCredentialsId` > `svn-readonly`（项目改过凭据 ID 时不会装到它没有的那个凭据上） |
| `inventory put --project <p> --env <env> --file <json> [--yes]` | 触发 `ops-inventory-put` 写入 `inventory/<project>/<env>.json` 并等待结果 |
| `backup setup \| run [--backup-dir <dir>] --yes \| status` | 运维备份 Job（tar `JENKINS_HOME` 到备份目录，权限 600，不作为构建产物） |
| `export snapshot --out <file>` / `export diff --baseline <file>` | 导出 Jenkins 配置快照（Job/节点/插件版本/凭据 ID/角色成员/全局变量/框架版本/清单/门槛证据；不含任何凭据值）与漂移比对（有差异退出码 2） |

## 步骤（写操作统一）

1. 先跑 `doctor`（或对应只读查询）确认现状与风险。
2. 运行子命令不带 `--yes`：看计划（对象、字段、影响）。
3. 用户确认后带 `--yes` 执行；执行后脚本自动核对（Job 是否可读、快照是否变化）。
4. 删除类需 `--confirm-name <名称>` 与 `--yes`；破坏性或策略变更不做（插件只装清单内、不自动重启、不切换授权策略）。

审批人名单（prod 部署/回滚靠它认人）：成员用 Jenkins 账号（`users ensure` + `tokens create` 建的发布专用账号也可以），接了 LDAP/AD 时名单里可填组名；名单为空时 prod 部署与回滚会直接失败，`doctor` 会报。

小程序组件接入时多两步：`credentials ensure-secret-file --id miniapp-upload-<project>-<component> --file <负责人给的密钥文件>`，再 `globals ensure --set MINIPROGRAM_CI_HOME=<节点上 miniprogram-ci 的安装目录> --yes`（节点没装时由运维在上传节点执行 `npm install -g miniprogram-ci`），然后 `jobs apply`。

## 用到的技能

| 技能 | 关系 |
|---|---|
| [flow-release](../flow-release/SKILL.md) | 环节 8 发布编排：Jenkins 供给的协调者；凭据与确认规则见共享规则 |
| [tool-deploy-standard](../tool-deploy-standard/SKILL.md) | 生成 `ci/release-manifest.json` 与 Jenkinsfile；`jobs apply` 读取它 |
| [tool-jenkins-release](../tool-jenkins-release/SKILL.md) | 发布触发/状态/日志；与供给职责分开 |
| [tool-release-maintain](../tool-release-maintain/SKILL.md) | 巡检、漂移比对与备份恢复编排复用本技能的 `doctor` / `export` / `backup` |

## 参考文件

- [jenkins-admin-api.md](references/jenkins-admin-api.md)：端点与请求体、试验台核实结果（含 2.541 的坑）。
- [verification.md](references/verification.md)：单测与本地试验台验证记录。

## 完成判据

- [ ] 每个写操作都先展示计划、得到确认、带 `--yes` 执行并在之后核对。
- [ ] 输出与日志里没有任何密码/令牌/密钥内容；凭据文件权限 600 且只写一次（Windows / NTFS 上 `chmod` 不设访问控制，凭据文件放在只有本机账号可读的目录）。
- [ ] 没有自动重启 Jenkins、没有切换授权策略、没有审批动作、没有触发项目发布 Job。
