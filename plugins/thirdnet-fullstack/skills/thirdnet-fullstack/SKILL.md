---
name: thirdnet-fullstack
description: >
  全栈 Admin 功能开发协调指南（全栈场景唯一入口技能）。当同时开发前端页面与后端 API、新增完整
  Admin 模块、修改跨前后端 API 契约、排查前后端数据/格式/权限不一致、想把前后端开发并行或问开发
  怎么提速时使用：任务路由（全栈 vs 仅前端/仅后端）、前端先行开发顺序（新增模块先冻结契约，再让
  页面开发与后端实现并行）、前后端类型映射、RBAC 权限桥接、共享 API 约定同步检查清单、全新项目
  创建路径，以及子代理调度（backend-developer / frontend-developer，Task 派发重型阶段）。
license: MIT
metadata:
  version: "3.8.0"
  author: thirdnet
---

> **结构约定**：本技能位于 `plugins/thirdnet-fullstack/` 插件包内（`skills/thirdnet-fullstack/`），由 `marketplace.json` 的 `thirdnet-fullstack` 条目以 `source: ./plugins/thirdnet-fullstack` 加载。插件同时提供两个瘦封装子代理（`agents/backend-developer.md`、`agents/frontend-developer.md`），用于重型阶段的隔离派发（见下文「子代理调度（推荐）」）。版本号以 `.claude-plugin/plugin.json`、本文件 frontmatter `metadata.version` 与 `.claude-plugin/marketplace.json` 三处为准，三者保持一致（`README.md` 版本行与仓库根 `CLAUDE.md` 的版本引用须同步更新，`scripts/check-layout.mjs` 发版断言）。

---

# 全栈 Admin 功能开发协调指南

本技能是前后端协同开发的桥梁，定义全栈功能开发顺序、类型映射规则、权限桥接和约定同步机制。本插件（`thirdnet-fullstack`）是 ThirdNet 自有前后端开发技能的唯一来源，统一 `thirdnet-fullstack:` 命名空间；通用的 Vue / Pinia / Router / JSX 规范、Composable 设计与 `frontend-design` 这 6 个技能**不在本插件内**，由外部插件市场提供，使用前须先安装（来源、安装命令与缺失时的处理见 `frontend-workflow`「外部技能依赖检查」），未安装时编辑前端代码会被合规门拦截。本插件自带 PreToolUse 钩子，编辑前后端代码前强制调用对应技能。

> 后端可复用的框架/模板能力（命名空间 + 用途）见 `backend-workflow` 的 [framework-and-template-catalog](../backend-workflow/references/framework-and-template-catalog.md)；各能力的"参考文件"列已标注生成项目内相对路径。

## 技能构成（自有 + 外部引用）

- **后端技能**：`backend-workflow`、`net-api-developer`、`net-efcore-developer`（含批量操作）、`net-auth`、`net-cache-use`、`net-background-job`、`net-enum-dict`、`net-microservice-generator`
- **前端技能（本插件自有）**：`frontend-workflow`、`api-typescript-spec`、`admin-template-setup`、`uniapp-template-setup`、`vue-enum-dict`、`design-apple`
- **前端技能（外部插件提供，使用前须安装）**：`vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design`——来源、安装命令与缺失时的处理见 `frontend-workflow`「外部技能依赖检查」
- **质量保障**：`fullstack-review`——功能开发完成后的全栈代码审查与验证（前后端规范、API、数据库、跨端契约、业务正确性、性能、安全、文档），产出审查报告与修改方案；由 Stop Hook 在收尾时强制
- **测试体系**：`e2e-testing`——一个技能、两条通道（`detect` 按项目形态自动选：ThirdNet Admin 模板项目的 TS 底座 / 非 ThirdNet 项目的 Python 套件），共用「探测 → 环境 → 补用例 → 后台执行 → 报告 → 覆盖对账（功能覆盖率与未覆盖清单）→ 修复闭环」，执行前先问执行模式（自动修复默认 / 只测不修只列失败与归因、不修复不隔离），功能开发完成后走本技能的「测试阶段」
- **文档交付**：`thirdnet-doc-generator`——功能开发完成后基于代码库功能模块生成项目交付文档（需求规格说明书、系统设计文档、用户手册、测试用例文档等，每类有专属模板），输出 Markdown 并可转 Word；与 `fullstack-review` 同级，属交付类技能
- **原型分支同步编排**：`proto-workflow`——维护固定命名原型分支 `{Project}.Proto`，与 main 双向 `svn merge` 同步（main→.Proto 拉取基线 / .Proto→main 合并回）；支持派生原型功能分支 `{Project}.Proto.{Feature}` 并行开发、选择性合并到主干（一个合并、另一个留分支），六确认门；编码委托前后端工作流；属流程编排类技能
- **工具与资产**：`thirdnet-template-upgrade`（前后端模板版本升级检测与同步）、`thirdnet-mcp-setup`（Postgres MCP 装配，Admin 创建时默认挂 `@bytebase/dbhub`）、`md-to-word`（Markdown 转 Word 文档转换）、`token-usage-analysis`（当前会话 Token 消耗统计分析：解析会话日志 / /context 报告，分类占比 + 子代理汇总 + 节省优化建议）、`thirdnet-digital-twin`（园区 3D 数字孪生模块生成，Vue 3 + Three.js 完整范式资产）

## 技能加载纪律（强制）

