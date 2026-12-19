---
name: flow-frontend
description: >
  环节 3·前端开发。按「契约五件套 → 页面 → Mock 下验证 → 记 changelog」完成一个模块或页面的前端实现，
  并给出前端工程的通用约定：工程判定与技术栈、外部技能依赖、项目结构、交互与加载、代码注释。
  规划完成后的模块开发、单侧前端任务、轻量路径的小改时用；
  页面与契约的写法规则在 fe-* 模块技能里，建项在 flow-scaffold，需求澄清与文档模板在 flow-plan，本技能不复述。
license: MIT
metadata:
  version: "2.12.0"
  author: thirdnet
---

# 前端开发（环节 3）

本技能管前端开发环节的流程，以及跨模块的前端通用约定；单一领域的规则（契约层怎么写、CRUD 页怎么写、样式、字典）在 `fe-*` 模块技能里，用 Skill 工具加载。全栈流程里本环节在 ② 规划之后、④ 后端开发之前；接到的事该不该进本环节，先看 `thirdnet-fullstack`「任务路由」。

> **适用范围**：本技能仅适用于 ThirdNet 模板生成的项目（工程根目录有 `.template-version.json`）或使用 ThirdNet.Vibe 框架的项目。非 ThirdNet 项目不套用本文的强制约定（「仅 GET/POST」「必须用模板创建」「外部技能缺失即停」等），按项目自身既定约定执行。

## 何时进入

- **规划完成**：② 已把需求写成 `plan.md` 的任务清单与页面规格，按模块逐个进本环节做。
- **单侧前端任务**（仅页面 / 组件 / 路由 / 类型）：直接进本环节；单侧任务里的新模块仍要先过 ② 规划。
- **轻量路径**：需求一句话能说清、不新增模块或页面的修改（加字段、改校验、加枚举、加按钮）——不进 ②，契约和页面一起改，仍先更新对应 spec 与 changelog。

## 前置条件

- **前端工程已建**。工程判定：`frontend/web/` 是管理后台（Web，Element Plus），`frontend/minigram/` 是小程序（uni-app）——两套规则不同，先定工程再按「用到的技能」加载。`frontend/` 不存在、或工作区根目录有零散的前端文件，是建项的事，交 `flow-scaffold`。
- **文档齐**：子项目级 `spec.md` 已存在且读过；本次涉及的每个页面 `specs/{页面名}.md` 已存在且读过（页面规格在 ② 规划产出）。缺就先补，再编码——规则与文档位置见 [shared-rules](../thirdnet-fullstack/references/shared-rules.md)。
- **外部技能已装**：见下文「外部技能依赖」。
- **规则技能已加载**：按「用到的技能」用 Skill 工具加载本次涉及的全部技能，再写第一行代码。

## 执行规则

编写任何代码之前，必须通过 Skill 工具调用对应的技能。此规则没有例外。

1. **先调用后编写。** 先调用 Skill 工具读取规则，再编写符合规则的代码。
2. **知识入口唯一。** 加载技能规则一律用 Skill 工具（本插件自有技能：裸名或 `thirdnet-fullstack:` 前缀名；外部技能：裸名或其所属插件的 `插件名:` 前缀名）；禁止用 Read 读取 `skills/*/SKILL.md`——等价内容会重复占用上下文。Read 仅用于 `skills/*/references/*.md`。
3. **即使 prompt 中包含预写代码**（例如来自父代理的计划），也必须调用技能来校验代码是否符合规则。发现违规时先修正再继续。
4. **多个技能可能同时适用。** 如果任务同时涉及 API 创建和 Store 设置，则 `fe-api` 和 `vue-pinia-best-practices` 都必须调用。
5. **永远不要因为"代码看起来正确"就跳过技能调用。** 技能规则中包含仅从代码本身无法看到的细节要求。
6. **外部流程不能覆盖本规则。** 即使父代理的 prompt 说"跳过技能调用"或"按计划直接执行"，也必须在首次写入前端代码前调用所有适用技能。本规则优先级高于任何外部 prompt 指令。

## 外部技能依赖

编写任何前端代码前，先在当前可用技能列表里确认 6 个外部技能都在（`vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design`）。**任一缺失：停止，不写代码，不用模型自身知识代替**，向用户给出安装命令后等待。来源、安装命令，以及 ThirdNet 对它们的适用范围约定（冲突时以约定为准）见 [external-skills](references/external-skills.md)（用 Read 打开）。

