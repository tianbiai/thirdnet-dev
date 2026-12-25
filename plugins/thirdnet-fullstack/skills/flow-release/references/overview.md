# 发布总图

发布要做的事只有一句：**把 SVN 上的某个修订号，变成目标机上正在运行的一个构建号，并留下可审计的记录。** 围绕这一句，本页说明链路上的每一步由谁做什么、一次发布留下哪些记录、哪几条是硬规则、框架与技能怎么分工、验证到了哪一步。逐场景的做法见 [scenarios](scenarios.md)，共用规则见 [shared-rules](shared-rules.md)。

## 链路

```text
工作副本 ─①提交─▶ SVN 修订号 r ─②构建 Job（REVISION=r）─▶ 构建号 N
                                                        应用制品 + 部署包 + release.json（两个 sha256）
                                                                │
                                       ③部署 Job（ENV=test）◀──┤ 成功后留下 N.test-ok（测试门槛证据）
                                                                │
                                       ④部署 Job（ENV=prod）：核对门槛 → 审批（Jenkins 页面）→ 逐目标部署
                                                                │
                                                                ▼
                                       目标机 <root>/releases/ 切换 current，写 state/<component>-history.jsonl
```

| 步 | 谁做 | 用什么 | 留下什么 |
|---|---|---|---|
| ① 提交 | 开发（技能在确认后执行） | `tool-svn-release` | SVN 修订号 r、提交说明 |
| ② 构建 | 开发触发，Jenkins 构建节点执行 | `tool-jenkins-release` → `<p>-<c>-build` | 应用制品、部署包、`release.json`（`svnRevision`、`frameworkVersion`、两个 sha256）、构建记录 |
| ③ 部署测试 | 开发触发，目标机上的 Agent 执行 | `tool-jenkins-release` → `<p>-<c>-deploy`（`ENV=test`） | 目标机上的新版本、`N.test-ok` |
| ④ 部署正式 | 开发触发，审批人在 Jenkins 页面审批 | `tool-jenkins-release` → `<p>-<c>-deploy`（`ENV=prod`） | 审批人（构建描述与目标机历史）、目标机上的新版本 |
| 回滚 | 开发触发（prod 需确认人），或运维在目标机执行 | `<p>-<c>-rollback` 或 `rollback-local.sh` | 目标机历史里的回滚记录 |
| 小程序上传（`appType=miniapp-wechat`） | 开发触发，构建节点执行 | `tool-jenkins-release` → `<p>-<c>-upload`（`ENV=test` / `prod` 只是机器人编号不同） | 微信后台的开发版本；提审与发布在小程序后台人工完成 |

发布前的一次性准备分三块：项目侧 `tool-deploy-standard`（脚手架、校验、运维清单）与 `tool-config-export`（配置填写件与交接单）；Jenkins 与控制器侧 `tool-jenkins-admin`（插件、凭据、角色与审批人名单、全局变量、节点、Job、框架版本、环境清单）；目标机侧由运维按清单做初始化、配置落盘与 Agent 安装（小程序换成上传密钥与上传节点上的 `miniprogram-ci`）。

## 一次发布留下的记录

| 记录 | 在哪 | 谁看 |
|---|---|---|
| 提交说明与修订号 | SVN | 开发、审计 |
| 构建参数（`REVISION`、`BUILD_ENV`、`REMARK`）、结果、控制台日志 | Jenkins 构建记录 | 开发、审计 |
| 审批人与门槛依据 | Jenkins 构建描述、目标机 `state/<component>-history.jsonl` | 审计 |
| 配置交接单（只有键名） | 项目 `deploy/config-handover-<env>.md` | 运维 |
| 发布回执 | 对话 | 用户 |

Jenkins 是构建历史、审批记录与归档制品的权威来源，纳入备份；备份与恢复演练见 `tool-release-maintain`。

## 三条硬规则

- **修订号钉死**：构建时的 `REVISION=r` 写进 `release.json`，之后发测试、发正式都用同一个 r 出来的构建，不重新打包（构建时配置前端例外：同分支同修订号按环境各构建一次）。
- **测试门槛**：prod 只发在 test 上部署成功过的构建（按构建号，或按「分支 + 修订号」）；没有测试环境的项目在环境清单顶层登记 `testGateWaiver`；紧急跳过要审批人填原因并留痕。
- **四眼**：prod 部署的触发人不能是审批人；prod 回滚需要确认，默认允许触发人本人确认（Jenkins 全局变量 `REQUIRES_TWO_PEOPLE=true` 时收紧为双人）。审批人取 Jenkins 全局名单 `RELEASE_APPROVERS`，名单没配时 prod 部署与回滚直接失败；审批等待超过 2 小时（跳过确认与回滚确认 30 分钟）按拒绝处理。

## 框架与技能的分工

- **框架**（`deploy-framework/`，当前 2026.12.3）定规则：四个 Pipeline（构建、部署、回滚、小程序上传）、目标侧部署与回滚脚本、`release.json` 的内容与校验、测试门槛、部署锁、`project.json` 的字段。参数名、校验正则、门槛规则、适配器行为都以框架代码为准。
- **技能套**做编排：状态汇总、计划与确认、调用框架的 Pipeline 与脚本、回执。技能里只放项目模板与校验脚本的副本，并注明对应的框架版本（见 `tool-deploy-standard`）。
- 框架规则不由技能修改；发现文档与代码不一致或疑似缺陷，列出来告诉用户（见 [shared-rules](shared-rules.md)「框架规则」）。

## 验证状态

| 项 | 状态 |
|---|---|
| 各技能脚本单测（假 svn 桩、mock Jenkins、桩兄弟脚本） | 通过（57 条）；命令与用例见各技能的 `references/verification.md` |
| 技能冒烟（2026-12-22：子代理不带上下文、只读各 SKILL.md，在本机临时 SVN 仓库的静态站项目上走「接入 → 提交 → 导出配置」） | 三件事都做成（接入自检通过、两次提交拿到修订号、test 配置 `check` 通过并导出交接单）；暴露 18 个卡点（高 4 / 中 6 / 低 8，其中 2 条是终端环境问题），脚本与文档已按此修订并补单测；**用真实提示语在新会话里触发尚未做** |
| 整条链路在本地试验台（真实 Jenkins 2.541.3 + SVN + 构建节点 + test / prod 目标机，`linux-static`，加小程序示例项目与 `miniprogram-ci` 替身；框架 2026.12.2） | 干净环境重建 `down → up full → pilot all`：121 项断言全部通过——提交 → 分支 → 配置交接 → Jenkins 供给 → 构建 → test 部署 → 环境无关包同构建号晋升 → prod 部署挂起审批 → 名单内账号审批 → prod 回滚与本地回滚 → 小程序上传，另有四条负向用例与同级目录布局；记录见 `tool-jenkins-release/references/verification.md` 与 `deploy-framework/tests/manual/lab/README.md`。2026-12-24 补入自审白名单后从干净环境重建：136 项断言全部通过（新增两条白名单用例）。技能冒烟的修订之后在既有试验台上重跑一遍，120 项全部通过 |
| 审批等待上限 | 机制已实测（1 分钟的替身 Job：到点中止、不能再批准）；框架里的 2 小时 / 30 分钟时长本身没有等到过 |
| 真实的小程序上传、多目标并发抢锁 | 未验证（试验台用替身、单目标） |
| 其它 appType（Docker / systemd / IIS / Windows 服务）、Windows 节点 | 未在试验台验证 |
| 公司真实 Jenkins / SVN 的版本、认证、钩子与网络分区 | 未验证 |
