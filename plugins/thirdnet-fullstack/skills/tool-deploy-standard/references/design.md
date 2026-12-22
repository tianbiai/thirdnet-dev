# 通用前后端发布标准（Jenkins 替代 Octopus）设计

- 日期：2026-12-21
- 状态：已批准（2026-12-21）
- 修订：2026-12-22（去掉具体项目引用；补充 `COMPONENT_DIR`、发布分支与配置交接口径；随框架 2026.12.2 修订审批名单、超时与微信小程序上传，见 §17）
- 适用对象：使用 SVN + Jenkins 的前后端项目；部署目标以 Linux + Docker 为主，少量 Windows 服务器；部署网络既包含 Jenkins 可直连的目标，也包含只能由目标服务器主动访问 Jenkins 的场景

## 1. 背景与意图

当前发布链路是 **Jenkins 编译打包 → 交给 Octopus → Octopus 发布到具体服务器**。Octopus 负责环境（测试/正式）、部署目标、环境变量、发布版本与历史、回滚、审批和到目标机的连接（Tentacle 由目标机主动出站连接 Octopus Server）。Octopus 按节点/目标收费，现决定去掉它，把发布编排收回到已有的 Jenkins。

现场情况：

- 部署目标形态多：Linux（Docker/静态站点/系统服务）为主，也有少量 Windows 服务器（IIS 站点、Windows 服务等）。
- 网络方向不一致：有些目标 Jenkins 能直接访问；有些只能目标机出站访问 Jenkins，Jenkins 无法主动连接目标。
- 允许在目标服务器或目标网络内安装 Jenkins Agent（官方组件，免费）。
- 各项目仍用 SVN 提交源码，Jenkins 已有 Windows 构建节点。

意图：

1. **用 Jenkins 承担原 Octopus 的发布编排职责**：环境选择、部署目标、配置注入、版本记录、测试→正式晋升、审批、回滚、部署历史，全部在 Jenkins 里完成。
2. **抽出一套通用标准**：新项目/新现场按同一套目录约定、配置分层、制品格式、版本规则、部署脚本契约和 Jenkins 作业模板接入，不再每个项目重新设计发布。
3. **兼容两类网络方向**：以 Jenkins inbound agent 替代 Octopus Tentacle 的“目标主动出站”模式；直连目标保留 SSH/WinRM 推送；不能装 agent 的机器提供拉取降级通道。
4. **构建一次、按构建号晋升（环境无关制品）**：同一个制品发布到测试、验收后原样发布到正式，避免“测试测的包和正式上的包不是同一个”；构建时注入环境差异的前端按环境分别构建并记录限制（§7.4）。

成功标准：

- 卸载 Octopus 后，Linux Docker/静态站点项目能在 Jenkins 完成 测试→正式 的发布、审批、回滚与历史查询。
- 只能目标机出站访问 Jenkins 的服务器可以正常发布，不需要开放 Jenkins→目标的入站访问。
- 环境无关制品（后端服务、静态站点等）的同一 `BUILD_NUMBER` 可从测试环境晋升到正式环境；构建时注入环境差异的前端按环境分别构建并在版本记录中写明（§7.4）。服务器上的配置（`.env`/`appsettings.*`/服务环境变量）不随发布包覆盖。
- 任何一次发布失败可自动或手动回到指定历史构建号；发布历史包含构建号、SVN 修订、分支、操作人、结果。
- 密钥/连接串/证书不出现在 SVN、Jenkins Job 配置、构建产物、发布日志中。
- 新增一个项目只需套用模板、填写项目变量、安装 agent 和创建作业，不再改动发布框架。

## 2. 目标、非目标与反目标

**目标**

- 通用的构建/部署/回滚 Pipeline 模板与目标侧部署脚本契约。
- 环境模型（test / prod，可扩展 staging）与每环境独立的目录、配置、数据、端口、Compose 项目名。
- 版本管理：`release.json` + 制品校验和 + 构建号晋升 + 历史 + 保留策略 + 回滚。
- 网络矩阵：inbound agent（主推）、网络区中转 agent、SSH/WinRM 推送、pull-deploy 降级、离线拷贝。
- Octopus 能力对照与迁移路径（试点→并行→下线）。

**非目标（本版不做）**

- 不替换 Jenkins 本身，不替换 SVN。
- 不复刻 Octopus 的全部高级功能（多租户 Tenants、复杂变量作用域/表达式、步骤市场、部署生命周期可视化）；只用“环境 + 目标 + 配置 + 构建号 + 审批 + 历史/回滚”覆盖实际使用部分。
- 不引入 Kubernetes、服务网格、GitOps 或新制品库（是否使用 Docker Registry 见 §8.2，可按现场条件选择）。
- 不自动触发发布：发布始终手动触发；不做提交即自动上正式。
- 不负责业务数据库结构设计；只规定数据库迁移与回滚的边界（§6.6）。
- 不改造各项目业务代码，仅要求配置方式符合环境变量覆盖或独立配置文件。

**反目标（出现即视为方案失败）**

- 把密钥写进 SVN、Jenkins Job 参数/脚本、镜像或发布日志。
- 用“重新打一个包”作为常规回滚手段。
- Jenkins 自动提交/修改 SVN。
- 同一台服务器上测试/正式共用数据目录、Compose 项目名或端口导致互相覆盖。
- 要求目标机开放 Jenkins 主动入站的 SSH/WinRM 端口才能发布。

## 3. 约束与已确认事实

| 项 | 约束/事实 |
|---|---|
| 源码与构建 | SVN + 现有 Jenkins；已有 Windows 构建节点；构建机不要求能访问目标服务器 |
| 目标形态 | 以 Linux + Docker 为主，也有 Linux 静态站点/系统服务；少量 Windows 服务器（IIS/Windows 服务） |
| 网络 | 混合场景：部分目标 Jenkins 可直连；部分只能目标机出站访问 Jenkins。不能假设 Jenkins 能连目标机 |
| Agent | 允许在目标服务器或目标网络内安装 Jenkins Agent（Java，官方免费） |
| 制品库 | 不假设已有 Docker Registry/Nexus；无仓库时需支持 tar 制品在目标机构建瘦镜像或 `docker load` |
| 配置 | 运行时配置必须留在目标服务器并按环境隔离；密钥不进 SVN/Jenkins；前端如使用构建时变量需明确处理（§7.4） |
| 权限 | Jenkins 需要区分“能发测试”和“能发正式/审批”的角色；agent 权限等同部署权限，需最小化 |
| 迁移 | Octopus 下线前可与新流程并行；旧流程、旧目录保留用于回退，稳定后再清理 |
| Jenkins 前提 | 需要支持 Pipeline、WebSocket inbound agent（Jenkins ≥ 2.217）、Copy Artifact、Lockable Resources、RBAC/凭据等插件；允许 Jenkins 管理员安装插件、按需升级 controller 和创建节点。若现场不能升级/装插件，退化为 SSH/TCP 推送或 pull-deploy 并经评审（不影响目标侧脚本约定） |

## 4. 方案比较与选择

考察过三种“去 Octopus 后如何把制品部署到目标机”的做法：

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| **A. Jenkins Pipeline + inbound 部署 Agent + 目标侧脚本（选用）** | 目标机/目标网络区安装 Jenkins inbound agent（WebSocket 主动连 Jenkins）；Pipeline 编排构建、部署、审批、回滚；agent 本地或经 SSH/WinRM 执行目标侧部署脚本 | 天然覆盖“只能目标→Jenkins”的网络；最接近 Octopus Tentacle 体验；发布状态、日志、审批、历史都在 Jenkins；脚本可复用 | 目标机需装 Java + 维护 agent 服务；需把 Job 从 Freestyle 升级为 Pipeline |
| B. 无 Agent 的拉取模式（pull-deploy） | Jenkins 只归档制品；目标机脚本/定时任务用只读 API Token 拉取指定构建号，校验后本地部署 | 目标机不需装常驻 agent；适合安全策略禁止装 agent 的机器 | 轮询有延迟；无实时在线状态/日志；需自己实现请求队列、幂等、并发锁；回滚与审批可见性差 |
| C. Jenkins 直接 SSH/WinRM 推送 | Jenkins 构建节点直接 `ssh`/`winrm` 到目标机推制品并执行脚本 | 无需目标机改动、无 agent | 只适用于 Jenkins 能直连的目标；解决不了目标出站型网络；Freestyle 下审批/编排弱 |

