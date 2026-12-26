# 常见场景

每个场景写「前提 → 步骤 → 完成的标志」。命令里的 `<p>`、`<c>` 是项目名与组件名（取自 `ci/release-manifest.json`），`<技能目录>` 是对应技能的目录（如 `flow-release` 是 `plugins/thirdnet-fullstack/skills/flow-release`）。带 `--yes` 的命令都先把预览给用户看、确认后再执行；共用规则见 [shared-rules](shared-rules.md)。Windows / Git Bash 下 `--path`、`--project-dir`、`--dir` 用 `C:/...` 形式的路径；以 `/` 开头的参数值（如 `--default-branch /trunk`、`merge --from` 后面的 `/trunk`）会被 Git Bash 改写成本机路径，命令前加 `MSYS_NO_PATHCONV=1`。

## 只提交改动

- 前提：工作副本有改动，已到 `flow-deliver` 的交付说明，或用户只要求提交。
- 步骤：`release-status`（看冲突、不该入库的文件、是否落后远端）→ 加载 `tool-svn-release`：`status` → `ignores check` → `commit plan` → 用户确认 → `commit apply --yes` → 修订号 r。配置项有变化时接着做「上线前准备配置」。
- 完成：拿到修订号 r，`svn log` 里能看到提交说明；交付说明的「发布就绪」写上 r。

## 上线前准备配置

- 前提：`deploy/.env.example` 是最新的（配置项有变化先用 `tool-env-config-extract` 刷新）。
- 步骤：加载 `tool-config-export`：`gen --env <env>`（已有文件只补缺失的键）→ 用户在编辑器里填 → `check --env <env>` → `handover --env <env>` → 交接单交给运维；运维把填写件拷到目标机 `config/app.env`（权限 600）。
- 完成：`check` 退出码 0；交接单在 `deploy/config-handover-<env>.md`；目标机落盘由运维确认。

## 发到测试环境

- 前提：修订号 r 已提交；`check --env test` 通过。
- 步骤：加载 `tool-jenkins-release`：`probe` → `trigger --job <p>-<c>-build --param REVISION=r [--param BRANCH=<分支路径>] [--param BUILD_ENV=<test|prod>] --param REMARK=<变更说明>` → `wait --queue <队列号>` → 构建号 N（`status` 看描述里的 `rev=` 与 r 一致）→ `trigger --job <p>-<c>-deploy --param PROJECT=<p> --param COMPONENT=<c> --param ENV=test --param BUILD_NUMBER=N --param REMARK=<…>` → `wait --queue <队列号>`。`BRANCH` 不传按 Jenkinsfile 里的默认分支；`BUILD_ENV` 只有构建时配置的前端要填（发测试填 `test`），其它组件不传。
- 完成：deploy 返回 0；控制器的 `FRAMEWORK_ROOT/state/test-gate/<p>/<c>/` 下出现 `N.test-ok`（可用运维 Job `ops-inspect` 看）；测试环境健康检查通过。回执给用户，等验收。

## 发正式环境

- 前提：test 部署成功，且用户验收通过；Jenkins 配了审批人名单 `RELEASE_APPROVERS`（没配时 prod 部署直接失败，找管理员 `roles ensure`）。
- 步骤：构建时配置前端先以 `BUILD_ENV=prod` 在同分支、同修订号上重建（环境无关组件沿用 test 的构建号 N）→ `trigger --job <p>-<c>-deploy … --param ENV=prod --param BUILD_NUMBER=N` → `wait --queue` → 返回 10 时把 `pending-input` 地址给用户，提醒审批人在 Jenkins 页面点击 → `wait --job <p>-<c>-deploy --build <n>` → 返回 0。
- 完成：构建描述里有 `approvedBy`；目标机历史有新记录；回执列齐。
- 注意：审批人不能是本次的触发人（四眼；项目在自审白名单 `ALLOW_SELF_APPROVE_PROJECTS` 里时可以是本人，构建描述带 `(self-approved)`）；审批挂起超过 2 小时会被中止，服务器状态不变，需要时重新触发。

## 上传微信小程序

