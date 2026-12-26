---
name: tool-jenkins-release
description: >
  Jenkins 发布执行工具：按固定修订号触发构建，触发 test/prod 部署并等待，查状态与日志，触发回滚，上传微信小程序。
  成功、失败、挂起审批、超时分别用不同退出码表示，触发前强制显式传必填参数。
  把某个修订号发到测试或正式环境、查发布进度、回滚、上传小程序时使用；只提醒审批、不代点，不管理 Job、不改配置。
license: MIT
metadata:
  version: "0.3.0"
  author: thirdnet
---

# Jenkins 发布执行（tool-jenkins-release）

> **定位**：构建 → 测试 → 审批 → 正式 → 回滚这条链上，所有要动 Jenkins 的发布动作都在这里：触发、等待、看状态和日志、确认是否挂起在审批。**不审批**（不调用 input 的批准）、不建 Job、不装插件、不改配置（那是 `tool-jenkins-admin`），不提交 SVN（那是 `tool-svn-release`）。

## 凭据与安全

- 发布凭据：`JENKINS_URL` / `JENKINS_USER` / `JENKINS_TOKEN`，环境变量优先于 `~/.config/thirdnet/jenkins-release.env`（可用 `JENKINS_RELEASE_ENV_FILE` 指定）。用只属于 `release-engineers` 的专用账号的 API Token（HTTP Basic，免 CSRF crumb）；令牌经 `curl -K -` 的标准输入传入，不出现在命令行参数、日志与对话里。
- `JENKINS_URL` 支持 `http://` 与 `https://`，内网可用 HTTP（令牌明文传输的风险由使用方接受）。技能不持有审批人凭据：挂起在审批时只把地址告诉用户，由审批人在 Jenkins 页面点击，然后继续 `wait`。
- 中文参数（备注、原因）由 node 按 UTF-8 编码后再发给 Jenkins；不要自己拼 `curl --data-urlencode "REMARK=中文"`（Git Bash 下会变成乱码）。
- 共享规则（三档凭据、确认、四眼、密钥）以 [flow-release 的 shared-rules](../flow-release/references/shared-rules.md) 为准。

## 命令

脚本：`bash <技能目录>/scripts/jenkins.sh <命令> ...`（Git Bash 下可直接运行；`JENKINS_RELEASE_POLL` 可调轮询间隔秒数，默认 2）。

| 命令 | 作用 |
|---|---|
| `probe` | 探测：Jenkins 版本、发布账号是否认证通过 |
| `trigger --job <job> [--param K=V ...] [--yes]` | 触发构建；不带 `--yes` 只打印将触发的 Job 与参数；带 `--yes` 返回 `queue=<队列号>` |
| `wait --job <job> (--build <n> \| --queue <id>) [--timeout 600]` | 等待结束：成功 0；失败/不稳定/中止 2；挂起等待审批 10（输出 `pending-input=<地址>`）；超时 11 |
| `status --job <job> [--build <n>]` | 最近一次（或指定）构建的状态、地址、描述、参数 |
| `console --job <job> --build <n> [--tail N]` | 读取控制台日志（定位失败原因） |
| `pending-input --job <job> [--build <n>]` | 是否有等待处理的审批输入（只查询，不提交） |

退出码：`0` 成功；`1` 用法/连接/认证错误；`2` 构建失败、不稳定、中止或队列被取消；`10` 挂起等待人工审批；`11` 等待超时。

### 每个 Job 必须显式传的参数

框架 Pipeline 头部的 `parameters` 声明会在 Job 运行后**覆盖** Jenkins 里预填的默认值（deploy/rollback 的 `PROJECT`、`COMPONENT` 默认变成空串），所以 `trigger` 不依赖 Job 默认值，缺必填参数直接拒绝（退出码 1，即使带了 `--yes`）：

| Job | 必填 | 说明 |
|---|---|---|
| `<project>-<component>-build` | `REVISION` | `REVISION` 取提交回报的修订号（不传会构建默认分支的 HEAD，脚本直接拒绝）；`REMARK` 可留空（框架 2026.12.2 起不再失败，建议填变更说明）；`BRANCH` 不传按 Jenkinsfile 里填的默认分支（接入时按项目 SVN 布局写入），发别的分支必须显式传；`BUILD_ENV`：构建时配置的前端（`frontendConfigMode=build-time`）**必须**选 `test` 或 `prod`（选 `none` 构建直接失败），环境无关组件用 `none` |
| `<project>-<component>-deploy` | `PROJECT` `COMPONENT` `ENV` `BUILD_NUMBER` `REMARK` | `TARGETS`、`SKIP_TEST_GATE` 可选 |
| `<project>-<component>-rollback` | `PROJECT` `COMPONENT` `ENV` `BUILD_NUMBER` `REASON` | `BUILD_NUMBER` 是要回到的历史构建号 |
| `<project>-<component>-upload` | `PROJECT` `COMPONENT` `ENV` `BUILD_NUMBER` | 仅微信小程序；`REMARK` 可选 |
| 其它（如 `ops-inspect`） | — | 没有参数的 Job 脚本自动改走 `/build` |

项目名、组件名、Job 名取自项目 `ci/release-manifest.json`。

## 步骤（一次发布里本技能出现的位置）

每个 `trigger` 先不带 `--yes` 看预览（Job 与参数），给用户确认后再带 `--yes`；下面各步是命令示意，`--yes` 在确认后才加。

