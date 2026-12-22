# 备份与恢复演练

Jenkins 是构建历史、审批记录与归档制品的权威来源，丢了就无法审计，也回滚不到有归档的构建；`FRAMEWORK_ROOT` 里是各版本框架、环境清单与测试门槛证据。两处都要备份，并且每季度演练一次恢复。

## 备什么

| 对象 | 内容 | 丢了会怎样 |
|---|---|---|
| `JENKINS_HOME` | Job 配置、节点与凭据、构建记录、主密钥（解密凭据用） | 历史与审批记录丢失，凭据无法恢复 |
| 构建归档制品 | 每次构建的应用制品、部署包、`release.json` | 部署 Job 取不到归档；按保留策略至少保留一份离线副本 |
| `FRAMEWORK_ROOT` | 各版本框架目录、`inventory/`、`state/test-gate/` | 证据丢失只影响门槛（重新部署 test 即可重建）；框架目录可从 SVN 标签重装，清单要留底 |

## 怎么备

- Jenkins 侧用 `tool-jenkins-admin` 的运维 Job：`backup setup`（指定备份目录，按计划确认后 `--yes`）做一次，之后 `backup run --backup-dir <目录> --yes`，或由 Jenkins 定时触发 `ops-backup`；`backup status` 看最近一次结果。备份文件权限 600，不作为构建产物。
- `FRAMEWORK_ROOT` 随控制器一起备份（路径与周期按现场）；它的内容可以从 SVN 的 `tags/<版本>` 重建，但环境清单与证据要留底。
- 备份加密保存，保留离线副本；归档制品按保留策略单独备份。

## 恢复演练（每季度一次）

1. 在演练目录恢复一份 Jenkins 备份（或用测试 Jenkins）：确认 Job 配置、凭据、归档可读，`tool-jenkins-admin` 的 `doctor` 通过。
2. 在演练目标机模拟 Jenkins 或 Agent 不可用：由运维执行应急回滚，确认能切回上一版并写了历史。命令清单（由运维执行、补上真实值）：

   ```bash
   <root>/tools/rollback-local.sh --project <p> --env <env> --component <c> [--build <构建号>] [--reason <演练>] [--root <目标根目录>]
   <root>/tools/framework/scripts/list.sh --project <p> --component <c> --env <env>
   ```

3. 记录结果与耗时；没通过的项写进下一次演练的前置。

## 应急原则

- Agent 离线不影响运行中的服务：先恢复 Agent，不要重新发布。
- 控制器故障时不要盲目重新发布：先按备份恢复 Jenkins；业务等不及时，由运维用本地应急脚本先恢复业务，恢复后补记发布记录并核对状态。
- 发布前确认目标机保留当前版与上一可用版本；禁止清理到没有回滚目标。
