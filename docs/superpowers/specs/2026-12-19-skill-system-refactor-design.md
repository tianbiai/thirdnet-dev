# 设计：thirdnet-fullstack 技能体系重构（流程主轴 + 总大脑 + 四层技能）

- 日期：2026-12-19
- 状态：**待确认**（已做实施者检查与设计评审并据此修订——按你的全局规则在主会话里自审，未派子代理）
- 基线：分支 `main`（`f192448`），插件 3.8.0，清单 0.109.0
- 规模：24 个技能目录重排为 26 个（`net-microservice-generator` 拆散并入他处；新建 3 个：`flow-scaffold`、`flow-plan`、`framework-guide`；其余 22 个改名并瘦身——其中 `admin-template-setup` / `uniapp-template-setup` 的安装部分拆出到 `flow-scaffold`，主体保留为 `fe-admin` / `fe-miniapp`）；新增 1 份路由清单；合规门改为读清单；发版断言新增 5 组；根目录 3 份文档 + 插件 README + 新人手册 7 章同步；插件版本升 4.0.0

## 1. 意图

同事反馈插件的技能「整体凌乱、规划和规则不够清晰、命名不统一」。调研确认：规则、示例、模板本身是扎实的，乱在结构——半年 80 多个版本一路往多处补句子，没有一个总图，同一条规则抄在许多技能里，「做什么事 → 加载哪些技能」有四份且靠人工对齐。

本次把 24 个技能按**项目开发流程**重排：一个总大脑负责规划与分解，七个环节技能各管一段，编码规则按模块归档，框架与模板的说明集中成一本手册；命名统一；路由只留一张表。做成之后，同事和 AI 都能直接回答「做这件事该看哪几页、按什么顺序、以哪为准」。

已由你明确的决定：

1. 入口技能名 `thirdnet-fullstack` 不变；其余技能可以改名、删除、合并。
2. 按方案一执行：大脑 + 阶段技能 + 细节模块 + 框架手册 + 工具，一次到位并统一命名。
3. 以项目开发流程为主轴：需求分析 → 任务分解 → 前后端设计开发 → 测试 → 审查验证 → 阶段文档 → 交付。总大脑负责规划分解，各部分各司其职。
4. 命名要统一、规范。
5. 阶段技能名不带序号——以后调整环节顺序时，不应牵连改技能名。

其余取舍由我做出，列在 §10，请过目。

## 2. 现状（2026-12-19 调研）

| 现象 | 证据 |
|------|------|
| 没有总图 | 完整流程拆在 `thirdnet-fullstack`（任务路由、项目创建、流水线、测试阶段）、`backend-workflow` / `frontend-workflow`（需求澄清、文档驱动、开发阶段、完成校验）和 `thirdnet-fullstack/references/shared-workflow-rules.md` 里各讲一遍；给人看的新人手册（`docs/new-hire-manual`）反而有「阶段 × 技能」地图 |
| 路由四份 | 三个流程技能各一张路由表 + `hooks/skill-gate.mjs` 里一份按文件路径的硬编码（`requiredBackendSkills` / `requiredFrontendSkills`），注释写明「与两个工作流技能路由表对齐」，靠人工 |
| 规则多处复述 | 只算 24 个技能入口：「测试底座」出现在 8 个、`.template-version.json` 15 个、`fullstack-review` 9 个、`MenuSync` 7 个、外部技能说明 7 个；「测试阶段怎么委派」一段话在 4 个文件里大同小异 |
| 四种东西混在一个目录 | 流程、编码规范、框架 API 说明、模板安装平铺在 `skills/` 下；命名不成体系（`net-*`、`vue-*`、`*-workflow`、`*-setup`、`thirdnet-*`、无前缀）；入口技能 `thirdnet-fullstack` 一个文件 45 KB，四样全占 |
| 框架说明只有后端半本 | `backend-workflow/references/framework-and-template-catalog.md`（382 行）只覆盖后端 NuGet 库与 Admin 模板；前端的模板结构说明藏在 `admin-template-setup/references/` 下；Service 模板说明混在 `net-microservice-generator` 里。框架仓自己的 `CLAUDE.md` 还写着「25 个技能」与 `test-automation` 等已不存在的名字 |
| 常驻开销大 | 24 条技能描述（每次会话都进上下文）合计 11,650 字符，平均 485、最长 849（`net-auth`） |

改名要面对的硬绑定：每个旧技能名在自身目录之外被 12～68 个文件引用；发版断言 `scripts/check-layout.mjs` 核对技能数（六处文档）、每技能版本行（根 README `### 技能名 (vX.Y.Z)`）、五处版本号一致；钩子的 Stop 提示词与 `--post` 文案里写着技能名；两个子代理正文写着技能名；新人手册用 `tools/contract.json` 逐章断言技能名出现。

## 3. 目标、非目标、反目标

**目标**

1. 结构长在技能清单上：从技能名看出层，从阶段技能的描述看出顺序。
2. 每条规则只有一个出处，别处一行指向。
3. 命名统一；描述压短；每次会话的常驻开销下降。
4. 框架与模板说明覆盖框架仓的六个组成部分，集中成一本手册。
5. 路由只有一张表，大脑引用它、钩子读它、发版断言核对它。
6. 所有连带改动在同一个版本里完成，并用断言锁住新结构，防止回退。

**非目标**

- 不改框架、模板本身（`D:\Vibe\ThirdNet.AI` 的代码）。
- 不改框架仓里内嵌的旧技能名说明文字（清单见 §10 第 13 条）——都是注释与文档，没有按技能名读插件文件的功能依赖；是否同步由你定。
- 不改团队的文档驱动流程与四道收尾门的语义（plan / changelog / spec、文档门、注释门、审查门、测试门），只搬文字、改技能名。
- 不改写编码规则的语义：模块技能只做「搬走流程文字、删重复、改引用」。
- 不新增子代理编排；不做生成流水线（仓库无构建系统，只加断言）。
- 不动 6 个外部技能的引用方式。

**反目标（做成了也算失败）**

- 技能数量和描述总长比现在还大——每个会话都为此付上下文。
- 换了目录，规则仍然在多处复述。
- 搬迁中丢了规则、示例或参考文档。
- 同事按旧名找不到技能，又没有对照表。
- 钩子在 ZCode 或 Claude Code 下静默失效或误拦。

## 4. 方案选型

| 方案 | 做法 | 结论 |
|------|------|------|
| 一：一次到位 | 按流程重建技能，统一命名，路由单一出处 | **采用** |
| 二：最小拆分 | 只瘦身大脑、补「规划」「框架说明」两个技能，其余技能名不动 | 否决：模块层命名照旧，流程只写在大脑正文里，清单上看不出顺序；将来补命名还要再迁移一次 |
| 三：大脑 + 子代理执行单元 | 每个环节、每一端做成子代理，技能退成内部资料 | 否决：每个环节都得派子代理，与「默认主会话执行、避免触发限流」的全局规则冲突；子代理只留作大脑里的可选模式 |

## 5. 目标结构

### 5.1 四层与技能清单（26 个）