- 前提：组件 `appType=miniapp-wechat`；管理员已把项目负责人给的代码上传密钥录成机密文件凭据 `miniapp-upload-<p>-<c>`，上传节点装了 `miniprogram-ci`、出口 IP 在小程序后台的白名单里（`doctor` 能查到凭据与 Job）。
- 步骤：构建（同「发到测试环境」的构建一步；构建时注入环境差异的小程序填 `BUILD_ENV`）→ `trigger --job <p>-<c>-upload --param PROJECT=<p> --param COMPONENT=<c> --param ENV=test --param BUILD_NUMBER=N` → `wait --queue`（不设审批，不会挂起）→ 请项目负责人在小程序后台查看该机器人（默认 2 号）的开发版本并验证 → 验证通过后以 `ENV=prod`（构建时注入差异的先用 `BUILD_ENV=prod` 重建）再上传一次。
- 完成：构建描述里有 `uploaded appid=… robot=… version=…`；回执写「已上传，待提审」。提审与发布由项目负责人在小程序后台完成，技能不介入。
- 密钥：上传密钥的内容不进对话、不进项目文件；项目负责人直接交给 Jenkins 管理员用 `credentials ensure-secret-file --file <路径>` 录入。

## 线上热修：切发布分支

- 前提：正式环境当前对应的修订号 r0 已知（发正式的回执里有）。
- 步骤：加载 `tool-svn-release`：`branch create --name release-<YYYYMMDD> --rev r0`（不带 `--yes` 先出计划，确认后加上）→ 在分支的工作副本上改 → 提交（同「只提交改动」）→ 按「发到测试环境」「发正式环境」发布，`BRANCH` 传分支路径 → 修完合回主干：`merge plan --from <分支> --path <主干工作副本>` → 无冲突 → `merge apply --yes` → 提交；需要留源码快照时 `tag create`（同样先出计划）。
- 完成：分支与主干都有这次修复的提交；`branch list` 能看到分支。

## 回滚

- 前提：确认要回到的构建号（Jenkins 构建历史；目标机当前版与上一版由运维用 `list.sh` 看）。回滚由用户决定。
- 步骤（Jenkins 可用）：`trigger --job <p>-<c>-rollback --param PROJECT=<p> --param COMPONENT=<c> --param ENV=<env> --param BUILD_NUMBER=<历史构建号> --param REASON=<原因>` → `wait --queue`；prod 的确认同样由人在 Jenkins 页面点击（`RELEASE_ENGINEERS` 或 `RELEASE_APPROVERS` 名单里的账号，可以是触发人本人；30 分钟不确认按拒绝处理）。
- 步骤（Jenkins 或 Agent 不可用）：把下面这份清单交给运维，由运维补上真实值后执行：

  ```bash
  <root>/tools/rollback-local.sh --project <p> --env <env> --component <c> [--build <构建号>] [--reason <原因>] [--root <目标根目录>]
  <root>/tools/framework/scripts/list.sh --project <p> --component <c> --env <env>
  ```

- 完成：回滚 Job 返回 0 且健康检查通过，或运维反馈应急回滚成功；目标机历史有回滚记录；补记发布记录。
- 注意：回滚只回滚制品，不回滚数据库结构；回滚 Job 回滚该环境的全部目标。

## 新项目第一次接入

- 前提：项目在 SVN 上的布局已定（trunk 或同级目录）；运维已选定网络场景并准备了目标机。
- 步骤：
  1. 加载 `tool-deploy-standard`：`scaffold`（生成 `deploy/project.json`、`ci/Jenkinsfile[.<component>]`、`ci/release-manifest.json`、`deploy/README.md`、`config/README.md`、`deploy/ops-onboarding.md`；小程序加 `--appid`）→ `check-onboarding`。
  2. 加载 `tool-svn-release`：`ignores ensure --yes`（先写版本库根的 `svn:global-ignores`，`config/`、`deploy/` 等列为待办、退出码 2 是预期的）→ `commit plan` → 用户确认 → `commit apply --yes`（`ci/`、`deploy/`、`config/README.md` 与根上的属性改动一起入库，新加入的 `deploy/`、`config/` 的 `svn:ignore` 也在这次提交里设好，不用再提交第二次）→ `ignores check` 确认齐全。整库的阻断项挡住首次提交时加 `--paths ci,deploy,config` 只提交接入文件。然后按需用 `tool-env-config-extract` 生成键清单、用 `tool-config-export` 做各环境的 `gen` / `check` / `handover`。
  3. 运维按 `deploy/ops-onboarding.md` 在目标机执行 `init-target`、落盘配置、安装 Agent（小程序没有目标机，这一步换成在上传节点装 `miniprogram-ci`）。
  4. 管理员加载 `tool-jenkins-admin`：`doctor`（看现状）→ 按 doctor 的缺项补 `plugins ensure` / `approvals approve` / `credentials`（小程序另加上传密钥 `credentials ensure-secret-file`）/ `users` / `tokens` / `roles`（随角色成员写审批人名单）/ `globals` / `nodes` → `ops-jobs ensure` → `framework install` → `inventory put` → `doctor` 复查 → `jobs apply`。
  5. 按 `tool-release-maintain` 的验收清单走一遍「发到测试环境」「发正式环境」「回滚」。
