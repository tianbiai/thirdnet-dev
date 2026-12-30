---
name: flow-review
description: >
  环节 6·审查验证。对已完成的前后端变更按七大维度做全栈审查：定范围 → 加载规范 → 逐维度检查 → 运行校验 → 出
  review-report.md（问题清单 + 严重级别 + 修改方案 + 阻断结论）。
  功能开发完成后、上线前，或用户说审查 / 验证 / review / 代码评审 / 功能做完了检查一下时用，支持 SVN 与 git 变更范围自动识别；
  默认只报告不改码（修复回 flow-backend / flow-frontend 后重审），不补用例跑回归（flow-test），不生成交付文档（flow-deliver）。
license: MIT
metadata:
  version: "1.14.0"
  author: thirdnet
---

# 审查验证（环节 6）

> **定位**：本技能是开发完成后的**全栈验证入口**，编排既有规范技能（本插件自有的 `be-*` / `fe-*` 模块技能、`flow-backend` / `flow-frontend`、`framework-guide` 手册与 `thirdnet-fullstack`，以及经插件市场引用的外部技能 `vue-best-practices` 等——须先安装），**不重述**它们的规则正文——规则原文以那些技能为权威源，本技能负责把它们组织成可执行的审查清单、按维度跑、产出结构化报告。完整的可检查规则目录见 [references/review-rules](references/review-rules.md)。

本技能在**一个功能模块开发完成后**（前后端都已落地），对受影响的代码做一次全方位审查，覆盖七大维度：后端规范、前端规范、跨端契约一致性、业务功能正确性、性能、安全性、文档与流程。最终产出一份 `review-report.md`，包含问题清单（带严重级别与修改方案）、整体优缺点、歧义与待确认项、阻断结论。

> 与既有验证面的关系：本技能是**收尾的总闸**，不是又一处碎片。它复用涉及领域模块技能（`be-api`、`be-data`、`be-auth`、`be-cache`、`be-job`、`be-dict`、`fe-api`、`fe-admin`、`fe-miniapp`、`fe-dict`、`fe-style`）的 `代码审查清单`、`flow-backend` / `flow-frontend` 的「完成判据」、`thirdnet-fullstack` 的 `约定同步检查清单`，并在其上叠加跨端契约比对、业务正确性、性能、安全、文档一致性等总览维度。

## 何时进入

- **流程内**：⑤ 测试之后进本环节——带测试底座的项目先过 `flow-test` 再审查；没有底座直接进本环节，审查时把测试产物记「无测试底座」。
- **单独使用**：上线前检查、前后端对不上（按钮不显示、接口 403、字段对不上）、想确认功能做完了没有，直接用本技能。
- **产出是报告与修改方案**，默认不改码：修不修由用户决定，修完回本技能重审（见「行为准则」「下一步」）。

### 何时触发 / 与钩子的关系

- **手动**：用户说“审查 / 验证 / review / 代码评审 / 上线前检查 / 功能做完了检查一下”时调用本技能（Skill 工具 `thirdnet-fullstack:flow-review`）。
- **自动**：本插件 Stop 收尾检查器（文档门 + 注释门 + 审查门 + 测试门）的第 3 道门（审查门）——当会话涉及前后端功能性代码变更（`backend/**/*.cs`、`**/*.csproj`、`**/src/**/*.vue|ts|tsx`——按 Write/Edit 输入路径判定）且尚未通过本技能审查时，会在收尾时阻断并提示调用本技能。审查报告无 Critical/Major 后方可放行；用户明确要求跳过审查时放行。

> 因此审者要明白：本技能不是“可选的 nice-to-have”，而是交付闭环的强制一环；但它的产出是**报告与修改方案**，默认**不自动改码**——是否修复由用户决定。

### 交付前最后一步（全栈审查）

