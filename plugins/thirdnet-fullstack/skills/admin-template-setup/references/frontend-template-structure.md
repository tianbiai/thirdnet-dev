# 前端模板生成项目结构

本文档详细描述 `npm exec --registry <NPM_REGISTRY> -- create-thirdnet-admin` 模板安装后生成的项目结构。模板安装后的项目是一个完整的 Vue 3 + TypeScript 管理后台前端应用。

## 技术栈版本

| 依赖 | 版本 |
|------|------|
| Vue | 3.5.x |
| Vite | 8.x |
| Pinia | 3.x（以 npm 最新稳定版为准） |
| Element Plus | 2.x |
| Vue Router | 4.x |
| Axios | 1.x |
| TypeScript | 6.x（以 npm 最新稳定版为准） |

## 项目根目录

```
frontend/web/
├── index.html              # SPA 入口 HTML（品牌名称已替换）
├── package.json            # 项目名称已替换为实际品牌名
├── vite.config.ts          # API 代理目标已替换；生产构建经 mockDataStripPlugin 剥离 Mock 数据
├── .env                    # 共享默认值：VITE_MOCK_ENABLED（默认 false 连真实 API；设 true 走 Mock）/ VITE_API_BASE_URL / VITE_AUTH_CLIENT_ID / VITE_API_TARGET / VITE_LOGIN_SCOPE
├── .env.production         # 生产构建覆盖项
├── .env.local              # 本地覆盖（不入库），如 VITE_MOCK_ENABLED
├── tsconfig.json
├── tsconfig.app.json
├── tsconfig.node.json
├── eslint.config.js      # ESLint flat config（注意：不是 .eslintrc.cjs）
├── .prettierrc
├── auto-imports.d.ts     # unplugin-auto-import 生成（注意：不是 env.d.ts）
├── components.d.ts       # unplugin-vue-components 生成
├── public/
│   ├── changelog.md        # 版本变更日志
│   ├── viewer.html         # Markdown 查看器
│   └── marked.min.js       # Markdown 渲染引擎
└── src/
```

## src/ 目录结构