- 完成：验收清单全部勾掉，`doctor` 没有未处理项。

## 排障速查

| 现象 | 先看 | 处理 |
|---|---|---|
| `trigger` 被拒：缺必填参数 | 命令回显的必填清单 | 按 `tool-jenkins-release`「每个 Job 必须显式传的参数」补齐 |
| 构建失败 | `console --job <p>-<c>-build --build <n> --tail 60` | 占位符没替换、构建命令失败、框架标签不存在、`frontendConfigMode=build-time` 却没选 `BUILD_ENV`（按目标环境重新构建）——按日志行修，不重复触发同一个失败构建 |
| 部署 Job 取不到归档 | 控制台里的 `Unable to find project for artifact copy` | 构建归档被清理、Job 名不对、制品复制未授权（管理员用 `jobs apply` 重新应用） |
| 部署 Job 提示待脚本批准 | 控制台里的待批准签名 | 管理员用 `tool-jenkins-admin` 的 `approvals approve` |
| `testGate 未通过`（prod） | 审批前的控制台 | 同构建号（构建时配置前端：同分支同修订号）的 test 部署是否成功；紧急时由用户明确提出 `SKIP_TEST_GATE=true`（审批人填原因确认后仍要主审批） |
| `未配置审批人名单` | 控制台 | Jenkins 没配 `RELEASE_APPROVERS`：管理员用 `roles ensure --approver-user <账号[,账号]>` 写入名单与角色 |
| 四眼原则拒绝 | 控制台 | 触发人与审批人是同一人：换一位审批人；项目确需同人触发并审批的，走运维评审后由管理员 `globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=<项目,项目>` 列入白名单 |
| 审批人提交批准被拒 | Jenkins 页面的提示 | 该账号不在 `RELEASE_APPROVERS` 名单里：管理员核对全局变量与角色成员 |
| 审批等了很久后 Job 中止 | 控制台的 `Timeout` | 主审批 2 小时、跳过确认与回滚确认 30 分钟没处理，按拒绝处理；服务器状态不变，需要时重新触发 |
| 上传 Job 失败（小程序） | `console --job <p>-<c>-upload --build <n> --tail 60` | `upload Pipeline 只用于 miniapp-wechat`（普通组件走 deploy）；`buildEnv=test 不能上传到 ENV=prod`（用 `BUILD_ENV=prod` 重建）；`没有安装 miniprogram-ci`（上传节点安装或配 `MINIPROGRAM_CI_HOME`）；上传被微信拒绝时请项目负责人核对上传密钥与 IP 白名单，密钥内容不进对话 |
| `TARGETS 中的目标不在 … 环境清单` | 控制台 | 名字与 `inventory/<p>/<env>.json` 的 `targets[].name` 完全一致，留空发全部 |
| 健康检查失败 | 控制台；目标机日志由运维看 | 目标机已自动回到上一版；查配置键、端口、数据库可达性后再发 |
| `deployment already in progress` | 控制台 | 同一组件有另一个部署或回滚在跑，或上次进程被杀后锁未释放（按运维手册处理） |
| `框架版本 X 不在 FRAMEWORK_ROOT 下` | 控制台 | 管理员用 `framework install --version X` 安装该版本 |
| Jenkins 或 Agent 不可用 | `probe` 的结果 | 不盲目重发；需要回滚时给目标机 `rollback-local.sh` 清单；恢复后补记 |
| `release-status` 的 SVN 一行显示「修订号 r6，远端该路径最后改动 r7」 | 有没有「落后于远端」的阻断项 | 没有阻断项就是刚提交后的混合修订号，不是落后；`svn update` 一次即可对齐，要发的修订号以 `commit apply` 回报的为准 |
| `ignores ensure --yes` 退出码 2 并打印「待办」 | 待办行里的目录 | `config/`（或 `deploy/`）还没提交进版本库，属预期：随 `commit apply` 入库时会顺带设好它的 `svn:ignore`，不必先单独提交一次（见「新项目第一次接入」） |
| `scaffold` 报路径不存在，参数里的 `/trunk` 变成了 `D:/Program Files/Git/trunk` | Git Bash 把以 `/` 开头的参数改写成了本机路径 | 命令前加 `MSYS_NO_PATHCONV=1`，`--project-dir` 用 `C:/...` 形式 |

更全的排查表在运维手册「常见故障排查」；发布之外的巡检、审计与备份见 `tool-release-maintain`。