各开发环节的「完成判据」过了之后、交付之前，由 `thirdnet-fullstack` 或用户直接调用本技能，对本次变更做一次全栈代码审查——覆盖前后端规范、跨端契约一致性（类型映射 / 权限串 / URL 约定）、业务正确性、性能、安全、文档，产出 `review-report.md`（问题清单 + 严重级别 + 修改方案）。本插件 Stop 收尾检查器会在存在未审查或仍有 Critical/Major 的功能性变更时阻断完成；审查结论原样写进交付说明（格式见 `flow-deliver`「交付说明」）。

## 前置条件

- **范围与 VCS 已定**：未提交（默认）/ 最近提交 / 整个项目，或用户直接指定的模块名、路径（见「步骤 → 审查范围确定」）。
- **功能开发已完成**：受影响模块的产物齐——前端契约与页面、后端八件套、`spec.md` 与 changelog 已更新；缺的在「文档与流程」维度记，不替开发环节补写。
- **测试结论在手**（带测试底座的项目）：`flow-test` 的用例、报告与测试结论已有，三者要核对一致；没有底座记「无测试底座」。
- **规范源可用**：审查前端时，6 个外部前端技能须已安装（名单与安装见 `flow-frontend`「外部技能依赖」）——任一缺失不得给出「通过」结论（见「步骤 → 审查执行流程」第 2 步）。

## 步骤

### 审查范围确定

**先确定“审什么”再动手**。目标项目通常基于 **SVN**，也可能用 git；本技能按 VCS 自动识别变更范围。完整命令与推断规则见 [references/scope-and-vcs](references/scope-and-vcs.md)，此处是要点：

三种范围模式（按用户意图选择，默认 SVN 未提交）：

| 模式 | 含义 | 主命令（SVN） |
|------|------|--------------|
| **未提交**（默认） | 当前工作区改动（最贴合“刚写完”） | `svn status` + `svn diff` |
| **最近提交** | 一段时间内的提交（按次数或日期） | `svn log -l N --verbose` 或 `svn diff -r {YYYY-MM-DD}:HEAD` |
| **整个项目** | 全量扫描 | 递归扫 `backend/` + `frontend/*/src/` |

无 `.svn` 时回退到 git（`git status --porcelain` / `git diff` / `git log`）；二者皆无则全项目扫描。用户也可直接指定模块名（如 `notice`）或路径列表覆盖自动检测。

**模块推断**：从改动文件路径反推 `{module}` / `{Entity}`，据此把「受影响文件」聚合到「受影响模块」，并定位该模块的完整产物——前端 5 类契约（类型、接口契约、Real + 工厂、Mock 实现、Mock 数据各一个文件；落点照所在工程的既有布局——web 在 `manager/` 子目录、小程序用 `{entity}Api.ts`，端由工程决定）+ 页面 `src/views/{module}/index.vue`（小程序为 `src/pages/{page}/index.vue`）；后端 8 件套（Model / EntityConfiguration / 迁移文件 / DTO(Map) / Service / Controller / `Startup.cs` 的 DI 注册 / `Data/MenuSync.cs` 的菜单定义；权限注解按维度 A 另核）；测试产物按项目形态定——Admin 解决方案根带测试底座 `e2e/` 的 ThirdNet 项目是 `e2e/business/{module}.spec.ts`，带 `testing/` 的 Python 通道项目是对应的 `test_*.py`，两者都没有则记「无测试底座」。审查对象是**模块**，不是孤立文件。

### 审查执行流程

按以下步骤推进，每步都要落到实地：

