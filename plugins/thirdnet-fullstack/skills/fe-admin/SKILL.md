---
name: fe-admin
description: >
  管理后台前端（frontend/web）模块规则：模板内置模块的保护原则、CRUD 页面的单文件模式与开发做法。
  在 Admin 模板工程里新增或修改业务页面、组件，或要判断模板自带的 Composable / 组件怎么用时加载。
  建项与安装见 flow-scaffold，契约层写法在 fe-api，样式在 fe-style，模板结构在 framework-guide。
license: MIT
metadata:
  version: "1.7.2"
  author: thirdnet
---

# 管理后台前端模块规则（fe-admin）

本技能只管 `frontend/web/`（`create-thirdnet-admin` 生成的管理后台工程）里的页面规则：模板自带的哪些不能动、CRUD 页怎么写。开发环节的流程与通用约定（接口调用与加载、按钮防重复点击、SFC 行数上限）在 `flow-frontend`；契约层（类型 / `IXxxApi` / Mock / Real）在 `fe-api`。

## 适用范围

- 适用于 ThirdNet Admin 模板（`create-thirdnet-admin`）生成的管理后台工程。
- 不在这里：建项、安装、品牌参数、安装后验证与安装类常见问题——在 `flow-scaffold` 的 web-creation.md；模板生成后的目录结构、页面清单、API 模块 / Composable / Store 清单——在 `framework-guide` 手册的 [web-template.md](../framework-guide/references/web-template.md)。

## 核心原则

- **所有新的 admin 前端项目必须使用模板创建**——模板不仅是脚手架，而是已实现完整功能的可运行管理后台：
  - 系统管理：用户管理、角色管理（含权限分配）、菜单管理、部门管理、字典管理、配置管理、操作日志、缓存管理
  - API 管理：应用管理、API Key 管理、IP 黑白名单、角色权限、访问日志
  - 应用接入：客户端应用、App 用户、应用标签、门户应用、公告（运营文案）、数据分析、埋点明细
  - 认证授权：登录/登出（登录走 `public-login`，`client_id` 是公开标识不是密钥）、强制改密弹窗（登录响应 `must_change_password=true` 时弹出；「返回登录」先调 `auth/logout` 作废服务端令牌再清本地，改密成功后用新密码自动重登）、Token 自动刷新、RBAC 三层权限（角色/范围/权限码）、动态菜单路由
- 前端采用**真实 API + Mock 数据并行**开发模式——通过单一 `.env` 中 `VITE_MOCK_ENABLED` 切换（`.env` 各键的权威约定见 `framework-guide` 手册的 web-template.md「项目根目录」），开发阶段无需后端即可完整运行。API 策略工厂的完整规范（5 文件模块结构、Real/Mock 实现）详见 `fe-api` 技能；生产构建 Mock 剥离机制详见 [mock-stripping.md](../fe-api/references/mock-stripping.md)
- **模板内置模块的业务逻辑受保护，安装后不可修改**——模板已实现的系统管理（用户、角色、菜单、部门、权限、操作日志、配置、字典、缓存）、API 管理（应用、API Key、角色权限、IP 黑白名单、访问日志、接口列表、服务管理）和应用接入（客户端应用、App 用户、标签、门户应用、公告、数据分析、埋点明细）功能模块的**业务逻辑代码**（script 部分、API 调用、组件嵌套关系、事件处理）属于模板资产，安装后禁止修改。页面样式（CSS/SCSS、布局、配色）可以自由调整。如需调整功能逻辑或扩展功能，应通过后端菜单配置新增页面，或新建独立的业务模块来实现。这条规则的目的是保证模板升级时不会与用户定制代码冲突。内置模块确有缺陷、必须改时：先向用户说明并得到确认，改动记入 `changelog.md`，模板升级时按 `tool-upgrade` 的冲突流程处理。
- **CRUD 页面采用单文件模式**——`src/views/{module}/index.vue` 配 `useCrudTable` / `PaginationBar` / `validators` 即为一个完整模块，不强制按组件拆分。外部技能 `vue-best-practices` 的组件拆分建议不适用于模板 CRUD 页，只适用于非模板项目、复杂自研页面与大型组件重构（ThirdNet 的 SFC 行数上限见 `flow-frontend` 的 `sfc-limits.md`）
- **CRUD 页筛选状态不入 URL**——由 `useCrudTable` 的 `defaultQuery` 内存管理；外部技能 `vue-pinia-best-practices` 的 URL 筛选建议不适用于 CRUD 页
- 后端建项走 `flow-scaffold`、后端开发走 `flow-backend`；本技能只管管理后台前端的页面规则

## CRUD 页面开发

安装模板后，新增业务页面是主要开发任务。模板提供了完整的 Composable、组件和工具函数来消除样板代码。

**开发新页面时，必须阅读**：[crud-page-development-guide](references/crud-page-development-guide.md)

该指南涵盖：
- 页面布局结构（page-container / page-header / search-bar / toolbar / pagination-bar）
- 核心 Composable（useCrudTable / useDialogFocus / useActionLoading / usePermission）
- 公共组件（PaginationBar / HelpBubble / ModuleHelp / TableEmpty / TableSkeleton）
- 工具函数（validators / confirmAction / formatDateTime）
- 权限系统三层架构（v-permission 指令 / usePermission composable / matchPermission 工具函数）
- CSS 变量（对话框尺寸、表单标签宽度）
- 弹窗表单完整代码模板

**标准参考实现**：`src/views/api/blacklist/index.vue` — 展示了 useCrudTable + PaginationBar + useDialogFocus + validators + confirmAction 的完整组合。