**选择 A**。A 与 B 共用同一套目标侧部署脚本和目录/配置/版本约定：A 解决不了或不允许装 agent 的个别机器降级到 B；C 仅作为 A 中 agent 到最终目标机的传输方式之一（agent 在 Jenkins 网络内、目标不允许出站时）。这样网络差异只影响“制品和执行怎么到目标”，不影响服务器上的部署逻辑。

**其他设计选择（设计者做的决定，可否决）**

- Jenkins 侧使用 **Pipeline（声明式/脚本式均可）**，定义随项目放 SVN（`ci/`），不再用一堆 Freestyle 构建步骤堆命令；审批用 `input`，并发锁用 Lockable Resources。
- **构建 Job 与部署/回滚 Job 分离**，用构建号引用同一制品；测试/正式共用制品，不重新打包。
- 前端不要求改业务代码：默认按 `BUILD_ENV` 分别构建（`<build>-<env>`），运行时 `config.json` 作为可选增强，只有环境无关制品享受同构建号晋升（§7.4）。
- 部署逻辑**与项目代码分层**：可执行框架（Pipeline 模板/适配器）由运维受控并按 `frameworkVersion` 版本化；项目 `deploy/project.json` 声明式配置随该构建归档并冻结，部署/回滚按该构建的 `frameworkVersion` 取对应框架脚本执行（§11.3）；目标机只需一次性安装 agent、目录骨架与应急回滚脚本。
- 目标机目录约定默认 Linux `/opt/apps/<project>/<env>/`、Windows `C:\Apps\<project>\<env>\`，可配置覆盖。
- 历史与保留：Jenkins 侧归档最近 30 个构建（可配）；目标机每组件保留最近 10 个发布（可配，当前版与上一版不删）。
- **部署框架与项目分离**：可执行的 Pipeline 模板、通用适配器、agent/应急脚本放运维受控目录，由运维/Jenkins 管理员维护；项目 SVN 只放声明式部署配置（`deploy/project.json`），减少“能写项目代码就能改生产部署脚本”的风险（§11.3）。
- **前端不要求改业务代码**：构建时通过 `VITE_*` 注入环境差异的前端默认按 `BUILD_ENV` 分别构建（`<build>-<env>`），运行时 `config.json` 作为可选增强；只有环境无关制品才享受同构建号晋升（§7.4）。
- **正式发布策略**：prod 部署默认强制校验“同一构建号已有成功的 test 部署记录”；紧急跳过需显式 `SKIP_TEST_GATE=true` + `REASON` 并由审批人确认留痕（§6.3、§11.2）。
- **审批**：prod 部署要求四眼（触发人与审批人不能是同一人）；prod 回滚需要 `input` 确认但允许触发人本人确认，以缩短故障恢复时间（可在模板中改为四眼）（§11.2）。
- **Jenkins 可用性**：Jenkins 是发布记录与归档的权威来源，必须纳入备份；目标机保留当前/上一版制品与固定版应急回滚脚本，可在 Jenkins 或 agent 不可用时本地回滚（§14.1）。

## 5. 总体架构

```
开发提交 SVN
    │
    ▼
Jenkins Controller（Pipeline 编排 + 制品归档 + 审批 + 历史）
    ├─ 构建 Job（Windows 构建节点）
    │    检出 BRANCH/REVISION → 测试 → 打包 → release.json + sha256 → 归档
    │
    ├─ 部署 Job（参数 ENV=test|prod + BUILD_NUMBER）
    │    ├─ 测试环境：直接执行
    │    └─ 正式环境：input 人工审批 → 执行同一 BUILD_NUMBER
    │
    └─ 回滚 Job（ENV + 历史 BUILD_NUMBER + REASON）

制品/指令流向（按目标网络二选一或并存）：
  ① 目标机能出站访问 Jenkins（含只能出站的网络）
     Jenkins ←── HTTPS/WebSocket 443 ── inbound agent（目标机 / 网络区中转机）
                                              │ 本地执行 / SSH / WinRM
                                              ▼
  ② Jenkins 能直连目标、目标不能出站或不能装 agent
     Jenkins 部署节点 ── SSH / WinRM ──► 目标机执行本机部署脚本（或 pull-deploy 降级）

目标服务器（每环境独立目录）
  deploy 定义 + 按环境配置(config) + 制品(incoming) + 发布版本(releases/镜像 tag)
  + 数据(data) + 状态(state/history) + 日志(logs)
```

角色分工：

| 角色 | 职责 |
|---|---|
| Jenkins Controller | 运行 Pipeline、管理凭据与权限、归档制品、记录构建历史与审批人、调度到 agent/节点 |
| 构建节点 | 检出 SVN、编译/测试/打包、生成 `release.json` 与 `sha256`（Windows 或 Linux 均可，按项目需要） |
| 部署 Agent | 位于目标机或目标网络内，出站 WebSocket 连 Jenkins；执行目标侧部署脚本或经 SSH/WinRM 操作目标 |
| 目标机部署脚本 | 按适配器类型执行“校验→备份/准备→切换→健康检查→写历史→失败回滚”，不含密钥 |
| 目标机环境配置 | 每环境独立的 `.env` / `appsettings.<Env>.json` / 服务环境变量 / IIS 配置，运维维护，限制权限 |

## 6. 发布模型与流程

### 6.1 原则

1. **构建一次、按构建号晋升（环境无关制品）**：Jenkins `BUILD_NUMBER` 是不可变版本；后端服务、运行时配置的静态站等环境无关制品，测试环境与正式环境引用同一个构建号的归档制品，不重新编译/打包。构建时注入环境差异的前端是例外：按 `BUILD_ENV` 分别构建并标记 `<build>-<env>`（§7.4），测试与正式验证同一源码修订但产物不同。
2. **分支/修订只决定源码，环境只决定部署目标与配置**。分支不隐含环境；正式配置永远来自正式服务器本机，不随分支或制品变化。
3. **组件独立发布**：API、前端静态站点、桌面端产物等按组件分别构建/部署/回滚；有依赖时约定顺序（先兼容 API、后前端）。
4. **每次部署可回滚**：部署前记录当前生效版本；切换后健康检查失败自动切回上一版，并让 Jenkins 任务失败。
5. **手动发布**：生产发布必须人工触发，正式环境增加审批关口；不做提交即发布。

### 6.2 标准流程

```
1. 开发按 SVN 约定提交源码（含 ci/、deploy/ 变更）
2. Jenkins：<project>-<component>-build
   参数：BRANCH（SVN 路径/分支，默认值按项目 SVN 布局填好）、REVISION（默认 HEAD）、REMARK（可留空）、
         BUILD_ENV（构建时配置的前端必选 test/prod，选 none 直接失败；其他组件不需要）
   步骤：干净检出 → 还原实际 SVN 修订号 → 编译 → 测试 → 产物校验
         → 生成 release.json / sha256 → 归档制品、声明式部署配置与框架版本（保留 N 份）
3. Jenkins：<project>-<component>-deploy
   参数：ENV（test/prod）、BUILD_NUMBER（默认最近一次成功构建）、TARGETS（可选）、REMARK
   步骤：填充/校验 BUILD_NUMBER →（prod）测试门槛 → input 审批 → 取对应构建归档 → 校验 sha256
         → 目标机部署脚本 → 健康检查 → 写发布历史
4. 测试环境验证通过后，再次触发 deploy，ENV=prod、BUILD_NUMBER 填同一个构建号
5. 需要回退：<project>-<component>-rollback（ENV、历史 BUILD_NUMBER、REASON）
6. 微信小程序（appType=miniapp-wechat）没有目标机：build 之后由 <project>-<component>-upload
   （ENV、BUILD_NUMBER）用 miniprogram-ci 上传到微信，测试与正式靠 robot 号区分；
   提审与发布在微信公众平台后台人工完成，上传不设审批关口