| 层 | 新名 | 名称 | 来自 | 只管 |
|----|------|------|------|------|
| 入口 | `thirdnet-fullstack` | 总大脑 | `thirdnet-fullstack` | 流程总图、任务分解方法、路由表、调度 |
| 阶段 | `flow-scaffold` | 建项 | 新建；汇集 `backend-workflow`「项目创建」、两个 `*-template-setup` 的安装部分、`net-microservice-generator` 的创建部分、`thirdnet-fullstack`「全栈项目创建」 | 用模板把项目骨架建起来 |
| 阶段 | `flow-plan` | 规划 | 新建；汇集两个工作流的「需求澄清」「文档驱动」与文档模板 | 需求分析 + 任务分解 |
| 阶段 | `flow-frontend` | 前端开发 | `frontend-workflow` | 前端开发流程 + 前端通用约定 |
| 阶段 | `flow-backend` | 后端开发 | `backend-workflow` | 后端开发流程 + 后端通用约定 |
| 阶段 | `flow-test` | 测试 | `e2e-testing` | 补用例、起环境、执行、报告、覆盖对账 |
| 阶段 | `flow-review` | 审查验证 | `fullstack-review` | 七维审查，出 `review-report.md` |
| 阶段 | `flow-deliver` | 文档与交付 | `thirdnet-doc-generator` | 交付套件文档 + 交付说明 |
| 模块 | `be-api` | 后端·接口 | `net-api-developer` | Controller / Service / DTO 规则 |
| 模块 | `be-data` | 后端·数据 | `net-efcore-developer` | 实体 / DbContext / 迁移 / 查询 / 批量 |
| 模块 | `be-auth` | 后端·认证授权 | `net-auth` | 认证、加密、RBAC、App 认证 |
| 模块 | `be-cache` | 后端·缓存 | `net-cache-use` | 缓存域、键、失效、分布式锁 |
| 模块 | `be-job` | 后端·后台任务 | `net-background-job` | BackgroundRunner、非关键写入 |
| 模块 | `be-dict` | 后端·枚举字典 | `net-enum-dict` | 枚举字典 / 自定义字典 |
| 模块 | `fe-api` | 前端·接口契约 | `api-typescript-spec` | 类型 / `IXxxApi` / Real / Mock / 工厂 |
| 模块 | `fe-admin` | 前端·管理后台工程 | `admin-template-setup` 的规则部分 | Web 模板保护清单 + CRUD 页面规则 |
| 模块 | `fe-miniapp` | 前端·小程序工程 | `uniapp-template-setup` 的规则部分 | 小程序模板保护清单 + 页面规则 |
| 模块 | `fe-dict` | 前端·枚举字典 | `vue-enum-dict` | 下拉、提交、表格列、业务判断 |
| 模块 | `fe-style` | 前端·视觉规范 | `design-apple` | Apple 风格色板 / 排版 / 布局 / Element Plus 覆盖 |
| 手册 | `framework-guide` | 框架与模板说明 | 新建；汇集能力目录、三个模板的结构说明、Service 模板说明 | 「提供了什么、怎么用、生成后落在哪」 |
| 工具 | `tool-upgrade` | 模板升级 | `thirdnet-template-upgrade` | 老项目跟进模板新版 |
| 工具 | `tool-prototype` | 原型分支同步 | `proto-workflow` | SVN 原型分支双向同步 |
| 工具 | `tool-mcp` | Postgres MCP 装配 | `thirdnet-mcp-setup` | 给工程装配数据库 MCP |
| 工具 | `tool-token-usage` | Token 消耗分析 | `token-usage-analysis` | 当前会话 Token 统计 |
| 工具 | `tool-md-to-word` | Markdown 转 Word | `md-to-word` | Markdown 转 .docx |
| 工具 | `tool-digital-twin` | 园区数字孪生 | `thirdnet-digital-twin` | 园区 3D 模块生成 |

数量：1 入口 + 7 阶段 + 11 模块 + 1 手册 + 6 工具。每个技能目录的 `references/`、`assets/`、`scripts/`、`evals/` 随目录一起迁移。

### 5.2 命名规则

| 层 | 规则 | 例 |
|----|------|----|
| 入口 | 固定 `thirdnet-fullstack` | — |
| 阶段 | `flow-<名称>`，不带序号 | `flow-plan` |
| 模块 | `<端>-<领域>`，端只有 `be` / `fe` | `be-auth`、`fe-dict` |
| 手册 | `framework-guide`（只有一个） | — |
| 工具 | `tool-<名称>` | `tool-upgrade` |

- 全小写、连字符；目录名 = frontmatter `name`（现有断言）。
- 描述统一为三句：做什么、何时用、边界（不适用什么）。字数按 frontmatter `description` 的值折叠空白后计，不超过 300 字符（现在平均 485）；26 条合计上限 7,800，低于现在的 11,650。
- **顺序不进技能名**。环节顺序只记在路由清单的 `stages[].order`；大脑环节表的「序号」列、阶段技能描述开头的「环节 N·」都由它核对。以后调整顺序只改这几处，技能名不动。

### 5.3 大脑 `thirdnet-fullstack`（目标 250 行以内，现在 431 行 / 45 KB）

正文只留五块：

1. **流程总图**：七个环节一屏表——环节、做什么、进入条件、产出文档、执行技能。数据同路由清单的 `stages`，由断言核对一致。
2. **任务路由表**：任务 → 走哪些环节，带 `id`，同路由清单的 `tasks`。
3. **任务分解方法**（五步）：按模块切 → 每个模块拆成前端任务（契约 → 页面）、后端任务（实体 → 数据 → 接口 → 权限与菜单）、测试任务（可测清单 → 用例）→ 标依赖（契约是前后端唯一的接口，先行并冻结；冻结之后页面与后端互不依赖）→ 排顺序（多模块逐个走，后端共用 `Startup.cs`、`MenuSync.cs`、`changelog.md`，同一时间只有一个后端写者）→ 写进 `plan.md` 任务清单。
4. **执行方式**：默认在主会话按任务清单顺序推进；用户要求并行或问怎么提速时，才按「契约冻结 → 并行派发 → 汇合」派子代理。派发要点留在正文，三段长示例移到 `references/dispatch-examples.md`。
5. **进度可见**：接到任务后用 TodoWrite 把适用的环节列成清单，逐环更新——同事随时看得到走到哪一步。

另有三条「加载纪律」（用 Skill 工具加载、禁止 Read 技能入口、外部技能调用名），压缩保留。

`references/`：

| 文件 | 内容 | 来源 |
|------|------|------|
| `shared-rules.md` | 行为准则、澄清规则通用部分、文档驱动通用规则 + 两侧文档位置表 | `shared-workflow-rules.md`（其中「测试阶段委派」归 `flow-test`、「交付前审查」归 `flow-review`） |
| `cross-side-contracts.md` | 前后端类型映射、RBAC 桥接、共享 API 约定、约定同步检查清单 | `thirdnet-fullstack` 正文对应三节 |
| `dispatch-examples.md` | 三段 Task 派发示例 | `thirdnet-fullstack` 正文 |

### 5.4 阶段技能：统一骨架与七个环节

每个阶段技能都必须有这七个二级标题（发版断言核对；顺序不限，可另加标题——`flow-test` 的「执行模式确认门」、`flow-review` 的「审查范围确定」这类各有各的章节照留）：`## 何时进入`、`## 前置条件`、`## 步骤`、`## 产出文档`、`## 完成判据`、`## 用到的技能`、`## 下一步`。