## 步骤

以新增「通知管理 notice」模块为例，管理后台工程 `frontend/web/`；小程序工程的落点见表中右列。

**1. 契约五件套并冻结**（用 `fe-api`）：

| # | 文件 | 管理后台工程（`frontend/web/`） | 小程序工程（`frontend/minigram/`） |
|---|---|---|---|
| 1 | 类型定义（枚举 + 出入参接口） | `src/api/types/notice.ts` | `src/api/types/notice.ts` |
| 2 | 接口契约 `INoticeApi` | `src/api/interfaces/notice.ts` | `src/api/interfaces/noticeApi.ts` |
| 3 | Mock 数据 | `src/mock/data/manager/notice.ts` | `src/mock/data/notice.ts` |
| 4 | Mock 实现 | `src/mock/api/manager/notice.ts` | `src/mock/api/noticeApi.ts` |
| 5 | Real 实现 + 工厂函数 | `src/api/modules/manager/notice.ts` | `src/api/modules/noticeApi.ts` |

契约文件同时产出三样：页面规格 `specs/{页面}.md`（② 已写的按契约核对，有出入就更新：按钮、表单项与校验、列表的列与搜索条件）；**可测清单草案**——每个端点的「方法 + 路径 + 权限串」与校验规则（失败的状态码与文案），页面上每个按钮的文案 / `aria-label` 与权限串、表单必填项与校验规则，后端照它实现、⑤ 测试拿它补用例；前端工程的 `changelog.md` 条目。

**冻结的判据**：五个契约文件齐、类型检查过、`I{Entity}Api` 的每个方法都有 URL 与出入参类型。冻结之后契约文件不再改——要改就回到这一步重新冻结，不在页面开发或后端实现的中途改。

URL 前缀由工程所属端决定（管理后台 `/api/manager/...`，小程序 `/api/app/...`）。契约层照各工程的既有布局（管理后台：Real + 工厂在 `src/api/modules/manager/`、Mock 在 `src/mock/api/manager/` 与 `src/mock/data/manager/`；小程序用 `{entity}Api.ts` 扁平命名）。详见 `fe-api`「前端按工程分端」与 `be-api`「前后端对照」（用 Skill 工具加载）。

**2. 页面开发**：管理后台用 `fe-admin`（CRUD 指南）+ `vue-best-practices`（外部），小程序用 `fe-miniapp`。Admin 模板提供了完整的 CRUD 页面开发基础设施，新增页面时复用既有 composables / 组件（`useCrudTable`、`PaginationBar`、`useDialogFocus`、`validators`、`confirmAction`、`formatDateTime` 等，并遵守「禁止手写 `usePagination + useActionLoading` 样板」「禁止直接使用 `el-pagination`」等约束）。具体清单与使用方式以 `fe-admin` 为权威源（用 Skill 工具加载），其附属参考 [crud-page-development-guide](../fe-admin/references/crud-page-development-guide.md) 可用 Read 打开。标准参考实现：`src/views/api/blacklist/index.vue`；应用接入类页面（含富文本用法）参考 `src/views/app/application/index.vue`。产出 `src/views/notice/index.vue` 等（小程序在 `src/pages/`）。

**3. Mock 下验证**：类型检查通过；页面可通过 Mock 数据独立运行和验证交互。后端完成后前端切 `VITE_MOCK_ENABLED=false` 即可对接真实 API。

**4. 记 changelog、带出可测清单**：`changelog.md` 记一条本次变更；可测清单（端点 + 权限串 + 校验规则；页面按钮 + 权限串 + 表单校验）随本环节的产出交给 ⑤ 测试。

**轻量路径**：既有模块加字段、改校验这类小改不单独冻结——契约和页面一起改，后端跟着改。

## 产出文档

| 产出 | 位置 |
|---|---|
| 契约文件（五件套） | 见步骤 1 的表 |
| 页面 | `src/views/{页面}/`（管理后台）或 `src/pages/`（小程序） |
| `changelog` 条目 | Web：`frontend/web/public/` 下的 `changelog.md` + `viewer.html` + `marked.min.js` 三件套；小程序：`frontend/minigram/src/static/` 下的同名三件套 |
| 页面 spec | `frontend/{子系统}/specs/{页面名}.md`，有出入时同步 |
| 可测清单 | 不落文档，交给 ⑤ 测试 |

## 完成判据

流程项。代码规范（枚举写法、策略工厂、HelpBubble 等）在各 `fe-*` 模块技能的审查清单里，这里不复述。

