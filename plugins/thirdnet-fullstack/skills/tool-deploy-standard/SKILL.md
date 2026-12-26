---
name: tool-deploy-standard
description: >
  项目接入发布标准工具：按框架 2026.12.3 的模板生成 ci/Jenkinsfile、deploy/project.json、deploy/README.md、config/README.md、
  ci/release-manifest.json、运维清单 deploy/ops-onboarding.md，并做接入自检（脚本副本、模板比对、占位符、Job 命名）。
  新项目首次接入发布标准（含微信小程序）、已有项目补接入清单或自检合规时使用。
  不连 Jenkins、不碰目标机、不提交 SVN；供给走 tool-jenkins-admin，提交走 tool-svn-release。
license: MIT
metadata:
  version: "0.3.0"
  author: thirdnet
---

# 发布标准接入（tool-deploy-standard）

> **定位**：把仓库根 `deploy-framework/`（框架 2026.12.3）的项目模板落到项目里并自检（静态检查，默认另做 SVN 连通性检查）。可执行框架本身留在仓库根/运维受控目录，本技能只带模板与两个校验脚本的逐字节副本（见 [framework-location.md](references/framework-location.md)）。

## 何时进入

- 新项目要接入发布标准：一次生成 `ci/`、`deploy/`、`config/README.md`、`ci/release-manifest.json`、`deploy/ops-onboarding.md`。
- 已有项目补 `ci/release-manifest.json`（`--manifest-only`）或接入前自检（`check-onboarding`）。
- 已有项目升框架版本：`deploy/project.json` 的 `frameworkVersion` 是唯一要改的声明，手改后跑自检即可；要用脚手架重新生成就同参数加 `--force`（`frameworkVersion` 默认取技能 `VERSION`，`BRANCH` 默认值随之写进 Jenkinsfile），注意它会覆盖写过的 `deploy/README.md` 与手改过的 `deploy/project.json`，先备份。
- 不负责：创建 Jenkins Job/凭据/节点（走 `tool-jenkins-admin`）、提交 SVN（走 `tool-svn-release`）、目标机 `init-target` 与装 Agent（运维按清单执行）、生成 `deploy/.env.example`（走 `tool-env-config-extract`）、保管小程序上传密钥（项目负责人交 `tool-jenkins-admin` 录入 Jenkins，本技能不读不写）。

## 步骤

1. **逐项确认**（缺项先问用户，不要猜）：项目名 `project`、组件名 `component`、`appType`（`linux-docker`/`linux-static`/`linux-systemd`/`windows-iis`/`windows-service`/`miniapp-wechat`）、SVN 地址与布局（trunk 布局 `projectSvnUrl` 填项目根、默认分支 `/trunk`；同级目录布局填父目录与 `/Project`）、框架 SVN 地址（部署/回滚/上传 Pipeline 取自其 `trunk`，框架仓库不是 `trunk + tags` 布局时另给 `--pipeline-svn-url`）、框架 `frameworkVersion`（默认 2026.12.3）、构建命令 `PROJECT_BUILD_COMMANDS`（参考 [build-recipes.md](references/build-recipes.md)）、健康检查（小程序不需要）、多组件时的 `COMPONENT_DIR`。
   - **`appType` 怎么选**（按组件部署后在目标机上的运行方式，一个组件一种）：构建出镜像、用 `docker compose` 起的 → `linux-docker`；只有静态文件（HTML / JS / CSS），由 nginx 或 IIS 直接托管 → Linux 目标 `linux-static`、Windows 目标 `windows-iis`；Linux 上作为系统服务（systemd unit）运行的进程 → `linux-systemd`；Windows 上作为 Windows 服务运行的进程 → `windows-service`；微信小程序 → `miniapp-wechat`。拿不准时问用户「部署后它在目标机上怎么跑」，再对照 [ops-manual.md](references/ops-manual.md) 的适配器说明。
   - **框架 SVN 地址**（`--framework-svn-url`）：`deploy-framework/` 在公司 SVN 上所在的地址，没有默认值。它由发布管理员在把框架放进运维受控仓库（`trunk + tags/<版本>` 布局）时确定，Jenkins 侧 `framework install` 用的是同一个地址（见 [framework-location.md](references/framework-location.md)）；不知道就问发布管理员，不要猜、不要拿文档里的示例地址填。
   - **健康检查**：发正式前必须是真实的检查——HTTP 服务给 `--healthcheck-url http://<目标机能访问的地址>/<路径>`，其它给 `--healthcheck-command "<返回 0 表示健康的命令>"`。两个都不给时 `deploy/project.json` 写入的是默认的 `exit 0`（永远通过，部署失败也查不出来），只适合本地试验：`scaffold` 会提示、`check-onboarding` 会告警，发正式前换成真实检查（手改 `deploy/project.json` 或带参数重新生成）。
   - 微信小程序（`miniapp-wechat`）另外确认：`appid`（`wx` + 16 位十六进制）、上传密钥的 Jenkins 凭据 ID（不给就用默认 `miniapp-upload-<project>-<component>`）、test / prod 用的机器人编号（默认 2 / 1，范围 1~30）、小程序目录在制品里的相对路径（制品根就是小程序目录时不用给）、是否在构建时注入环境差异（是则 `--frontend-config-mode build-time`，构建时必须选 `BUILD_ENV`）。**不要向用户索要上传密钥的内容**，只确认凭据 ID。