**样式**：模板既有类（`.page-container` 的边框与阴影、`el-table` 的 `border stripe`、`.page-title` 的 18px）以模板为准；`fe-style` 的 Don'ts（不加边框、不用重阴影）只约束从零搭建的页面，不用来改模板既有类。

**关键原则**：
- **禁止重复造轮子** — 使用模板已有的 Composable 和组件
- **非 CRUD 的数据展示页（首页 / 仪表盘 / 概览）** — 进入页面的业务数据走**一个汇聚接口**，互不依赖的请求并行。模板首页 `welcome/index.vue` 现状不调用业务接口（统计卡读 `authStore`），把它改造成仪表盘时尤其注意；规则与示例见 `flow-frontend`「通用交互约定 → 接口调用与加载」
- CRUD 列表页使用 `useCrudTable` 管理分页、搜索、加载、删除，非 CRUD 页面除外（禁止手写 `usePagination + useActionLoading + debounced search` 样板）
- 所有弹窗使用 `useDialogFocus` 管理焦点
- 所有表单验证使用 `validators.ts` 的规则工厂（`requiredRule`、`requiredSelectRule` 等）
- 所有删除确认使用 `confirmAction()`（`useCrudTable.remove()` 已内置）
- 所有分页使用 `PaginationBar` 组件（禁止直接使用 `el-pagination`）

## 参考代码

参考仓库 `code/frontend/` 包含前端相关的源码和测试，可供深入学习（仅当工作区包含 code/ 参考仓库时可用，thirdnet-dev 插件仓库本身不含）：

| 目录 | 内容 | 用途 |
|------|------|------|
| `code/frontend/create-thirdnet-admin/` | npm 模板包源码（`template/` + `overrides/`） | 了解模板生成逻辑、自定义模板内容 |
| `code/frontend/web/` | 在线 Admin Web 应用（Vue 3 + Element Plus + Vite） | 参考真实页面实现、API 模块写法 |
| `e2e/`（在后端解决方案根 `backend/{ProjectName}.Admin/`，随 Admin 模板 ≥ 0.0.71 下发；不是参考仓库目录，也不在前端工程里） | 测试底座：TypeScript + Playwright，接口与界面混合口径——框架内置模块的全栈回归用例、页面对象、夹具，加项目自维护的 `e2e/business/` | 给新页面补用例、学习既有页面的测试模式；写法与跑法见项目内 `e2e/README.md`，目录索引与跑法见 `flow-test` |

## 代码审查清单

- [ ] 模板内置模块的业务逻辑未被修改：`system/`、`api/`、`app/` 视图的 script 逻辑及对应 API / Mock 文件保持原样；契约层目录（`src/api/modules/`、`src/api/interfaces/`、`src/api/types/`、`src/mock/api/`、`src/mock/data/`）里模板已有文件不改，新增业务模块的文件可以在这些目录里新建
- [ ] 列表页用 `useCrudTable` 管理分页、搜索、加载、删除，没有手写 `usePagination + useActionLoading + debounced search` 样板（非 CRUD 页面除外）
- [ ] 分页用 `PaginationBar`，没有直接使用 `el-pagination`
- [ ] 弹窗用 `useDialogFocus` 管理焦点
- [ ] 表单验证用 `validators.ts` 的规则工厂（`requiredRule`、`requiredSelectRule` 等；有匹配规则时）
- [ ] 删除确认用 `confirmAction()`（`useCrudTable.remove()` 已内置）
- [ ] CRUD 页的筛选状态由 `useCrudTable` 的 `defaultQuery` 内存管理，不入 URL
- [ ] 每个页面页头同时接入 `HelpBubble` 与 `ModuleHelp`（`moduleHelp = { purpose, scenarios }`：用途 1-3 句、适用场景至少 3 条，写给后台使用者）——两个组件内部按 `MOCK_ENABLED` 互斥渲染，不要用 `v-show`；开发辅助文案（HelpBubble content、操作提示等）用 `MOCK_ENABLED` 守卫，生产构建不含这些字符串
- [ ] 非 CRUD 的数据展示页（首页 / 仪表盘 / 概览）走一个汇聚接口，互不依赖的请求并行（规则与示例见 `flow-frontend`「通用交互约定」）
- [ ] 没有重复造轮子：用的是模板已有的 Composable 和组件
- [ ] 模板既有类（`.page-container`、`el-table` 的 `border stripe`、`.page-title`）没被从零搭建页面的样式 Don'ts 改掉（见上文「CRUD 页面开发」的「样式」）
- [ ] `.vue` 文件未超 SFC 行数上限（`flow-frontend` 的 sfc-limits.md）

## 相关规则

- `flow-frontend`：前端开发环节的流程与通用约定——接口调用与加载七条、按钮防重复点击、并发错误去重、SFC 行数上限、外部技能依赖与 ThirdNet 覆盖约定
- `fe-api`：API 策略工厂的完整规范（5 文件模块结构、Real / Mock 实现）与契约层落点；生产构建 Mock 剥离机制见 [mock-stripping.md](../fe-api/references/mock-stripping.md)
- `fe-style`：Web 样式与 Apple 风格视觉规范（对模板既有类的边界见「CRUD 页面开发」的「样式」）
- `fe-dict`：枚举字典下拉 / 翻译（`useDict`）与自定义字典
- `framework-guide`：模板结构（web-template.md）、内置控制器 ↔ 前端模块对照（admin-template.md「内置模块对照」）