1. `probe`：确认发布账号可用。
2. 构建：`trigger --job <p>-<c>-build --param REVISION=<提交得到的修订号> --param REMARK=<变更说明> --yes`（默认分支以外的分支加 `--param BRANCH=<路径>`；构建时配置的前端加 `--param BUILD_ENV=<test|prod>`），再 `wait --queue <队列号>`；成功后取构建号 N，核对 `release-N.json` 的 `svnRevision` 等于要发的修订号。
   - 环境无关组件（后端服务、运行时配置的前端等）：`BUILD_ENV=none`，同一个构建号 N 先发 test 再发 prod。
   - 构建时配置的前端：测试用 `BUILD_ENV=test` 的构建号，正式用同修订号 `BUILD_ENV=prod` 重建出的构建号；两者不能互换（部署 Job 会拒绝 `buildEnv` 与 `ENV` 不一致的包），测试门槛按「分支 + 修订号」认证据。
3. 测试：`trigger --job <p>-<c>-deploy --param ENV=test --param BUILD_NUMBER=N ...`，`wait` 到成功；门槛证据由这次成功部署自动留下。
4. 正式：`trigger ... --param ENV=prod --param BUILD_NUMBER=N ...`，`wait` 返回 **10** 时把 `pending-input` 地址告诉用户，**提醒审批人在 Jenkins 页面点击**；之后 `wait --job <p>-<c>-deploy --build <n>` 继续等结果。只有 Jenkins 名单 `RELEASE_APPROVERS` 里的账号能批，且默认不能是本次的触发人（项目列在自审白名单 `ALLOW_SELF_APPROVE_PROJECTS` 里时可以是本人，构建描述带 `(self-approved)`）；审批等待超过 2 小时按拒绝处理，要发就重新触发。
5. 小程序（`appType=miniapp-wechat`，没有部署 Job）：构建成功后 `trigger --job <p>-<c>-upload --param ENV=test --param BUILD_NUMBER=N ...`，`wait` 到成功；上传不设审批、不会挂起。`ENV=test` 与 `ENV=prod` 只是 robot 编号不同，上传后的提审与发布由项目负责人在微信公众平台后台完成。
6. 失败：`console --job <job> --build <n> --tail 60` 读日志定位；需要回滚用 `trigger --job <p>-<c>-rollback ...`（prod 回滚会弹确认，由 `RELEASE_ENGINEERS` 或 `RELEASE_APPROVERS` 名单里的账号提交，可以是触发人本人）。

## 框架 2026.12.2 的行为（试验台实测，详见 [verification.md](references/verification.md)）

- **审批人来自 Jenkins 名单**：`input` 的 `submitter` 只和用户名或安全域里的组比对，role-strategy 的角色不算。框架从 Jenkins 全局变量 `RELEASE_APPROVERS`（逗号分隔的账号）取审批人，`RELEASE_ENGINEERS` 是发布工程师名单。名单没配时 prod 部署与 prod 回滚直接失败（`未配置审批人名单`），要找管理员跑 `tool-jenkins-admin roles ensure`；不在名单里的账号提交批准会被 Jenkins 拒绝（`You need to be <名单> to submit this`）。
- **审批有超时**：主审批等 2 小时，紧急跳过与回滚确认各等 30 分钟；超时按拒绝处理，Job 以中止结束（`wait` 返回 2），要继续就重新触发。
- **挂起可能不止一次**：`SKIP_TEST_GATE=true` 时先弹 `SKIP_TEST_GATE` 确认（填原因，只有审批人名单能提交），通过后仍要走 `PROD_APPROVAL`；每次 `wait` 返回 10 都提醒一次，直到拿到 0 或 2。
- **`BUILD_ENV=none` 的包可以部署**：`release.json` 的 `"buildEnv": null` 在 Pipeline 里归一成空串，环境无关组件同一个构建号从 test 晋升到 prod。
- **prod 回滚 Job 可用**：确认环节读取 `APPROVED_BY`，描述记 `confirmedBy=<账号>`；开了 `REQUIRES_TWO_PEOPLE=true` 时触发人不能自己确认。
- Pipeline 逻辑取自框架主干，目标侧脚本取自 `FRAMEWORK_ROOT/<项目钉的 frameworkVersion>`：项目还钉着旧版本时，上面的 Pipeline 修复照样生效，但要用到新脚本（如小程序上传）必须先升版本，按 [tool-release-maintain](../tool-release-maintain/SKILL.md) 的口径提示升级。

## 用到的技能

| 技能 | 关系 |
|---|---|
| [flow-release](../flow-release/SKILL.md) | 环节 8 发布编排：决定何时构建、发哪个环境、何时提示审批 |
| [tool-svn-release](../tool-svn-release/SKILL.md) | 提交得到的修订号是这里 `REVISION` 的唯一来源 |
| [tool-config-export](../tool-config-export/SKILL.md) | 部署前的配置检查（`check --env <env>` 通过才触发） |
| [tool-jenkins-admin](../tool-jenkins-admin/SKILL.md) | Job、插件、脚本批准、审批人名单、节点等供给；首次运行 deploy Pipeline 被沙箱拒绝时由它 `approvals approve` |
| [tool-release-maintain](../tool-release-maintain/SKILL.md) | 排障、审计、回滚演练复用本技能的只读命令 |

## 参考文件

- [jenkins-release-endpoints.md](references/jenkins-release-endpoints.md)：Jenkins 2.541.3 上逐项核实过的端点、表单格式与审批页结构。
- [verification.md](references/verification.md)：单测与本地试验台验证记录，以及试验中发现的框架行为。

## 完成判据

- [ ] 每次触发都先把预览给用户看过，确认后带齐必填参数执行；回滚的 `REASON` 非空，修订号与 `release.json.svnRevision` 一致。
- [ ] 挂起审批时只提醒、不代点；没有使用管理员或审批人凭据做发布动作。
- [ ] 失败时读到了具体日志行并告诉用户原因；没有重复触发同一个失败构建。
- [ ] 输出与日志里没有任何令牌。
