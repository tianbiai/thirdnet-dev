---
name: flow-release
description: >
  环节 8·发布。把已交付的改动发出去：先看当前状态，再按场景编排调用发布工具（SVN 提交与发布分支、按环境配置
  交接单、Jenkins 构建与部署、小程序上传、回滚），最后给出发布回执。
  文档与交付完成后要上线、只提交改动、上线前导出配置交接单、线上要热修或回滚时用；
  本技能只做编排与状态汇总，提交、触发、审批的规则以各工具技能为准，不代点审批、不在目标机上执行命令。
license: MIT
metadata:
  version: "1.1.3"
  author: thirdnet
---

# 发布（环节 8）

> **定位**：全栈流程的最后一个环节，也是**发布套的协调入口**。发布动作本身（提交、建分支、导出配置、建 Job、触发构建与部署）都在六个工具技能里，本技能负责三件事：看懂当前状态、按场景决定调用哪个工具、把结果汇成发布回执。**不做**的事：不替用户点审批、不在目标机上执行命令、不持有审批人或管理员凭据。各工具共用的凭据、确认、四眼、密钥规则只在 [shared-rules](references/shared-rules.md) 写全，这里不复述。

## 何时进入

- **流程内**：⑦ 文档与交付完成，交付说明里「发布就绪」一项指向本环节，用户确认要提交或发布时。
- **单独使用**（不必先走 ①–⑦）：把改动提交进 SVN；上线前导出配置交接单；把某个修订号发到测试或正式环境；上传微信小程序；线上热修要切发布分支；发布出问题要回滚；新项目第一次接入发布标准。
- **不在本环节**：日常巡检、审计、备份演练、框架升级 → `tool-release-maintain`（本技能只在发布失败时给出排障入口）；原型分支 `.Proto` / `.Proto.{Feature}` → `tool-prototype`。

## 场景编排

接到请求后先在下表里定位，再用 Skill 工具加载对应工具。「任务 id」与入口技能的任务路由表、`routing.json` 的 `tasks` 一致，发版断言核对。

| 场景 | 任务 id | 说明 |
|---|---|---|
| 把改动提交进 SVN，拿到可发布的修订号 | `svn-release` | 计划 → 用户确认 → 提交；默认从主干发布，发布分支按需建 |
| 线上热修或多版本并行：切发布分支、合回主干、打标签 | `svn-release` | 分支命名、合并、标签的做法只在 `tool-svn-release` 的 svn-conventions |
| 上线前准备配置：生成填写件、查未填项、导出配置交接单 | `deploy-config` | 键清单由 `tool-env-config-extract` 生成，填写件与交接单由 `tool-config-export` 出 |
| 把改动发到测试环境 | `svn-release`、`deploy-config`、`release` | 提交 → 配置就绪 → 构建钉住修订号 → 部署 test；成功的 test 部署留下测试门槛证据 |
| 测试验收后发正式环境 | `release` | 构建 →（构建时配置前端先按 prod 重建）→ 部署 prod → 审批人在 Jenkins 页面点击 → 回执 |
| 发布微信小程序（`appType=miniapp-wechat`） | `release` | 构建 → `upload test` → 项目负责人在小程序后台验证 → `upload prod`；没有部署、没有审批，提审与发布在小程序后台人工完成 |
| 正式发布出问题，要回到上一个版本 | `release-rollback` | Jenkins 回滚 Job；Jenkins 或 Agent 不可用时给目标机应急回滚的命令清单 |
| 新项目第一次接入发布标准 | `deploy-onboard`、`jenkins-admin` | 项目侧脚手架与校验 → Jenkins 侧供给 → 验收 |
| Jenkins 侧供给：插件、凭据、角色、节点、Job、框架版本、环境清单 | `jenkins-admin` | 管理员凭据；写操作先展示计划与差异，确认后执行 |
| 平时的巡检、审计、备份恢复演练、框架升级、排障 | `release-maintain` | 不是发布动作；审计只看 Jenkins 构建记录，目标机只出清单 |

一次完整的发布按「步骤」的 Step 0–8 走（小程序组件走 Step 0–4、4b、8）；只做其中一段（只提交、只导出交接单、只回滚）时，从对应的那一步开始，回执里没做的项如实写「未做」。逐场景的完整做法与排障速查见 [scenarios](references/scenarios.md)。

## 前置条件