- 需要某技能的规则、命令、目录约定时，**唯一正确动作是调用 Skill 工具**（其返回正文即该技能 SKILL.md 全文，并会激活写代码前的合规检查状态）。裸名与 `thirdnet-fullstack:` 前缀名等价，任一形式均可。**外部技能不同**：用裸名或其所属插件的 `插件名:` 前缀名（如 `vue-best-practices:vue-best-practices`）；`thirdnet-fullstack:vue-best-practices` 这类旧前缀名已失效，按它调用会失败，也不会让合规门放行。
- **禁止用 Read 读取任何技能入口正文（`skills/*/SKILL.md`）**——会以完全相同的内容重复占用上下文，且不会激活合规检查状态；工作区外的本插件自有技能与 6 个外部技能的正文还会被 Read 拦截钩子直接阻断（钩子只拦这些，其他插件的技能不拦；上述纪律对任何技能入口正文都适用）。
- 只有 `skills/*/references/*.md` 这类附属参考文档才用 Read / Grep 打开。
- 本文件及其他技能中出现的「详见 X 技能」「完整命令见 X」「以 X 为权威源」等表述，一律理解为「调用 Skill 工具加载 X 技能」。

## 任务路由（何时用本技能）

接到请求后先判断范围，再决定用本技能还是直接委派单侧工作流：

| 任务特征 | 走法 |
|---------|------|
| **全新 Admin 全栈项目**（后端 + 前端从零创建） | 见下文「全栈项目创建（Admin 模板）」，两端各自走模板创建例外流程 |
| **同时改前端页面 + 后端 API**（新增模块、改跨端契约） | 用本技能的「全栈功能开发流程」（前端先行）：新增完整模块走「先冻结契约，再让页面与后端并行」 |
| **仅后端**（实体/接口/权限/缓存/任务） | 委派 `thirdnet-fullstack:backend-workflow`，不必进本技能 |
| **仅前端**（页面/组件/路由/类型） | 委派 `thirdnet-fullstack:frontend-workflow`，不必进本技能 |
| **新建小程序门户 / 在小程序模板里加业务模块** | 委派 `thirdnet-fullstack:uniapp-template-setup`；若同时要改后端 App 端（`/api/app/*`），仍用本技能的「全栈功能开发流程」协调 |
| **新建 Service 微服务** | 委派 `thirdnet-fullstack:net-microservice-generator`，不必进本技能 |
| **功能开发完成（编码后、审查前）/ 用户直接要求跑 E2E、回归、起测试环境、出测试报告** | Admin 解决方案根带测试底座（`backend/{ProjectName}.Admin/e2e/`，见下文「目标目录布局」）时，走本技能的「测试阶段」——委派 `thirdnet-fullstack:e2e-testing` 补业务用例、起隔离环境、按用户确认的执行模式（自动修复默认 / 只测不修）执行并出报告（探测 → 后台执行 → 报告 → 清理，不在主上下文里手跑），再进审查；不带时跳过并在交付说明里写明，不要为此引入底座 |
| **功能开发完成 / 上线前检查** | 带测试底座时先过「测试阶段」，再委派 `thirdnet-fullstack:fullstack-review` 做全栈审查 |
| **生成项目交付文档**（需求规格说明书 / 系统设计文档 / 用户手册 / 测试用例文档等） | 委派 `thirdnet-fullstack:thirdnet-doc-generator` 基于代码库生成文档 |
| **原型分支同步**（同步原型与 main、把 main 拉进原型分支做原型、原型合并回 main、基于原型分支创建原型功能分支、原型功能分支合并到主干、把原型分支同步到原型功能分支、并行原型、选择性合并、新建迭代原型） | 委派 `thirdnet-fullstack:proto-workflow` 驱动 SVN 原型分支双向同步与并行功能分支选择性合并，编码仍委托对应工作流 |
| **排查前后端数据/格式/权限不一致** | 用本技能的「类型映射」「RBAC 桥接」「共享 API 约定」对照排查（或直接调 `fullstack-review` 跑维度 C） |

本技能与 `backend-workflow`、`frontend-workflow` 互为入口：单侧任务直接用对应工作流，跨端协同用本技能协调。

## 子代理调度（推荐）

对于**重型、自包含**的阶段——一整段前端契约 + CRUD 页面搭建，或一整段后端模块实现（实体 → DTO → Service → Controller → 权限 → DI → 菜单定义）——**优先**通过 Task 工具派发给本插件提供的子代理，而不是在主上下文里逐技能 prose 委派。子代理在隔离上下文中运行，自带 Skill 工具调用与 TodoWrite 步进，完成后返回简洁摘要。这样主上下文只持有契约与协调，显著缓解全栈开发的上下文压力。

本插件提供两个子代理（定义在 `agents/`，分别专精本插件集成的后端/前端工作流）：

- **`backend-developer`**：按前端契约实现后端模块，强制先调 `thirdnet-fullstack:backend-workflow` 等技能；返回摘要含「可测清单」（端点 + 权限串 + 有校验的字段），是「测试阶段」写用例的输入
- **`frontend-developer`**：前端先行产出契约 + CRUD 页面，强制先调 `thirdnet-fullstack:frontend-workflow` 等技能；返回摘要同样含「可测清单」（页面按钮 + 权限串 + 表单校验）

> 子代理上下文与主上下文隔离：它看不到父级的完整对话历史，**只看到你在 Task 派发 prompt 里给它的内容**，因此派发 prompt 必须自包含（见下）。本插件自带的 PreToolUse 钩子（强制编辑前先调对应技能）在子代理上下文里同样生效：合规门按「会话内合并」核验——主会话与同会话各子代理加载过的技能合并计算，带错误结果的失败调用不计——子代理自己加载技能后即可写入。

### 何时派发子代理 vs 直接 prose 委派

| 情形 | 走法 |
|------|------|
| **整段前端契约 + CRUD 页面搭建**（前端阶段步骤 1-6 全套） | Task → `frontend-developer`（**推荐**） |
| **流水线里的两个前端阶段**（契约冻结 = 步骤 1-5；页面 = 步骤 6） | Task → `frontend-developer`，prompt 里写明「阶段：契约」或「阶段：页面」（见下文「新增模块：先冻结契约，再让页面与后端并行」） |
| **整段后端模块实现**（实体/缓存/DTO/Service/Controller/权限/DI/菜单） | Task → `backend-developer`（**推荐**） |
| **单步轻量任务**（仅加一个枚举、改一个字段、加一个权限按钮） | 直接 prose 委派对应工作流/子技能（见下文「Prose 委派（回退）」） |
| **需要跨端对照 / 类型映射 / 同步检查 / 协调** | 留在主上下文，不派发 |

