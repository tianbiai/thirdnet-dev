# 巡检与审计

巡检回答「现在还能不能发」，审计回答「过去发过什么、合规吗」。两者都只读：检查用 `tool-jenkins-admin` 与 `tool-jenkins-release` 的只读命令，目标机的状态只以 `list.sh` 命令清单的形式请运维执行并反馈。

## 巡检清单

| # | 查什么 | 怎么查 | 正常 | 异常时 |
|---|---|---|---|---|
| 1 | Jenkins 可达、版本、账号 | `tool-jenkins-admin` 的 `doctor`；`tool-jenkins-release` 的 `probe` | 两个账号都认证通过 | 连不上或认证失败：先处理网络与令牌，不进入发布 |
| 2 | 必需插件与脚本批准 | `doctor`；`approvals list` | 插件齐全，没有待批准的框架签名 | `plugins ensure`、`approvals approve`（计划 → 确认 → `--yes`） |
| 3 | 控制器执行器与节点 | `doctor` | 执行器不少于 1 个，节点在线 | Agent 离线不影响运行中的服务；按 [troubleshooting](troubleshooting.md) 处理 |
| 4 | `FRAMEWORK_ROOT` 与环境清单 | `doctor` | 可写；各项目 `frameworkVersion` 对应的目录都在；`inventory/<project>/<env>.json` 齐全 | `framework install --version <版本>`、`inventory put`（先看计划，确认后 `--yes`） |
| 5 | 项目 Job、参数与审批人名单 | `doctor --manifest <ci/release-manifest.json>` | 每个组件的 Job 按类型齐全（普通组件 build / deploy / rollback，小程序 build / upload），参数与 Pipeline 一致；`RELEASE_APPROVERS` / `RELEASE_ENGINEERS` 名单与角色成员一致；小程序的上传密钥凭据存在 | `jobs apply --manifest <ci/release-manifest.json>`（计划 → 确认 → `--yes`）；名单缺失或不一致用 `roles ensure --release-user … --approver-user …`（计划 → 确认 → `--yes`） |
| 6 | 配置漂移 | `export snapshot --out <本次快照>`，再 `export diff --baseline <上次快照>` | 退出码 0（无差异） | 退出码 2：逐项看差异；是有意变更就更新基线，不是就查来源 |
| 7 | 最近构建与挂起的审批 | `status --job <p>-<c>-build`、`pending-input --job <p>-<c>-deploy` | 没有长期挂起的审批 | 审批等待超过 Pipeline 设定的时限后构建会被中止；需要时由用户决定重新触发 |
| 8 | 目标机 | 给运维命令清单（见下） | 每台目标机保留当前版与上一版；磁盘有余量 | 把「清理旧构建归档与临时目录、保留当前版与上一版」列进给运维的清单，不在目标机上动手 |
| 9 | 备份 | `backup status` | 最近一次备份成功且在保留期内 | `backup run`（先看计划，确认后 `--yes`）；连续失败按 [backup-restore](backup-restore.md) 处理 |

目标机命令清单（Linux；Windows 用 `list.ps1`。由运维在目标机上执行，真实值在编辑器里补）：

```bash
<root>/tools/framework/scripts/list.sh --project <p> --component <c> --env <env>
df -h <root>
```

## 巡检记录

每次巡检在对话里给一段记录；需要留档时写进项目的运维记录。

| 项 | 写什么 |
|---|---|
| 时间与范围 | 巡检时间；查了哪些项目 / 组件 / 环境 |
| 各项结果 | 上表 9 项逐项：通过 / 异常 / 未检查（写原因） |
| 差异 | 配置漂移的差异摘要；没有写「无」 |
| 问题与处理 | 每个问题：已处理（做了什么、谁确认的）/ 待处理（谁负责）/ 属于框架侧的按 [troubleshooting](troubleshooting.md) 上报 |

## 发布审计

审计的依据只有两处：**Jenkins 构建记录**（参数、结果、时间、构建描述里的审批人与门槛依据、控制台日志）和目标机的历史文件（`state/<component>-history.jsonl`，由运维导出）。不凭记忆或口头说法补记录。

取数步骤：

1. 定范围：项目 / 组件 / 环境 / 时间段。
2. 逐个部署构建读 `tool-jenkins-release` 的 `status --job <p>-<c>-deploy --build <n>`（只读）：参数（`ENV`、`BUILD_NUMBER`、`REMARK`、`TARGETS`、`SKIP_TEST_GATE`）、状态、时间、描述（`approvedBy=`、`testGateSkipped by …`、门槛依据）。回滚看 `<p>-<c>-rollback` 的 `confirmedBy=`；小程序看 `<p>-<c>-upload` 的 `uploaded appid=… robot=… version=…`。构建清单在 Jenkins 上该 Job 的构建历史里。
3. 修订号：用部署的构建号到构建 Job 的 `status --job <p>-<c>-build --build <n>` 里读 `REVISION`。
4. 触发人：`status` 不输出，取自 Jenkins 构建页的构建原因，由管理员在页面上看。

审计表：

| 时间 | 项目 / 组件 | 环境 | 构建号 | 修订号 | 触发人 | 审批人 | 门槛依据 | 结果 |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |

核对点：

- prod 部署都有审批人，且审批人不是触发人（四眼）；例外只有自审白名单——构建描述带 `(self-approved)` 的发布，项目必须在 `ALLOW_SELF_APPROVE_PROJECTS` 里、审批人仍在 `RELEASE_APPROVERS` 名单里，否则按违规记。
- prod 的构建号先有成功的 test 部署（构建时配置前端：同分支同修订号）。
- `SKIP_TEST_GATE=true` 的每一次都有原因、留了痕，且事后补测了。
- 构建的 `BUILD_ENV` 与部署的环境一致（环境无关制品是 `none`，同一个构建号 test → prod）。
- 回滚有原因（`REASON`），prod 回滚有确认人（`confirmedBy=`）。
- 小程序上传（`<p>-<c>-upload`）记录了 AppID、机器人编号与版本号；上传不设审批，提审与发布在小程序后台人工完成。