```
src/
├── main.ts                 # 应用入口（Vue + Pinia + Router + Element Plus）
├── App.vue                 # 根组件
│
├── api/                    # API 策略工厂模块（Real + 工厂在 modules/manager/，URL 走 /api/manager/...）
│   ├── adapter.ts          # API 适配器接口
│   ├── adapter.web.ts      # Web 适配器（Axios + token 刷新队列）
│   ├── request.ts          # Axios 请求封装
│   ├── interfaces/         # 接口契约 I{Module}Api（与模块一一对应）
│   ├── modules/
│   │   └── manager/        # Real{Module}Api + 工厂函数 + 模块单例（全部收在 manager/ 子目录）
│   └── types/              # TypeScript 类型定义（{module}.ts，另有 common.ts / enums.ts）
│
├── views/                  # 页面组件
│   ├── login/              # 登录页（粒子动画背景）
│   ├── welcome/            # 首页/欢迎页
│   ├── error/              # 404 错误页
│   ├── redirect/           # 路由重定向辅助
│   ├── system/             # 系统管理页面
│   ├── api/                # API 管理页面
│   └── app/                # 应用接入页面（application / user / tag / appitem / announcement / analytics / track）
│
├── layouts/                # 布局组件
│   ├── AdminLayout.vue     # 主布局外壳
│   ├── Navbar.vue          # 顶部导航栏
│   ├── Sidebar.vue         # 侧边栏菜单
│   ├── TagsView.vue        # 标签页导航
│   └── components/         # 布局子组件（修改密码/个人资料/设置面板）
│
├── components/             # 公共组件
│   ├── HelpBubble.vue      # 帮助气泡（演示模式专用）
│   ├── IconSelect.vue      # 图标选择器
│   ├── PaginationBar.vue   # 统一分页栏（CRUD 列表必用，禁用 el-pagination）
│   ├── RichTextEditor.vue  # 富文本编辑器（wangEditor-next 封装；运营文案等 HTML 字段用）
│   ├── TableEmpty.vue      # 表格空状态
│   └── TableSkeleton.vue   # 表格骨架屏
│
├── composables/            # 13 个组合式函数（以模板实际为准）
│   ├── useActionLoading.ts
│   ├── useBreadcrumb.ts
│   ├── useBreakpoint.ts
│   ├── useComponentPrefetch.ts
│   ├── useCrudTable.ts
│   ├── useDialogFocus.ts
│   ├── useDict.ts            # 枚举字典下拉/翻译（/dict/options，int）
│   ├── useECharts.ts         # ECharts 图表（数据分析页用）
│   ├── useHeartbeat.ts
│   ├── useIdleTimeout.ts
│   ├── useMenuItems.ts
│   ├── usePagination.ts
│   └── usePermission.ts
│
├── stores/                 # Pinia Store（5 个）
│   ├── app.ts              # 应用全局状态（loading、菜单折叠等）
│   ├── auth.ts             # 认证与权限（token、用户信息、权限码列表）
│   ├── dict.ts             # 枚举字典缓存（按 dict_type 幂等加载，登出清空）
│   ├── theme.ts            # 主题配置（亮/暗模式 + 6 套品牌色预设）
│   └── tagsView.ts         # 标签页导航状态
│
├── router/                 # 路由配置
│   ├── index.ts            # 路由实例 + 导航守卫
│   └── dynamic.ts          # 动态路由生成（菜单树 → 路由）
│
├── config/                 # 配置文件
│   ├── index.ts            # 应用配置（MOCK_ENABLED、API_BASE_URL、AUTH_CLIENT_ID、LOGIN_SCOPE）
│   └── brand.ts            # 品牌常量（BRAND_NAME、BRAND_INITIAL、BRAND_ABBR）
│
├── mock/                   # Mock 数据与实现（与 api/modules 同构，收在 manager/ 子目录）
│   ├── api/
│   │   ├── helpers.ts      # Mock 辅助工具
│   │   └── manager/        # Mock{Module}Api 处理器（与 API 模块一一对应）
│   └── data/
│       └── manager/        # Mock 数据文件（与 API 模块一一对应）
│
├── styles/                 # 样式文件
│   ├── index.scss           # 主样式表（Element Plus 主题覆盖 + 布局）
│   ├── _mixins.scss         # SCSS 混入
│   ├── themes.ts            # 主题配置
│   └── variables.css        # CSS 自定义属性
│
├── directives/             # 自定义指令
│   └── permission.ts       # v-permission（声明式权限控制）
│
├── icons/                  # 图标注册
│   ├── SettingIcon.ts       # 自定义设置图标
│   └── registered.ts        # Element Plus 图标注册
│
├── utils/                  # 工具函数
│   ├── richText.ts          # 富文本工具（运营文案纯文本 ↔ HTML 转换与规整）
│   ├── confirm.ts           # 确认对话框封装
│   ├── debounce.ts          # 防抖
│   ├── format.ts            # 格式化（日期、数字）
│   ├── iconMap.ts           # 图标名称映射
│   ├── menuPath.ts          # 菜单路径工具
│   ├── permission.ts        # 权限匹配（通配符支持）
│   ├── sensitiveMask.ts     # 敏感载荷展示前掩码（令牌 / 密钥 / Authorization 头）
│   ├── token.ts             # Token 存储（sessionStorage，降低 XSS 跨标签页窃取风险）
│   ├── tree.ts              # 树形数据工具
│   ├── validators.ts        # 表单验证规则
│   └── componentModules.ts  # 动态组件加载
│
└── types/                  # 全局类型定义
```

## 页面清单

### 系统管理页面（views/system/）

| 页面 | 路径 | 功能 |
|------|------|------|
| 用户管理 | `system/user/` | 用户 CRUD、角色分配、状态管理 |
| 角色管理 | `system/role/` | 角色 CRUD、权限分配 |
| 菜单管理 | `system/menu/` | 菜单树 CRUD、图标配置 |
| 部门管理 | `system/dept/` | 部门树 CRUD |
| 字典管理 | `system/dict/` | 字典类型 + 字典项 CRUD |
| 配置管理 | `system/config/` | 系统参数配置 CRUD |
| 操作日志 | `system/oper-log/` | 操作日志查询（只读） |
| 缓存管理 | `system/cache/` | 缓存查看与清理 |
| 权限管理 | `system/permission/` | 权限码查看与管理 |
| API Key | `system/api-key/` | API 密钥 CRUD、查看密钥 |

### API 管理页面（views/api/）

| 页面 | 路径 | 功能 |
|------|------|------|
| 应用管理 | `api/application/` | API 应用注册管理 |
| 服务管理 | `api/service/` | API 服务配置 |
| 动作列表 | `api/action-list/` | API 动作权限管理 |
| IP 黑名单 | `api/blacklist/` | IP 黑名单管理 |
| IP 白名单 | `api/whitelist/` | IP 白名单管理 |
| 角色权限 | `api/role/` | API 角色权限分配 |
| 访问日志 | `api/visit-log/` | API 访问日志查询 |

### 其他页面

| 页面 | 路径 | 功能 |
|------|------|------|
| 登录 | `login/` | 用户名密码登录（粒子动画背景） |
| 欢迎页 | `welcome/` | 系统首页：统计卡与快捷入口读 `authStore`，不调用业务接口；改造成仪表盘时遵守 `frontend-workflow`「接口调用与加载」 |
| 404 | `error/` | 页面不存在 |