### 派发前必须留在主上下文的工作

子代理是执行单元，**契约定义与协调**仍在主上下文：

1. **任务路由判断**（用上文「任务路由」表）—— 决定是全栈、仅前端、仅后端
2. **契约与字段定义** —— 与用户对齐模块名 / 实体名 / 字段 / 枚举 / 权限前缀（这些是派发 prompt 的输入）
3. **派发后的「约定同步检查清单」**（见下文）—— 对照子代理返回的摘要核验跨端一致性
4. **外部技能安装检查**（派发前端任务前）——在可用技能列表里确认上面 6 个外部前端技能都在；任一缺失则停止，告知用户安装命令（`/plugin install <技能名>@thirdnet-plugins`），不派发、不编码
5. **流水线的征询与汇合**（见下文「新增模块：先冻结契约，再让页面与后端并行」）——问不问并行、冻结之后契约有没有被改，由主上下文把关

### 派发 prompt 必须包含

派发给 `frontend-developer` 或 `backend-developer` 时，Task 的 prompt 必须自包含：

- **模块名 / 实体名**（如 `notice` / `Notice`，含权限前缀 `sys:notice`）
- **字段清单与枚举**（字段名、类型、是否可空、枚举值）
- **文件路径约束**（按全栈布局，如 `frontend/web/...` 或 `backend/{ProjectName}.Admin/...`）
- 派发给 `backend-developer` 时，**额外附上前端已定义的 `I{Entity}Api` 接口签名与 TypeScript 类型清单**（前端先行的契约）
- 明确「按契约实现，不要改契约；如发现契约歧义，用 `AskUserQuestion` 反问」
- **阶段**（派给 `frontend-developer` 时）：不写就是契约 + 页面一整段；流水线里写「阶段：契约」或「阶段：页面」。流水线的并行派发还要给 `backend-developer` 附上可测清单草案，并写明「并行模式：契约已冻结」

### Task 工具派发示例（以「通知管理 notice」为例）

前端阶段派发（产出契约 + CRUD 页面，前端先行）：

```
Task(
  subagent_type: "frontend-developer",
  description: "通知管理模块 - 前端契约与 CRUD 页面",
  prompt: """
    模块：通知管理（notice / Notice），权限前缀 sys:notice。布局：frontend/web/。
    字段：id:number(long)、title:string、content:string、notice_type:enum(0=系统,1=业务)、
          status:enum(0=正常,1=停用)、created_by:string?、created_time:string(yyyy-MM-dd HH:mm:ss)
    分页/查询：page_index,page_size；title(模糊)、notice_type、status、date_range
    权限按钮：sys:notice:list/add/edit/remove/query
    要求：1) 按 thirdnet-fullstack:api-typescript-spec 产出 api/types/notice.ts、api/interfaces/notice.ts(INoticeApi)、mock/api/manager/notice.ts + mock/data/manager/notice.ts、api/modules/manager/notice.ts(Real+工厂)
          2) 按 thirdnet-fullstack:admin-template-setup + vue-best-practices（外部技能，用裸名或其所属插件的 `插件名:技能名` 前缀名，如 `vue-best-practices:vue-best-practices`）产出 src/views/notice/index.vue(复用 useCrudTable/PaginationBar/validators)
          3) 用 Mock 验证页面可独立运行  4) 返回文件清单 + INoticeApi 方法签名/URL + 类型清单(供后端实现)
  """
)
```

后端阶段派发（依据前端契约实现，跟随）：

```
Task(
  subagent_type: "backend-developer",
  description: "通知管理模块 - 后端实现",
  prompt: """
    模块：通知管理（notice / Notice），权限前缀 sys:notice。布局：backend/{ProjectName}.Admin/。
    前端已定义契约（前端先行，按此实现）：
      INoticeApi: getNoticeList(GET /api/manager/notice/list)、getNoticeDetail(GET /api/manager/notice/{id})、
                  createNotice(POST /api/manager/notice/create)、updateNotice(POST /api/manager/notice/update)、
                  removeNotice(POST /api/manager/notice/delete/{id})
      类型字段：（同前端子代理返回的类型清单）
    要求：1) 按 thirdnet-fullstack:backend-workflow 实现 Notice 实体→(缓存按 net-cache-use「缓存决策」判定)→DTO/Service/NoticeManagerController→
          [PermissionAuthorize]→Startup.cs DI→菜单定义（Data/MenuSync.cs 的 BuildDefinitions，启动自动入库，不手插 t_sys_menu）
          2) DTO 字段与前端类型一一对应(snake_case + Map 后缀，端特定带端段如 NoticeItemManagerMap)，
             权限串 sys:notice:list/add/edit/remove/query
          3) API 仅 GET/POST，路由 /api/manager/notice/{action}
          4) 返回文件清单+端点路由/权限+DI 项+菜单定义+任何契约偏差
  """
)
```

流水线并行派发（契约冻结、用户选了并行之后——**两个 Task 放在同一条消息里**，让它们同时跑）：