- **项目已接入发布标准**：`ci/release-manifest.json`（项目、组件、默认分支、Job 名）、`deploy/project.json`、`ci/Jenkinsfile[.<component>]` 齐全。没有就先走「新项目第一次接入发布标准」场景（`tool-deploy-standard` 生成，`tool-jenkins-admin` 供给），再回到本环节。
- **Jenkins 侧已供给**（一次性，管理员做）：必需插件与脚本批准、SVN 只读凭据、每个组件的 Job（普通组件 build / deploy / rollback，小程序 build / upload）、节点在线、`FRAMEWORK_ROOT` 下有项目钉的框架版本、`inventory/<project>/<env>.json` 环境清单、审批人名单 `RELEASE_APPROVERS` / `RELEASE_ENGINEERS`（小程序还有上传密钥凭据与装了 `miniprogram-ci` 的上传节点）。用 `tool-jenkins-admin` 的 `doctor` 体检。
- **凭据在手**：SVN 客户端能认证；发布账号的 `JENKINS_URL` / `JENKINS_USER` / `JENKINS_TOKEN` 以环境变量或用户级文件提供。任何密钥都不在对话、项目文件、日志里出现。
- **目标机已就绪**（运维做）：`init-target` 已执行、`config/app.env` 按配置交接单落盘、Agent 在线。本技能不检查目标机；发布失败时按 [scenarios](references/scenarios.md) 的排障表给命令，由运维执行。

## 步骤

### Step 0　定位状态（只读，必做）

`node <技能目录>/scripts/release-status.mjs --path <工作副本> [--env test|prod] [--jenkins] [--json]` 一次收齐：是否已接入、SVN 待提交 / 冲突 / 不该入库的文件 / 是否落后远端、目标环境的配置填写件是否填齐、（加 `--jenkins`）各组件最近一次构建与是否有待审批输入，并按「接入 → 提交 → 配置 → 构建 → 发布」给出建议下一步与阻断项。`<技能目录>` 是本技能的目录（`plugins/thirdnet-fullstack/skills/flow-release`，其它技能同理）；Windows / Git Bash 下 `--path` 用 `C:/...` 形式。兄弟脚本不在或凭据没配时，对应一段显示「未检查」和原因，不影响其它段。

- 退出码 `2` 表示有阻断项（冲突、疑似密钥、落后远端、必填配置未填）：先处理，不进入后续步骤。
- 建议下一步只是按顺序推的，以用户要做的场景为准：建议「提交」而用户只想发已有的构建时，先向用户确认要发哪个修订号。
- 刚提交过的工作副本是混合修订号，SVN 一行可能显示「修订号 r6，远端该路径最后改动 r7」：没有「落后于远端」的阻断项就不是落后（`svn update` 一次即可对齐）；要发的修订号以 `tool-svn-release` 提交回报的为准。

### Step 1　提交，拿到修订号

用 Skill 工具加载 `tool-svn-release`：`status` → 忽略规则有缺时先 `ignores ensure` 看计划、确认后 `ignores ensure --yes`（新接入项目的 `config/`、`deploy/` 未入库时 `ignores ensure --yes` 退出码 2 属预期；`commit apply` 会顺带设好它们的 `svn:ignore`，不必先单独提交，之后 `ignores check` 确认齐全——见 [scenarios](references/scenarios.md)「新项目第一次接入」）→ `commit plan` → **把文件清单与提交说明给用户确认** → `commit apply --yes` → 记下修订号 r。工作副本没有改动时，r 取 `status` 显示的修订号。

### Step 2　按需建发布分支

默认从主干发布，不建分支。只有线上热修、多版本并行时才 `branch create`；命名、从哪个修订号切、怎么合回主干见 `tool-svn-release` 的 svn-conventions。分支上后续的提交同样走 Step 1。

### Step 3　配置交接

用 Skill 工具加载 `tool-config-export`：键清单（`deploy/.env.example`）有变化或首次发布时 `gen --env <env>` → **用户在编辑器里填写**填写件 → `check --env <env>`（必填未填退出码 1，不进入部署）→ `handover --env <env>` 导出交接单交给运维。目标机的 `config/app.env` 由运维按交接单落盘；技能只出清单，配置值不在对话里出现。键清单里没有键（纯静态站这类零配置项目）时 `check` 写明「没有配置键」、算配置就绪，不需要填写件与交接单，回执里照实写。

### Step 4　构建