| 环节 | 何时进入 | 步骤要点 | 产出文档（种类与位置都不变） | 完成判据 |
|------|----------|----------|------------------------------|----------|
| ① 建项 | 新建项目，或给已有解决方案加微服务 | 一次确认参数 → 后端（模板安装四步 + `dotnet new thirdnet-admin`）→ 管理后台前端 → 小程序（可选）→ 微服务（可选）→ Postgres MCP（默认装配）→ 验证清单 → 项目根 README | 项目骨架、`README.md`、可选 `.mcp.json` | 建了后端时 `/health/ready` 返回 200；所建各端的验证清单通过 |
| ② 规划 | 新模块、新功能、跨端改造、需求变更 | 需求分析（最多 3 轮澄清）→ 写 spec → 任务分解 → 写进 `plan.md` 任务清单 | `plan.md`、后端 `spec.md`、前端 `spec.md` 与 `specs/{页面}.md`；`changelog.md` 不存在时建初始版本 | 澄清问题已关闭、spec 已写入；任务清单每条有端别、依赖、产出文件、验收标准 |
| ③ 前端开发 | 规划完成，或单侧前端任务，或轻量路径 | 契约五件套 → 页面 → Mock 下验证 → 记 changelog | 契约文件、页面、changelog 三件套条目、页面 spec 更新 | 类型检查通过；Mock 下可独立运行；带回可测清单 |
| ④ 后端开发 | 契约冻结后，或单侧后端任务，或轻量路径 | 实体 → 数据 → 接口 → 权限 → DI → 菜单 → 编译与 Swagger 自查 | 后端八件套、`changelog.md`、`spec.md` 同步 | 编译零警告；带回可测清单 |
| ⑤ 测试 | ③④ 完成；带测试底座 `e2e/`（Admin 解决方案根）或项目里有 `testing/`（Python 通道）才做，否则跳过并在交付说明写明 | 探测 → 确认执行模式 → 环境 → 补用例 → 执行 → 报告 → 覆盖对账 → 修复闭环 | `e2e/business/` 用例、测试报告、`coverage.md` | 结论写进交付说明（未覆盖清单原样列出） |
| ⑥ 审查验证 | ⑤ 之后，或不带底座时直接进入 | 定范围 → 七维审查 → 出报告 | `review-report.md` | 无 Critical / Major |
| ⑦ 文档与交付 | ⑥ 通过，或用户直接要交付文档 | 定文档集合 → 扫描代码库 → 用户确认裁剪 → 填充 → 输出；写交付说明 | 交付套件（需求规格说明书、系统设计文档、用户手册、测试用例文档，可选数据库表结构文档） | 文档与代码同源核对通过；交付说明列齐改动范围、文档更新、测试结论、审查结论、未覆盖清单 |

补充约定：

- **轻量路径**：需求一句话能说清、不新增模块或页面的修改（加字段、改校验、加枚举、加按钮或端点），不进 ②；大脑直接交给 ③ / ④（契约和页面一起改、后端跟着改），仍先更新对应 spec 与 changelog，之后 ⑤⑥⑦ 照常。
- **设计即开发的第一步**：③ 的第一步是定义接口契约并冻结，④ 按契约实现（现有「前端先行」不变）。
- **任务清单的验收标准**写业务级的一句话；端点级、按钮级的可测清单仍在 ③ 契约冻结时产出（现有做法不变），两者不重复。
- **模板版本差异**（如 Admin 模板 0.0.72 起自动识别嵌套布局、0.0.71 要写 `e2e/target.json`）只在 ① 写全，别处一行指向。
- **交付说明**的内容要求写在 ⑦；任务没走完整流程时，大脑收尾时按同一要求给出结论。

`plan.md` 的新模板（`flow-plan/references/plan-template.md`，现在没有模板）：

```markdown
# [项目名称] 项目计划
## 需求要点        （不超过 5 条，细节指向 spec）
## 模块清单        （模块 / 涉及的端 / 一句话说明）
## 任务清单        （编号 | 模块 | 端 | 任务 | 依赖 | 产出文件 | 验收标准）
## 开发顺序与里程碑
```

### 5.5 开发环节技能 = 流程 + 该端通用约定

「阶段技能只管流程」在两个开发环节上放宽一格：跨模块的端通用约定没有更合适的家，放在这里当唯一出处；单一领域的规则在模块技能。

| 技能 | 保留（唯一出处） | 移出 |
|------|------------------|------|
| `flow-frontend` | 工程判定（`frontend/web` 还是 `frontend/minigram`）、技术栈版本锚点、外部技能依赖检查 + ThirdNet 覆盖约定（`references/external-skills.md`）、代码注释规范、项目结构（`references/project-structure.md`）、演示模式与生产剥离（细节在 `fe-api`）、通用交互约定（接口调用与加载七条、按钮防重复点击、并发错误去重、错误处理；示例在 `references/page-loading-examples.md`）、SFC 行数上限（`references/sfc-limits.md`）、完成校验（只留流程项：文档、技能加载、类型检查、模板保护） | 需求澄清 → `flow-plan`；项目初始化 → `flow-scaffold`；测试阶段与审查委托段落 → ⑤⑥；规范速查表（索引在大脑路由表） |
| `flow-backend` | 架构三层（一段概览 + 指向 `framework-guide`）、技术栈版本锚点、代码注释规范、功能开发流程（任务类型 → 模块技能）、Service 微服务里的模块开发差异（数据上下文换成 `ServiceDbContext`，细节指向 `framework-guide`）、文档驱动规则、完成校验（流程项） | 项目创建 → `flow-scaffold`；需求澄清 → `flow-plan`；框架能力目录与 DI 管道 → `framework-guide`；测试阶段与审查委托段落 → ⑤⑥；代码规范速查表（删除） |

### 5.6 模块技能（`be-*` / `fe-*`）

- 统一骨架：`## 适用范围` → 规则章节 → `## 代码审查清单` → `## 相关规则`（其中「适用范围」「代码审查清单」「相关规则」三个二级标题为固定标题，发版断言核对）。
- 补齐骨架是实打实的写作量：11 个模块技能目前都没有 `## 适用范围` 标题，`## 代码审查清单` 只有 2 个有（`net-api-developer`、`net-cache-use`），`api-typescript-spec`、`admin-template-setup`、`uniapp-template-setup`、`design-apple` 四个没有「相关规则 / 相关技能」章节。缺失的审查清单从各自现有的「禁止事项 / 注意事项 / Do's & Don'ts / 常见坑」改写而来，不新增规则语义；「相关技能」统一改名为「相关规则」。
- 移走所有流程文字（测试阶段、审查委托、Stop 钩子、建项步骤），改成「相关规则」里的一行指向。
- 「是什么」归手册，「必须怎么用」留模块：技能里纯罗列类型与命名空间的速查表（如 `net-api-developer`「框架类型速查」）删除，改一行指向 `framework-guide`。
- `fe-admin` 与 `fe-miniapp` 的保护清单（模板内置模块的哪些文件不可改）是各自的家；`flow-frontend` 的完成校验指向它们。

### 5.7 手册 `framework-guide`

正文（120 行以内）：六个组成部分一览（组成部分 / 包名 / 生成方式 / 详细说明在哪篇）、怎么查（想用某个能力先查哪篇）、与规则技能的分工、事实源声明（以框架仓代码为准；框架仓改了行为，先改本手册，再改依赖它的规则技能）。框架仓的《框架总览》（`docs/framework-overview.md`）面向人、含截图与快速开始，手册在导览里链接它，不互拷。