```
Task(
  subagent_type: "frontend-developer",
  description: "通知管理模块 - CRUD 页面（契约已冻结）",
  prompt: """
    阶段：页面。模块：通知管理（notice），权限前缀 sys:notice。布局：frontend/web/。
    契约已冻结，不要改：src/api/types/notice.ts、src/api/interfaces/notice.ts(INoticeApi)、
      src/api/modules/manager/notice.ts、src/mock/api/manager/notice.ts、src/mock/data/manager/notice.ts；页面规格 specs/通知管理.md
    要求：1) 按 thirdnet-fullstack:admin-template-setup + vue-best-practices 产出 src/views/notice/index.vue(复用 useCrudTable/PaginationBar/validators)
          2) 用 Mock 验证页面可独立运行；契约对不上页面需要就停下回报，不自己改契约
          3) 返回文件清单 + 可测清单(页面按钮 / aria-label / 权限串 / 表单校验)
  """
)

Task(
  subagent_type: "backend-developer",
  description: "通知管理模块 - 后端实现（并行模式）",
  prompt: """
    并行模式：契约已冻结，前端页面同时在开发。模块：通知管理（notice / Notice），权限前缀 sys:notice。
    布局：backend/{ProjectName}.Admin/。按以下契约实现，偏差只回报不擅自改：
      INoticeApi: （同串行派发）
      类型字段：（同前端契约冻结时的类型清单）
      可测清单草案：list 未授 sys:notice:list → 403；create 的 title 必填、最长 100；notice_type 只收 0 / 1；…
    要求：（同串行派发）返回文件清单 + 端点路由/权限 + DI 项 + 菜单定义 + 可测清单(逐项对照草案标出差异)
  """
)
```

### Prose 委派（回退）

对于**单步轻量任务**或不希望启动子代理的场景，仍可直接 prose 委派给对应工作流技能（即本技能历史上一直使用的方式）：

- 整段后端工作 → 委派 `thirdnet-fullstack:backend-workflow`
- 整段前端工作 → 委派 `thirdnet-fullstack:frontend-workflow`
- 具体子技能（如仅加权限注解、仅改一个 DTO 字段）→ 直接委派对应子技能（`thirdnet-fullstack:net-api-developer` / `thirdnet-fullstack:net-efcore-developer` / `thirdnet-fullstack:api-typescript-spec` / `vue-best-practices`（外部）等）

详见下文「全栈功能开发流程」各步骤表中的「调用技能」列。子代理派发与 prose 委派产出的代码一致——区别仅在执行上下文与摘要回报方式。

## 全栈项目创建（Admin 模板）

当任务是**从零创建一个 Admin 全栈项目**（用户说"创建 admin""新建管理后台"等），**不要**套用下面的模块开发流程——两端模板都已内置完整功能，走各自的「模板创建例外流程」（仅确认必要参数、跳过需求澄清）。

### 目标目录布局（本技能强制）

全栈项目统一在工作区根目录采用**嵌套布局**，两端脚手架命令必须落在对应目录内：

```
{项目根}/
├── README.md                 # 项目总览 + 三端协调说明
├── backend/                  # .NET Admin 后端（dotnet new thirdnet-admin）
│   └── {ProjectName}.Admin/  # Admin 解决方案根（.slnx 所在目录）：模板产物有 {ProjectName}.slnx、docker-compose.yml、e2e/（Admin 模板 ≥ 0.0.71 起带）、Admin/、Tools/ 等；plan.md/changelog.md/spec.md 由 backend-workflow「文档先行」生成（Admin 模板创建例外不生成）
└── frontend/
    ├── web/                  # 管理后台前端（create-thirdnet-admin，项目名传 web）
    └── minigram/             # 用户端小程序（uni-app，create-thirdnet-uniapp，按需创建）
```

> **「带测试底座」指什么**：测试底座 `e2e/` 随 Admin 模板落在 **Admin 解决方案根**（`backend/{ProjectName}.Admin/`，即 `.slnx` 所在目录），**不在项目根**。本技能与各工作流里说的「Admin 解决方案根带测试底座」「带测试底座」均指这一层有 `e2e/`；底座从 Admin 模板 0.0.72 起自动识别两层内与上两级 `frontend/` 的前端工程，仅 0.0.71 及更早的模板才要在 `e2e/target.json` 里指路（见下方创建步骤 5）。

> ⚠️ 协调技能只规定"在哪个目录跑"，**不重复**两端工作流技能已有的命令细节（NuGet 源、品牌参数、EF 迁移等仍由各工作流技能负责）。两端脚手架都在 cwd 下创建命名文件夹，因此**cwd 必须精确**——否则会产生扁平布局（如 `admin-frontend/` 直接出现在根目录）。

### 创建步骤

1. **建顶层目录**：在工作区根目录创建 `backend/` 与 `frontend/` 两个文件夹（两个前端工程都由模板命令以项目名 `web` / `minigram` 在 `frontend/` 内创建，勿预建）。

2. **后端**（`backend-workflow` 例外流程）：用一次 `AskUserQuestion` 确认项目名 `{ProjectName}`，然后**在工作区根目录执行** `dotnet new thirdnet-admin -n {ProjectName} -o {ProjectName}.Admin`（backend-workflow 自带 `mkdir -p backend; cd backend`，产出 `backend/{ProjectName}.Admin/`；`-n` 传裸 `{ProjectName}` 作为命名空间前缀，`-o` 保留 `.Admin` 文件夹名）。跳过需求澄清直接进入项目框架阶段（NuGet 源用默认内网/外网地址）。**模板每次必须取最新**：安装前先 `dotnet nuget locals http-cache clear` 再 `--force` 安装，并 `dotnet new list` 核对版本（`--force` 只为避免"模板已注册"报错，取最新真正靠清 http-cache；完整命令见 backend-workflow——用 Skill 工具加载 `thirdnet-fullstack:backend-workflow`）。模板自带解决方案 `{ProjectName}.slnx`（Admin / Tools 两个文件夹共 4 个工程）、本地环境 `docker-compose.yml` 与可直接使用的开发配置：不要手动建解决方案、不要让用户手填连接串、不要手动跑迁移，`docker compose up -d` 之后直接 `dotnet run`（细节见 backend-workflow）。

3. **前端 Admin**（`frontend-workflow` + `admin-template-setup` 例外流程）：确认品牌参数（`--brand`、`--initial`、`--abbr`，可用默认值），然后**在 `frontend/` 目录内执行** `npm exec --registry <NPM_REGISTRY> -- create-thirdnet-admin web --brand …`（registry 地址唯一来源见 [internal-registry](../backend-workflow/references/internal-registry.md)，默认内网），项目名传 `web`（落地为 `frontend/web/`，npm 包名为 `web`）。后端 API 地址默认 `http://localhost:5000`。

   > `create-thirdnet-admin` 的项目名即目录名，无 `--out-dir`/`--parent` 参数，故必须用 cwd 控制落点。

