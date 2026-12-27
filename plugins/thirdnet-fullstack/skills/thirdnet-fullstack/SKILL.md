---
name: thirdnet-fullstack
description: >
  ThirdNet 全栈开发总入口：按「建项 → 规划 → 前端开发 → 后端开发 → 测试 → 审查验证 → 文档与交付 → 发布」
  八个环节协调项目开发，负责流程总图、任务路由与任务分解。新建项目、新增完整模块、跨端改造，
  或需要查「这件事该走哪几步、加载哪些技能」时使用。各环节的做法与编码规则在对应技能里，本技能不复述。
license: MIT
metadata:
  version: "4.5.1"
  author: thirdnet
---

# ThirdNet 全栈开发总入口

本技能是 ThirdNet 项目的总调度：**流程总图**说明有哪八个环节、各产出什么；**任务路由**说明手上这件事该走哪几个环节；**任务分解**说明怎么把需求拆成可执行的任务清单。每个环节怎么做、每类代码怎么写，都在对应的阶段技能与模块技能里，这里不复述。

自有技能分四层（入口 1、阶段 8、模块 11、手册 1），另有 13 个工具技能，共 34 个：入口（本技能）· 阶段（8 个 `flow-*`）· 模块（11 个 `be-*` / `fe-*`）· 手册（`framework-guide`，讲框架与模板「提供了什么、结构在哪」）· 工具（13 个 `tool-*`；其中 6 个是发布运维工具，由环节 ⑧ `flow-release` 协调，共用规则只在它那里写全）。另有 6 个外部技能经插件市场引用（`vue-best-practices` 等），使用前须先安装——来源、安装命令与缺失时的处理见 `flow-frontend`「外部技能依赖」。完整的分层清单见插件 README；「做什么事 → 加载哪些技能」的唯一出处是插件根的 `routing.json`，下面三张表（环节表、任务路由表、模块表）照它抄成，发版断言核对一致。编辑前后端代码前，Claude Code 的合规门会按这份清单检查对应技能是否已加载（ZCode 上不拦截，见「技能加载纪律」）。其他技能与文档称本技能为「入口技能」。

## 流程总图

| 序号 | 环节 | 执行技能 | 产出文档 | 何时进入 | 做什么 |
|---|---|---|---|---|---|
| 1 | 建项 | `flow-scaffold` | `项目骨架`、`README.md`、`AGENTS.md`、`MCP 配置` | 新建项目，或给已有解决方案加微服务 | 用模板把项目骨架建起来 |
| 2 | 规划 | `flow-plan` | `plan.md`、`spec.md`、`specs/{页面}.md`、`changelog.md` | 新模块、新功能、跨端改造、需求变更 | 需求分析、写 spec、把需求分解成任务清单 |
| 3 | 前端开发 | `flow-frontend` | `契约文件`、`页面`、`changelog 条目`、`页面 spec` | 规划完成，或单侧前端任务，或轻量路径 | 先定义接口契约并冻结，再做页面，Mock 下可独立运行 |
| 4 | 后端开发 | `flow-backend` | `后端八件套`、`changelog.md`、`spec.md` | 契约冻结后，或单侧后端任务，或轻量路径 | 按契约实现：实体 → 数据 → 接口 → 权限 → DI → 菜单 |
| 5 | 测试 | `flow-test` | `用例`、`测试报告`、`coverage.md` | ③④ 完成；带测试底座（Admin 解决方案根的 e2e/）或项目里有 testing/ 时才做，否则跳过并在交付说明写明 | 补用例、起环境、执行、出报告与覆盖对账 |
| 6 | 审查验证 | `flow-review` | `review-report.md` | ⑤ 之后；不带测试底座时直接进入 | 定范围，做七维审查，出报告 |
| 7 | 文档与交付 | `flow-deliver` | `交付套件文档`、`交付说明` | ⑥ 通过，或用户直接要交付文档 | 生成交付文档，写交付说明 |
| 8 | 发布 | `flow-release` | `构建号`、`发布记录` | ⑦ 交付完成且用户要提交或发布；或用户直接要提交、发布、回滚 | 定位状态，按场景编排提交、配置交接、构建、部署、审批提醒与回滚，出发布回执 |