2. **生成接入文件**：
   ```bash
   node <技能目录>/scripts/scaffold.mjs --project <p> --component <c> --app-type <type> \
     --project-svn-url <项目 SVN 地址> --framework-svn-url <框架 SVN 地址> \
     [--pipeline-svn-url <Pipeline 所在的 SVN 路径>] \
     [--repo-layout trunk|sibling] [--default-branch /trunk] [--svn-credentials-id svn-readonly] [--component-dir ''] \
     --build-commands "<编译、测试、打包命令，写成一行>" [--build-label build] \
     [--healthcheck-url <url>] [--healthcheck-command <cmd>] [--frontend-config-mode null|build-time|runtime] \
     [--framework-version 2026.12.3] [--project-dir <项目根>] [--force]
   # 小程序：
   node <技能目录>/scripts/scaffold.mjs --project <p> --component <c> --app-type miniapp-wechat --appid <wx…> \
     --project-svn-url <项目 SVN 地址> --framework-svn-url <框架 SVN 地址> \
     [--credential-id miniapp-upload-<p>-<c>] [--robots-test 2] [--robots-prod 1] [--project-path <制品内目录>] \
     [--frontend-config-mode build-time] --build-commands "<打包命令，写成一行>" [--project-dir <项目根>]
   ```
   - `<技能目录>` 是本技能目录（`plugins/thirdnet-fullstack/skills/tool-deploy-standard`）。Windows / Git Bash 下 `--project-dir` 用 `C:/...` 形式的路径；以 `/` 开头的参数值（如 `--default-branch /trunk`）会被 Git Bash 改写成本机路径并报「路径不存在」，命令前加 `MSYS_NO_PATHCONV=1`。
   - `--build-commands` 必须是**一行**（多条命令用 `&&` 连接，带换行会被拒绝；构建命令怎么写、能直接复制的单行例子见 [build-recipes.md](references/build-recipes.md)）。
   - 只替换 Jenkinsfile 的 5 个环境值（`PROJECT_SVN_URL`、`FRAMEWORK_SVN_URL`、`SVN_CREDENTIALS_ID`、`PROJECT_BUILD_COMMANDS`、`COMPONENT_DIR`）、`BRANCH` 参数的默认值（按项目 SVN 布局填；Pipeline 的 `parameters` 声明在 Job 运行后会覆盖 Jenkins 里预填的值，所以默认分支必须写在这里）和构建节点标签（`--build-label`，不给就保留模板的 `build`；Jenkins 构建节点的 label 另有约定时才传，之后手改 Jenkinsfile 的这一行也能通过 `check-onboarding`）；`project`/`component`/`appType`/`frameworkVersion` 只写在 `deploy/project.json`，小程序的 `appid` 等写在它的 `miniapp` 段。已有文件默认不覆盖（输出「已存在未覆盖」，`--force` 才覆盖）；`ci/release-manifest.json` 是按组件合并写的，重跑显示「已存在且与生成结果一致（无变化）」。多组件同库时组件自己的 `deploy/` 在 `COMPONENT_DIR` 下、构建 Jenkinsfile 为 `ci/Jenkinsfile.<component>`。
   - 项目已有 `deploy/README.md` 时 scaffold 不覆盖它，而接入清单与 `check-onboarding` 要的是模板那份部署说明（部署、回滚、配置交接、升级的做法）：先读现有 README，把模板里缺的段落并进去（项目自己写的部署说明保留），或备份后带 `--force` 重新生成再把项目特有的内容补回来。
3. **接入自检**：
   ```bash
   node <技能目录>/scripts/check-onboarding.mjs --dir <项目根> [--no-svn]
   # 默认还做 SVN 连通性检查（svn ls 项目的默认分支与框架标签）：路径不存在报错误——地址写错时自检不再全绿；
   # 需要认证、连不上、本机没有 svn 都只是告警（不是地址问题）。离线或不想联网时加 --no-svn。
   ```
   用子进程跑框架校验脚本副本；Jenkinsfile 与模板逐行比对只允许 5 个环境值、`BRANCH` 默认值与节点标签不同（项目钉的框架版本与副本不同则跳过并告警）；`BRANCH` 默认值与 manifest 的 `defaultBranch` 不一致、Job 名不符合 `<project>-<component>-build|deploy|rollback|upload` 约定时报错；检查占位符、制品扩展名与 appType、compose 变量、非空密码，以及工作副本里是否混进了小程序上传密钥（`private.<appid>.key`）。只报问题，不改文件。