4. **用户端小程序（按需）**：若用户同时要 C 端小程序，走 `uniapp-template-setup` 的例外流程——用一次 `AskUserQuestion` 确认 `--brand`（应用名）与 `--api-target`（开发环境后端地址，可用默认值），然后**在 `frontend/` 目录内执行** `npm exec --registry <NPM_REGISTRY> -- create-thirdnet-uniapp minigram --brand …`（项目名传 `minigram`，落地为 `frontend/minigram/`；registry 地址同上），**禁止手动搭建**；无此需求则跳过。

5. **测试底座接线**：`backend/{ProjectName}.Admin/e2e/` 存在时（Admin 模板 ≥ 0.0.71）按模板版本分支（第 2 步 `dotnet new list` 核对的那一版）。**Admin 模板 ≥ 0.0.72：跳过**——底座自动识别嵌套布局（解决方案根下两层内扫不到前端时，回退到上两级的 `frontend/web`、`frontend/minigram`，目录存在且 `package.json` 声明了 `element-plus` / `@dcloudio/uni-app` 才采用），不需要写 `target.json`。**仅 Admin 模板 0.0.71 及更早**：在其下写 `target.json`——`{ "webDir": "../../frontend/web" }`，建了小程序且 `frontend/minigram/` 存在时再加 `"minigramDir": "../../frontend/minigram"`（目录不存在就不要写，底座会直接报错）；不写的话旧底座找不到前端工程、起不了测试环境。完整说明见 backend-workflow「项目创建」（用 Skill 工具加载）。

6. **README.md**：在项目根创建 `README.md`，记录三端协调说明与目录布局（指向 `backend/` 与 `frontend/{web,minigram}/`）。

7. **Postgres MCP（默认开启）**：后端跑起来后按 `thirdnet-fullstack:thirdnet-mcp-setup` 在**项目根**（用户打开项目的那一层，不是解决方案根）装配 `@bytebase/dbhub`，连接串取自随包的 `appsettings.Development.json`、让用户确认暴露哪个库；用户说不需要就跳过。这一步对应 `backend-workflow`「项目创建」的第 7 步，全栈入口由协调技能负责带上。

模板内置模块功能固定、无需澄清（控制器数量与前后端 Controller↔API 模块映射见 [admin-module-mapping](references/admin-module-mapping.md)）。创建后如需新增**业务模块**，再进入下面的全栈功能开发流程。

## 全栈功能开发流程

新增一个完整 Admin 模块（如"通知管理"）的开发顺序——**前端先行，后端跟随**。契约先行这一点两种走法都一样，区别在后端要不要等页面做完：

| 走法 | 步骤 | 什么时候用 |
|------|------|-----------|
| **流水线（推荐）** | ① 契约冻结 → ② 征询 → 页面与后端并行 → ③ 汇合 | 新增完整模块、要重新定契约的整段跨端改造，且页面与后端两边都有实打实的工作量 |
| 串行 | 前端阶段（契约 + 页面）→ 后端阶段 | 两三个字段的小模块、既有模块的小改、限流敏感的环境、用户选了串行 |

### 新增模块：先冻结契约，再让页面与后端并行

并行的前提是契约不再变。页面开发和后端实现改的是互不重叠的目录（前端 `frontend/web/`，后端 `backend/{ProjectName}.Admin/`，各自的文档也在自己那边），唯一的接口是前端定义的契约——契约一冻结，两边就可以同时动手。三个检查点：

**① 契约冻结**——只产出契约，不写页面、不写后端。派发 `frontend-developer` 并在 prompt 里写明「阶段：契约」（工作很轻时也可在主上下文按「前端阶段」步骤 1–5 直接做），产出四样：

- 前端阶段步骤 1–5 的五个契约文件（类型 / `I{Entity}Api` / Mock 数据 / Mock 实现 / Real + 工厂）
- 页面规格 `specs/{页面}.md`——页面还没写，规格先定：按钮、表单项与校验、列表的列与搜索条件
- **可测清单草案**：测试阶段要的那份清单在这里先立一个版本——每个端点的「方法 + 路径 + 权限串」与校验规则（失败的状态码与文案），页面上每个按钮的文案 / `aria-label` 与权限串、表单必填项与校验规则。后端照它实现，两个子代理返回时逐项对照
- 前端工程的 `changelog.md` 条目

冻结的判据：五个契约文件齐、类型检查过、`I{Entity}Api` 的每个方法都有 URL 与出入参类型。冻结之后契约文件不再改——要改就回到这一步重新冻结，不在并行中途改。

**② 征询**——用 `AskUserQuestion` 让用户选「并行（推荐）/ 串行」。这一问就是对并行派发（同时跑两个子代理）的明确授权，限流敏感的环境可以选串行。只在两边都有实打实的工作量时才推荐并行：并行比串行多一次前端子代理的启动（契约一次、页面一次），净收益是页面开发时间减去这次启动——完整的 CRUD 页面加后端模块划算，两三个字段的小模块基本持平，直接走串行，不必问。

选了并行，在**同一条消息里**派发两个 Task 让它们同时跑（示例见上文「Task 工具派发示例」）：

- `frontend-developer`，「阶段：页面」——按冻结契约做 CRUD 页面（前端阶段步骤 6），不改 `api/`、`mock/` 下的契约文件；契约对不上页面需要时停下回报，不自己改
- `backend-developer`，并行模式——按冻结契约实现后端模块；prompt 里除 `I{Entity}Api` 签名与类型清单外再附可测清单草案，并写明「并行模式：契约已冻结」

**③ 汇合**——两个子代理都返回后，留在主上下文做三件事：