`references/` 按组成部分组织：

| 文件 | 内容 | 来源 |
|------|------|------|
| `backend-framework.md` | `ThirdNet.Vibe.Common` / `ThirdNet.Vibe.WebAPI` 可复用能力目录 | `framework-and-template-catalog.md` 第 1 层 |
| `admin-template.md` | Admin 模板生成层、命名校准、项目结构、内置模块对照（控制器 ↔ 前端模块） | 同上第 2、3 层 + `thirdnet-fullstack/references/admin-module-mapping.md` |
| `startup-pipeline.md` | `Program.cs` 与 `Startup.cs` DI 管道 | `backend-workflow/references/di-pipeline-and-startup.md` |
| `service-template.md` | Service 模板：`ServiceDbContext`、`Startup.cs`、管道与中间件、Redis、appsettings 管理 | `net-microservice-generator` 正文对应章节 + `references/framework-pipeline.md`、`appsettings-management.md` |
| `web-template.md` | 管理后台前端模板：目录结构、页面清单、API 模块 / Composable / Store 清单、override 机制 | `admin-template-setup/references/frontend-template-structure.md` |
| `minigram-template.md` | 小程序模板：目录、内置模块职责、导出清单、构建模式 | `uniapp-template-setup/references/minigram-template-structure.md` |
| `registries.md` | NuGet / npm 内部源地址与选择规则 | `backend-workflow/references/internal-registry.md` |

升级工具（`ThirdNet.Migrate`）作为第六个组成部分只占导览里的一行，细节在 `tool-upgrade`。

**细化到什么程度**：分两轮，不追求穷尽 API。

- **本轮（4.0.0）只做搬迁与归拢**：把散在各技能里的框架 / 模板说明按组成部分收拢成上面七篇，加导览与「怎么查」，不从框架仓源码补新内容；正文写明校准基线（搬迁自原各技能文档，最近一次整体校准是插件 3.7.3）。原因：框架仓几乎每天发版（近 30 天 373 次提交），在途的改动（RBAC 鉴权 E2E 全量覆盖、API Key Scope 候选列表）还会动鉴权与测试底座——照在途代码写事实，落地就是旧的。
- **下一轮对照最新代码补缺与校准**：等在途的两项落地并发版后，按下面的覆盖清单逐项核对。那时每个事实只有一个出处，框架再变只改一处。

覆盖清单：

- 包名、版本从哪里看、生成命令与参数
- 生成后的目录结构
- 内置模块 / 类 / 页面清单
- 配置项（appsettings 节、环境变量）
- 启动流程
- 可复用的扩展点
- 相关的规则技能（指向哪个 `be-*` / `fe-*`）

### 5.8 工具技能（`tool-*`）

内容只做改名与引用更新。`tool-prototype` 里「编码委托前后端工作流」改指 `flow-frontend` / `flow-backend`。`tool-mcp` 保持独立（建项与表结构文档两处都用它）；`tool-md-to-word` 保持独立（只有 4 KB，并入 `flow-deliver` 会让一次「md 转 Word」加载整个交付技能）。

### 5.9 规则的单一出处

| 内容类别 | 唯一出处 | 别处怎么写 |
|----------|----------|------------|
| 某个环节怎么做 | 对应阶段技能 | 一行「见 X 环节」 |
| 端通用约定 | `flow-frontend` / `flow-backend` | 模块技能一行指向 |
| 模块编码规则 | 对应 `be-*` / `fe-*` | 阶段技能只留流程项，不复查述规则 |
| 框架与模板事实（有什么类、页面、结构） | `framework-guide` | 规则技能一行指向 |
| 跨端契约（类型映射、权限串、API 约定） | 大脑 `references/cross-side-contracts.md` | ③④⑥ 引用 |
| 行为准则、澄清规则、文档驱动通用规则 | 大脑 `references/shared-rules.md` | 各阶段技能一行指向 |
| 任务 / 改动 → 技能 | `routing.json` | 大脑照抄成表，断言核对 |
| 模板版本导致的行为差异 | `flow-scaffold` | 一行指向 |

## 6. 路由清单 `routing.json`（单一出处）

### 6.1 位置与消费方

放插件根 `plugins/thirdnet-fullstack/routing.json`（`.claude-plugin/` 只放清单，仓库现行约定）。四类消费方：

| 消费方 | 怎么用 |
|--------|--------|
| `hooks/skill-gate.mjs --pre` | 从 `gate` 段算出编辑某文件前必须加载的技能 |
| 大脑 `thirdnet-fullstack` | `stages` / `tasks` / `modules` 抄成三张表 |
| `scripts/check-layout.mjs` | 核对清单自身合法，以及清单与技能目录、大脑、合规门一致 |
| 插件 `README.md` 技能清单（根 `README.md` 只有插件徽标式条目，没有技能清单） | 按层分组列出（入口 / 阶段 / 模块 / 手册 / 工具），断言核对与 `layers` 一致 |

### 6.2 结构

以下为结构示意（`stages` / `tasks` / `modules` / `gate` 均只列节选条目，完整条目见本节后续表格与 §5.4）：

```json
{
  "version": 1,
  "external": ["vue-best-practices", "vue-pinia-best-practices", "vue-router-best-practices",
               "vue-jsx-best-practices", "create-adaptable-composable", "frontend-design"],
  "layers": {
    "brain":  ["thirdnet-fullstack"],
    "flow":   ["flow-scaffold", "flow-plan", "flow-frontend", "flow-backend",
               "flow-test", "flow-review", "flow-deliver"],
    "module": ["be-api", "be-data", "be-auth", "be-cache", "be-job", "be-dict",
               "fe-api", "fe-admin", "fe-miniapp", "fe-dict", "fe-style"],
    "guide":  ["framework-guide"],
    "tool":   ["tool-upgrade", "tool-prototype", "tool-mcp", "tool-token-usage",
               "tool-md-to-word", "tool-digital-twin"]
  },
  "stages": [
    { "order": 1, "skill": "flow-scaffold", "name": "建项",
      "produces": ["项目骨架", "README.md"], "next": [2] },
    { "order": 2, "skill": "flow-plan", "name": "规划",
      "produces": ["plan.md", "spec.md", "specs/{页面}.md"], "next": [3, 4] }
  ],
  "tasks": [
    { "id": "new-project", "task": "新建项目（全栈 / 仅后端 / 仅管理后台 / 仅小程序 / 加微服务）",
      "skills": ["flow-scaffold", "tool-mcp"] },
    { "id": "new-module", "task": "新增完整模块 / 跨端改造 / 需求变更",
      "skills": ["flow-plan", "flow-frontend", "flow-backend", "flow-test", "flow-review", "flow-deliver"] }
  ],
  "modules": [
    { "skill": "be-auth", "loads": "写或改认证、登录、Token、权限标注、菜单定义、加密" }
  ],
  "gate": {
    "backend": [
      { "skill": "flow-scaffold", "regex": ["program\\.cs$"], "hint": "创建微服务项目必须" },
      { "skill": "be-api", "any": ["controller", "services/", "dtos/", "filters/", "hosting/"],
        "regex": ["startup\\.cs$"], "hint": "API/Controller/Service/DTO/DI 注册开发必须" }
    ],
    "frontend": [
      { "skill": "vue-best-practices", "regex": ["\\.(vue|ts|tsx)$"], "hint": "所有 Vue/TS 开发必须" },
      { "skill": "fe-api", "any": ["api/", "mock/"], "hint": "API/Mock 模块必须" },
      { "if": { "write": true, "project": "minigram" },
        "regex": ["(^|/)(views|pages|components)/"], "ext": ["vue"],
        "anyOf": ["fe-miniapp", "fe-admin", "frontend-design", "fe-style"], "hint": "…" },
      { "if": { "write": true, "project": "web" },
        "regex": ["(^|/)(views|pages|components)/"], "ext": ["vue"],
        "anyOf": ["fe-admin", "frontend-design", "fe-style"], "hint": "…" },
      { "if": { "project": "minigram" }, "skill": "fe-miniapp", "any": ["styles/"],
        "regex": ["\\.(scss|css)$"], "hint": "…" },
      { "if": { "project": "web" }, "skill": "fe-style", "any": ["styles/"],
        "regex": ["\\.(scss|css)$"], "hint": "…" }
    ]
  }
}
```