1. **确定范围**——VCS 检测 + 模块推断，列出受影响模块清单与其完整产物路径（见 [scope-and-vcs](references/scope-and-vcs.md)）。
2. **加载规范**——通过 Skill 工具调起涉及领域的权威清单：涉及领域模块技能（`be-api`、`be-data`、`be-auth`、`be-cache`、`be-job`、`be-dict`、`fe-api`、`fe-admin`、`fe-miniapp`、`fe-dict`、`fe-style`）的 `代码审查清单`、`thirdnet-fullstack` 的 `约定同步检查清单`、两侧的「完成判据」；涉及性能维度（E）时再读 `flow-frontend`「通用交互约定 → 接口调用与加载」、`be-data`「统计与复杂查询」、`be-job`「非关键写入：异步批量落库」。**先调后审**，避免凭记忆漏规则。审查前端时先在可用技能列表里确认 6 个外部前端技能都在（名单见 `flow-frontend`「外部技能依赖」；用裸名或其所属插件的 `插件名:技能名` 前缀名均可，`thirdnet-fullstack:` 旧前缀已失效）；**任一缺失不得给出「通过」结论**，在报告开头写明哪些规则源无法核对并附安装命令。
3. **逐维度检查**——
   - 小范围（单模块）：内联逐维度跑，参照 [review-rules](references/review-rules.md) 的检查方法。
   - 大范围（多模块 / 全项目）：并行派发审查子代理（派子代理的工具：Claude Code 是 Task，ZCode 是 Agent；后端审查者 / 前端审查者 / 跨端审查者），prompt 与返回 schema 见 [references/report-format](references/report-format.md) 的「子代理派发」。子代理隔离上下文，主上下文只汇总。
4. **运行校验（必查）**——能跑就跑：`dotnet build`（应为 0 警告）、前端 `npm run type-check`（Web 工程是 `vue-tsc -b`；直接跑 `vue-tsc --noEmit` 对方案式 tsconfig 是空跑，只适用于小程序工程）/ `npm run build`、相关单元测试；编译错误与失败测试一律 Critical。项目带测试底座时另查两件事——**TS 通道**（Admin 解决方案根有 `e2e/`）：本次改动在 `e2e/business/` 有对应用例，报告在 `e2e/.e2e-runtime/orchestrator/<轮次>/`；**Python 通道**（项目里有 `testing/`）：本次改动在 `testing/tests/` 有对应用例，报告在 `<套件目录>/.e2e-runtime/orchestrator/<轮次>/`（老项目手动跑的可用 `testing/reports/TEST_REPORT.md`）。两条通道都要求：交付说明里有最近一次全量结果（通过 / 失败 / 隔离），且没有未归因的失败、没有本项目自己隔离的 Critical / Major 产品缺陷——缺对应用例、留着未归因的失败、或隔离了 Critical / Major，按 Major 记。底座自带的隔离不算（框架用例里 `test.fixme` 的框架已知缺陷，结果附录第 5 节带【底座自带的隔离】标签——现行底座有没有这类隔离随模板版本变，以附录标签为准；全量里自带的跳过只有没带 `--with-service` 时的微服务用例与 H5 下的仅微信用例，见 `flow-test` 的 `references/fix-loop.md` 第 0 节）；TS 通道另核一眼本次新增 / 变更的端点已登记进 `e2e/business/permission-matrix.mjs`（没登记时全量里 `PERM-LEDGER-002` 是红的，会被上面的失败检查拦下）。全量用例由 `thirdnet-fullstack:flow-test` 在「测试阶段」跑（后台执行），审查不重复跑，只核对用例、报告与交付说明里的测试结论三者一致。确实无法运行（缺 Docker / .NET SDK 等）则跳过，在报告中注明「未做运行时校验」并写明缺什么。
5. **汇总去重**——合并子代理/各维度 findings，同位置问题去重，按严重级别排序。
6. **写报告 + 摘要**——按 [references/report-format](references/report-format.md) 模板写 `review-report.md`（默认放被审模块 docs 目录或仓库根），并在对话内给一段摘要（总数、各级别数、Top 问题、阻断结论）。

### 审查维度总览

七大维度，每维度的权威来源与检查重点见 [references/review-rules](references/review-rules.md)：