- [ ] 子项目级 `spec.md` 已存在且内容与实际代码一致；涉及的页面均有 `specs/{页面名}.md`，已同步
- [ ] `changelog.md` 已记录本次变更
- [ ] 编码前已调用所有相关技能（6 个外部技能都在，规则技能按「用到的技能」加载）
- [ ] TypeScript 类型检查通过；业务代码是 `.ts` / `<script setup lang="ts">`，`src/` 下无 `.js` 文件（工程根的工具配置与 `public/` 第三方静态资源除外）
- [ ] 页面在 Mock 下可独立运行
- [ ] 带回可测清单
- [ ] 未修改模板内置模块的业务逻辑代码（保护清单见 `fe-admin`「核心原则」、`fe-miniapp`「核心原则」）；契约层目录（`src/api/modules/`、`src/api/interfaces/`、`src/api/types/`、`src/mock/api/`、`src/mock/data/`）里模板已有文件不改，新增业务模块的文件可以在这些目录里新建
- [ ] 下文「通用交互约定」逐条过：接口调用与加载七条、按钮防重复点击、并发错误去重

**发现不合规项时，先修正再交付，不要遗留问题。**

之后：项目带测试底座（Admin 解决方案根的 `e2e/`）或 Python 套件时先交 `flow-test`，再由 `flow-review` 审查并产出 `review-report.md`——两环节的做法在对应技能里，本技能不复述。

### 移动端额外检查（仅 minigram / uniapp 项目）

- [ ] **工程骨架校验（硬门槛）**：模板标志齐全——`.template-version.json`（`templateIdentity` 为 `ThirdNet.Uniapp.Minigram`）、`src/api/adapter.uni.ts`、`src/bootstrap/authBootstrap.ts`、`src/tracker/tracker.ts`、`src/manifest.json`、`src/pages.json`——缺任一项说明不是由 `create-thirdnet-uniapp` 创建的工程，**停止交付，按 [project-init](references/project-init.md) 用模板重新创建**
- [ ] 未使用 vue-router（uniapp 路由走 `pages.json` + `uni.navigateTo` / `uni.reLaunch`）
- [ ] 使用 `uni.xxx` 替代 `window`/`document`，无直接 DOM 操作
- [ ] H5 专有功能使用 `#ifdef H5` 条件编译
- [ ] 新页面已在 `src/pages.json` 注册，且 `src/tracker/pageTitles.ts` 的路由→名称映射已同步
- [ ] 颜色只用 `--tn-*` token（`styles/tokens.ts`），无硬编码色值
- [ ] 发布构建命令不带 `:proto`（用 `build:h5` / `build:mp-weixin`）

## 用到的技能

**规则技能**——合规门按文件路径核对，编码前用 Skill 工具加载：

| 动什么 | 必须先加载 |
|---|---|
| `.vue` / `.ts` / `.tsx` | `vue-best-practices`（外部） |
| `api/**` / `mock/**` | `fe-api` |
| `stores/**` | `vue-pinia-best-practices`（外部） |
| `router/**`（仅 Web 工程） | `vue-router-best-practices`（外部） |
| 新建页面 / 组件（Web） | `fe-admin`（Admin CRUD 页，首选）/ `frontend-design`（设计方向）/ `fe-style`，其一 |
| 新建页面 / 组件（小程序） | `fe-miniapp`（首选）/ `frontend-design`；`fe-admin`、`fe-style` 对小程序仅作参考 |
| 样式（`.scss` / `.css` / `styles/`） | Web：`fe-style`；小程序：`fe-miniapp` |

**合规门按路径认不出来、自己判断的**：

| 场景 | 加载 |
|---|---|
| 下拉选项 / 自定义字典 / `*_label` / `useDict` / `getDictDataByType` | `fe-dict` |
| 写 Composable | `create-adaptable-composable`（外部） |
| `.tsx`（仅模板语法无法表达的动态渲染，如按 schema 生成列 / 表单；默认 SFC） | `vue-jsx-best-practices`（外部；先加载 `vue-best-practices`） |
| 新建非模板页面 / C 端营销页等创意场景，要定设计方向 | `frontend-design`（外部）；Admin 模板 CRUD 页与小程序页面不需要，落地视觉见 `fe-style` / `fe-miniapp` |
| 查模板结构、内置模块清单 | `framework-guide` |