1. **契约未变**：核对冻结之后契约文件没有被任一侧改过——有版本管理看工作副本的变更集，没有就看有没有契约文件的修改时间晚于冻结时刻。变了，以改动的一侧为准重新对照另一侧，不带着偏差往下走
2. **约定同步检查清单**（见下文）：对照两份返回摘要逐项核
3. **合并可测清单**：前端子代理的「页面按钮 + 权限串 + 表单校验」、后端子代理的「端点 + 权限串 + 有校验的字段」，连同后端标出的与草案的差异，一起交给测试阶段

护栏：

- **同一时间只有一个后端写者**——后端模块之间共用 `Startup.cs`、`MenuSync.cs` 与 Admin 解决方案根的 `changelog.md`，并行写会互相覆盖。多个模块逐个走这条流水线：上一个模块回到汇合之后，再冻结下一个的契约
- **任一子代理因限流或环境问题失败**，不再并行重试——没做完的那一侧改在主上下文或单个子代理里串行完成
- **契约有歧义**回 ①，不在并行中途改

既有模块加字段、改校验这类小改不走流水线：契约和页面一起改、后端跟着改，串行更省。

### 前端阶段（先行）

> 下方步骤 1-6 可作为一整段通过 Task 工具派发给 `frontend-developer` 子代理（见上文「子代理调度（推荐）」）。下表用于 prose 委派或单步操作时的技能对照。走流水线时拆成两次派发：步骤 1–5（加页面规格与可测清单草案）在「契约冻结」，步骤 6 在并行阶段（阶段：页面）。

先定义前端 API 接口契约和页面，明确需要哪些数据结构和接口：

| 步骤 | 内容 | 调用技能 | 产出文件 |
|------|------|---------|---------|
| 1 | TypeScript 类型定义 | `thirdnet-fullstack:api-typescript-spec` | `src/api/types/{module}.ts`（枚举 + 出入参接口） |
| 2 | 接口契约 | `thirdnet-fullstack:api-typescript-spec` | `src/api/interfaces/{module}.ts`（`I{Entity}Api`） |
| 3 | Mock 数据 | `thirdnet-fullstack:api-typescript-spec` | `src/mock/data/manager/{module}.ts` |
| 4 | Mock 实现 | `thirdnet-fullstack:api-typescript-spec` | `src/mock/api/manager/{module}.ts` |
| 5 | Real 实现 + 工厂函数 | `thirdnet-fullstack:api-typescript-spec` | `src/api/modules/manager/{module}.ts` |
| 6 | CRUD 页面开发 | `thirdnet-fullstack:admin-template-setup`（CRUD 指南） + `vue-best-practices`（外部） | `src/views/{module}/index.vue` 等 |

前端阶段完成后，页面已可通过 Mock 数据独立运行和验证交互。

> 上表产出文件位于**管理后台工程**（`frontend/web/`，对应后端 Manager 端）。契约层照各工程的既有布局（管理后台工程：Real + 工厂在 `src/api/modules/manager/`、Mock 在 `src/mock/api/manager/` 与 `src/mock/data/manager/`；小程序工程 `frontend/minigram/` 用 `{entity}Api.ts` 扁平命名，页面与模块写法见 `uniapp-template-setup`）；URL 前缀由工程所属端决定（`/api/manager/...` 与 `/api/app/...`）。后端 Controller / DTO 按端分目录、Service 按业务域归档（见 `net-api-developer`）。详见 `thirdnet-fullstack:api-typescript-spec`「前端按工程分端」与 `thirdnet-fullstack:net-api-developer`「前后端对照」（用 Skill 工具加载）。

**步骤 6 详细指引**：Admin 模板提供了完整的 CRUD 页面开发基础设施，新增页面时复用既有 composables / 组件（`useCrudTable`、`PaginationBar`、`useDialogFocus`、`validators`、`confirmAction`、`formatDateTime` 等，并遵守「禁止手写 `usePagination + useActionLoading` 样板」「禁止直接使用 `el-pagination`」等约束）。

具体清单与使用方式以 `thirdnet-fullstack:admin-template-setup` 为权威源（用 Skill 工具加载），其附属参考 [crud-page-development-guide](../admin-template-setup/references/crud-page-development-guide.md) 可用 Read 打开。

**标准参考实现**：`src/views/api/blacklist/index.vue`；应用接入类页面（含富文本用法）参考 `src/views/app/application/index.vue`

### 后端阶段（跟随前端契约）

> 下方整套后端实现可作为一整段通过 Task 工具派发给 `backend-developer` 子代理（见上文「子代理调度（推荐）」），派发时附上前端已定义的 `I{Entity}Api` 契约与类型清单。走流水线时它与页面开发同时派发（并行模式），prompt 里再附可测清单草案。下文要点用于 prose 委派或主上下文协调时的对照。

后端阶段的完整步骤（实体 → 缓存 → DTO/Service/Controller → 权限 → DI 注册 → 菜单定义）委派给 `thirdnet-fullstack:backend-workflow` 的「功能开发流程」执行，本技能不复述。要点：

- 前端先定义的接口契约（`I{Entity}Api`）和数据类型是后端实现依据，DTO 字段须与前端类型一一对应
- 权限字符串格式 `{module}:{entity}:{action}`（如 `sys:notice:list/add/edit/remove`），DI 注册位于 `Startup.cs`
- 菜单是**代码定义**（不是手插的数据）：目录 / 页面 / 按钮三级写在 `Admin/{ProjectName}.Admin.APIService/Data/MenuSync.cs` 的 `BuildDefinitions()` 里（页面与按钮用 `Page(...)` / `Buttons(...)`），启动时自动对账入库，管理后台路由由菜单树生成。写法见 `net-auth`「新增权限保护模块的步骤」与能力目录「菜单对账（Data/）」。`PermissionCatalog` 同步的是权限目录（只读的「权限查看」页），不管菜单

详细步骤表见 backend-workflow「功能开发流程」——用 Skill 工具加载 `thirdnet-fullstack:backend-workflow`，不要 Read 其 SKILL.md。

后端 API 开发完成后，前端切换 `VITE_MOCK_ENABLED=false` 即可对接真实 API。