4. **运维清单**：把生成的 `deploy/ops-onboarding.md` 交给用户/运维；清单只列 `init-target`、Agent 安装、Jenkins 供给（`tool-jenkins-admin`）、环境清单草稿、配置交接与首次发布验收步骤，**不连接目标机**。小程序组件的清单没有目标机与 Agent，换成上传密钥录入、上传节点装 `miniprogram-ci` 与 IP 白名单。
5. **后续**：按需跑 `tool-env-config-extract` 生成 `deploy/.env.example`；用 `tool-svn-release` 提交（「`ignores ensure --yes` → `commit plan` → 确认 → `commit apply --yes` → `ignores check`」一次提交搞定：新加入的 `deploy/`、`config/` 的 `svn:ignore` 会随这次提交设好，顺序见它的 svn-conventions）；用 `tool-jenkins-admin` 建 Job，用 `flow-release` 发布。

## 生成物

| 文件 | 说明 |
|---|---|
| `ci/Jenkinsfile`（多组件非根组件为 `ci/Jenkinsfile.<component>`） | 项目构建 Pipeline；5 个值已替换、`BRANCH` 默认值已写入、无 `REPLACE_ME` |
| `deploy/project.json` | 声明式部署配置（`project`、`component`、`appType`、`frameworkVersion`、`keepReleases`、`frontendConfigMode`、`healthcheck` 与类型字段；小程序为 `miniapp`：`appid`、可选 `credentialId`、`robots`、`projectPath`，没有 `keepReleases` 与 `healthcheck`） |
| `deploy/README.md` | 项目部署说明模板 |
| `deploy/ops-onboarding.md` | 接入运维清单（只输出命令/清单） |
| `config/README.md` | 占位 `config/` 目录以设置 `svn:ignore env`（不放任何值） |
| `ci/release-manifest.json` | 项目、布局、项目/框架 SVN 地址、`pipelineSvnUrl`（Pipeline 所在路径，默认 `<frameworkSvnUrl>/trunk`）、默认分支、各组件的 `appType`、组件目录、Jenkinsfile 路径与 Job 名（普通组件 build/deploy/rollback，小程序 build/upload）；供 `tool-jenkins-admin`/`tool-jenkins-release` 读取，不进部署包 |
| linux-docker 的 `deploy/docker-compose.yml` | 从模板复制的 compose 参考 |

## 用到的技能

| 技能 | 关系 |
|---|---|
| [flow-release](../flow-release/SKILL.md) | 环节 8 发布编排：接入任务 `deploy-onboard` 的执行者；权限与确认规则见[共享规则](../flow-release/references/shared-rules.md) |
| [tool-env-config-extract](../tool-env-config-extract/SKILL.md) | 生成 `deploy/.env.example` 与 `docs/deployment-config.md` |
| [tool-config-export](../tool-config-export/SKILL.md) | 接入后的按环境配置填写件与交接单 |
| [tool-svn-release](../tool-svn-release/SKILL.md) | 忽略规则核对与确认后提交 |
| [tool-jenkins-admin](../tool-jenkins-admin/SKILL.md) | 按 `ci/release-manifest.json` 创建项目 Job（按组件类型）与运维供给 Job；录入小程序上传密钥 |

## 参考文件

- [framework-location.md](references/framework-location.md)：框架位置、技能内副本与同步校验。
- [build-recipes.md](references/build-recipes.md)：各 appType 的构建命令与产物命名。
- [deploy-framework-README.md](references/deploy-framework-README.md)：框架 README 副本（2026.12.3）。
- [ops-manual.md](references/ops-manual.md)：接入与运维手册副本。
- [octopus-migration-checklist.md](references/octopus-migration-checklist.md)：Octopus 迁移盘点表副本。
- [design.md](references/design.md)：标准设计文档副本（2026-12-22 修订，含 §17 修订记录）。
- [verification.md](references/verification.md)：测试与试验台验证状态。

## 完成判据

- [ ] `scaffold` 生成后 `check-onboarding --dir <项目根>` 无错误（告警逐条向用户说明；「健康检查是默认的 exit 0」在发正式前必须消掉；SVN 连通性的告警要弄清是本机凭据 / 网络问题，不能当成「地址没问题」）。
- [ ] Jenkinsfile 只剩 5 个环境值、`BRANCH` 默认值与节点标签是项目值，其余与模板一致；`REPLACE_ME` 已清零。
- [ ] `deploy/ops-onboarding.md` 已生成并告知用户；没有连接任何目标机或 Jenkins。
- [ ] 小程序组件：没有索要、读取或写入上传密钥的内容；`deploy/project.json` 的 `miniapp.appid` 合法。
- [ ] 项目钉的框架版本与技能副本版本不同时，已提示同步更新副本或确认跳过比对。