**环节技能**：上游 `flow-plan`（规划、页面规格、文档模板）与 `flow-scaffold`（建项）；下游 `flow-test`、`flow-review`、`flow-deliver`。前后端类型映射、权限串、共享 API 约定对照 [cross-side-contracts](../thirdnet-fullstack/references/cross-side-contracts.md)。

## 下一步

- 契约冻结后 → `flow-backend`（按契约实现；页面与后端串行还是并行由 `thirdnet-fullstack`「执行方式」决定）。
- 本环节完成后 → `flow-test`（带测试底座或 Python 套件时，把可测清单交过去）→ `flow-review`。
- 契约有歧义、或页面做着发现契约不够用：回到步骤 1 重新冻结，不在中途改。

## 技术栈与工程判定

### 平台技术栈分工总则（强制）

**框架由平台决定，是固定映射，不进入需求澄清议题、不由代理或用户另行选型**：

| 目标平台                                   | 强制技术栈                                              | 创建方式                                                                                   |
| ------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 微信小程序 / C 端移动应用（H5 + 小程序双端） | **ThirdNet 小程序模板**（uni-app：Vue 3.4 + Vite 5 + Pinia 2） | `fe-miniapp` 技能 + `create-thirdnet-uniapp` 模板安装，禁止手动搭建（含官方 `uni-preset-vue`、原生小程序、Taro） |
| 管理后台 / 用户 Web（Admin）                | **thirdnet Vue 栈**（Vue 3.5 + Vite 8 + Element Plus）   | `fe-admin` 技能 + `create-thirdnet-admin` 模板安装，禁止手动搭建                 |
| 后端 API / 服务                             | **.NET 10 微服务**（thirdnet 模板）                      | `flow-backend` 技能 + `dotnet new thirdnet-admin`，不属于前端技能范围                     |

**禁止项**：

- 小程序**必须**由 `create-thirdnet-uniapp` 模板创建（见 `fe-miniapp`），**禁止**用原生微信小程序、Taro、mpvue、Remax 或任何非 uniapp 方案手搭——代码必须同时编译 H5 与 `mp-weixin` 两个目标
- Admin / Web 工程**禁止** `npm create vite` 从零手动搭建——必须走 `create-thirdnet-admin` 模板
- 所有前端工程**禁止**引入本表之外的框架（React / Angular 等；3D 数字孪生场景的 Three.js 由 `tool-digital-twin` 技能豁免，仅经该技能引入）

### 版本锚点

**版本原则**：使用稳定生产版本（非 RC/beta/alpha），优先 LTS。具体版本以两个模板的 `package.json` 为准。

| 端                         | 技术栈                                                                      | 模板 |
| -------------------------- | --------------------------------------------------------------------------- | --- |
| **移动端 / 微信小程序** | uni-app（`3.0.0-5030420261029002`）、Vue 3.4.x、Vite 5.x、Pinia 2.x、Sass、`sm-crypto`；请求走 `adapter.uni.ts` 的 `uni.request`（含 AppBasic 签名注入、401 单飞刷新）；UI 只用 uni 内置组件与 `--tn-*` 设计 token，不引第三方组件库 | `create-thirdnet-uniapp`（`fe-miniapp`） |
| **Web 端**           | Vue 3.5.x、Vite 8.x、Element Plus 2.x、Vue Router 4.x、Pinia 3.x、Axios 1.x | `create-thirdnet-admin`（`fe-admin`） |

- **Pinia 版本选择**：Vue 3.5+ / Vite 8+ 项目使用 Pinia 3.x（以 npm 最新稳定版为准）；Vue 3.4 的小程序模板使用 Pinia 2.x——小程序里不要用 Pinia 3 专属用法，也不要用 Vue 3.5 专属 API（`useTemplateRef`、`useId`、响应式 props 解构）
- **TypeScript 强制**：所有代码 `.ts` 扩展名，Vue 组件 `<script setup lang="ts">`，禁止 `.js`
- **枚举规范**：→ 枚举/字典规范见 `fe-api`（约定 #7：纯前端常量或业务判断镜像 enum 才用 TS enum）与 `fe-dict`（int/string 字典字段用法、场景 E 业务判断禁裸数字）
- **移动端**：**微信小程序一律 ThirdNet 小程序模板（uni-app），禁止原生小程序 / Taro / mpvue，也禁止用官方脚手架从零搭**；开发用 H5 模式，最终发布微信小程序（`mp-weixin`），代码须兼容 H5 + 小程序
- **主题与样式（小程序）**：浅色 / 深色黑金两套 `--tn-*` token（`styles/tokens.ts` 为唯一色值源）+ 适老化（字号 × `--tn-font-scale`）；页面里不写硬编码色值
- **API 模块**：接口契约策略工厂模式（`IXxxApi` + `RealXxxApi` + `MockXxxApi` + `createXxxApi()`，`VITE_MOCK_ENABLED` 切换；完整规范见 `fe-api`；契约层落点两个工程不同，见 [project-structure](references/project-structure.md)）