- 环节顺序与产出文档以 `routing.json` 的 `stages` 为准，本表与它逐行一致；以后调整顺序只改清单与本表，技能名不带序号。
- 模板版本导致的行为差异（如测试底座能识别哪些前端工程随 Admin 模板版本而变）只在 ① 写全，别处一行指向。
- 任务没走完整流程时（轻量路径、单侧任务），收尾仍按 ⑦ 的交付说明要求给出结论；之后要上线同样走 ⑧。
- 改了配置项（新增键、改默认值、加宿主）或部署方式时，交付前用 `tool-env-config-extract` 刷新 `deploy/.env.example` 与配置说明，轻量路径与单侧任务同样适用；没动配置就跳过。
- 提交与发布分支、配置交接、Jenkins 触发与审批、回滚的做法只在 ⑧ 与发布工具里写全；审批只在 Jenkins 页面由人点击，技能只提醒。

## 任务路由

接到请求后先在这张表里定位，再按「技能」列加载对应环节。`id` 与技能集合同 `routing.json` 的 `tasks`。

| id | 任务 | 技能 | 说明 |
|---|---|---|---|
| new-project | 新建项目（全栈 / 仅后端 / 仅管理后台 / 仅小程序） | `flow-scaffold`、`tool-mcp` | 用模板建项；建了后端就默认装配 Postgres MCP |
| new-service | 给已有解决方案加 Service 微服务 | `flow-scaffold` | 同样走建项环节的创建流程 |
| new-module | 新增完整模块 / 跨端改造 / 需求变更 | `flow-plan`、`flow-frontend`、`flow-backend`、`flow-test`、`flow-review`、`flow-deliver` | 完整走 ②–⑦；多个模块逐个走 |
| small-change | 既有模块小改（轻量路径） | `flow-frontend`、`flow-backend`、`flow-test`、`flow-review` | 不进 ②：契约和页面一起改、后端跟着改，仍先更新对应 spec 与 changelog |
| frontend-only | 仅前端（页面 / 组件 / 路由 / 类型） | `flow-frontend`、`flow-test`、`flow-review` | 改完同样走 ⑥ 测试、⑦ 审查；单侧任务里的新模块仍要先过 ② 规划 |
| backend-only | 仅后端（实体 / 接口 / 权限 / 缓存 / 任务） | `flow-backend`、`flow-test`、`flow-review` | 改完同样走 ⑥ 测试、⑦ 审查；单侧任务里的新模块仍要先过 ② 规划 |
| miniapp | 新建小程序门户 | `flow-scaffold`、`flow-frontend` | 页面规则在 `fe-miniapp` |
| miniapp-module | 在小程序里加业务模块 | `flow-plan`、`flow-frontend`、`flow-test`、`flow-review` | 页面规则在 `fe-miniapp`；要同时改后端 App 端（/api/app/*）时按 new-module 走 |
| test-only | 跑 E2E / 回归 / 起测试环境 / 补用例 / 出测试报告 | `flow-test` | 只在带测试底座或 Python 套件时；不带时说明，不要为此引入底座 |
| review-only | 审查 / 上线前检查 / 排查前后端数据、格式、权限不一致 | `flow-review` | 排查不一致也可以直接对照 [cross-side-contracts](references/cross-side-contracts.md) |
| deliver-docs | 生成 / 导出交付文档 | `flow-deliver`、`tool-md-to-word` | 要 Word 时用 md 转 Word 工具 |
| deploy-config | 提取部署配置 / 生成 .env.example / 按环境导出配置交接单 / 旧服务器配置迁移对比 | `tool-env-config-extract`、`tool-config-export` | 改了配置项或部署方式时交付前跑；产出 `deploy/.env.example` 与配置说明，上线前按环境出配置交接单，都不写真实密钥 |
| svn-release | 提交 SVN / 建发布分支 / 合并 / 打标签 / 出发布日志 | `tool-svn-release` | 计划 → 用户确认 → 提交；默认从主干发布，发布分支按需建；原型分支不归这里 |
| release | 构建 → 部署测试 → 审批 → 部署正式；小程序改为上传到微信 | `flow-release`、`tool-jenkins-release` | 环节 ⑧ 协调；先定位状态再逐步触发，审批只在 Jenkins 页面由人点击 |
| release-rollback | 回滚（Jenkins 回滚 Job 或目标机应急回滚） | `flow-release`、`tool-jenkins-release` | 回滚由用户决定；Jenkins 不可用时给目标机应急回滚的命令清单 |
| deploy-onboard | 接入发布标准（脚手架、校验、运维清单） | `tool-deploy-standard`、`tool-env-config-extract`、`tool-config-export` | 新项目第一次接入；生成 `deploy/project.json`、Jenkinsfile、`ci/release-manifest.json` 与运维清单 |
| jenkins-admin | Jenkins 供给（插件、凭据、角色、节点、Job、框架版本、备份） | `tool-jenkins-admin` | 管理员凭据；写操作先展示计划与差异，确认后执行 |
| release-maintain | 巡检 / 审计 / 备份恢复演练 / 框架升级 / 排障 / Octopus 迁移 | `tool-release-maintain`、`tool-jenkins-admin` | 发布之外的日常运维；审计只看 Jenkins 构建记录，目标机只出清单 |
| framework-lookup | 查框架与模板提供了什么、模板结构 | `framework-guide` | 只讲「提供了什么、在哪」；编码规则在 `be-*` / `fe-*` 与阶段技能的通用约定（如 flow-backend「配置文件约定」） |
| tools | 模板升级 / 原型分支同步 / MCP 装配 / Token 分析 / 数字孪生 / md 转 Word（发布与运维类工具另有任务） | `tool-upgrade`、`tool-prototype`、`tool-mcp`、`tool-token-usage`、`tool-digital-twin`、`tool-md-to-word` | 这六个工具技能互不依赖，按需加载；部署配置提取见 deploy-config，提交与发布见上面六条任务 |

模块技能什么时候加载（「改到什么 → 加载哪个模块」，与 `routing.json` 的 `modules` 一致；加载后按它的规则写）：

| 技能 | 什么时候加载 |
|------|-------------|
| `be-api` | 写或改后端 Controller / Service / DTO / 端点与 DI 注册 |
| `be-data` | 写或改实体、DbContext、迁移、查询、批量与启动期数据对账 |
| `be-auth` | 写或改认证、登录、Token、权限标注、角色菜单与加密 |
| `be-cache` | 写或改缓存域、缓存键与分布式锁 |
| `be-job` | 写或改后台任务与非关键写入批量落库 |
| `be-dict` | 新增或修改枚举字典 / 自定义字典 |
| `fe-api` | 写或改前端契约层（类型 / IXxxApi / Real / Mock / 工厂） |
| `fe-admin` | 写或改管理后台（frontend/web）页面、组件与模板规则 |
| `fe-miniapp` | 写或改小程序（frontend/minigram）页面、组件与样式 |
| `fe-dict` | 涉及下拉选项、*_label、字典业务判断 |
| `fe-style` | 编写 Web 端样式或用 Apple 风格视觉规范 |

本技能与 `flow-frontend`、`flow-backend` 互为入口：单侧任务直接用对应阶段技能，跨端协调用本技能协调。

## 任务分解

需求进 ② 规划后，按五步把它拆成写进 `plan.md` 的任务清单：

1. **按模块切**：一个业务模块一份任务（如「通知管理 notice」），先与用户对齐模块名 / 实体名 / 权限前缀、字段与枚举——这些同时是后续契约的输入。
2. **每个模块拆三类任务**：
   - 前端任务：契约五件套（类型 / `I{Entity}Api` / Mock 数据 / Mock 实现 / Real + 工厂）→ 页面规格 `specs/{页面}.md` → CRUD 页面
   - 后端任务：实体 → 数据（DbContext / 迁移 / 缓存）→ 接口（DTO / Service / Controller）→ 权限与菜单（权限串、`Startup.cs` 的 DI 注册、`MenuSync.BuildDefinitions()` 里的菜单定义）
   - 测试任务：可测清单（每个端点的方法 + 路径 + 权限串与校验规则，每个页面按钮的文案与权限串，表单必填与校验）→ 用例
3. **标依赖**：契约是前后端唯一的接口，先行并冻结。冻结的判据：五个契约文件齐、类型检查过、`I{Entity}Api` 的每个方法都有 URL 与出入参类型。冻结之后页面与后端互不依赖；要改契约就回到这一步重新冻结，不在中途改。
4. **排顺序**：多个模块逐个走，同一时间只有一个后端写者——后端模块共用 `Startup.cs`、`MenuSync.cs` 与 Admin 解决方案根的 `changelog.md`，并行写会互相覆盖；上一个模块回到汇合之后，再冻结下一个的契约。
5. **写进 `plan.md`**：每条任务有编号、模块、端、依赖、产出文件、验收标准（模板见 `flow-plan`）。验收标准写业务级的一句话；端点级、按钮级的可测清单在 ③ 契约冻结时产出，两者不重复。

**轻量路径**：需求一句话能说清、不新增模块或页面的修改（加字段、改校验、加枚举、加按钮或端点）不进 ②——直接交给 ③ / ④，契约和页面一起改、后端跟着改，仍先更新对应 spec 与 changelog，之后 ⑤⑥⑦ 照常；要上线再走 ⑧。

跨端对照的依据——类型映射、权限串格式、共享 API 约定、约定同步检查清单——见 [cross-side-contracts](references/cross-side-contracts.md)；汇合或排查不一致时按它的清单逐项核。

## 执行方式

**默认在主会话按任务清单顺序推进**：用 Skill 工具加载环节技能，新建项目先走 `flow-scaffold`，之后依次走 `flow-plan → flow-frontend → flow-backend → flow-test → flow-review → flow-deliver`，上一环节的完成判据满足后再进下一环节；⑦ 之后用户确认要提交或发布时再进 `flow-release`。

**用户要求并行、或问怎么提速时**，才按「契约冻结 → 并行派发 → 汇合」把页面与后端同时派给子代理（`frontend-developer`、`backend-developer`）；三段派发示例与回退做法见 [dispatch-examples](references/dispatch-examples.md)。前提与护栏：

- **前提**：页面与后端两边都有实打实的工作量——完整的 CRUD 页面加后端模块才划算，两三个字段的小模块直接串行、不必问。只在 ③ 契约冻结之后并行；用 `AskUserQuestion` 让用户选「并行 / 串行」，这一问就是对同时派发两个子代理的授权。
- **派发 prompt 必须自包含**：子代理只看得到派发 prompt 里给它的内容。必含模块名 / 实体名 / 权限前缀、字段清单与枚举、文件路径约束、阶段（契约 / 页面）；派给 `backend-developer` 时附上前端已定义的 `I{Entity}Api` 接口签名与 TypeScript 类型清单，并行时再附可测清单草案，并写明「并行模式：契约已冻结」「按契约实现，不要改契约；契约有歧义用 `AskUserQuestion` 反问」。
- **留在主上下文的工作**：任务路由判断；契约与字段定义（与用户对齐模块名 / 实体名 / 字段 / 枚举 / 权限前缀）；派发前端任务前的外部技能安装检查（可用技能列表里 6 个外部前端技能都在，任一缺失就停止、告知安装命令，不派发、不编码）；汇合。
- **汇合做三件事**：契约未变（有版本管理看工作副本的变更集，没有就看契约文件的修改时间有没有晚于冻结时刻；变了以改动的一侧为准重新对照另一侧）；按「约定同步检查清单」核对两份返回摘要；合并可测清单交给 ⑤。
- **护栏**：任一子代理因限流或环境问题失败，不再并行重试——没做完的那一侧改在主上下文或单个子代理里串行完成，不让用户从头重来。

## 进度可见

接到任务后用 TodoWrite 把适用的环节列成清单（建项 / 规划 / 前端开发 / 后端开发 / 测试 / 审查验证 / 文档与交付 / 发布，按任务路由取子集），逐环更新——同事随时看得到走到哪一步。

## 技能加载纪律

1. **需要某技能的规则、命令、目录约定时，唯一正确的动作是调用 Skill 工具**——其返回正文即该技能 SKILL.md 全文；在 Claude Code 上同时激活写代码前的合规检查，ZCode 上没有这道拦截，是否加载全靠本条自觉。自有技能用裸名或 `thirdnet-fullstack:` 前缀名，任一形式均可；外部技能用裸名或其所属插件的 `插件名:技能名`（如 `vue-best-practices:vue-best-practices`），`thirdnet-fullstack:vue-best-practices` 这类旧前缀名已失效，按它调用会失败，也不会让合规门放行。
2. **禁止用 Read 读取任何技能入口正文（`skills/*/SKILL.md`）**——内容会重复占用上下文；工作区外的本插件自有技能与 6 个外部技能的正文还会被 Read 拦截钩子阻断（钩子只拦这些）。
3. `skills/*/references/*.md` 这类附属参考文档才用 Read / Grep 打开。各技能里「详见 X 技能」「以 X 为权威源」一律理解为「调用 Skill 工具加载 X 技能」。

## 参考文件

- [shared-rules.md](references/shared-rules.md)：行为准则、澄清规则、文档驱动通用规则与两侧文档位置——各阶段技能共用
- [cross-side-contracts.md](references/cross-side-contracts.md)：前后端类型映射、RBAC 桥接、共享 API 约定、约定同步检查清单
- [dispatch-examples.md](references/dispatch-examples.md)：并行模式下派给子代理的三段示例与回退做法（只在用户要求并行时加载）
- [admin-template.md](../framework-guide/references/admin-template.md)「内置模块对照」（在 `framework-guide` 手册里）：Admin 模板控制器 ↔ 前端模块