### 测试阶段（后端对接后、审查前）

Admin 解决方案根（`backend/{ProjectName}.Admin/`）带测试底座 `e2e/`（随 Admin 模板下发）才做这一阶段；没有就跳过，并在交付说明里写明「项目无测试底座，未补用例」——不要为了跑测试去引入底座。

这一阶段整体委派 `thirdnet-fullstack:e2e-testing`，不在本技能里手跑 `npm run test:isolated`。流程（探测 → 补用例 → 隔离环境 → 后台执行 → 报告 → 覆盖对账 → 修复闭环）、执行模式确认门（执行前它会用 AskUserQuestion 问用户：自动修复（默认）/ 只测不修——只列失败与归因、不修复不隔离）、小程序运行时口径（默认微信、没装先问用户）见 [shared-workflow-rules](references/shared-workflow-rules.md)「测试阶段委派」。本技能只负责协调侧的两件事：

- **交给它**：项目根、本次改动的范围、两个子代理返回的「可测清单」（端点 + 权限串 + 有校验的字段；页面按钮 + 权限串 + 表单校验）。走流水线的是汇合时合并的那份（含后端标出的与草案的差异）。子代理没有带回可测清单时，让它从 Controller 的权限标注与 Service 分支自己推导。要连 Service 微服务一起测时说明。
- **拿回来**：一段测试结论——执行模式、范围、通过 / 失败 / 隔离数、风险级别、功能覆盖率（测点 / 模块，取自该轮 `coverage.md`；是功能覆盖不是代码行覆盖）、未覆盖清单（逐条原因与手工测试建议；原因 `todo`——可测但没写用例——的项由它问用户要不要现在补）、隔离中的产品缺陷清单——和报告路径。原样写进交付说明，未覆盖清单原样列给用户（这是他们接着手工测试的输入），`fullstack-review` 会核对；用户选了只测不修时结论注明「未修复」，协调侧不按已修复处理、不擅自接着修。

**关键原则**：前端先定义接口契约（`IXxxApi`）和数据类型，后端按契约实现。前端定义了"需要什么"，后端负责"如何提供"。

## 前后端类型映射规则

前端 TypeScript 类型与后端 C# DTO 的映射关系（前端先行定义，后端跟随实现）：

### 命名映射

| 前端（TypeScript） | 后端（C# DTO，端特定带端段） | 示例（Manager 端） |
|-------------------|---------------|------|
| `{Entity}QueryParams` | `{Entity}Query{Endpoint}Map` | `NoticeQueryParams` → `NoticeQueryManagerMap` |
| `{Entity}CreateParams` | `{Entity}Create{Endpoint}Map` | `NoticeCreateParams` → `NoticeCreateManagerMap` |
| `{Entity}UpdateParams` | `{Entity}Update{Endpoint}Map` | `NoticeUpdateParams` → `NoticeUpdateManagerMap` |
| `{Entity}Item` | `{Entity}Item{Endpoint}Map` | `NoticeItem` → `NoticeItemManagerMap` |
| `{Entity}Detail` | `{Entity}Detail{Endpoint}Map` | `NoticeDetail` → `NoticeDetailManagerMap`（详情接口 `getXxxDetail()` 的返回类型；常写成 `extends {Entity}Item` 再补详情独有字段） |

> 端特定 DTO 一律带端段（`{Endpoint}` ∈ Manager/App/Cockpit/Third，以 `net-api-developer` 为权威源）；仅 `DTOs/Shared/` 跨端共用 DTO 不带端段（`{Entity}QueryMap` 形态）。

### 字段映射

| 规则 | 说明 |
|------|------|
| **字段名保持 snake_case** | 前端定义 `snake_case` 字段名，后端 DTO 属性直接用 snake_case 命名（C# 属性名即 JSON 字段名，无需 `[JsonPropertyName]`，见 `net-api-developer`），两端保持一致 |
| **类型对应** | `number` ← `long`、`string` ← `string`/`DateTime`（`yyyy-MM-dd HH:mm:ss`，非 ISO 8601）、`boolean` ← `bool`、`enum` ← `enum`（值完全一致） |
| **可空类型** | TypeScript `?` 可选属性 ↔ C# `?` 标记，两端保持一致 |
| **分页参数** | 前端 `PaginatedResponse<T>` ↔ 后端 `PageListInfo<List<T>>`（响应字段：`list`、`total`、`index`、`pages`，两端一致；页大小在请求 `QueryMap.page_size`，响应不重复） |
| **枚举值** | 前端 `enum` 值与后端 `[SystemDict]` 枚举值完全一致 |

### 枚举映射

前端定义枚举时，需考虑后端 `[SystemDict]` 的处理方式：

1. **后端管理的枚举**（`dict_source=0`）：下拉选项通过 `GET /api/manager/dict/options/{dict_type}` 接口动态获取，不硬编码；**业务判断**（if/switch/v-if/:disabled）用镜像后端枚举的 TS enum 成员比较，禁 `=== 0` 裸数字（`vue-enum-dict` 场景 E；后端侧 `net-enum-dict`「业务判断必须用枚举成员」）
2. **前端先定义的枚举**：如果前端先定义了枚举（稳定不变的选项），后端实现时需在 `[SystemDict]` 中保持相同的值

## RBAC 前后端桥接

权限系统跨越前后端三层：

### 后端层

```csharp
// Controller 方法上的权限注解
[PermissionAuthorize("sys:notice:list")]
[HttpGet("list")]
public async Task<PageListInfo<List<NoticeItemManagerMap>>> GetList([FromQuery] NoticeQueryManagerMap query)
```

### 前端层