**`stages`** 七条按 §5.4 的环节表写全（`order` / `skill` / `name` / `produces` / `next`）。

**`tasks`** 十二条，大脑的任务路由表照此成表：

| `id` | 任务 | 技能 |
|------|------|------|
| `new-project` | 新建项目（全栈 / 仅后端 / 仅管理后台 / 仅小程序） | `flow-scaffold`、`tool-mcp` |
| `new-service` | 给已有解决方案加 Service 微服务 | `flow-scaffold` |
| `new-module` | 新增完整模块 / 跨端改造 / 需求变更 | `flow-plan`、`flow-frontend`、`flow-backend`、`flow-test`、`flow-review`、`flow-deliver` |
| `small-change` | 既有模块小改（轻量路径） | `flow-frontend`、`flow-backend`、`flow-test`、`flow-review` |
| `frontend-only` | 仅前端（页面 / 组件 / 路由 / 类型） | `flow-frontend` |
| `backend-only` | 仅后端（实体 / 接口 / 权限 / 缓存 / 任务） | `flow-backend` |
| `miniapp` | 新建小程序门户 / 在小程序里加业务模块 | `flow-scaffold`、`flow-frontend` |
| `test-only` | 跑 E2E / 回归 / 起测试环境 / 补用例 / 出测试报告 | `flow-test` |
| `review-only` | 审查 / 上线前检查 / 排查前后端数据、格式、权限不一致 | `flow-review` |
| `deliver-docs` | 生成 / 导出交付文档 | `flow-deliver`、`tool-md-to-word` |
| `framework-lookup` | 查框架与模板提供了什么、模板结构 | `framework-guide` |
| `tools` | 模板升级 / 原型分支同步 / MCP 装配 / Token 分析 / 数字孪生 / md 转 Word | 六个 `tool-*` |

单侧任务里的新模块仍要先过 ②——这类条件写在表的「说明」列，不进 `skills`（断言只比技能集合）。

**`modules`** 十一条，每条一个模块技能加一句「什么时候加载」，供大脑成「改到什么 → 加载哪个模块」表。

**`gate`** 是现行 `skill-gate.mjs` 的规则按新名照搬，行为不变：

| 端 | 条件 | 路径匹配 | 要求 |
|----|------|----------|------|
| 后端 | — | 正则 `program\.cs$` | `flow-scaffold` |
| 后端 | — | 含 controller / services/ / dtos/ / filters/ / hosting/ 之一，或正则 `startup\.cs$` | `be-api` |
| 后端 | — | 含 models/ / configurations/ / dbcontext / migrations / sqlgroup / groupquery / wherequerytype / bulkcopy / migratehelper / seeddata / deptnameuniquenessguard / configsync 之一 | `be-data` |
| 后端 | — | 含 auth/ / crypto / signer / passwordhasher / jwt / permissionauthorize / rolemenu / appauthgate / appuseractive / usertypeguard / menusync 之一 | `be-auth` |
| 后端 | — | 含 cache/，或正则 `cache\.cs$` | `be-cache` |
| 后端 | — | 正则 `(jobs?\|tasks?\|workers?)/` 或 `(job\|task\|worker)\.cs$` | `be-job` |
| 后端 | — | 含 enums/ / systemdict / systemenumdict / enummeta 之一 | `be-dict` |
| 前端 | — | 正则 `\.(vue\|ts\|tsx)$` | `vue-best-practices`（外部） |
| 前端 | — | 含 api/ 或 mock/ | `fe-api` |
| 前端 | — | 含 stores/ | `vue-pinia-best-practices`（外部） |
| 前端 | — | 含 router/ | `vue-router-best-practices`（外部） |
| 前端 | Write；小程序工程 | 正则 `(^\|/)(views\|pages\|components)/` 且 `.vue` | 组内任一：`fe-miniapp`、`fe-admin`、`frontend-design`、`fe-style` |
| 前端 | Write；Web 工程 | 同上 | 组内任一：`fe-admin`、`frontend-design`、`fe-style` |
| 前端 | 小程序工程 | 含 styles/，或正则 `\.(scss\|css)$` | `fe-miniapp` |
| 前端 | Web 工程 | 同上 | `fe-style` |

`Program.cs` 归 `flow-scaffold` 的原因：手写它多半是在绕开模板建服务，拦下来让它走建项环节；已有服务的启动细节在 `framework-guide`，建项技能里一行指过去。

匹配语义（与现行行为逐条等价）：

- 路径先归一：反斜杠转正斜杠、转小写。
- `if` 的条件全成立才启用该条：`write` = 本次工具是 Write；`project` = 路径含 `minigram/` 段或落在 `src/pages/` 时为 `minigram`，否则 `web`。
- 路径匹配：`any` 里任一子串命中，或 `regex` 里任一条命中，且后缀在 `ext` 里（没写 `ext` 则不限）。
- `skill` = 必需的单个技能；`anyOf` = 组内任一已加载即满足；`hint` = 缺失时的提示。
- 后端规则只对 `.cs` / `.csproj` 生效，前端规则只对 `src/` 下的 `.vue|ts|tsx|scss|css` 生效（与现行入口判定一致）。

### 6.3 合规门改造（`hooks/skill-gate.mjs`）

- `requiredBackendSkills` / `requiredFrontendSkills` 签名与导出不变，内部改读清单的 `gate` 段；`BACKEND_HINT` / `FRONTEND_HINT` 并入各条规则的 `hint`。
- `EXTERNAL_SKILLS` 改由清单的 `external` 派生，导出名不变（测试与发版断言沿用）。
- 清单缺失或不是合法 JSON 时，视为没有必需技能（放行），与现有「任何异常放行」的约定一致；靠发版断言和单测保证清单本身不出错。
- 钩子不再单文件自包含：`routing.json` 随插件一起分发，脚本按自身位置（`<插件根>/hooks/` 的上一级）读取。`hooks/skill-gate.test.mjs` 的「入口守卫」用例会把脚本单独拷到临时目录、再经目录链接调用，该用例必须连同 `routing.json` 一起拷到临时插件的对应位置——否则复制出来的脚本读不到清单，按「无必需技能」放行，断言会失败。
- `ownSkillNames()`（读 `skills/` 目录名）与 `--read` 拦截逻辑不变。
- `--post` 文案里的技能名与模板出处更新（如「backend-workflow 技能中的 project-spec-template」改为 `flow-plan`）。