```

部署 Job 的正式环境审批：

- 在触碰任何目标机之前执行 `input`，消息展示：项目/组件、构建号、分支、SVN 修订、备注、目标环境与目标列表、构建时间、测试门槛结果与 `release.json` 摘要。
- 限制提交人：Jenkins `input` 的 `submitter` 只认账号或安全域里的组，role-strategy 的角色不算；审批人取 Jenkins 全局属性里的名单 `RELEASE_APPROVERS`（逗号分隔的账号），与 `release-approvers` 角色成员保持一致（§11.2）。名单缺失时 prod 部署直接失败，不会变成谁都能点。
- 审批等待有超时（主审批 2 小时，紧急跳过确认与回滚确认 30 分钟，写在 Pipeline 顶部）；未通过审批或超时都按拒绝处理，中止且不改变任何服务器状态。审批人、审批时间进入 Jenkins 构建记录与目标机历史。
- 发布工具只提醒、不代点：发现审批挂起时输出 Jenkins 页面地址后退出，不持有审批人凭据，也不调用 input 的 proceed。

### 6.3 测试/正式环境选择

- 环境是部署 Job 的显式参数 `ENV`，与构建 Job 的 `BRANCH/REVISION` 正交。
- 环境目标清单（inventory：主机、网络区、场景）由运维在受控框架目录或目标机配置中维护，部署时实时读取，不随构建冻结（主机增减与构建无关）；环境配置在目标机 `config/`。
- 建议流程：`test` 验收通过 → 审批 → `prod` 使用**同一个 BUILD_NUMBER**（前端构建时配置的例外见 §7.4）；不允许用“在正式环境选另一个分支重打”绕过测试。
- **测试门槛（默认强制）**：prod 部署 Job 在展示审批前核对测试证据——一次成功的 `ENV=test` 部署会在运维受控目录留下证据文件 `FRAMEWORK_ROOT/state/test-gate/<project>/<component>/<build>.test-ok`（含构建地址、操作人、分支与 SVN 修订号）。认定规则：环境无关制品认**同一构建号**的证据；构建时配置的前端（`release.json.buildEnv=prod`，test 与 prod 是同一源码的两个构建号，见 §7.4）认**分支 + SVN 修订号都相同**的证据。都不满足则拒绝执行并提示先发 test。例外：紧急情况下显式传 `SKIP_TEST_GATE=true` 并由审批人名单（`RELEASE_APPROVERS`）内的账号确认并填写原因，原因写入构建描述与目标机历史（`testGateSkipped`）；确实没有测试环境的项目须在 prod 环境清单顶层登记 `testGateWaiver` 及原因（运维批准），部署 Job 读取后放行并在审批消息显示，否则迁移时必须补建测试环境。证据文件随 `FRAMEWORK_ROOT` 备份，丢失即视为未测试（重新部署 test 即可重建）。

### 6.4 组件形态与发布顺序

| 组件类型 | 构建产物 | 目标部署适配器（§9） |
|---|---|---|
| Linux Docker 服务（API 等） | 镜像 tar 或应用发布包 tar + Dockerfile/compose | `linux-docker` |
| Linux 静态前端 | `dist/` tar 或 zip | `linux-static`（宿主机 nginx）或 `linux-docker` 内的静态服务 |
| Linux 系统服务 | 发布目录 tar（自包含或运行时依赖） | `linux-systemd` |
| Windows IIS 站点（含静态/ASP.NET） | 站点发布包 zip | `windows-iis` |
| Windows 服务 | 服务发布包 zip | `windows-service` |
| 微信小程序 | 构建产物目录（不部署到目标机） | 无；由 `<project>-<component>-upload` 用 `miniprogram-ci` 上传到微信（§6.2 第 6 步） |

接口兼容顺序：一次需求同时改 API 与前端时，按“先发布向后兼容的 API，再发布前端”执行；回滚时先回滚前端引用或按兼容性评估。具体发布顺序写入项目 `deploy/README`。

微信小程序（`appType=miniapp-wechat`）没有目标机，不走“适配器部署到目标机”的模型：构建 Job 产出小程序代码包并归档，`upload` Job 在上传节点用官方 `miniprogram-ci` 上传到微信；测试与正式靠 robot 编号区分（默认 test=2、prod=1，项目可在 `deploy/project.json` 的 `miniapp.robots` 改）。代码上传密钥由项目负责人在小程序后台生成，以 Jenkins 机密文件凭据 `miniapp-upload-<project>-<component>` 保存，不进 SVN、不进聊天、不进日志；上传节点须装 `miniprogram-ci`，且在小程序后台的 IP 白名单内。`miniprogram-ci` 只有上传、预览、构建 npm 等能力，没有提审与发布接口，提审与上线在微信公众平台后台人工完成。

### 6.5 多目标发布

- 一个环境可有多台目标机（同一组件）。默认**逐台顺序发布**：每台部署后立即做健康检查，失败停止后续目标；已成功的机器保留新版本，失败机器自动回滚并让 Job 失败，由运维决定整体回滚或修复后继续。
- 可选并行组（仅对无状态、相互独立的机器）写成 Pipeline 的 `parallel`；同一环境同一组件同一时间只允许一个发布 Job 运行（Lockable Resources 锁 `deploy-<project>-<env>`）。
- `TARGETS` 参数可指定只发布其中几台（用于灰度/单机修复）；为空表示该环境全部目标。

### 6.6 数据库迁移与回滚边界

- 发布失败自动回滚只回滚应用/静态产物，**不回滚数据库结构**。
- 含数据库迁移的发布：部署前必须先备份数据库（项目在部署脚本 `pre_deploy` 钩子中接入或运维手工确认）；开发遵循 expand-contract（先加可空列/新表，删除旧结构放后续版本），禁止破坏性迁移与代码回滚混用同一版本。
- 演练与回滚前确认应用与 schema 的兼容性；不兼容时按“恢复数据库备份”或“修复后向前发布”处理，并写入发布记录。

## 7. 环境、目录与配置

### 7.1 环境模型

- `dev`：开发机本地，不纳入 Jenkins 部署；本地覆盖配置不入库（`svn:ignore`）。
- `test`：测试环境，Jenkins 可直接部署，用于验收。
- `prod`：正式环境，必须审批后部署。
- 可选增加 `staging`，按同一约定扩展。

每个环境拥有独立的一套：

| 资源 | 约定 | 示例 |
|---|---|---|
| 部署根目录 | Linux `/opt/apps/<project>/<env>/`；Windows `C:\Apps\<project>\<env>\` | `/opt/apps/demo/prod` |
| Compose 项目名 | `<project>-<env>` | `demo-prod` |
| 端口/网段 | 每环境独立，不冲突 | prod 8080/172.28.0.0/16；test 18080/172.29.0.0/16 |
| 配置文件 | 部署根 `config/`，权限受限 | `config/app.env` |
| 数据与日志 | 部署根 `data/`、`logs/`，持久卷不随发布删除 | `data/files`、`data/models` |
| 发布状态 | 部署根 `state/` | `state/<component>-history.jsonl` |
| 保留份数 | 每组件独立配置 | 默认 10 |

同一台物理机可以同时承载 test 和 prod（必须目录/端口/Compose 项目/网段/数据目录全部隔离），但推荐正式与测试分机，尤其是数据库、Redis 和持久数据目录。

### 7.2 目标机目录布局

Linux（每环境）：

```
/opt/apps/<project>/<env>/
├─ config/                     # 运维维护，chmod 600；不进 SVN/Jenkins/制品
│  ├─ app.env                  # 环境变量（数据库、Redis、密钥等）
│  └─ <component>.json         # 可选：健康检查地址/额外开关
├─ incoming/                   # 部署 Job 下载的制品、release.json、sha256（临时）
├─ work/                       # 解包、构建瘦镜像等临时目录
├─ releases/<component>/<build>/   # 静态站点/系统服务/Windows 的版本目录
├─ data/                       # 持久数据（上传文件、模型等）
├─ logs/
└─ state/
   ├─ <component>-history.jsonl   # 部署/回滚历史
   └─ <component>-current/        # 当前版本记录（build、路径、镜像 tag、上一版）