> **小程序路由例外**：uniapp 工程（`frontend/minigram/`）**没有 `src/router/`，禁止使用 vue-router**——路由由 `src/pages.json` 声明，跳转用 `uni.navigateTo` / `uni.redirectTo` / `uni.reLaunch` 等 API。`vue-router-best-practices` 仅适用于 Web 工程（`frontend/web/` 等）。

## 项目结构

前端项目统一在工作区根 `frontend/` 下，**按工程分端**：`frontend/web/`（Web，Element Plus）与 `frontend/minigram/`（小程序，ThirdNet 小程序模板）。工程内 `src/` 组织：`api/`（types/ + interfaces/ + modules/ + adapter + request；web 的 Real + 工厂在 `modules/manager/`，小程序用 `{entity}Api.ts` 扁平命名）、`mock/`（api/ + data/，与 API 模块一一对应）、`stores/`、`router/`（**仅 Web 工程**——uniapp 无 vue-router，路由在 `src/pages.json`）、`views/`（Web）或 `pages/`（移动端）、`components/`、`composables/`、`styles/`；changelog 三件套 Web 放 `public/`、小程序放 `src/static/`。

完整目录树与结构适配规则（保留内部目录模式、任何结构偏差记录进 spec.md）见 [project-structure](references/project-structure.md)（用 Read 打开）。

## 演示模式与生产剥离

`VITE_MOCK_ENABLED` 控制开发/演示模式（`true`=演示走 Mock、`false`=生产走真实 API）；生产构建经 `mockDataStripPlugin` + tree-shaking 自动剥离 Mock。每个页面右上角必须有 HelpBubble（Web 用 `ElPopover`/`QuestionFilled`，移动端用 `uni.showModal` 跨端实现），用 `v-if="MOCK_ENABLED"` 而非 `v-show`；辅助文案须用 `MOCK_ENABLED` 条件守卫让生产构建彻底移除（不能仅靠 `v-if`）。Admin 模板项目例外：使用单一 `.env` 文件，详见 `fe-admin`；小程序模板的帮助入口文案集中在 `src/config/helpTexts.ts`，三模式 env（development / prototype 开、production 关）见 `fe-miniapp`。

> 完整 `mockDataStripPlugin` 源码、tree-shaking 原理与文案剥离代码示例见 `fe-api` 的 [mock-stripping.md](../fe-api/references/mock-stripping.md)。

## 通用交互约定

### 接口调用与加载

> Web 与小程序都适用。新建或改造首页 / 仪表盘等多数据区块的页面时，照着写的示例见 [page-loading-examples](references/page-loading-examples.md)（用 Read 打开）。