合规门的检查范围与现行逐条等价：仍按文件路径触发、只对编辑后端 / 前端代码生效，不扩大。名称上唯一的变化是 `Program.cs` 一条——原 `net-microservice-generator` 已拆散，由 `flow-scaffold` 承接（见上）。

## 7. 内容迁移对照

### 7.1 技能级

见 §5.1「来自」一列。内容跨新目录拆分的三个技能（`net-microservice-generator` 拆散；`admin-template-setup`、`uniapp-template-setup` 拆出安装部分）与三个新建技能的明细：

| 旧技能 | 内容去向 |
|--------|----------|
| `admin-template-setup` | 安装步骤、前置条件、品牌参数、安装后验证、安装类常见问题 → `flow-scaffold/references/web-creation.md`；生成项目结构概览 → `framework-guide/references/web-template.md`；模板保护原则 + CRUD 页面开发 + `crud-page-development-guide.md` → `fe-admin` |
| `uniapp-template-setup` | 安装步骤、安装后验证、安装类常见问题 → `flow-scaffold/references/minigram-creation.md`；结构 → `framework-guide/references/minigram-template.md`；保护清单 + 页面开发规则 + `minigram-page-development-guide.md` + 凭据与后端对接 → `fe-miniapp` |
| `net-microservice-generator` | 创建命令、前提、创建后校验 → `flow-scaffold/references/service-creation.md`；`ServiceDbContext`、`Startup.cs`、管道与中间件、Redis、配置管理、`Program.cs` → `framework-guide/references/service-template.md`；「添加业务模块」与迁移命令 → `flow-backend`（一句：微服务里的模块开发同样走本环节） |
| `flow-scaffold`（新建） | 上述三个安装部分 + `thirdnet-fullstack`「全栈项目创建」（目标目录布局、创建步骤）+ `backend-workflow`「项目创建」 |
| `flow-plan`（新建） | 两个工作流的「需求澄清」「文档驱动」「开发阶段 0.5–1」+ 文档模板 + 新的 `plan-template.md` |
| `framework-guide`（新建） | 见 §5.7 |

### 7.2 参考文件级

| 旧文件 | 新位置 |
|--------|--------|
| `backend-workflow/references/project-creation.md`、`template-install.md` | `flow-scaffold/references/` |
| `backend-workflow/references/internal-registry.md` | `framework-guide/references/registries.md` |
| `backend-workflow/references/framework-and-template-catalog.md` | 拆入 `framework-guide/references/backend-framework.md` 与 `admin-template.md` |
| `backend-workflow/references/di-pipeline-and-startup.md` | `framework-guide/references/startup-pipeline.md` |
| `backend-workflow/references/project-spec-template.md` | `flow-plan/references/backend-spec-template.md` |
| 两份 `changelog-template.md`（内容不同，差 43 行） | 合并为 `flow-plan/references/changelog-template.md`，两侧差异写在同一份里 |
| `frontend-workflow/references/project-spec-template.md`、`page-spec-template.md` | `flow-plan/references/frontend-spec-template.md`、`page-spec-template.md` |
| `frontend-workflow/references/project-init.md`、`markdown-viewer.md`、`marked-js-setup.md`、`tech-stack-and-templates.md` | `flow-scaffold/references/`（`tech-stack-and-templates.md` 是索引，内容并入 `flow-frontend` 技术栈一节后删除） |
| `frontend-workflow/references/project-structure.md`、`page-loading-examples.md`、`sfc-large-component-refactoring.md` | `flow-frontend/references/`（后者改名 `sfc-limits.md`） |
| `frontend-workflow/references/e2e-test-index.md` | `flow-test/references/ts-test-index.md` |
| `admin-template-setup/references/crud-page-development-guide.md` | `fe-admin/references/` |
| `uniapp-template-setup/references/minigram-page-development-guide.md` | `fe-miniapp/references/` |
| `net-microservice-generator/references/framework-pipeline.md`、`appsettings-management.md` | 并入 `framework-guide/references/service-template.md` |
| `thirdnet-fullstack/references/shared-workflow-rules.md` | 拆入 `thirdnet-fullstack/references/shared-rules.md`、`flow-test`、`flow-review` |
| `thirdnet-fullstack/references/admin-module-mapping.md` | 并入 `framework-guide/references/admin-template.md` |
| `api-typescript-spec/references/*`、`net-*/references/*`、`design-apple/references/*`、`fullstack-review/references/*`、`thirdnet-doc-generator/references/*`、`thirdnet-template-upgrade/references/*`、`proto-workflow/references/*` | 随技能改名迁到对应新目录，文件名不变 |
| `e2e-testing/*`、`thirdnet-mcp-setup/*`、`token-usage-analysis/*`、`thirdnet-digital-twin/*`、`md-to-word/*` | 随技能改名整体迁移（含 `assets/`、`scripts/`、`evals/`） |

### 7.3 明确不再保留的重复内容（删除清单）

内容保全审计（§9.3）以这份清单为豁免依据；不在清单里的旧内容必须能在新树里找到落点。

1. 三个流程技能里的路由表、编码前检查清单、技能调用检查清单——合为 `routing.json` 与大脑一张表。
2. `backend-workflow`「代码规范速查」表，以及两个工作流完成校验里复述模块规则的条目——规则正文在模块技能。
3. 「测试阶段怎么委派」在各处的复述——保留 `flow-test` 一份 + 大脑环节表一行。
4. 「Stop Hook 强制审查」「交付前最后一步」在各处的复述——保留 `flow-review` 一份。
5. 「带测试底座 / Admin 模板 0.0.72 起自动识别」在各处的复述——保留 `flow-scaffold` 一份。
6. 技能正文里的「结构约定」版本同步说明，以及插件自身版本的演进注记（「x.y.z 起……」「原先……已改」）——归仓库 `CLAUDE.md` 与 `CHANGELOG.md`。只删纯历史注记，涉及模板版本的保留。
7. 模块技能里纯罗列类型与命名空间的「框架类型速查」表——归 `framework-guide`。
8. 各技能末尾与路由表重复的「相关技能」清单——改为「相关规则」里只列有规则依赖的技能。
9. `thirdnet-fullstack`「技能构成」清单——归插件 README 与路由清单。

### 7.4 明确不动

编码规则的语义、示例代码、`assets/`、`scripts/`、外部技能引用方式、四道收尾门的判定规则、文档种类与位置、两个子代理的名称。`evals/` 随目录迁移，其中入口技能的评测用例按 §8.3 重写。

## 8. 连带改动

### 8.1 钩子

- `hooks/hooks.json`：Stop 提示词里的技能名（`fullstack-review` → `flow-review`、`e2e-testing` → `flow-test`）与模板出处（改为 `flow-plan`）；`description` 更新。四道门的判定规则一字不改。
- `hooks/skill-gate.mjs`：见 §6.3。
- `hooks/skill-gate.test.mjs`（902 行）：技能名替换；新增用例——清单加载成功、清单缺失时无必需技能、清单里的技能名都在 `layers` 或 `external` 里、`if` 条件（`write` / `project`）的四种组合。

### 8.2 子代理（`agents/`）