## API 模块清单（27 个，以模板实际为准）

来源：`frontend/web/src/api/modules/manager/`。每个 API 模块遵循策略工厂模式：`I{Entity}Api` 接口 + `Real{Module}Api` 实现 + `create{Module}Api()` 工厂；文件落点：契约 `api/interfaces/{module}.ts`、Real + 工厂 `api/modules/manager/{module}.ts`、Mock `mock/api/manager/{module}.ts` + `mock/data/manager/{module}.ts`。后端 Controller 类名以生成代码实际为准（多数系统/业务实体**不带** `Sys` 前缀，仅 `SysConfigManagerController` 个别带前缀）。

| 模块 | 文件 | 对应后端 Controller |
|------|------|---------------------|
| auth | `auth.ts` | `AuthManagerController` |
| user | `user.ts` | `UserManagerController` |
| role | `role.ts` | `RoleManagerController` |
| menu | `menu.ts` | `MenuManagerController` |
| dept | `dept.ts` | `DeptManagerController` |
| dict | `dict.ts` | `DictManagerController` |
| config | `config.ts` | `SysConfigManagerController` |
| permission | `permission.ts` | `PermissionManagerController` |
| oper-log | `oper-log.ts` | `OperLogManagerController` |
| cache | `cache.ts` | `CacheAdminManagerController` |
| online-user | `online-user.ts` | （后端无独立控制器，已并入 `UserManagerController`：`/user/heartbeat`、`/user/kick` + `OnlineUserService`；本模块仅保留心跳上报，列表/强退走 `user.ts`） |
| api-key | `api-key.ts` | `ApiKeyManagerController` |
| api-application | `api-application.ts` | `ApiApplicationManagerController` |
| api-service | `api-service.ts` | `ApiServiceManagerController` |
| api-action | `api-action.ts` | `ApiActionListManagerController` |
| api-blacklist | `api-blacklist.ts` | `ApiBlacklistManagerController` |
| api-whitelist | `api-whitelist.ts` | `ApiWhitelistManagerController` |
| api-role | `api-role.ts` | `ApiRoleManagerController` |
| api-visitlog | `api-visitlog.ts` | `ApiVisitLogManagerController` |
| file | `file.ts` | `CommonManagerController`（`/common/upload`、`/common/download`） |
| app | `app.ts` | `AppManagerController`（客户端应用） |
| appuser | `appuser.ts` | `AppUserManagerController`（App 用户） |
| apptag | `apptag.ts` | `AppTagManagerController`（应用标签） |
| appitem | `appitem.ts` | `AppItemManagerController`（门户应用） |
| announcement | `announcement.ts` | `AppAnnouncementManagerController`（运营公告 / 文案） |
| analytics | `analytics.ts` | `AppAnalyticsManagerController`（埋点数据分析） |
| track | `track.ts` | `AppTrackManagerController`（埋点明细） |

## Composable 清单（13 个，以模板实际为准）

| Composable | 文件 | 用途 |
|------------|------|------|
| useActionLoading | `useActionLoading.ts` | 按钮级 loading 状态管理 |
| useBreadcrumb | `useBreadcrumb.ts` | 面包屑导航生成 |
| useBreakpoint | `useBreakpoint.ts` | 响应式断点检测 |
| useComponentPrefetch | `useComponentPrefetch.ts` | 组件预加载 |
| useCrudTable | `useCrudTable.ts` | 通用增删改查表格逻辑 |
| useDialogFocus | `useDialogFocus.ts` | 对话框打开后自动聚焦 |
| useDict | `useDict.ts` | 枚举字典下拉/翻译（`/dict/options`，int；供表单/筛选下拉） |
| useECharts | `useECharts.ts` | ECharts 生命周期封装（惰性 init、resize 自适应、卸载 dispose；数据分析页用） |
| useHeartbeat | `useHeartbeat.ts` | 心跳检测（在线状态） |
| useIdleTimeout | `useIdleTimeout.ts` | 空闲超时自动登出 |
| useMenuItems | `useMenuItems.ts` | 菜单项构建工具 |
| usePagination | `usePagination.ts` | 分页逻辑封装 |
| usePermission | `usePermission.ts` | 编程式权限检查 |

## Store 清单（5 个）

| Store | 文件 | 职责 |
|-------|------|------|
| auth | `auth.ts` | Token 管理、用户信息、登录/登出、权限码列表、Token 自动刷新 |
| app | `app.ts` | 侧边栏折叠、全局 loading、设备类型 |
| dict | `dict.ts` | 枚举字典缓存：按 dict_type 幂等加载、并发去重、登出清空（供 `useDict` 使用） |
| theme | `theme.ts` | 亮/暗模式切换、Element Plus 主题覆盖、6 套品牌色预设 |
| tagsView | `tagsView.ts` | 标签页导航：添加/关闭/缓存已访问路由 |