用 Skill 工具加载 `tool-jenkins-release`：`probe` 确认发布账号可用 → `trigger --job <p>-<c>-build --param REVISION=r [--param BRANCH=<分支路径>] [--param BUILD_ENV=<test|prod>] --param REMARK=<变更说明>` 先看预览，用户确认后加 `--yes` → `wait --queue <队列号>` → 得到构建号 N，用 `status` 读构建描述里的 `rev=`，与 r 核对。`BRANCH` 不传时按项目 Jenkinsfile 里填的默认分支检出（接入时按项目 SVN 布局写入），发别的分支必须显式传。`BUILD_ENV`：构建时配置前端（`frontendConfigMode=build-time`）按目标环境填 `test` 或 `prod`（不填构建直接失败）；其它组件不传（`none`），同一个构建号从 test 晋升到 prod。

### Step 4b　小程序：上传代替部署

`appType=miniapp-wechat` 的组件没有目标机，跳过 Step 5–7：构建成功后 `trigger --job <p>-<c>-upload --param PROJECT=<p> --param COMPONENT=<c> --param ENV=test --param BUILD_NUMBER=N`（先预览，确认后 `--yes`）→ `wait` 到成功 → 请项目负责人在小程序后台查看该机器人（test 默认 2 号）上传的开发版本并验证 → 验证通过后 `ENV=prod`（prod 默认 1 号）再上传一次。上传不设审批、不会挂起；构建时注入环境差异的小程序要先用 `BUILD_ENV=prod` 重建再上传 prod。之后的提审与发布由项目负责人在小程序后台完成，回执里写「已上传，待提审」。

### Step 5　部署测试

`trigger --job <p>-<c>-deploy --param PROJECT=… --param COMPONENT=… --param ENV=test --param BUILD_NUMBER=N --param REMARK=…` 先看预览，确认后 `--yes` → `wait --queue <队列号>` 到成功。成功的 test 部署会在 `FRAMEWORK_ROOT/state/test-gate/<p>/<c>/` 留下 `N.test-ok`，这是发正式的测试门槛证据。失败时 `console --tail 60` 读日志，按 [scenarios](references/scenarios.md) 的排障表定位，不重复触发同一个失败构建。

### Step 6　用户验收

健康检查与关键功能由用户或测试在测试环境确认。**用户明确说通过之前不进入正式发布。**

### Step 7　正式发布

- 构建时配置前端（`frontendConfigMode=build-time`）：先在同分支、同修订号上以 `BUILD_ENV=prod` 重建得 N′，门槛按「分支 + 修订号」认 Step 5 留下的证据；其它组件沿用 N。
- `trigger … --param ENV=prod --param BUILD_NUMBER=N …`（先预览，用户确认后 `--yes`）→ `wait --queue <队列号>`：
  - 返回 **10**：Job 挂起在审批。把 `pending-input=<地址>` 告诉用户，**提醒审批人在 Jenkins 页面点击**（技能不代点、不持有审批人凭据；只有名单 `RELEASE_APPROVERS` 里的账号能批，且不能是本次的触发人），再 `wait --job <p>-<c>-deploy --build <n>` 继续等。带 `SKIP_TEST_GATE=true` 时会挂起两次（先由审批人填跳过原因，再主审批），每次返回 10 都提醒一次。审批等待有上限：主审批 2 小时、跳过确认 30 分钟，超时按拒绝处理，Job 以中止结束，要发就重新触发。
  - 返回 `0`：部署完成。用 `status` 读构建描述里的 `approvedBy`，写进发布回执。
  - 返回 `2`：读 `console`；健康检查失败时目标机已自动回到上一版，按回滚路径或排障表处理。
  - 返回 `11`：等待超时，Job 可能还在跑；用 `status` 看现状，再决定继续等还是处理。
- 只发部分目标时加 `TARGETS=<目标名,…>`（名字须与环境清单一致）。`SKIP_TEST_GATE=true` 只在紧急情况下由用户明确提出：审批消息与目标机历史都会留痕，事后补测。

### Step 8　发布回执

按「产出文档」里的回执格式给出本次发布的事实；没做的项写「未做」。

### 回滚路径

1. 用 Step 0（带 `--jenkins`）和 `tool-jenkins-release` 的 `status` 找到要回到的构建号；目标机上当前版与上一版由运维用 `list.sh` 查看（命令见 [scenarios](references/scenarios.md)）。
2. Jenkins 可用：`trigger --job <p>-<c>-rollback --param ENV=… --param BUILD_NUMBER=<历史构建号> --param REASON=<原因>` 先预览，用户确认后 `--yes` → `wait`。prod 回滚在 Jenkins 页面需要确认人点击，同样只提醒不代点。
3. Jenkins 或 Agent 不可用：把目标机应急回滚命令（`<root>/tools/rollback-local.sh`，可选 `--build` / `--reason`）整理成清单交给运维执行；恢复后补记发布记录。
4. 回滚只回滚制品，不回滚数据库结构：含数据库迁移的版本，回滚前先确认备份与兼容性。