```vue
<!-- 模板中的按钮级权限控制（接收数组，支持 OR 逻辑） -->
<el-button v-permission="['sys:notice:add']" @click="handleAdd">新增</el-button>

<!-- 组合式 API 中的权限判断 -->
<script setup lang="ts">
import { usePermission } from '@/composables/usePermission'

const { hasPermi, hasPermiOr } = usePermission()

// 编程式权限检查
const canEdit = computed(() => hasPermi('sys:notice:edit'))
// 同时具备「编辑」或「删除」之一即可显示操作按钮（OR 逻辑）
const canModify = computed(() => hasPermiOr(['sys:notice:edit', 'sys:notice:remove']))
</script>
```

### 权限字符串格式

统一格式：`{module}:{entity}:{action}`

| 组成部分 | 说明 | 示例 |
|---------|------|------|
| module | 模块前缀 | `sys`、`api`、`biz` |
| entity | 实体名称 | `user`、`role`、`notice` |
| action | 操作类型 | `list`、`query`、`add`、`edit`、`remove`；模块特例如 `resetpwd`、`kick`（用户）、`info`/`clear`（缓存）、`view-key`（API 服务）等，以控制器实际 `[PermissionAuthorize]` 为准 |

> **权限 action 以后端 `net-auth` 为权威源**（`PermissionCatalog` 启动时按 `[PermissionAuthorize]` 实际标注扫描）。注意区分两个命名空间：**权限 action** 用 `query`（详情）、`edit`（编辑）、`remove`（删除）；而前端 **URL 路由**用 `/{id}`（详情 GET）、`/update`、`/delete/{id}`（与后端 `net-api-developer` 端点模板一致，见 `api-typescript-spec` 的 URL 命名规范）。两者不要混用——例如详情权限是 `sys:notice:query`，不是 `sys:notice:detail`。

**后端定义权限字符串 → 注册到 `PermissionCatalog` 自动同步 → 前端通过 `v-permission` 或 `usePermission()` 使用**。前端不需要硬编码权限列表，权限数据从后端 API 动态获取。

## 共享 API 约定

两端工作流各自独立描述这些契约，此处仅作协调要点提示：API 仅允许 GET/POST（网关限制）、字段统一 snake_case、成功响应直接返回 JSON 不做包装、认证采用 JWT（国密 SM2）+ HMAC-SM3 Basic Auth + API-Key 三 scheme：管理端浏览器登录 / 刷新走 `/api/manager/auth/public-login`、`/api/manager/auth/public-refresh`（`login` / `refresh` 保留给机对机 Basic 签名客户端），`/api/app/*` 用 `AppBasic`（应用签名）+ `AppUserPolicy`（小程序用户令牌），均非 IdentityServer。

完整约定（响应包装细节、HTTP 状态码语义、DTO `Map` 后缀规则、路由格式 `/api/{endpoint}/{module}/{action}`、认证流程等）以两端工作流为权威源：`thirdnet-fullstack:backend-workflow` 与 `thirdnet-fullstack:frontend-workflow`（及 `net-api-developer`、`net-auth`、`api-typescript-spec` 子技能）——一律用 Skill 工具加载，不要 Read 其 SKILL.md。

## 约定同步检查清单

当修改任一技能中的共享约定时，必须检查另一端的技能是否需要同步更新：

- [ ] HTTP 方法限制变更 → 检查 `net-api-developer` 和 `api-typescript-spec`
- [ ] 字段命名规则变更 → 检查 `backend-workflow` 代码规范速查和 `api-typescript-spec` 核心约定
- [ ] 响应格式变更 → 检查 `net-api-developer` 和 `api-typescript-spec`
- [ ] DTO 命名后缀变更 → 检查 `net-api-developer` 和 `api-typescript-spec` 映射规则
- [ ] 认证流程变更 → 检查 `net-auth` 和 `api-typescript-spec` 认证模块
- [ ] 需改密令牌白名单变更（后端端点加 / 去 `[AllowDuringPasswordChange]`）→ 检查 `net-auth` 白名单清单与 `api-typescript-spec` 认证模块；前端在强制改密期间只调白名单端点，后台与小程序白名单各自维护、变更须两端同步
- [ ] 权限字符串格式变更 → 检查 `net-auth` 和前端权限组件
- [ ] API 路由格式变更 → 检查 `net-api-developer` 和 `api-typescript-spec` URL 命名规范
- [ ] 端类型（terminal）变更（新增/调整端） → 查 `api-typescript-spec`「前端按工程分端」+ `net-api-developer`「端类型分层组织」「前后端对照」：后端单库按端分目录（Service 按业务域归档）、前端按工程分端、契约层照各工程既有布局
- [ ] 测试 → 带测试底座时，本次改动已在 `e2e/business/` 有对应用例，并按用户确认的执行模式完成（自动修复：全量已跑绿；只测不修：报告已出、未通过项带归因与建议并注明未修复）；覆盖对账已做（`coverage` 退出码 0：未覆盖项逐条有原因与手工测试建议，`todo` 项已问用户）；`e2e-testing` 的测试结论（含覆盖率与未覆盖清单）写进交付说明；不带时在交付说明里写明「无测试底座，未补用例」
- [ ] 审查 / 交付前校验 → 功能开发完成后调用 `fullstack-review` 做全栈审查（含本清单 9 项的跨端一致性复核）；发现跨端不一致时以本技能的「类型映射」「RBAC 桥接」为对照基准

**原则**：前端先定义接口契约，后端按契约实现。当前端契约变更时，需同步检查后端实现是否匹配；当后端架构约束变更时（如网关规则），需同步检查前端约定是否需调整。

## Admin 模板模块对照表

Admin 模板内置 26 个 Manager 控制器 + 6 个 App 控制器（以模板实际为准）。管理后台工程 `frontend/web/` 的 `src/api/modules/manager/` 与后端 `Controllers/Manager/` 基本一一对应；小程序工程 `frontend/minigram/` 的 `{entity}Api.ts` 契约模块对应后端 `Controllers/App/`。完整对照表（含 Controller 命名模式、权限字符串约定、「在线用户」合并说明、App 端对照）见 [admin-module-mapping](references/admin-module-mapping.md)。

新增业务模块时，参考该对照表的命名模式。