| 维度 | 检查重点（举要） | 权威来源技能 |
|------|------------------|-------------|
| **A 后端规范遵守** | 命名（`Model`/`Map`/`*Controller`/`*Service`/`*Cache`）、API（GET/POST only、`AdminControllerBase`、`Map` DTO、`ProducesResponseType`、`WebApiException`、`ToPageListAsync`）、EF Core（Fluent API、`long id`、无外键、`timestamptz`+`DateTime.UtcNow`、`dept_id` 索引、批量后删缓存）、Auth、Cache、结构、字典、后台任务 | `be-api`、`be-data`、`be-auth`、`be-cache`、`be-job`、`be-dict`、`framework-guide`、`flow-backend` |
| **B 前端规范遵守** | 5 文件契约结构、策略工厂（`I{Entity}Api`+`Real/Mock`+工厂+单例）、CRUD 页（`useCrudTable`/`PaginationBar`/`useDialogFocus`/`validators`）、`v-permission` 数组、`MOCK_ENABLED` 守卫、按钮防重复点击（API 按钮 Loading + disabled；其他防抖 / 节流）、字典 `useDict`/`getDictDataByType` 不混、TS 强制、注释、Pinia/Router 陷阱 | `fe-api`、`vue-best-practices`、`fe-admin`、`fe-miniapp`、`vue-pinia-best-practices`、`vue-router-best-practices`、`fe-style`、`fe-dict`、`fe-miniapp`、`flow-frontend` |
| **C 跨端契约一致性** | 类型映射逐字段对照（`{Entity}Item`↔`{Entity}ItemMap`、`{Entity}Detail`↔`{Entity}DetailMap`）、`v-permission`↔`[PermissionAuthorize]` 串逐字比对、URL action≠权限 action、snake_case 全链路、`约定同步检查清单` | `thirdnet-fullstack`（类型映射/RBAC 桥接/约定同步） |
| **D 业务功能正确性** | 逻辑与 `spec.md`/`specs/{page}.md` 一致、边界/空值/并发、每个变更端点都有权限覆盖、事务完整、软删语义 | spec 文档 + 通用工程准则 |
| **E 性能** | 接口调用与加载（首页 / 仪表盘单一汇聚接口、请求瀑布、重复请求 store 数据、轮询未停）、查询与缓存（N+1、`AsNoTracking`、先投影再分页、缺索引、缓存决策、聚合结果缓存、缓存穿透、拉明细后内存聚合）、请求路径（批量 vs 循环 `SaveChanges`、CTE 单语句、请求内大批量处理 / 逐条写日志、统计现算） | `flow-frontend`、`fe-miniapp`、`be-data`、`be-cache`、`be-api`、`be-job` + 通用准则 |
| **F 安全性** | 禁自实现加密、`appsettings.json` 无真实密钥、`deploy/.env.example` 覆盖全部配置键且无真实值、服务器 `.env` 被忽略规则盖住、`View`/缓存无敏感字段、SQL 必参数化、权限全覆盖、PII 不外泄、refresh_token 单次失效、需改密令牌只放行白名单端点、框架守卫在每个宿主生效、管理端业务控制器继承 `AdminControllerBase`（`ManagerUser` 终端隔离）、API Key 用 `Authorization: Bearer sk-…`、`[ProviderAuthorize]` 的 scope 名合法 | `be-auth`、`be-cache`、`flow-backend`「配置文件约定」、`tool-env-config-extract` + 通用准则 |
| **G 文档与流程** | `plan/changelog/spec` 同步、`specs/{page}.md`、中文注释完整、`dotnet build` 0 警告、文档驱动流程合规 | `flow-backend` / `flow-frontend` 的「行为准则与文档驱动」与「完成判据」 |

### 跨端契约一致性（维度 C，重点）

这是单侧审查最容易漏、出问题代价最大的一维，必须专门做：