## Override 文件机制

模板安装时，以下 4 个文件包含品牌占位符，由 `create.js` 在创建项目时替换为用户指定的实际值。

### 占位符对照表

| 占位符 | CLI 参数 | 默认值 | 用途 |
|--------|----------|--------|------|
| `__BRAND_NAME__` | `--brand` | `ThirdNet` | 品牌名称，出现在登录页、侧边栏、导航栏、欢迎页、HTML 标题 |
| `__BRAND_INITIAL__` | `--initial` | `T` | 品牌首字母，显示在 Logo 图标方块内（导航栏和侧边栏） |
| `__BRAND_ABBR__` | `--abbr` | `TN` | 品牌缩写，侧边栏折叠时显示 |
| `__API_PROXY_TARGET__` | `--api-target` | `http://localhost:5000` | Vite 开发服务器 API 代理的兜底目标地址（`.env` 的 `VITE_API_TARGET` 优先） |
| `__PROJECT_NAME__` | 位置参数（项目名） | — | npm 包名，写入 package.json |

### Override 文件清单

| 模板中的 Override 文件 | 替换的原始文件 | 包含的占位符 |
|------------------------|---------------|-------------|
| `overrides/package.json.tmpl` | `web/package.json` | `__PROJECT_NAME__` |
| `overrides/index.html` | `web/index.html` | `__BRAND_NAME__` |
| `overrides/vite.config.ts` | `web/vite.config.ts` | `__API_PROXY_TARGET__` |
| `overrides/src/config/brand.ts` | `web/src/config/brand.ts` | `__BRAND_NAME__`、`__BRAND_INITIAL__`、`__BRAND_ABBR__` |

### 品牌常量在应用中的使用

`src/config/brand.ts` 导出三个常量，被以下组件引用：

- **Navbar.vue** — 导入 `BRAND_NAME`、`BRAND_INITIAL`，渲染顶部导航栏 Logo
- **Sidebar.vue** — 导入 `BRAND_NAME`、`BRAND_INITIAL`、`BRAND_ABBR`，渲染侧边栏 Logo（展开/折叠）
- **login/index.vue** — 导入 `BRAND_NAME`，渲染登录页标题和版权信息
- **welcome/index.vue** — 导入 `BRAND_NAME`，渲染欢迎页标题

## 核心架构模式

### API 策略工厂

每个 API 模块遵循统一的架构模式（落点对齐 `api-typescript-spec`「前端按工程分端」）：

```
api/types/{module}.ts               → 类型定义（枚举 + 出入参 interface）
api/interfaces/{module}.ts          → I{Module}Api 接口定义
api/modules/manager/{module}.ts     → Real{Module}Api（Axios HTTP）+ create{Module}Api() 工厂 + 模块单例
mock/api/manager/{module}.ts        → Mock{Module}Api（本地数据）
mock/data/manager/{module}.ts       → 纯数据导出
```

> Admin 模板属管理后台工程，URL 前缀固定为 `/api/manager/...`（由工程所属端决定）。契约层照模板既有布局：Real + 工厂、Mock 实现、Mock 数据都收在 `manager/` 子目录，接口契约与类型在 `api/interfaces/`、`api/types/`——新建模块照邻近模块的落点与命名，不要在 `api/modules/` 下直接放文件。

通过 `VITE_MOCK_ENABLED` 环境变量切换 Real/Mock 实现。生产构建时由 `vite.config.ts` 的 `mockDataStripPlugin()` 插件拦截 `/mock/data/**` 导入，为每个具名导出生成空数组桩模块（export const xxx = []），配合 `VITE_MOCK_ENABLED=false` + tree-shaking 彻底移除 Mock 代码（详见 `api-typescript-spec` 技能「生产构建排除机制」）。

### 动态路由

`router/dynamic.ts` 的 `buildDynamicRoutes()` 在运行时从后端菜单树 API 响应生成 Vue Router 路由配置，支持多层嵌套菜单。

### 权限系统

- **声明式**：`v-permission` 指令（接收数组，如 `v-permission="['sys:user:add']"`），隐藏无权限元素
- **编程式**：`usePermission()` composable，返回 `hasPermi()` 和 `hasPermiOr()` 函数
- **通配符**：支持 `*`（所有权限）、`sys:*`（模块级）、`sys:user:add`（精确匹配）

## CRUD 页面开发

新增业务页面时，参见 [crud-page-development-guide](crud-page-development-guide.md) 获取完整的代码模板、Composable 使用说明和标准参考实现。