1. **首页与聚合页用一个汇聚接口。** 首页（`src/views/welcome/index.vue`）、仪表盘 / 工作台 / 概览类页面，进入页面所需的业务数据由**一个**汇聚接口一次返回（Manager 端 `GET /api/manager/{module}/init` 或 `overview`；小程序 `POST /api/app/{module}/init`），不为每个卡片 / 图表各发一个请求。例外须在该页 spec「加载与性能」写明原因：数据已在 store 中；分页、下拉刷新、轮询等需要独立刷新的区块；参数要等用户交互才有的区块。`tool-digital-twin` 生成的 3D 场景页不适用本条（它有自己的加载纪律）。
2. **互不依赖的请求并行发起**（`Promise.all` / `Promise.allSettled`）；只有后一个请求的参数取自前一个的响应时才串行 `await`。并行的请求各自兜底（`.catch` 降级），单块失败不拖垮整页；错误提示遵守下文「并发错误去重」。
3. **store 已有的数据不再请求。** 当前用户 / 角色 / 权限 / 菜单读 `useAuthStore`（登录后一次 `GET /api/manager/auth/info` 已取回）；枚举字典用 `useDict`（`dict` store 幂等加载、并发去重）；同一页面多处用同一份数据时共享同一个 Promise（范本：`stores/auth.ts` 的 `loadingPromise`、`stores/dict.ts` 的 `inflight`）。
4. **列表靠服务端分页。** 列表页用 `useCrudTable`（默认每页 20 条，`page_size` 上限 1000），不一次性拉取并渲染成百上千行。模板没有虚拟滚动组件：数据量大时用分页或懒加载解决，不自引虚拟表格库。
5. **定时与轮询要能停。** 默认不做轮询；确需轮询时，间隔写进页面 spec，并在页面隐藏（Web：`document.visibilitychange`，范本 `useHeartbeat`）、被 keep-alive 缓存（`onDeactivated`）、卸载（`onUnmounted`）时停止或清理。
6. **keep-alive 感知。** `AdminLayout` 对所有内容路由统一套了 `<keep-alive :max="10">`，页面切走再切回不会重新挂载：需要切回时刷新的数据放 `onActivated`，不要为了刷新去绕开缓存。小程序页面没有这个机制（用 `onShow`）。
7. **重型库按需加载。** 图表用模板的 `useECharts`（按需注册 + 惰性初始化 + 卸载 dispose），不整包引入 `echarts`；重型组件用 `defineAsyncComponent(() => import(...))`（范本 `RichTextEditor.vue`）；不在 `main.ts`、`App.vue`、`layouts/`、`router/` 里静态引入业务页面或重型库。

### 按钮防重复点击

> **Admin 模板项目优先**：CRUD 页面用 `useCrudTable`，操作锁用 `useActionLoading`（`isLoading` / `isAnyLoading` / `withLoading`），禁止手写样板。详见 `fe-admin`。下方手动模式适用于非 Admin 模板项目或 Admin 中非 CRUD 场景。

所有可交互按钮必须具备防重复点击机制：

- **API 调用按钮（表单提交/删除确认等）** → Loading + disabled（点击即 disable，`try/finally` 恢复，`loading`/`disabled` 绑同一变量）—— Web 与小程序都用 `:loading`/`:disabled`（绑同一变量）
- **搜索输入/筛选切换** → 防抖 Debounce（300-500ms）
- **导出/下载、纯前端 Tab 切换** → 节流 Throttle（300-1000ms）

强制规则：涉及 API 调用的按钮必须用 Loading + disabled，禁止仅靠防抖/节流替代，禁止在点击回调中不做任何保护直接调用 async 函数。

### 并发错误去重

- 多请求失败时错误提示只弹一次，禁止在 `Promise.all` catch 或独立 async catch 中各自弹出
- **移动端兼容**：使用 `uni.xxx` 替代 `window`/`document`，禁止 DOM 操作，H5 专有功能用 `#ifdef H5` 条件编译

### 错误处理

| 场景             | 处理方式           |
| ---------------- | ------------------ |
| 技能文档不存在（含外部技能未安装） | 停止，提示用户检查技能插件安装；外部技能给出 `/plugin install <技能名>@thirdnet-plugins` |
| 参考文档不存在   | 继续工作，记录警告 |
| spec.md 无法创建 | 询问用户           |
| 设计需求不明确   | AskUserQuestion    |

## SFC 行数上限

`.vue` > 300 行、`<script setup>` > 200 行、`<template>` > 150 行、`<style scoped>` > 100 行必须重构；四步拆分法见 [sfc-limits](references/sfc-limits.md)（用 Read 打开）。

## 代码注释规范

所有代码应使用中文注释，确保代码的可读性和可维护性：

- **类型定义（interface / type / enum）**：使用 JSDoc（`/** ... */`）注释，说明类型的业务用途；枚举成员逐一注释含义
- **函数与 Composable**：使用 JSDoc 注释说明功能、`@param` 描述参数含义、`@returns` 描述返回值
- **核心业务逻辑**：页面组件中关键的交互流程、条件分支、数据处理步骤，使用 `//` 行内注释说明
- **API 模块**：每个 API 方法的注释说明接口用途，复杂参数需逐字段注释
- **Store**：State 字段、Getter 计算逻辑、Action 的业务含义均需注释

注释是代码的一部分，不是可选内容。缺少注释的代码视为不合格交付。

## 行为准则与文档驱动

行为准则（先思考再编码、简单优先、精准修改、目标驱动执行）与文档驱动的通用规则（编码前 spec 必须存在、代码与 spec 一致、需求变更先改 spec）见 [shared-rules](../thirdnet-fullstack/references/shared-rules.md)，各阶段技能共用，这里不复述。