```

- Docker 组件的版本由镜像 tag 表示（`<component>:<build>`），`releases/` 下仅存运行记录/摘要和对应构建的部署脚本；静态/系统服务/Windows 使用 `releases/<component>/<build>/` 目录。
- Windows 目录结构一致（`deploy`/`config`/`incoming`/`work`/`releases`/`data`/`logs`/`state`），脚本为 PowerShell。
- 部署脚本不集中堆在目标机：构建归档包含该构建的声明式部署配置（`deploy/project.json`）与 `frameworkVersion`（§11.3）；部署/回滚时由 Job 从运维受控框架目录取对应版本的适配器脚本，连同构建归档里的配置下发到 `work/` 执行，保证脚本与制品版本匹配。目标机一次性安装 Agent（§10）、目录骨架、固定版本的应急回滚脚本 `tools/rollback-local.sh`（或 `.ps1`）以及当前/上一版部署元数据（§14.1）。

### 7.3 配置分层

| 层 | 位置 | 内容 | 维护者 |
|---|---|---|---|
| 公共默认值 | SVN 内项目配置（如 `appsettings.json`、`.env.production` 中非敏感常量） | 端口、路径、非敏感开关；**不得含密码、私钥、连接串** | 开发 |
| 本地开发覆盖 | 开发机 `appsettings.Development.json`、`.env.local`（`svn:ignore`） | 本机数据库/Redis、本地开发密钥 | 开发本地 |
| 环境配置 | 目标机 `config/`（`.env`、`appsettings.Production.json`、服务环境变量、IIS 配置） | 数据库/Redis 连接、JWT/加密密钥、外部服务地址、环境开关 | 运维 |

约定：

- 后端优先走“环境变量覆盖配置文件”：Linux 用 Compose `env_file` / systemd `EnvironmentFile`；Windows 用服务环境变量或 IIS 环境变量/独立配置文件；键名映射（如 `:` → `__`）由项目自身框架处理，模板在 `config/app.env.example` 中列清单。
- 部署脚本切换版本前校验必需配置键存在且非空（缺失即失败，不启动半成品）。
- 配置文件权限：Linux `600`、属主为部署用户；Windows 仅部署服务账号与管理员可读。
- 多项目同机共享配置可选抽到 `/etc/<company>/shared.env`（或 Windows 对应共享配置），项目 `config/app.env` 覆盖；**不同认证/数据边界的项目不共用密钥**。
- SVN 历史中曾出现过的密钥，迁移完成后安排轮换；加密密钥等涉及存量密文的按项目单独评估。

### 7.4 前端构建时配置与运行时配置

前端（Vite 等）若把 API 地址、开关、Basic 凭据等通过 `VITE_*` 在构建时打进 `dist`，不同环境就是不同产物。标准**不要求改造现有业务代码**，按以下规则处理，项目在 `deploy/project.json` 用 `frontendConfigMode` 声明：

- **默认（`build-time`，不改业务代码）**：构建 Job 增加 `BUILD_ENV=test|prod` 参数，按目标环境分别构建；产物版本记为 `<build>-<env>`，`release.json` 记录 `buildEnv`。该类前端**不做跨环境晋升**：测试与正式分别从同一 `BRANCH/REVISION` 构建部署，验收证据是同一源码修订 + 测试构建通过，发布记录必须写明“前端按环境构建”。构建时必须选 `BUILD_ENV`（选 `none` 直接失败，不产出无法部署的包）。构建阶段必须固化产物校验（`.env.production`/环境变量凭据、禁止 dev 凭据、禁止 Mock 泄漏、入口 HTML 存在），校验失败不得归档上传。
- **可选增强（`runtime`，新前端或愿意改造的项目）**：环境差异（API 基地址、环境标识、非敏感开关）放运行时 `config/config.json`，部署到目标机 `config/` 并同源提供给 SPA 启动时加载；构建产物与环境无关，可按同一构建号测试→正式晋升。密钥类值不放前端（前端内联值视为公开）。
- 混合项目按组件分别判断：后端、静态站点页可走同构建号晋升；前端按上述模式之一执行，部署 Job 依据 `release.json.buildEnv` 校验 `BUILD_NUMBER+BUILD_ENV` 与目标 `ENV` 一致（或不涉及环境差异）。

## 8. 制品与版本管理

### 8.1 版本标识与 `release.json`

- 版本标识：`<project>-<component>-b<BUILD_NUMBER>`；同一构建号绑定一个 `svnRevision`、一个制品 `sha256`。
- 每次构建生成 `release.json` 并随制品归档、随部署保存：

```json
{
  "schemaVersion": 1,
  "project": "demo",
  "component": "admin-api",
  "appType": "linux-docker",
  "build": 128,
  "branch": "/trunk",
  "svnRevision": 3467,
  "buildEnv": null,
  "remark": "修复登录验证码",
  "version": "1.4.0",
  "frameworkVersion": "2026.12.2",
  "builtAt": "2026-12-21T10:30:05+08:00",
  "job": "demo-admin-api-build/128",
  "artifact": "admin-api-128.tar.gz",
  "sha256": "<64位十六进制>"
}
```

- `branch`/`svnRevision` 必须是实际检出值，不得把字面量 `HEAD` 当版本；`version` 可选（构建时写出 `build/version.txt`，取一行；没有则留空）。
- `buildEnv`：按环境构建的前端填 `test`/`prod`，环境无关制品为 `null`；`frameworkVersion`：该构建使用的部署框架版本（§11.3）。
- `sha256` 覆盖制品文件；部署 Job 下载后重新计算比对，不一致立即终止。

### 8.2 制品形态与镜像构建位置

Linux Docker 组件按现场条件选一种（在项目 `deploy/README` 声明）：

| 方式 | 做法 | 适用 |
|---|---|---|
| 镜像仓库构建（优先） | Jenkins Linux 构建节点/agent 执行 `docker buildx` 构建目标架构镜像，推送 Registry，tag 为 `<component>:<build>`；目标机 `docker pull` | 有 Registry（如 Harbor/内网 Docker Registry），目标可访问 |
| 目标机瘦镜像构建（预置基础镜像） | Jenkins 只做 `dotnet publish`/`npm run build` 等产出 tar；目标机用预置基础镜像 `COPY` 构建（或直接跑），不需要 Registry 和 Jenkins 装 Docker | 目标是 ARM64、无 Registry、构建机为 Windows |
| 离线镜像 tar | 在可构建机器完成 `docker save`，镜像 tar 作为制品归档；目标机 `docker load` | 目标机不能访问 Registry 且不适配瘦镜像 |

无论哪种方式，对外版本标识都是构建号；目标机只改“当前构建号”这一处，失败可切回上一构建号。

### 8.3 发布历史与保留

- Jenkins 侧：每次构建保留参数、控制台日志、归档制品（含 `release.json`、`sha256`、部署脚本），默认保留最近 30 次成功构建（可配）；每个部署/回滚 Job 的构建记录包含目标环境、构建号、审批人、结果。
- 目标机 `state/<component>-history.jsonl`：每次部署/回滚追加一行：

```json
{"time":"2026-12-21T10:30:05+08:00","action":"deploy","component":"admin-api","env":"prod","build":128,"prevBuild":127,"svnRevision":3467,"branch":"/trunk","operator":"jenkins","approver":"zhangsan","result":"success","remark":"..."}
```

- 保留：目标机每组件保留最近 10 个发布（`KEEP_RELEASES` 可配），**当前生效与上一版永不自动删除**；Docker 旧镜像 tag 清理时同样跳过当前与上一版；清理前检查磁盘余量。
- `list-releases` 命令/脚本输出最近历史与当前生效构建号，供发布前确认与回滚选择。

### 8.4 回滚策略

回滚 = 让一个历史构建号重新生效，不是重新打包：

1. **优先**：目标机本地仍保留该构建号的制品（镜像 tag / `releases/<build>`）→ `rollback` 脚本切换并健康检查。
2. **本地已清理**：从 Jenkins 对应构建归档重新下载同构建号制品（含同版部署脚本），按原构建号重新部署；历史仍可追溯。
3. **最后兜底**：Jenkins 用原 `BRANCH + REVISION` 重新构建（得到新构建号）。仅在 1、2 都不可用时使用，使用前确认数据库备份与 schema 兼容性。

回滚脚本必须：校验目标构建存在 → 记录当前版本 → 切换 → 健康检查 → 失败保持/切回原版本并非 0 退出 → 成功写历史。

## 9. 目标形态适配器（部署脚本契约）

所有适配器遵循同一命令行契约与退出码约定，Jenkins Pipeline 不直接拼各项目的部署命令：

```text
deploy.sh   --project <p> --env <e> --component <c> --build <b> --artifact <path> --release-json <path>
rollback.sh --project <p> --env <e> --component <c> --build <b> --reason <text>
list.sh     --project <p> --env <e> --component <c>
```

- 公共库函数：参数解析、目录锁（防同机并发部署）、配置校验、历史记录、健康检查重试、保留清理、原子切换（临时名→改名/`mv -Tf`）。
- 选择适配器由构建归档内 `deploy/project.json` 的 `appType` 决定，模板提供以下五种（Windows 使用同名 `.ps1`）：

| 适配器 | 关键行为 |
|---|---|
| `linux-docker` | 校验/加载镜像或构建瘦镜像 → 确认 `config/app.env` 与 compose 配置 → 记录旧 tag → 更新 compose 环境中的 tag（原子写） → `docker compose up -d --no-deps <service>` → 健康检查（容器 healthcheck 或 curl）→ 失败恢复旧 tag 重建 → 成功清理旧镜像并写历史 |
| `linux-static` | 制品解包到 `releases/<component>/<build>/`（先临时目录再改名）→ 校验 `index.html` → 原子切换软链 `current` → 通过本机 nginx/HTTP 验证 200 → 失败切回旧软链 → 清理旧版本目录 |
| `linux-systemd` | 解包版本目录 → 校验必需配置 → 切换 `current` 软链 → `systemctl restart <unit>` → 健康检查 → 失败切回并重启旧版 |
| `windows-iis` | 解压到 `releases\<component>\<build>\` → 校验 `web.config`/入口文件 → 停止或暂停 AppPool（必要时 `app_offline.htm`）→ 切换站点物理路径/目录联接 → 启动 AppPool → HTTP 健康检查 → 失败恢复旧路径并启动 |
| `windows-service` | 解压到版本目录 → 停止服务 → 切换 `current` 目录联接/路径 → 启动服务 → 健康检查（HTTP/进程/自定义命令）→ 失败恢复旧目录并启动旧版 |

- 健康检查：`deploy/project.json` 中声明默认 URL/命令与超时（目标机 `config/` 可覆盖，如 Linux Docker 用 `/health/ready`，静态站点校验入口页 200，Windows 用站点 URL/服务状态）；失败重试有次数与间隔，超时判失败。
- 锁与幂等：目标目录锁文件 + Jenkins Lockable Resources 双层防并发；重复部署同一个构建号允许但记录为 no-op/重试；**不执行 `docker compose down -v` 等破坏数据卷的动作**。
- 前置/后置钩子（可选）：`pre_deploy`（如数据库备份确认、配置检查）、`post_deploy`（刷新缓存、通知）；钩子失败按部署失败处理。
- 数据目录与版本目录分离：`data/`、`logs/`、`config/` 永不随发布删除/覆盖；部署脚本禁止对测试/正式环境共用目录做任何猜测，必须使用 `--env` 对应的根目录。

## 10. 网络与部署 Agent

### 10.1 Jenkins Agent 说明

- Agent 是 Jenkins 官方组件（旧称 slave/node），随 Jenkins 发行，不收费；inbound agent 从目标机主动连接 Jenkins controller（`agent.jar`，`-webSocket` 模式），只需目标机能出站访问 Jenkins 的 HTTP/HTTPS 地址（通常 443），**不需要 Jenkins 反向入站访问目标机，也不需要开放 50000 端口**。
- Java 版本需与 Jenkins controller 要求匹配（当前 LTS 通常要求 Java 17 或 21）；Agent 升级与 controller 升级同步规划。
- 部署方式：
  - Linux：安装 Java + `agent.jar`，用 systemd 服务运行（`-url <jenkins-url> -webSocket -secret <secret> -name <node-name> -workDir /var/lib/jenkins-agent`）；也提供官方 `jenkins/inbound-agent` 容器镜像。容器方式若需操作宿主机 Docker，必须挂载 `/var/run/docker.sock` 与部署目录，权限等同宿主机 root，需评估后使用（也可直接在宿主机装 systemd agent）。
  - Windows：Java + `agent.jar`，用 WinSW/NSSM 注册为 Windows 服务，使用专用服务账号运行。
- Agent 节点通过标签（label）区分：`agent=deploy`、`os=linux|windows`、`zone=<网络区>`、`target=<主机名>`、`project=<项目>`。节点密钥（secret）只保存在目标机本地权限受限的配置中，不进 SVN/文档/Job 参数。

### 10.2 网络场景矩阵

| 场景 | Jenkins→目标 | 目标→Jenkins | 推荐执行方式 |
|---|---|---|---|
| 1. 常规（目标可出站） | 可达或不可达 | 可达（HTTPS/443） | **inbound agent 直接装在目标机**（首选）；Pipeline 在该 agent 上本地执行部署脚本 |
| 2. 目标不能出站、Jenkins 能连目标 | 可达 | 不可达 | 在 Jenkins 网络内的部署节点/agent 上通过 SSH（Linux）/WinRM（Windows）推送制品并执行目标机脚本；目标机不装 agent；需容器/脚本执行权限与密钥由 Jenkins 凭据管理 |
| 3. 目标网络整体只能出站，且目标机不能装 agent | 不可达 | 网络区内可达 Jenkins | **网络区中转 agent**：在目标网络内选一台常驻机装 inbound agent，由它通过内网 SSH/WinRM 操作区内目标机（目标机只需内网可达） |
| 4. 目标能出站但不能装常驻 agent | 可达或不可达 | 可达 | **pull-deploy 降级**：Jenkins 归档制品；目标机定时任务/手动执行拉取脚本，用只读 Jenkins API Token 下载指定构建号，校验 sha256 后执行本地部署脚本；配套“发布请求”Job 与幂等去重（§10.4） |
| 5. 双向隔离（无网络） | 不可达 | 不可达 | 离线介质/跳板机拷贝制品与 `release.json`、sha256，人工校验后在目标机执行部署脚本；全程记录发布单号与校验值 |

- 同一个项目可以混合使用多种场景：例如主要服务器装 inbound agent，个别加固服务器走 SSH 推送，隔离区走离线拷贝。
- 网络最小化：agent 只需出站访问 Jenkins 地址（及镜像仓库/构建源，按需）；SSH/WinRM 只从部署节点到目标机；不接受 Jenkins 主控直连公网目标。
- 代理/证书：目标机需能校验 Jenkins HTTPS 证书；如需经过企业代理，在 agent 启动参数/JVM 参数中配置代理，不走明文认证。

### 10.3 部署节点/Agent 权限

- Agent 使用专用系统账号运行，加入 `docker` 组或配置最小化 sudo 规则（仅允许部署脚本与 compose 命令）；Windows 服务账号仅授予部署目录、AppPool、目标服务控制权限。
- Agent 能执行部署即拥有对应目标的应用控制权，Jenkins controller 对其有完全信任：限制 Jenkins 登录权限与项目权限，agent 密钥定期轮换，离线下线及时删除节点。
- 部署脚本内不写死密码：环境配置读 `config/`，Jenkins 凭据只用于 Jenkins API、SSH/WinRM 密钥与 agent secret。

### 10.4 pull-deploy 降级细节（场景 4）

- 运维/发布人在 Jenkins 触发一个“发布请求”Job（参数：项目、组件、环境、BUILD_NUMBER、REASON），只记录请求并归档 `request.json`；或将构建号写入约定的请求文件。
- 目标机 `pull-deploy` 脚本（systemd timer 或 Windows 计划任务周期执行，或由管理员手动触发）：
  1. 用只读账号 API Token（保存在目标机 `config/`，权限 600）查询/下载指定构建的归档制品；
  2. 校验 `sha256`、`release.json` 的项目/组件/构建号一致；
  3. 获取/使用同构建部署脚本，执行部署与健康检查；
  4. 用本地状态文件去重（同一请求只执行一次）并加锁防止并发；执行结果写历史并能让 Jenkins 看见（例如回写一个结果 Job 或状态文件）。
- 该通道只作为 agent 不可用时的兜底，不作为默认方案；Jenkins 侧仍需保留同样的审批与审计。

## 11. Jenkins 作业与权限

### 11.1 作业结构

每个项目在 Jenkins 下有独立文件夹/视图（如 `<project>`），每个组件按类型有两到三个 Pipeline Job（Job 名是固定约定，发布工具与 doctor 都按它核对）：

| Job | 参数 | 运行节点 | 作用 |
|---|---|---|---|
| `<project>-<component>-build` | `BRANCH`（默认值按项目 SVN 布局填好）、`REVISION`（默认 `HEAD`）、`BUILD_ENV`（构建时配置的前端：test/prod）、`REMARK`（可留空） | 构建节点（Windows/Linux，按项目） | 检出、测试、打包、生成元数据并归档；不部署 |
| `<project>-<component>-deploy` | `ENV`（test/prod）、`BUILD_NUMBER`、`TARGETS`（可空）、`REMARK`、`SKIP_TEST_GATE`（仅紧急） | 部署 Agent/节点（按 ENV 目标） | 取归档、校验、测试门槛检查、prod 审批、调用适配器部署 |
| `<project>-<component>-rollback` | `ENV`、`BUILD_NUMBER`（目标历史构建）、`REASON` | 部署 Agent/节点 | 回滚到历史构建号并健康检查 |
| `<project>-<component>-upload`（仅 `miniapp-wechat`，代替 deploy 与 rollback） | `ENV`（test/prod）、`BUILD_NUMBER`、`REMARK` | 上传节点（默认标签 `build`，全局变量 `MINIAPP_UPLOAD_AGENT_LABEL` 可改） | 取构建归档、校验、用 `miniprogram-ci` 上传到微信；不设审批、不走测试门槛 |

- Pipeline 定义分层存放：项目构建 Pipeline 在项目 SVN `ci/Jenkinsfile`（只负责检出、测试、打包、归档并携带声明式配置版本）；部署/回滚使用运维受控框架目录里的通用模板 Pipeline（§11.3），项目声明式配置取自构建归档的 `deploy/project.json`，环境目标清单与 `config/` 在部署时实时读取。
- 多组件同库：一个 SVN 检出根里有多个可发布组件时，每个组件在自己的子目录放一份 `deploy/project.json`（及自己的 `deploy/runtime/*`），各有一份构建 Jenkinsfile；构建 Jenkinsfile 的 `COMPONENT_DIR` 指出本组件所在子目录（空 = 检出根就是组件），`project` / `component` / `appType` / `frameworkVersion` 仍只取自 `deploy/project.json`。根组件用 `ci/Jenkinsfile`，其余组件用 `ci/Jenkinsfile.<component>`（Job 的 Script Path 指过去），每个组件各有一套 Job。
- 构建 Job 检出指定 `BRANCH`/`REVISION` 的全新副本（不用残留工作区）；记录实际修订号；部署/回滚不重新编译。
- 部署 Job 获取归档制品方式：优先 Copy Artifact 插件按 `BUILD_NUMBER` 取对应构建的归档；不可用时用 Jenkins REST 下载归档 + 只读 API Token（凭据由 Jenkins Credentials 管理）。
- 并发：Lockable Resources 锁 `deploy-<project>-<env>`；同环境同组件串行；同一时间只允许一个部署触碰同一目标机。构建 Job 可并行但归档保留需考虑磁盘。

### 11.2 Jenkins 权限与审批规则

- 角色（Role-based Authorization Strategy 或等价 RBAC），决定谁能登录、能触发哪些 Job：
  - `developers`：触发构建 Job、查看日志与制品；不能触发或审批 prod 部署；
  - `test-deployers`：可触发 test 部署与查看；
  - `release-engineers`：可触发 test/prod 部署与回滚；
  - `release-approvers`：prod 部署审批（可与 `release-engineers` 有交集，但审批人不能是该次构建的触发人）；
  - `ops`/Jenkins 管理员：节点、凭据、受控框架目录、权限与备份。
- **审批人名单**：角色只决定能不能触发 Job；Jenkins `input` 的 `submitter` 不认 role-strategy 角色（只认账号或安全域里的组，Jenkins 自带用户库没有组），所以审批人取 Jenkins 全局属性里的名单 `RELEASE_APPROVERS`（逗号分隔的账号；接了 LDAP/AD 时可填组名），`RELEASE_ENGINEERS` 是发布工程师名单。名单由 `tool-jenkins-admin` 的 `roles ensure` 随角色成员一起写入并保持一致，`doctor` 负责比对；prod 部署/回滚在名单缺失时直接失败。
- **prod 部署审批（默认四眼）**：Pipeline 先校验测试门槛（§6.3），再执行 `input`；`submitter` 取 `RELEASE_APPROVERS`；Pipeline 读取触发人（构建原因里的 `UserIdCause`）与 `input` 的 `submitterParameter` 返回的审批人（`APPROVED_BY`），两者相同则拒绝并要求另一审批人；取不到审批人身份时拒绝。审批消息展示：项目/组件、构建号、目标环境、备注与测试门槛结果。等待 2 小时未处理按拒绝处理。审批人与时间写入构建记录和目标机历史。
- **prod 回滚审批**：默认同样有 `input` 确认（防误操作），但不强制四眼——名单内的触发人可本人确认，以缩短故障恢复时间（确认人取 `RELEASE_ENGINEERS` 与 `RELEASE_APPROVERS` 的并集，等待 30 分钟）；组织需要时可在框架配置中开启“回滚也四眼”（环境变量 `REQUIRES_TWO_PEOPLE=true`）。回滚不走测试门槛。
- **紧急跳过测试门槛**：只在审批阶段由 `RELEASE_APPROVERS` 名单内的账号在单独一张确认表单里确认 `SKIP_TEST_GATE=true` 并填写跳过原因（必填，等待 30 分钟），之后仍要走主审批；构建记录与目标机历史标记 `testGateSkipped` 与确认人。没有测试环境的项目在环境清单顶层登记 `testGateWaiver`（原因，运维批准），部署 Job 读取后放行并在审批消息显示 `passed (testGateWaiver: <原因>)`。
- Jenkins 凭据只放：SVN 只读账号、SSH/WinRM 私钥、Jenkins 只读 API Token（测试门槛查询、pull-deploy 用）、Agent secret（目标机本地）、微信小程序代码上传密钥（机密文件凭据 `miniapp-upload-<project>-<component>`，只绑定给 upload Job 的上传步骤）；**其余应用密钥永不进 Jenkins Credentials 或 Job 参数**。
- 构建节点/部署 agent 不共享管理员密码；不同环境可用不同 Jenkins 文件夹权限隔离。

### 11.3 部署框架层、项目配置层与版本冻结

**分层（解决“谁能改生产执行逻辑”）**

- **框架层（可执行）**：构建/部署/回滚/小程序上传 Pipeline 模板、通用适配器脚本、`write-release-meta`、`miniapp-upload`、Agent/应急回滚安装脚本。放在运维受控的 SVN 目录或独立运维仓库（如 `ops/deploy-framework/`，带版本标签 `2026.12.2`），只有 Jenkins/运维管理员可写；项目开发只读。框架升级走运维评审并保留旧版本标签。
- **项目层（声明式）**：项目 SVN 的 `deploy/project.json`（`project`、`component`、`appType`、`frontendConfigMode`、健康检查、保留份数、`frameworkVersion` 等声明式配置）与 `deploy/README.md`。**项目库不允许放可执行部署逻辑**（避免“能提交代码就能改生产部署脚本”）；确有项目特有钩子需求时，由运维评审后放入框架层受控 hooks 目录，并在审批消息中展示对应版本。
- **环境配置**：目标机 `config/`（密钥、连接串，实时读取，不打包、不上传）与运维维护的环境目标清单 `inventory/<project>/<env>.json`（主机、网络区、场景，实时读取，不随构建冻结）。
- 项目构建 Pipeline 位于项目 SVN `ci/Jenkinsfile`，它只做源码检出、测试、打包、归档；部署/回滚用框架层模板。审批消息展示 `frameworkVersion` 与 `deploy/project.json` 校验和，任何一层变更对审批人可见。

**冻结与读取规则**

| 内容 | 存放 | 何时确定 | 部署/回滚时使用 |
|---|---|---|---|
| 应用制品、`release.json`、`sha256` | Jenkins 构建归档 | 构建时生成并冻结 | 按 `BUILD_NUMBER` 取用 |
| 项目声明式配置 `deploy/project.json` | 项目 SVN | 构建时复制进归档并计算校验和 | 使用该构建归档里的版本（改配置需新构建，历史构建行为可复现） |
| 部署框架（Pipeline、适配器） | 运维受控目录，带版本标签 | 项目配置声明 `frameworkVersion`，构建时写入 `release.json` | 按该构建的 `frameworkVersion` 取对应版本执行；旧版本标签保留，保证旧构建可部署/可回滚 |
| 环境配置 `config/`（密钥、连接串） | 目标机 | 运维随时维护 | 实时读取，永不随发布覆盖 |
| 环境目标清单 `inventory/<project>/<env>.json` | 运维受控/目标机配置 | 运维随时维护 | 实时读取 |
| 健康检查定义 | 项目声明式配置（可被目标机 `config/` 覆盖） | 随 `deploy/project.json` 冻结 | 按该构建归档配置执行 |

- 框架缺陷修复 = 发布新 `frameworkVersion` → 项目显式改 `deploy/project.json` 中的 `frameworkVersion` → 重新构建并走测试/审批；不会静默替换已构建版本的执行脚本。
- 回滚到旧构建时：若目标机本地保留该构建的版本目录/镜像与元数据，用目标机应急/回滚脚本按记录切换；若需从 Jenkins 重新拉取，则部署 Job 使用该旧构建归档中的 `frameworkVersion` 与项目配置执行。

### 11.4 需要的 Jenkins 插件（最小集）

- Pipeline（workflow-aggregator）、Subversion（已有）、Credentials Binding、Copy Artifact（或降级为 REST 下载）、Lockable Resources、Role-based Authorization Strategy、Timestamper（可选）。
- 小程序上传不靠 Jenkins 插件：上传节点执行 `npm install -g miniprogram-ci`（或用全局变量 `MINIPROGRAM_CI_HOME` 指向已装好的目录）。
- 不需要为发布安装 Publish Over SSH（仅在“Jenkins 直连目标 SSH 推送”场景需要 SSH 相关插件/内置 ssh 步骤）。
- 若现有 Jenkins 版本过旧，开工前确认能运行 WebSocket inbound agent（Jenkins 2.217+ 支持 WebSocket；更老的需升级或走 SSH/TCP 方式）。升级 Jenkins、安装插件、配置节点/凭据属于本方案实施前置工作，由 Jenkins 管理员确认（§15.1）。

## 12. SVN 工作流

- 源码、`ci/Jenkinsfile`（构建 Pipeline）、`deploy/project.json`（声明式部署配置）与 `deploy/README.md` 随项目提交到 SVN；可执行部署框架、适配器脚本、环境清单（inventory）由运维在受控目录维护，不随项目库分发；环境密钥与本地开发配置不入库（`svn:ignore`）。
- 多组件同库时，每个组件在自己的子目录放 `deploy/project.json`，根组件用 `ci/Jenkinsfile`，其余组件用 `ci/Jenkinsfile.<component>`；构建 Jenkinsfile 的 `COMPONENT_DIR` 指向组件子目录。项目可提供 `ci/release-manifest.json`（项目、组件、SVN 地址、默认分支、Job 名与各 Jenkinsfile 路径），供发布工具创建 Jenkins Job 时读取，不进部署包。
- 提交遵守项目现有约定：按路径提交、日志简洁（若通过 `-F` 传日志文件，注意项目/服务器 pre-commit 对末尾换行等的限制，如仓库 CLAUDE.md 所述）；提交信息可包含需求/缺陷编号。提交前先列出待提交文件、变更类型、密钥扫描结果与提交说明，经确认后由发布工具执行 `svn commit` 并回报修订号；合并后的提交同样先确认。
- 发布准备由开发完成（版本号、变更说明、构建所需非敏感配置），**Jenkins 不修改/提交 SVN**。
- 版本记录以 `release.json` 中的 `svnRevision + branch + BUILD_NUMBER + sha256` 为准；如需 SVN tag 作为源码快照，由发布负责人在 SVN 执行 `svn copy` 到 tags 目录（可选，不阻塞发布，不在 Jenkins 内自动执行）。
- 分支：`BRANCH` 参数按项目 SVN 布局传路径/分支名，`REVISION` 默认 `HEAD` 也可填具体修订号；同一个构建号晋升测试→正式时不再切换源码分支。发布分支按需创建（平时从主干固定修订号构建；需要多版本并行或线上热修时再切分支，修复在分支上做完再合回主干），命名与布局见发布工具技能的 SVN 约定（`tool-svn-release/references/svn-conventions.md`）。

## 13. 首次接入与 Octopus 迁移

### 13.1 新项目接入步骤

1. 选择组件类型与适配器（`linux-docker`/`linux-static`/`linux-systemd`/`windows-iis`/`windows-service`，微信小程序选 `miniapp-wechat`）；从模板复制 `ci/Jenkinsfile`（构建）和 `deploy/project.json`（项目名、组件、`appType`、`frontendConfigMode`、健康检查、保留份数、`frameworkVersion`）到项目；运维在受控框架目录登记环境目标清单 `inventory/<project>/<env>.json`（环境→目标/网络区/场景，非密钥）。
2. 目标服务器准备脚手架：选择网络场景（§10.2），安装 inbound agent（systemd/WinSW/容器）并打标签；创建 `/opt/apps/<project>/<env>/`（或 Windows 对应目录）骨架；初始化 `config/` 配置并设权限（从旧环境配置迁移值，密钥沿用或按计划轮换）。
3. Docker 组件确认基础镜像（在线 pull 或离线 load）与镜像来源方式（Registry/瘦镜像/离线 tar）。
4. Jenkins 按组件类型创建 Pipeline Job（发布工具从项目清单生成，不手工建），配置 SVN 地址、参数、节点标签、凭据与权限。
5. 运行 build → deploy test → 验证健康与业务 → 审批 deploy prod（同一构建号）→ 验证回滚（rollback 到上一构建号）→ 记录基线。小程序组件改为 build → upload test → 在微信后台查看上传的开发版本并验证 → upload prod。
6. 将项目部署/发布说明写入项目 README 或运维手册。

### 13.2 Octopus 迁移路径

1. **盘点**：列出 Octopus 中项目、环境、部署目标（服务器与角色）、变量作用域、部署步骤与脚本、生命周期/审批、保留策略；标出每台目标的网络方向与是否允许装 agent。
2. **能力对照**：

| Octopus 能力 | 本标准的替代 |
|---|---|
| Projects / Releases | Jenkins 项目的构建 Job + `BUILD_NUMBER` + `release.json` |
| Environments（test/prod） | 部署 Job 参数 `ENV`；每环境独立目录/配置/数据/端口 |
| Deployment Targets / Roles | Jenkins Agent 标签/目标清单（§10） |
| Project Variables / 作用域 | 目标机 `config/` 每环境配置文件（§7.3） |
| Deployment Process / Steps | 仓库 `deploy/` 适配器脚本 + Pipeline 调用（§9） |
| Lifecycle / 手工审批 | 测试部署后，prod 部署 Job 的 `input` 审批 + RBAC（§11.2） |
| Deployment History / Retention | Jenkins 构建记录与归档 + 目标机 `state/history.jsonl` + 保留策略（§8.3） |
| Rollback | `rollback` Job + `rollback.sh`（§8.4） |
| Tentacle（目标主动连接） | Jenkins inbound agent（WebSocket 出站），或网络区中转 agent/pull-deploy（§10） |

3. **试点**：选一个 Linux Docker 项目（建议先测试环境）按本标准接入，跑通测试发布、同构建号晋升正式、审批、自动回滚演练、断网/agent 离线场景。
4. **并行与切换**：试点稳定后逐项目迁移；迁移期间 Octopus 保留旧发布能力作为回退，但新发布只走 Jenkins；每个项目完成一次正式发布与回滚演练后停止该项目在 Octopus 的发布。
5. **下线**：全部项目迁移并稳定运行一个观察周期（建议 ≥ 2 周且覆盖一次完整发布/回滚）后，备份 Octopus 配置（变量、目标、步骤、历史）并停用，取消订阅。

## 14. 运维、排障与安全

常见问题与处理：

| 现象 | 排查/处理 |
|---|---|
| Agent 离线 | 目标机服务是否运行、Java 版本、出站 443/HTTPS 到 Jenkins 是否可达、代理/证书、agent secret 是否过期/节点被删 |
| 部署 Job 取不到制品 | 构建 Job 归档是否被清理（保留份数）、Copy Artifact 配置的 Job 名/构建号、权限；用 Jenkins REST 降级验证 |
| sha256 不一致 | 重新下载/重新触发构建；检查上传链路文件传输模式（二进制）与归档完整性 |
| 健康检查失败 | 看目标机日志/容器日志/服务状态；确认 `config/` 必需键齐全、端口/网络、数据库可达、时区；脚本应已自动回滚上一版，Job 标红 |
| 回滚失败 | 目标构建是否仍在保留期；本地无制品时从 Jenkins 归档同构建号重发；检查健康检查本身是否可用 |
| Docker 镜像拉取/构建失败 | Registry 地址与登录凭据、目标架构（arm64/amd64）、基础镜像是否预置、磁盘空间 |
| 静态站发布后旧页面/404 | 检查 `current` 软链/IIS 物理路径指向、nginx root 配置、浏览器缓存；确认 `index.html` 与引用的静态资源存在 |
| Windows 发布权限/文件占用 | AppPool/服务账号对 `releases`、`data` 目录权限；停 AppPool/服务释放锁；使用目录联接切换而非覆盖运行中目录 |
| 配置被覆盖/丢失 | 发布脚本不得写 `config/`；从备份恢复并排障脚本版本（使用该构建归档的脚本）；确认 `.env` 权限 600 |
| 目标机磁盘满 | 清理旧构建归档（保留当前+上一版）、Jenkins 归档保留策略、`incoming/work` 临时目录、旧镜像 `docker image prune`（跳过保留版本） |

### 14.1 Jenkins 备份、可用性与无 Jenkins 应急回滚

- Octopus 下线后，Jenkins 是构建历史、审批记录、归档制品（回滚来源 2）的权威记录：Jenkins 管理员须定期备份 `JENKINS_HOME`（Job 配置、节点/凭据、构建记录、主密钥）与归档制品（或制品单独备份），备份加密保存并至少保留一份离线副本，建议每季度做一次恢复演练。备份保留期由运维按合规要求确定。
- 目标机保留本地应急回滚能力：每个环境保留当前与上一版制品/镜像/版本目录、`state/` 元数据（构建号、SVN 修订、`frameworkVersion`、部署配置校验和），并一次性安装固定版本的 `tools/rollback-local.sh`（Windows `tools\rollback-local.ps1`）。该脚本不依赖 Jenkins、Agent 或网络，管理员在目标机本机或内网跳板机可直接回滚到上一版或本地保留的指定构建号，执行健康检查并写本地历史；适用场景包括 Jenkins 控制器故障、Agent 离线、发布 Job 不可用。
- Agent 离线不影响正在运行的服务；Jenkins 控制器故障时禁止盲目重新发布，先按备份恢复 Jenkins，或用本地应急脚本先恢复业务，恢复后补记发布记录并核对状态。
- 应急回滚脚本纳入框架层版本管理，变更随框架版本评审；旧版本保留可查。每个项目上线/迁移验收必须包含一次“不经过 Jenkins 的本地回滚”演练（或模拟 Jenkins/Agent 不可用）。
- 发布前确认目标机至少留有上一可用版本作为回退点，禁止清理到没有回滚目标。

安全要求：

- 密钥与凭据不进 SVN、构建产物、`release.json`、Jenkins Job 配置、命令回显/日志；发现泄露立即轮换关联凭据。
- 目标机配置文件走最小权限；agent 服务账号最小权限；Jenkins 账号启用强认证与权限分组。
- 部署审计：谁触发/审批/何时部署到哪个环境/构建号/SVN 修订/结果，均可在 Jenkins 构建记录与目标机历史查到。
- 首次迁移沿用现有加密密钥（避免存量密文不可解密），之后按计划轮换数据库/Redis/JWT 等曾入库的凭据。

## 15. 待现场确认项

1. Jenkins 版本、Java 版本与已安装插件：是否满足 Pipeline、WebSocket inbound agent（≥2.217）、Copy Artifact、Lockable Resources、RBAC；构建节点操作系统与工具（.NET/Node/tar/docker 可用性）。
2. 需要覆盖的 Windows 目标具体形态：IIS 站点（ASP.NET/静态）还是 Windows 服务，是否需要 MSI/安装包方式；Windows 目标是否允许安装 agent 服务。
3. 是否已有 Docker Registry（Harbor/内网 Registry）可给 Linux Docker 项目使用；没有的话确认各目标架构（amd64/arm64）和基础镜像预置方式。
4. 各前端项目采用默认 `build-time`（按 `BUILD_ENV` 分别构建）还是 `runtime`（运行时 `config.json`）模式；不能/愿意改造的项目清单与构建时变量范围。
5. 正式环境审批人名单（Jenkins 账号，写入 `RELEASE_APPROVERS`）与 Jenkins 管理员；测试环境可部署人员范围；是否确认默认策略（prod 部署四眼、prod 回滚允许触发人确认、prod 部署校验测试记录）及哪些项目登记 `testGateWaiver`。
6. 目标机清单、网络分区与每个分区选用的场景（agent / SSH / pull / 离线）；目标机出站到 Jenkins 的地址、端口、代理与证书。
7. 运维受控部署框架目录/仓库的位置（独立运维 SVN 目录或仓库）、版本标签规则与维护负责人。
8. 各组件保留份数与 Jenkins 归档磁盘配额、备份策略。

## 16. 后续实现清单（设计批准后编写计划）

1. 运维受控部署框架目录（位置按 §15.7 确认，带版本标签）：
   - `pipelines/`：通用部署 Pipeline（参数/测试门槛/审批/锁/归档下载）、回滚 Pipeline、节点标签与 agent 选择逻辑
   - `scripts/common.sh`、`linux-docker`/`linux-static`/`linux-systemd` 适配器
   - `scripts/*.ps1`：`windows-iis`、`windows-service` 适配器
   - `scripts/write-release-meta.mjs`（或等价脚本）、`sha256` 生成/校验
   - `tools/rollback-local.sh` / `.ps1`（目标机应急回滚，固定版本）
   - `agent/`：Linux systemd 安装脚本、Windows WinSW 安装说明/脚本、Docker inbound-agent 示例
   - `pipelines/upload.Jenkinsfile`、`scripts/miniapp-upload.mjs`：微信小程序上传
   - `inventory/<project>/<env>.json` 示例、`hooks/` 受控钩子约定
2. 项目模板：`ci/Jenkinsfile`（构建 Pipeline 模板）、`deploy/project.json`、`deploy/README.md`、`config/app.env.example`、`config/config.json.example`。
3. 接入清单/运维操作单：新项目接入、首次上线（盘点/备份/切流/验收/回退）、日常发布、回滚、Jenkins 备份/恢复演练、Octopus 迁移盘点表。
4. 试点项目（建议选一个业务项目的测试/正式环境）按模板接入并演练：构建→测试发布→同构建号正式发布→四眼审批→测试门槛→回滚→不经过 Jenkins 的本地回滚→agent 离线/拉取降级。
5. 迁移其余项目、更新运维手册、Octopus 下线备份与停用。

## 17. 修订记录

### 2026.12.2（框架版本 2026.12.2）

在真实 Jenkins（2.541.3）上试跑 2026.12.1 后做的修订：

- **审批人改为全局名单**：Jenkins `input` 的 `submitter` 不认 role-strategy 角色，写角色名起不到按角色限制的作用；改为 Jenkins 全局属性 `RELEASE_APPROVERS` / `RELEASE_ENGINEERS`，名单缺失直接失败（§6.2、§11.2）。
- **审批与确认加超时**：主审批 2 小时，紧急跳过确认与回滚确认 30 分钟；超时按拒绝处理。
- **构建期提前报错**：`REMARK` 留空不再让构建失败；`build-time` 前端 `BUILD_ENV=none` 直接失败，不再产出无法部署的包；制品扩展名在构建期校验（Windows 组件 `.zip`，其余 `.tar.gz`/`.tar`）；`BRANCH` 参数默认值按项目 SVN 布局写进 Jenkinsfile（Pipeline 的 `parameters` 声明会覆盖 Job 上预填的值）。
- **`version` 来源**：构建可写出 `build/version.txt`（一行），进入 `release.json.version`；没有则留空。
- **新增微信小程序**：`appType=miniapp-wechat`、`<project>-<component>-upload`、`pipelines/upload.Jenkinsfile`、`scripts/miniapp-upload.mjs`，上传密钥用 Jenkins 机密文件凭据（§6.2、§6.4、§11.1）。
- 环境目标清单的路径写法更正为 `inventory/<project>/<env>.json`。
- 复验：修订后在本地试验台（真实 Jenkins 2.541.3）从干净环境重建并实跑，121 项断言全部通过；审批等待上限的机制另用 1 分钟的替身 Job 验证。
- 未实测项：Pipeline 里的审批等待时长（2 小时 / 30 分钟）本身没有等到过；小程序上传只用替身 `miniprogram-ci` 跑通，没有向微信真实上传过。