`frontend-developer`、`backend-developer` 名称不变。正文的技能名更新；定位改为「并行模式下的执行单元」；「强制技能调用」改为 `flow-frontend` / `flow-backend` + 对应模块技能。

### 8.3 评测用例（`evals/`）

- `thirdnet-fullstack/evals/evals.json` 现有 3 条都按旧的并行流水线写（派 `frontend-developer` 出契约、征询并行、子代理失败的护栏）。按新默认重写：新增完整模块 → ② 规划后在主会话顺序走 ③④⑤⑥⑦；多模块逐个走；再加一条「用户要求并行」的用例覆盖子代理模式（子代理失败不再并行重试的护栏挪到这条里）。
- 其余技能的 `evals/` 随目录迁移，内部引用的技能名更新。

### 8.4 发版断言（`scripts/check-layout.mjs` + `check-layout-rules.mjs`）

**修改**

- 技能计数六处 → 26；根 README 分类明细行 → 「1 入口 + 7 阶段 + 11 模块 + 1 手册 + 6 工具」。
- `STALE_CLAIM_RULES` 新增 23 条旧技能名规则（24 个旧名里 `thirdnet-fullstack` 保留不变，其余 23 个改名或拆散）：扫描范围内命中即报。每条规则前后都加边界（前一位不是字母、数字、`_`、`-`，后一位同理），`tool-md-to-word` 里的 `md-to-word` 因此不会被误报。两种行豁免：同一行出现了对应的新名（迁移对照表的行，写成 `旧名` → `新名`）；首列为日期的表格行（《全栈开发手册》更新日志的历史行）。`thirdnet-fullstack` 本身不变、不设规则。

**新增五组**

| 组 | 断言 |
|----|------|
| 清单自身 | `skills/` 下带 `SKILL.md` 的目录集合 = `layers` 各层并集；层前缀与所在层一致（`flow-*` / `be-*`、`fe-*` / `framework-guide` / `tool-*` / `thirdnet-fullstack`）；清单引用的技能都存在（自有或 `external`）；`stages` 的技能都在 `flow` 层、`order` 为连续的 1–7、`next` 指向存在的序号；`gate` 规则里的技能名都在 `layers` ∪ `external` |
| 大脑一致 | 大脑里三张表的列固定：环节表 `序号 \| 环节 \| 执行技能 \| 产出文档 \| 何时进入 \| 做什么`，任务路由表 `id \| 任务 \| 技能 \| 说明`，模块表 `技能 \| 什么时候加载`；技能名在格内用反引号、多个用「、」分隔。断言比：环节表的序号 / 执行技能 / 产出文档 = `stages`；任务路由表每行的 `id` 与技能集合 = `tasks`（不计顺序）；模块表的技能集合 = `modules` |
| 写作约定 | 描述折叠空白后 ≤ 300 字符；七个阶段技能的描述都以「环节 N·」开头且 N = `stages[].order`，都含 §5.4 的七个二级标题（顺序不限）；十一个模块技能都含「适用范围 / 代码审查清单 / 相关规则」 |
| 单一出处 | 机制与过期说法断言相同、扫描范围共用：每条规则是「命中式 + 允许出现的文件」，命中式出现在允许列表之外的文件即报。先收五条：测试阶段委派段（只许 `flow-test`）、Stop 审查段（只许 `flow-review`）、外部技能安装命令块（只许 `flow-frontend`，另放行插件 README、根 README 与《全栈开发手册》的安装说明）、Admin 模板 0.0.72 自动识别的完整说明（只许 `flow-scaffold`，另放行 `tool-upgrade`、根 `CLAUDE.md` 与《全栈开发手册》）、模板安装四步里的「清 http-cache」（只许 `flow-scaffold`）。命中式要取整句，钩子提示词这类必须复述的地方列入允许清单；误伤多的条目不加。「changelog 三件套位置」不收——审查规则、规格模板、模板结构说明与钩子提示词里都有合法复述，收了必误伤 |
| 插件 README | 技能清单按层分组（入口 / 阶段 / 模块 / 手册 / 工具 五个 `###` 标题），与 `layers` 一致；根 README 仍按现有断言核对版本行与计数 |

`scripts/check-layout.test.mjs` 按现行做法补用例（仓库副本变异后运行脚本）。

### 8.5 文档同步

| 文档 | 改动 |
|------|------|
| 插件 `README.md` | 技能清单按四层重写；钩子、子代理、使用方式章节更新；加「旧名对照」表（23 行，每行写成 `旧名` → `新名`） |
| 根 `README.md` | `thirdnet-fullstack` 条目、目录结构、分类明细行；「已并入」的 `md-to-word`、`thirdnet-template-upgrade` 两个条目改名为 `tool-md-to-word (v0.1.3)`、`tool-upgrade (v0.13.4)`（保留现有版本行断言） |
| 根 `CLAUDE.md` | 「技能体系」一节按四层重写；钩子路由描述；新增「技能编写约定」小节（四层骨架、描述格式与上限、单一出处规则、新增或改名技能时要动的六类地方） |
| `全栈开发手册.md` | 第 4 章按四层重写并加旧名对照表；2.5、3.x 的技能名与调用示例更新；更新日志加一行（带日期的历史行里的旧名不改） |
| 新人手册 `docs/new-hire-manual` | 下篇第 8 章总表按四层重写；第 9–14 章对应关系不变（9 建项 → ①，10 需求 → ②，11 开发 → ③④ + 模块，12 测试 → ⑤，13 审查与交付 → ⑥⑦，14 进阶与专项 → 工具），逐章改名；`tools/contract.json` 的逐章技能名更新，并新增「章节里不得出现旧技能名」的测试；上篇第 1–7 章只改个别技能名（6 处，另附录 1 处），12 条已实跑验证的主线提示词不动。封面的手册版本与「适用版本」表更新，更新记录加一行并写明旧名对照在哪看；不把 3.7.6 上的实跑结论写成 4.0.0 上验证过 |

### 8.6 版本与变更记录

- 插件 3.8.0 → **4.0.0**；清单顶层 0.109.0 → 0.110.0。
- 技能版本：继承旧技能的版本号——结构有变的次版本号 +1、修订号归零；仅改名的修订号 +1。三个新建技能从 1.0.0 起：`flow-plan`、`framework-guide`，以及 `flow-scaffold`（它沿用 `net-microservice-generator` 的目录，但内容是重新组装的，按新建算）。
- `CHANGELOG.md` 的 4.0.0 条目：改动摘要、**新旧技能名对照表**、同事迁移指引（更新插件、旧名调用怎么换、自然语言触发不受影响）。

## 9. 迁移与验证

### 9.1 切换方式

干净切换，不保留旧名别名。理由：每个别名都会在所有同事的每次会话里多占一行技能清单；自然语言触发靠描述，不受改名影响；点名调用靠对照表过渡。对照表放进 `CHANGELOG.md`（权威的一份）、插件 README 与《全栈开发手册》（各一份简表，每行写成 `旧名` → `新名`，旧名断言对这种行豁免，见 §8.4）；新人手册只在更新记录里写明去哪看——新人没见过旧名，不需要整张表。

### 9.2 实施顺序（给计划的前提）

在特性分支上做，合并前全量验证。