- **类型映射逐字段对照**：前端的 `{Entity}Item` / `{Entity}Detail` / `{Entity}QueryParams` / `{Entity}CreateParams` / `{Entity}UpdateParams` 与后端的 `{Entity}ItemMap` / `{Entity}DetailMap` / `{Entity}QueryMap` / `{Entity}CreateMap` / `{Entity}UpdateMap` 字段一一对应（名称、类型、可空、枚举值）。其中 `{Entity}Item` ↔ `{Entity}Item{Endpoint}Map`、`{Entity}Detail` ↔ `{Entity}Detail{Endpoint}Map`——端特定 DTO 带端段（如 `ItemManagerMap`），仅 `DTOs/Shared` 跨端共用 DTO 不带端段；系统模块的存量 DTO 不带端段（如 `UserItemMap`、`UserDetailMap`），按项目实际类名对照。类型对照：`number`↔`long`、`string`↔`string`/`DateTime`（序列化为 `yyyy-MM-dd HH:mm:ss` 本地时间，非 ISO 8601）、`boolean`↔`bool`、`enum`↔`enum`(值同)；分页 `PaginatedResponse<T>`↔`PageListInfo<List<T>>`（字段 `list`/`total`/`index`/`pages` 一致）。
- **权限串逐字比对**：前端 `v-permission="['sys:notice:add']"` 与后端 `[PermissionAuthorize("sys:notice:add")]` 必须逐字一致；遗漏任何一侧会导致按钮不显示或接口 403。
- **URL 路由 ≠ 权限 action**：URL 详情用 `GET /{module}/{id}`（id 路径段）、删除用 `POST /{module}/delete/{id}`（与后端 `be-api` 端点模板一致）；权限 action 常用 `list` / `query` / `add` / `edit` / `remove`（+模块特例，以 `[PermissionAuthorize]` 实际标注为准）。混用（如把详情权限写成 `sys:notice:detail`）是典型 bug。
- **snake_case 全链路**：前端字段名、mock 数据、后端 DTO 属性、`[JsonPropertyName]`、DB 列名保持一致。
- **`约定同步检查清单`**：HTTP 方法、字段命名、响应格式、DTO 后缀、认证流程、权限串格式、API 路由格式、端类型、需改密令牌白名单——任一改动必须两侧同步。

### 已知歧义与例外（避免误报）

审查按**项目内一致性**判定，而非把技能里的某处写法当作全局铁律。以下已知分歧，**只 flag 项目内不一致**，不要判 Critical：

1. **创建端点 URL 已统一为 `/create`**——`fe-api` URL 规范表、`be-api` 端点模板与 `thirdnet-fullstack` 入口技能示例三处一致（2.55.4 收敛；历史版本入口技能示例曾用 `/add`）。存量项目/早期模块若整体用 `/add` 且前后端一致，视为历史遗留**不判错**；但**同项目内 `/add` 与 `/create` 混用**应报 Minor 提示收敛，新代码一律 `/create`。
2. **`IAuthApi` 字段**——以 `api/interfaces/auth.ts` 实际契约为准，不按 reference 文档的形状判错。
3. **`online-user` 无独立后端 Controller**——前端 `online-user` 模块只管心跳，list/kick 走 `user.ts`。不要报“缺失 `OnlineUserManagerController`”。
4. **Controller 的 `Sys` 前缀**——多数 Controller 是 `{Entity}ManagerController`（无 `Sys`），仅 `SysConfigManagerController` 等少数带前缀。读实际类名判定，不要假设必须带或不带 `Sys`。
5. **DTO 端段**——`be-api` 规定端特定 DTO 带端段（`{Entity}{Action}{Endpoint}Map`），仅 `DTOs/Shared` 跨端共用 DTO 不带端段；跨端对照时按项目实际类名判定，不按无端段字面判错。
6. **模板内置模块的存量写法 vs 性能规则**——数据分析页串行发 5 个请求、`AppHomeService` 顺序取数等，是受保护内置模块的存量代码（项目不得修改）。性能维度（review-rules 的 E1–E3）只对**本次新写或改动的代码**定级；存量写法在报告里记为已知存量（Info），不判 Major。`tool-digital-twin` 生成的 3D 场景页首屏是 2 个并行请求、有自己的加载纪律，不查「单一汇聚接口」。模板内置的小表内存拼接（如用应用名小表做字典映射）属于已限定集合的补充字段，不算「应用层现算」。
7. **详情接口的返回类型**——新模块按 `{Entity}Detail` ↔ `{Entity}Detail{Endpoint}Map` 对照（前端 `getById()` 返回 `{Entity}Detail`，方法名照模板短名，见 `fe-api`「DTO 命名」）；存量模块沿用它已有的类型（如模板 `role` 的 `getById` 声明返回 `RoleItem`、后端实际返回 `RoleDetailMap`），前后端字段对得上就不判错，不要为改名而改。
8. **Admin 模板既有的容器 / 表格样式**——`.page-container` 的边框与阴影、`el-table` 的 `border stripe`、`.page-title` 的 18px 是模板既有类（见 `fe-admin` 的 CRUD 指南），不按 `fe-style` 的 Don'ts（不加边框、不用重阴影）判违规；Don'ts 只约束从零搭建的页面。