## 产出文档

| 产物 | 在哪 | 内容 |
|---|---|---|
| 发布回执 | 对话里，每次发布一段 | 见下表 |
| 配置交接单 | `deploy/config-handover-<env>.md`（`tool-config-export handover` 产出） | 键名、必填 / 敏感 / 沿用标注、填写状态；不含值 |
| 构建与发布记录 | Jenkins 构建记录；目标机历史（`state/<component>-history.jsonl`） | 修订号、参数、审批人、结果——审计与回滚的依据，不另抄 |

发布回执：

| 项 | 写什么 |
|---|---|
| 修订号 | 本次发布的 SVN 修订号 r 与所在分支；`release-N.json` 的 `svnRevision` 与它一致 |
| 构建号 | 发测试的构建号 N；发正式用的是 N 还是按 prod 重建的 N′ |
| 环境与目标 | test 或 prod；`TARGETS` 留空发全部目标时写「全部目标」 |
| 门槛与审批 | 发正式时写门槛依据（取自审批消息或构建描述）与审批人；只发测试或只上传小程序时写「不涉及」 |
| 结果 | 成功 / 失败 / 仍在等待审批（附 Jenkins 地址）；失败写读到的日志行与下一步 |
| 配置 | 本次导出的交接单路径；目标机配置是否已按交接单落盘（由运维确认，未确认写「待确认」） |
| 未做 | 没有提交的改动、没导出的交接单、跳过的验收等，如实写明 |

## 完成判据

- [ ] 发布前跑过 `release-status`，阻断项已处理或如实告知用户
- [ ] 每个写操作（提交、建分支、触发构建 / 部署 / 回滚）执行前给用户看过计划或预览并得到确认
- [ ] 构建的 `REVISION` 等于要发的修订号，`release-N.json` 的 `svnRevision` 核对一致；触发时带齐了必填参数
- [ ] 发正式前有测试门槛证据（或用户明确选择的 `SKIP_TEST_GATE`，回执里写明）
- [ ] 审批只提醒、没有代点；输出与日志里没有任何令牌、口令、配置值
- [ ] 发布回执七项列齐；目标机上的操作只以命令清单形式给出，没有远程执行

## 用到的技能

| 技能 | 关系 |
|---|---|
| `thirdnet-fullstack:tool-svn-release` | 提交、发布分支、合并、标签、发布日志（Step 1、2；用 Skill 工具加载） |
| `thirdnet-fullstack:tool-config-export` | 按环境的配置填写件、未填检查、配置交接单（Step 3） |
| `thirdnet-fullstack:tool-env-config-extract` | 键清单 `deploy/.env.example` 的生成者；配置项有变化时先刷新它 |
| `thirdnet-fullstack:tool-jenkins-release` | 触发、等待、状态、日志、待审批查询（Step 4–8 与回滚路径） |
| `thirdnet-fullstack:tool-deploy-standard` | 新项目接入：脚手架、校验、运维清单（场景「新项目第一次接入发布标准」） |
| `thirdnet-fullstack:tool-jenkins-admin` | Jenkins 侧供给与配置快照（管理员场景） |
| `thirdnet-fullstack:tool-release-maintain` | 发布之外的巡检、审计、备份演练、框架升级；发布失败时的排障参考 |
| `thirdnet-fullstack:flow-deliver` | 上一个环节：交付说明的「发布就绪」一项决定进本环节还是先接入 |

## 参考文件

- [overview.md](references/overview.md)：发布总图——从工作副本到目标机的链路、各步由谁做什么、一次发布留下哪些记录、验证状态。
- [shared-rules.md](references/shared-rules.md)：发布套共用的规则——三档 Jenkins 凭据与 SVN 凭据、写操作确认、四眼、审批不代点、密钥、目标机只出清单。六个工具技能都指向它，不另抄。
- [scenarios.md](references/scenarios.md)：常见场景的逐步做法（只提交、发测试、发正式、热修分支、回滚、新项目接入）与排障速查表。

## 下一步

- 发布成功：回执交给用户，流程到此走完；代码之后又有变更，从对应环节重新进入（轻量改动走 `flow-frontend` / `flow-backend` → `flow-test` → `flow-review` → `flow-deliver` → 本环节）。
- 发布失败或仍挂起审批：按 [scenarios](references/scenarios.md) 的排障表给出下一步；需要回滚走「回滚路径」。
- 发布之外的日常运维（巡检、审计、备份、框架升级）→ `tool-release-maintain`。
