---
name: tool-release-maintain
description: >
  发布标准接入之后的日常运维：巡检 Jenkins 与框架状态、核对配置漂移、按 Jenkins 构建记录做发布审计、备份与恢复演练、
  框架升级与目标机变更的编排、发布故障排查，以及新项目接入或从 Octopus 迁移时的验收。
  例行检查、季度演练、框架出新版本、发布失败要查原因、要出发布审计记录时用。
  只读检查复用发布工具的脚本，写操作先出计划再确认，目标机上的操作只出命令清单、不代为执行。
license: MIT
metadata:
  version: "1.0.2"
  author: thirdnet
---

# 发布运维（巡检、审计、备份、升级、排障、验收）

> **定位**：发布套里「不发布」的那一部分：项目接入发布标准后，让 Jenkins、框架、目标机一直处于可发布状态。没有自己的脚本——只读检查与写操作都复用 `tool-jenkins-admin` 和 `tool-jenkins-release` 的命令，本技能提供做法、周期、记录格式与验收清单。审计只看 Jenkins 构建记录；目标机的状态只以 `list.sh` 命令清单的形式请运维执行。共用规则（凭据、确认、四眼、密钥）见 [flow-release 的 shared-rules](../flow-release/references/shared-rules.md)。

## 何时进入

- 例行巡检（每周，或每次发布前）：Jenkins 与节点是否健康、插件与脚本批准有没有变化、环境清单与框架版本是否齐全、配置有没有漂移。
- 发布审计：某段时间内谁发过什么、审批人是谁、有没有跳过测试门槛。
- 备份与恢复演练（每季度），以及 Jenkins 不可用时的应急演练。
- 框架出新版本：编排「打标签 → 装到控制器 → 目标机刷新运行时 → 项目切版本 → 重新构建 → 验收」。
- 目标机变更（加机器、换路径、下线机器、改清单）与发布故障排查。
- 新项目接入后的验收；从 Octopus 迁移时的盘点、验收与下线。
- 不负责：触发构建 / 部署 / 回滚（`tool-jenkins-release`，经 `flow-release` 编排）；Jenkins 侧供给的写操作本身（`tool-jenkins-admin`，本技能只编排它）。

## 五件事与对应做法

| 事项 | 做法 | 周期 | 产出 |
|---|---|---|---|
| 巡检与审计 | [patrol-and-audit](references/patrol-and-audit.md) | 巡检每周或发布前；审计按需或每月 | 巡检记录、配置漂移差异、发布审计记录 |
| 备份与恢复演练 | [backup-restore](references/backup-restore.md) | 备份每日；演练每季度 | 备份状态、演练记录（结果与耗时） |
| 框架升级与目标机变更 | [upgrade-and-change](references/upgrade-and-change.md) | 按需 | 升级记录、变更清单 |
| 排障 | [troubleshooting](references/troubleshooting.md) | 按需 | 原因、处理、是否需要回滚 |
| 验收与迁移 | [acceptance-and-migration](references/acceptance-and-migration.md) | 新项目接入或迁移时一次 | 验收清单的勾选结果、迁移状态 |

## 步骤（巡检）

其余四件事的步骤在各参考文件里。

1. 用 Skill 工具加载 `tool-jenkins-admin`，跑 `doctor [--manifest <ci/release-manifest.json>]`：`JENKINS_URL` 协议、管理员认证、插件、执行器、节点、`FRAMEWORK_ROOT`、凭据、Job 与参数、环境清单一次看完。
2. `export snapshot --out <文件>` 导出当前配置快照，与上次的基线比对：`export diff --baseline <文件>`（有差异退出码 2）。
3. 用 Skill 工具加载 `tool-jenkins-release`：`status --job <p>-<c>-build` 看最近构建，`pending-input --job <p>-<c>-deploy` 看有没有挂起的审批。
4. 目标机状态：把 `list.sh` 命令清单交给运维执行并反馈。
5. 按 patrol-and-audit 的格式写巡检记录；发现的问题按 troubleshooting 定位，需要写操作时走 `tool-jenkins-admin` 的「计划 → 确认 → `--yes` → 核对」。

## 用到的技能

| 技能 | 关系 |
|---|---|
| [flow-release](../flow-release/SKILL.md) | 发布套的协调入口；发布本身的编排与共用规则 |
| [tool-jenkins-admin](../tool-jenkins-admin/SKILL.md) | `doctor`、`export snapshot` / `export diff`、`backup`、`framework install`、`inventory put`、`jobs apply`、`nodes` 等命令的提供者 |
| [tool-jenkins-release](../tool-jenkins-release/SKILL.md) | 只读的 `status` / `console` / `pending-input`，用于审计与排障 |
| [tool-deploy-standard](../tool-deploy-standard/SKILL.md) | 接入校验 `check-onboarding`；框架升级后重新校验项目；运维手册与迁移盘点表的副本在它的 references 里 |
| [tool-config-export](../tool-config-export/SKILL.md) | 配置键变化时刷新填写件与交接单 |

## 参考文件

- [patrol-and-audit.md](references/patrol-and-audit.md)：巡检清单（9 项）、巡检记录格式、发布审计的取数与核对点。
- [backup-restore.md](references/backup-restore.md)：备什么、怎么备、季度恢复演练、应急原则。
- [upgrade-and-change.md](references/upgrade-and-change.md)：哪些东西按版本钉死、框架升级六步与回退、目标机变更一览。
- [troubleshooting.md](references/troubleshooting.md)：按失败位置定位的速查表与上报格式。
- [acceptance-and-migration.md](references/acceptance-and-migration.md)：验收清单（每项怎么验、通过的标志）与 Octopus 迁移步骤。

## 完成判据

- [ ] 巡检记录按格式写全（时间与范围、各项结果、差异、问题与处理）；审计只引用 Jenkins 构建记录，没有凭记忆或口头补的记录
- [ ] 每个写操作先展示计划、得到确认、带 `--yes` 执行并核对
- [ ] 目标机上的操作只以命令清单给出；输出里没有任何凭据与配置值
- [ ] 演练与验收有记录（结果、耗时、未通过项与后续）