> 原则：当技能与技能之间、或技能与项目代码之间出现矛盾，**以项目实际既定约定为准**，把矛盾作为「歧义与待确认」上报，而不是强行按某一条判错。

### 子代理派发（大范围可选）

范围较大（≥3 个模块或全项目）时，参照入口技能 `thirdnet-fullstack` 的并行派发模式，并行三路：

- **后端审查者**：跑维度 A + 后端侧的 D/E/F/G，返回结构化 findings。
- **前端审查者**：跑维度 B + 前端侧的 D/E/F/G。
- **跨端审查者**：跑维度 C（类型映射 / 权限串 / URL / 约定同步），需要同时读前后端产物。

派发 prompt（含返回 schema）见 [references/report-format](references/report-format.md) 的「子代理派发」小节。主上下文负责汇总去重与最终报告——**汇总不派发**，留在主上下文。

## 产出文档

- 写入 `review-report.md`：默认放被审模块的 docs 目录（如 `backend/{Project}.Admin/docs/review-report.md` 或 `frontend/web/docs/review-report.md`）；跨模块/全项目审查放仓库根 `review-report.md`。覆盖写入前，先将既有 `review-report.md` 归档至同目录 `review/` 子目录（文件名 `review-report-{YYYYMMDD-HHmm}.md`，目录不存在则创建），原名文件始终只保留最新一份（Stop Hook 按此文件名字面校验）。
- 对话内摘要：审查范围、各级别问题数、最严重的 3-5 条、阻断结论（pass/fail）、下一步建议。
- 报告必须含 7 段：①审查概要 ②严重级别统计 ③问题清单（按维度分组）④整体优缺点 ⑤歧义与待确认 ⑥修改方案汇总（优先级排序 action list）⑦阻断结论。完整模板见 [references/report-format](references/report-format.md)。

## 完成判据

- [ ] 报告无 Critical / Major（有则阻断交付，修复后重跑本技能）
- [ ] 七个维度都跑过，问题清单按维度分组；每条 finding 有依据（违反的规则与来源技能）、代码位置、修改方案
- [ ] 运行校验做过：`dotnet build` 0 警告、前端类型检查与构建、相关单元测试，报告里逐端写了命令、退出码与结论；做不了的在报告里注明「未做运行时校验」并写明缺什么
- [ ] 带测试底座的项目核对过：本次改动的用例、报告、测试结论三者一致，没有未归因的失败、没有已隔离的 Critical / Major
- [ ] 审查了前端时外部技能齐全；缺失时报告开头写明哪些规则源无法核对并附安装命令（见 `flow-frontend`「外部技能依赖」）
- [ ] 本次新增 / 改动配置项时核对过：`deploy/.env.example` 覆盖了新键（`tool-env-config-extract` 的 `verify` 通过）、无真实密钥、无 `VITE_*`，服务器 `.env` 被忽略规则盖住；漏生产必填键记 Major
- [ ] `review-report.md` 七段齐全、旧报告已归档；对话内给了摘要（范围、各级别数、最严重的 3-5 条、阻断结论、下一步建议）

### 严重级别与阻断规则

严重级别定义与 finding 条目格式见 [references/report-format](references/report-format.md)。要点：