1. **行为不变的准备**：新增 `routing.json`（先填旧技能名）；合规门改读清单；钩子测试全绿。这一步单独可发，改名时只需改清单与目录。
2. **原子改名**：现有断言覆盖到的东西在同一个提交里改完——23 个目录 `git mv` 改名、三个新建技能（先放骨架：合法 frontmatter + 固定标题；`flow-scaffold` 直接用 `net-microservice-generator` 改名后的目录）、`routing.json` 换新名、`hooks.json` 与子代理、钩子测试、五处版本号、六处技能计数、根 README 的技能版本行，以及 `scripts/check-layout.test.mjs` 里写死的旧目录名、旧版本号与旧计数（不一起改，这份测试在改名后会成片失败）。24 个旧目录名全部消失；被拆技能的内容此时可整体暂存在继任技能里（`net-microservice-generator` 暂存在 `flow-scaffold`）；技能之间的交叉引用同步改名，相对链接保持有效。新人手册不在这步动。
3. **内容搬迁**：按 §7 分多个提交搬内容、删重复、瘦身大脑；每个提交不改技能名与数量，断言保持绿。移动参考文件的提交里，同步改 `check-layout.test.mjs` 中指向这些文件的用例（它写死了被链接文件的位置与链接数）。
4. **收尾**：新增断言；新人手册下篇第 8–14 章、`tools/contract.json` 与其测试一起改（分开改会让手册自己的测试红）；`全栈开发手册.md` 与插件 README 的正文；`CHANGELOG.md`；`CLAUDE.md`「技能编写约定」。

### 9.3 验证

- `node --test`：`skill-gate.test.mjs`、`check-layout.test.mjs`、e2e 编排器的四个测试文件与 Python 骨架单测（后两者不受影响，照跑）。
- `node scripts/check-layout.mjs` 全绿。
- **内容保全审计**（一次性脚本，不入库）：以基线 `f192448` 的 24 个技能目录为输入，逐文件抽出二级 / 三级标题与代码块（代码块空白归一后全等比对）；比对前先把新旧名对照应用到旧文本；报告在新树里找不到的条目。每条要么在 §7.3 的删除清单里有归属，要么必须找到落点。表格行不纳入比对（重排会大量改动格式），表格里的规则靠「所在标题必须存在」兜底。
- 新人手册：`docs/new-hire-manual/tools` 的构建与测试通过。
- **实跑**：需要你先把本机插件更新到新版本（ZCode 与 Claude Code 各一次），之后在一个临时 ThirdNet 项目里走一遍「加一个模块」——看大脑列出环节清单、依次加载阶段技能、合规门按新名放行与拦截；Claude Code 一侧另看收尾四道门是否照常触发。

## 10. 由我做出的取舍（请过目）

1. **环节合并**：「建项」作为第 ① 环节（你的清单从需求分析开始，但每个项目都先建项，且安装步骤现在散在五六个技能里）；需求分析与任务分解合成「规划」；阶段文档与交付合成「文档与交付」；「设计」即开发的第一步（契约先行）。
2. **命名方案**：`flow-*`（不带序号）、`be-*` / `fe-*`、`framework-guide`、`tool-*`，全表见 §5.1。阶段技能的描述以「环节 N·名称」开头——名字不带序号，清单上仍看得出顺序，调整顺序时改描述不改名。`fe-miniapp` 用「小程序」的通称，不用目录名 `minigram` 或框架名 `uniapp`。
3. **干净切换**，不留旧名别名（理由见 §9.1）。
4. **文档种类与位置都不变**：不新增需求文档、任务文件；`plan.md` 成为任务清单的落点，位置仍在 `backend/{ProjectName}.Admin/`（全栈布局下放在后端目录里不算自然，但收尾门、审查、两本手册都按这个位置写，搬一次代价大、收益小）。
5. **默认在主会话顺序推进**，不再每次征询并行；并行子代理是用户点名才用的可选模式。与你的全局规则一致；代价是主上下文占用比并行高。
6. **路由清单放插件根**；清单缺失或损坏时合规门放行（与现有异常处理约定一致）。
7. **合规门范围不变**，不新增对阶段技能的强制。
8. **Python E2E 通道**（非 ThirdNet 项目）保留在 `flow-test`——是既有能力，虽然不围绕框架，不擅自删。
9. **六个工具技能留在本插件**，归「工具」一层，不拆成独立插件。
10. **`tool-mcp`、`tool-md-to-word` 保持独立技能**，不并入建项与交付（两处要用、体积小）。
11. **描述上限 300 字符**；大脑 250 行以内、手册正文 120 行以内。
12. **版本规则**：插件 4.0.0；技能继承版本号——结构有变的次版本号 +1、修订号归零，仅改名的修订号 +1；三个新建技能（含沿用旧目录的 `flow-scaffold`）从 1.0.0 起。与 §8.6 是同一条规则。
13. **框架仓里提到旧技能名的地方不在本次范围**（另一个仓库，本次不改）。`D:\Vibe\ThirdNet.AI` 里有 44 个文件提到旧技能名，全部是注释、文档与一条提示文案，没有按技能名读插件文件的功能依赖，改名后只是指向旧名。其中 20 个会随模板或测试底座下发到生成项目（后端模板的 `gitignore.txt`、`e2e-tests/` 的说明与注释、`frontend/minigram/` 与 `frontend/web/` 源工程里的 spec、changelog 与注释——Web 模板包是从 `frontend/web/` 同步出来的，改源工程即可）；其余是框架仓自己的文档、两处代码注释和 15 份历史计划。完整清单会写进 4.0.0 变更记录——要不要我顺手改框架仓，由你定。
14. **新人手册上篇不动**：12 条主线提示词已实跑验证，只改下篇。
15. **手册的细化程度**：重组为主 + 每个组成部分按覆盖清单核对补缺，不穷尽 API。
16. **旧名对照表只放三处**：`CHANGELOG.md`（权威的一份）、插件 README 与《全栈开发手册》（各一份简表，每行写成 `旧名` → `新名`）。旧名断言对「同一行有新名」的行豁免，对照表不会被自己的断言拦住。新人手册不放整张表，只在更新记录里指路——这一点与初稿「两本手册都放」不同，是我评审时改的。
17. **不等框架调整完，结构先行**：本轮重构是纯整理（改名、分层、单一出处、断言、文档），不改任何规则的语义，所以不依赖框架代码处在哪个版本；框架与模板的说明只搬迁、不对照在途代码补写（§5.7）。等框架在途的两项（RBAC 鉴权 E2E 全量覆盖、API Key Scope）落地并发版后，再在新的结构上做一轮「对照最新代码校准」。等下去的问题：「调整完」没有时间点，而这期间每次框架发版都得往旧的散乱结构里同步——正是这次重构要消除的成本。若你了解到框架即将有改动流程或模板布局的变化（比如新的工程布局、新的模板类型），告诉我，流程技能的设计要跟着调。

## 11. 留给实施者的

- 各技能正文的具体措辞；同一映射内的文件拆并细节。
- `routing.json` 的字段排列与注释方式；`tasks` 与 `modules` 的分条措辞（语义以 §5.4、§5.1 为准）。
- 测试用例的具体写法；审计脚本的实现与存放位置。
- 在 §9.2 的约束下划分提交；各技能的具体版本号（在 §8.6 的规则内）。
- 两个工作流里两份 `changelog-template.md` 的合并方式。
- 覆盖清单里缺项的具体补写内容。