- 🔴 **Critical**：安全漏洞 / 数据丢失 / 跨端契约断裂 / 编译错误 / 时间类型错误（`DateTime.Now` 写 `timestamptz` 必抛 `InvalidCastException`）/ SQL 注入风险。**必须修，阻断交付。**
- 🟠 **Major**：违反明确规范（缺 `[PermissionAuthorize]`/`[OperLog]`、`Map` 后缀错、手写分页、漏索引、缺文档、按钮缺防重复点击（API 按钮缺 Loading + disabled；其他按钮无防抖 / 节流）、缓存拆 key、首页 / 仪表盘请求瀑布、拉明细后内存聚合等）。**应当修，阻断交付。**
- 🟡 **Minor**：命名瑕疵、注释缺失、轻微不一致。建议修，不阻断。
- 🔵 **Info**：优点肯定 / 更优模式建议。不阻断。

**Stop Hook 阻断阈值**：报告中存在**任一 Critical 或 Major** → 判 `fail`，钩子阻断完成；全清后方可放行。

## 用到的技能

| 用途 | 技能 |
|------|------|
| 后端规范权威源（API/EF Core/Auth/Cache/后台/字典/微服务/工作流） | `thirdnet-fullstack:be-api`、`be-data`、`be-auth`、`be-cache`、`be-job`、`be-dict`、`flow-scaffold`（微服务创建）、`framework-guide`（模板结构与配置）、`flow-backend` |
| 前端规范权威源（契约/Vue/Admin 模板/Pinia/Router/设计/字典/工作流） | `thirdnet-fullstack:fe-api`、`vue-best-practices`、`fe-admin`、`vue-pinia-best-practices`、`vue-router-best-practices`、`fe-style`、`fe-dict`、`fe-miniapp`、`flow-frontend` |
| 跨端类型映射 / RBAC 桥接 / 约定同步 | `thirdnet-fullstack:thirdnet-fullstack`（三节规则在它的 `references/cross-side-contracts.md`） |
| 测试结论的来源（带测试底座的项目：本次改动的用例、报告与交付说明里的测试结论三者一致） | `thirdnet-fullstack:flow-test` |
| 修复时回到的开发工作流 | `thirdnet-fullstack:flow-backend`、`flow-frontend` |
| 部署配置清单的校验（本次动了配置项时跑它的 `verify`） | `thirdnet-fullstack:tool-env-config-extract` |

## 下一步

- 报告的「修改方案汇总」按优先级排序（Critical → Major → Minor），每条指明位置与改法。
- 用户确认要修后：单侧修复回到 `thirdnet-fullstack:flow-backend` / `flow-frontend`；跨端契约修复回到入口技能 `thirdnet-fullstack`。**修复完成后先重跑涉及端的静态检查**（后端 `dotnet build` 0 警告、web `vue-tsc -b`、小程序 `vue-tsc --noEmit`——看完整输出不用 `tail` 截断，命令与退出码记入报告），**再重跑本技能**闭环，直到报告无 Critical/Major——这正是 Stop Hook 强制的循环；「已修」凭记忆不算数。
- 若用户明确“先不修，只看报告”，尊重之；在对话中告知阻断结论即可，不强行改码。
- 报告无 Critical / Major → `flow-deliver`（带上审查结论与报告路径）。
- 任务没走完整流程、用户只要一份报告 → 给出阻断结论后停止，不强行改码。

## 行为准则

审查质量取决于态度，先立规矩：

1. **客观有据**——每一条 finding 都必须能指出「违反了哪条规则、规则来自哪个技能/文件、代码在哪一行」。说不出依据就不要写进报告。猜测性的问题归入「歧义与待确认」，不要混进问题清单。
2. **可执行**——只指出问题不够，必须给「修改方案」（改成什么样、改在哪）。方案要具体到能直接据此动手，而不是“建议优化”这类废话。
3. **不越权**——默认**只报告**。即使用户说“顺手改了”，对于跨模块、影响契约的改动也要先在报告里列出方案、由用户确认后再走 `flow-backend` / `flow-frontend` 修复——审查与开发是两个角色，混在一起容易丢客观性。
4. **抓大放小**——Critical / Major 优先，这是阻断交付的东西；Minor / Info 是锦上添花，不要让琐碎噪声淹没关键问题。宁可少而准，不要多而散。
