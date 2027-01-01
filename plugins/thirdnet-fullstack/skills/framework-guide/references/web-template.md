# 管理后台前端模板（Web）：生成项目结构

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
├── package.json            # override 文件：项目名称已替换
├── vite.config.ts          # override 文件：开发端口 3000，代理 target 读 .env 的 VITE_API_TARGET；生产构建经 mockDataStripPlugin 剥离 Mock 数据
├── vite-plugins/           # Mock 数据剥离插件的实现（mock-data-strip-plugin.ts + mock-data-stub.ts）：随模板下发（create-thirdnet-admin 0.0.49 起），vite.config.ts 从这里导入
├── .env                    # override 文件，共享默认值：VITE_MOCK_ENABLED（默认 false 连真实 API；设 true 走 Mock）/ VITE_API_BASE_URL / VITE_AUTH_CLIENT_ID / VITE_API_TARGET（--api-target 写入）/ VITE_LOGIN_SCOPE
├── .env.local / .env.production   # 模板不下发；按需自建的 Vite mode 覆盖文件（.env.local 不入库）
├── tsconfig.json
├── tsconfig.app.json
├── tsconfig.node.json
├── .prettierrc
├── .prettierignore
├── .nvmrc
├── .gitignore
├── README.md                # 模板自带的使用说明
├── spec.md  specs/          # 参考工程的规格与页面级规格（随模板下发）
├── auto-imports.d.ts     # unplugin-auto-import 生成（注意：不是 env.d.ts）
├── components.d.ts       # unplugin-vue-components 生成
├── public/
│   ├── changelog.md        # 版本变更日志
│   ├── favicon.svg
│   ├── viewer.html         # Markdown 查看器（需带 ?file= 指定文件，没有默认文件）
│   └── marked.min.js       # Markdown 渲染引擎（v15.0.12）
└── src/
```

**构建模式**：

| 命令 | mode | Mock 行为 | 构建优化 |
|------|------|-----------|---------|
| `dev` | development | 取决于 `.env` / `.env.local` 的 `VITE_MOCK_ENABLED` | 无 |
| `build:proto` | prototype | 正常加载，使用 MockApi | 有（只有参考工程 `web/` 带这个脚本；`create-thirdnet-admin` 生成的项目 `package.json` 暂未带，没有就不要调用。生成项目的 Mock 剥离去留只看 `VITE_MOCK_ENABLED`，要出 Mock 演示包就在构建时把它置为 `true`，如写进不入库的 `.env.production.local`） |
| `build` | production | 排除 mock 代码，使用 RealApi | 有 |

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
├── components/             # 公共组件（清单见下；`ScopeSelect` 自 create-thirdnet-admin 0.0.51 起）
│   ├── HelpBubble.vue      # 帮助气泡（演示模式专用，给开发人员看）
│   ├── ModuleHelp.vue      # 模块帮助气泡（非 Mock 模式渲染，给后台使用者讲模块用途与场景）
│   ├── IconSelect.vue      # 图标选择器
│   ├── PaginationBar.vue   # 统一分页栏（CRUD 列表必用，禁用 el-pagination）
│   ├── RichTextEditor.vue  # 富文本编辑器（wangEditor-next 封装；运营文案等 HTML 字段用；内部异步加载 RichTextEditorCore）
│   ├── RichTextEditorCore.vue  # 富文本核心（只经 RichTextEditor 加载，不要直接引用）
│   ├── FileUpload.vue      # 文件 / 图片上传（封装 el-upload，经 fileApi 上传；v-model 默认绑 url，`value-key="storage_path"` 绑相对路径）
│   ├── ResetPwdResultDialog.vue  # 重置密码结果弹层（新密码一次性展示 + 一键复制，关闭即焚毁）
│   ├── ScopeSelect.vue     # Scope 下拉（0.0.51 起）：API Key 管理与应用管理两个弹窗共用，可多选、可搜索、可手填，值是逗号串
│   ├── TableEmpty.vue      # 表格空状态
│   └── TableSkeleton.vue   # 表格骨架屏
│
├── composables/            # 组合式函数（清单见下；`useScopeCandidates` 自 0.0.51 起）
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
│   ├── usePermission.ts
│   └── useScopeCandidates.ts # scope 候选（0.0.51 起）：加载候选、判断是否已声明、保存前对未声明的值做确认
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
│   ├── dynamic.ts          # 动态路由生成（菜单树 → 路由）
│   └── constants.ts        # 路由路径常量（不 import vue-router，供登录页等与守卫共用落点路径）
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
│   ├── login.scss / navbar.scss / sidebar.scss / tags-view.scss / welcome.scss   # 登录页、顶栏、侧边栏、标签栏、首页的页面级样式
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
│   ├── format.ts            # 格式化（日期、数字；后端时间串是 yyyy-MM-dd HH:mm:ss，formatDateTime 直接截取前 16 位）
│   ├── iconMap.ts           # 图标名称映射（后端菜单定义里的 icon 取这里的键名）
│   ├── menuPath.ts          # 菜单路径工具
│   ├── permission.ts        # 权限匹配（通配符支持）
│   ├── sensitiveMask.ts     # 敏感载荷展示前掩码（令牌 / 密钥 / Authorization 头）
│   ├── token.ts             # Token 存储（sessionStorage，降低 XSS 跨标签页窃取风险）
│   ├── tree.ts              # 树形数据工具
│   ├── validators.ts        # 表单验证规则
│   ├── componentModules.ts  # 动态组件加载
│   ├── download.ts          # 文件下载（Blob 落盘，纯原生 <a download>）
│   ├── image.ts             # imgproxy 图片变体 URL 构造（?type=thumb/medium/large）
│   ├── password.ts          # 随机密码生成（App 用户页口径）
│   ├── passwordGen.ts       # 随机默认密码生成（用户管理页口径；与 password.ts 字母表不同，不可互相替换）
│   ├── redirect.ts          # 重定向路径安全校验（防开放重定向）
│   └── scopes.ts            # scope 串工具（0.0.51 起）：parseScopes / joinScopes / normalizeScopes，与后端 ScopeResolver.ParseWhitelist 同一口径
```

## 本地启动

生成项目 `frontend/web/` 的 `package.json` 带 6 个脚本：

| 命令 | 作用 |
|------|------|
| `npm run dev` | Vite 开发服务器，端口 3000。`/api/manager` 与 `/uploads` 两条代理转发到 `.env` 的 `VITE_API_TARGET`（为空才回退 `http://localhost:5000`）；后端没起时把 `VITE_MOCK_ENABLED` 置 `true` 走 Mock。代理键是限定边界的正则（见下文「页面路由不要放在接口前缀下」） |
| `npm run type-check` | `vue-tsc -b`（工程是方案式 tsconfig，类型检查用这个脚本） |
| `npm run build` | 生产构建（Mock 数据与演示文件剥离） |
| `npm run preview` | 预览构建产物 |

- 首次：`npm install` → `npm run dev`，浏览器开 `http://localhost:3000`。
- 生成项目不带测试与 lint 工具（create-thirdnet-admin 0.0.53 起：`package.json` 只有上表四个脚本，没有 vitest、eslint 与 `test` / `lint` 脚本）；`dev:e2e`、`build:proto`、`lint`、`format` 与 `npm test` 只在框架仓参考工程 `frontend/web/` 的 `package.json` 里——别在生成项目里跑 `npm test`。小程序模板 0.0.11 起同样不带（见 [minigram-template.md](minigram-template.md)）。
- 两个前端脚手架的版本怎么查、占位符怎么来，见下文「脚手架 CLI（创建模式）」与手册入口的「包版本从哪里看」。

### 页面路由不要放在接口前缀下

后端占用的路径前缀是固定的：`/api/`（全部接口）、`/uploads/`（上传文件）、`/health/`（健康检查）。这些前缀在开发时由 Vite 代理转给后端，部署时由反向代理整段转给后端。页面路由由菜单树决定，落在这些前缀下时，**整页加载**（地址栏直达、刷新、登录后跳回）会被当成接口转给后端、拿回 404；菜单里点击是前端切换、不整页加载，所以平时发现不了。

**路由怎么算**：目录的 `path` 加上页面的 `path`；目录的 `path` 为空时，前端取该目录下页面组件路径的首段（`system/user/index` → `/system`）。所以给新菜单定路由时，目录的 `path` 与页面组件路径的首段都不要用 `api`、`uploads`、`health`——代码里定义的（`MenuSync.cs` / `ServiceMenuSync.cs`）和菜单管理界面上手工添加的都一样。

**「API 管理」目录是现成的例子**：它的路由前缀是 `open`（该目录下的页面在 `/open/application` 这类地址下，API Key 页也在其中），权限前缀仍是 `api`（页面与按钮的权限码还是 `api:application` 这些）。Admin 模板 0.0.87 及更早没有给这个目录设 `path`，前端按组件路径推成了 `/api/…`，和接口前缀撞了；0.0.88 起改成 `open`：升级后首次启动，菜单对账在同一行上更新 `path`，页面行、权限码、角色授权都不受影响；旧地址 `/api/…` 不再注册为路由，整页打开进 404 页，没有重定向。路由前缀与权限前缀不一致是有意为之，**不要把权限前缀也改成 `open`**——它参与菜单对账的合成键，改了会在存量库里分叉出第二个目录。

**代理键一律写成正则并以 `(/|$)` 收尾**（create-thirdnet-admin 0.0.56 起）：现有两条是 `'^/api/manager(/|$)'` 与 `'^/uploads(/|$)'`，只匹配接口路径本身与子路径。Vite 对不以 `^` 开头的键按前缀匹配，写成 `'/api/app'` 这样的字符串键会把 `/api/application` 页面地址也转给后端。新增代理键照此写（App 端点是 `'^/api/app(/|$)'`）。项目里的检查在 `flow-review` 的审查清单。

## 脚手架 CLI（创建模式）

`create-thirdnet-admin` 的创建模式：`npx create-thirdnet-admin <项目名> [--brand <名称>] [--initial <首字母>] [--abbr <缩写>] [--api-target <地址>]`。在 `frontend/` 目录内执行，项目生成在当前目录下的 `<项目名>/`，目录已存在则报错。

| 参数 | 写入的占位符 | 缺省值 | 落点 |
|------|--------------|--------|------|
| `<项目名>`（位置参数，必填） | `__PROJECT_NAME__` | — | `package.json` 的 `name`。只允许字母 / 数字开头，可含字母、数字、点、连字符、下划线（脚手架 0.0.53 起不合法直接报错） |
| `--brand` | `__BRAND_NAME__` | `ThirdNet` | `index.html` 的 `<title>`、`src/config/brand.ts` 的 `BRAND_NAME`。不能含引号、反斜杠或控制字符（0.0.53 起校验） |
| `--initial` | `__BRAND_INITIAL__` | `T` | `brand.ts` 的 `BRAND_INITIAL` |
| `--abbr` | `__BRAND_ABBR__` | `TN` | `brand.ts` 的 `BRAND_ABBR` |
| `--api-target` | `__API_PROXY_TARGET__` | `http://localhost:5000` | `.env` 的 `VITE_API_TARGET`。必须是 http(s) 地址，不含空白与控制字符（0.0.53 起校验） |

创建完成时在工程根写出 `.template-version.json`：`templateIdentity` 为 `ThirdNet.Admin.Frontend`，`templateVersion` 是脚手架包自身的版本，`tokens` 是本次用到的全部参数值（含缺省的），`overrideFiles` 列出 5 个 override 文件（见下文「Override 文件机制」）；包内的 `gitignore` 同时还原成 `.gitignore`。更新模式（`check` / `diff` / `export-merge`）与升级流程见 `tool-upgrade`；完整的建项步骤见 `flow-scaffold`。

### 安装后验证要点

创建完成后，生成项目应满足下面各条；哪条不满足，说明创建参数没生效或模板包不完整。操作步骤在 `flow-scaffold`，这里只列核对点。

| 核对点 | 应满足 |
|--------|--------|
| `.template-version.json` | `templateIdentity` 是 `ThirdNet.Admin.Frontend`；`templateVersion` 等于所用脚手架的版本；`tokens.API_PROXY_TARGET` 等于传入的 `--api-target`（没传则是 `http://localhost:5000`）；`overrideFiles` 列了 `index.html`、`package.json`、`vite.config.ts`、`.env`、`src/config/brand.ts` 五个 |
| 占位符已替换 | `index.html`、`src/config/brand.ts`、`.env`、`package.json` 里搜不到 `__BRAND_NAME__` / `__BRAND_INITIAL__` / `__BRAND_ABBR__` / `__API_PROXY_TARGET__` / `__PROJECT_NAME__` |
| `package.json` | `name` 等于项目名 |
| `.env` | `VITE_API_TARGET` 等于 `--api-target`；`VITE_MOCK_ENABLED=false`（连真实 API）；`VITE_LOGIN_SCOPE` 留空（种子应用没配 scopes，带任何 scope 登录都会 400 `invalid_scope`） |
| 开发服务器 | `npm install && npm run dev` 后监听 3000 端口 |
| 类型检查 | `npm run type-check`（`vue-tsc -b`）无报错 |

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
| 权限查看 | `system/permission/` | 权限码查看（只读；由服务启动时自动同步到权限目录） |
| API Key | `system/api-key/` | API 密钥 CRUD、查看密钥 |

### API 管理页面（views/api/）

| 页面 | 路径 | 功能 |
|------|------|------|
| 应用管理 | `api/application/` | API 应用注册管理 |
| 服务管理 | `api/service/` | API 服务配置 |
| 接口列表 | `api/action-list/` | 系统接口注册表（ActionList）的查询展示，数据由后端启动时自动同步 |
| IP 黑名单 | `api/blacklist/` | IP 黑名单管理 |
| IP 白名单 | `api/whitelist/` | IP 白名单管理 |
| 角色权限 | `api/role/` | API 角色权限分配 |
| 访问日志 | `api/visit-log/` | API 访问日志查询 |

### 应用接入页面（views/app/）

模板内置模块，与 `system/`、`api/` 同样受保护（业务逻辑不可改）。页面路由由后端菜单定义（`dir:app`「应用接入」）生成。

| 页面 | 路径 | 功能 |
|------|------|------|
| 客户端应用 | `app/application/` | App 应用管理（含富文本字段用法，是「应用接入类页面」的标准参考实现） |
| App 用户 | `app/user/` | App 用户管理、标签与部门设置 |
| 身份标签 | `app/tag/` | 应用标签管理 |
| 门户应用 | `app/appitem/` | 门户应用管理 |
| 公告 | `app/announcement/` | 运营文案 / 公告管理 |
| 数据分析 | `app/analytics/` | 埋点数据分析（图表） |
| 埋点明细 | `app/track/` | 埋点事件明细查询 |

### 其他页面

| 页面 | 路径 | 功能 |
|------|------|------|
| 登录 | `login/` | 用户名密码登录（粒子动画背景） |
| 欢迎页 | `welcome/` | 系统首页：统计卡与快捷入口读 `authStore`，不调用业务接口；改造成仪表盘时遵守 `flow-frontend`「接口调用与加载」 |
| 404 | `error/` | 页面不存在 |

## API 模块清单

来源：脚手架模板的 `src/api/modules/manager/`（由框架仓参考工程 `frontend/web/` 同步而来；清单对照参考工程源码核过，随 `create-thirdnet-admin` 0.0.51 下发）。每个 API 模块遵循策略工厂模式：`I{Entity}Api` 接口 + `Real{Module}Api` 实现 + `create{Module}Api()` 工厂；文件落点：契约 `api/interfaces/{module}.ts`、Real + 工厂 `api/modules/manager/{module}.ts`、Mock `mock/api/manager/{module}.ts` + `mock/data/manager/{module}.ts`。后端 Controller 类名以生成代码实际为准（多数系统/业务实体**不带** `Sys` 前缀，仅 `SysConfigManagerController` 个别带前缀）。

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

## Composable 清单（`useScopeCandidates` 自 `create-thirdnet-admin` 0.0.51 起，更早没有）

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
| useScopeCandidates | `useScopeCandidates.ts` | scope 候选（0.0.51 起）：加载各服务已声明的 scope、判断某个值是否已声明、保存前对未声明的值弹一次确认；见下文「Scope 候选下拉」 |

## Scope 候选下拉（`create-thirdnet-admin` 0.0.51 起）

API Key 页（`views/system/api-key/`）与应用管理页（`views/api/application/`）的 Scope 字段共用同一套候选下拉；0.0.49 及更早没有这套候选下拉。

| 文件 | 职责 |
|------|------|
| `components/ScopeSelect.vue` | 下拉本体：可多选、可搜索、可手填（`allow-create`），`v-model` 是逗号串。不在候选里的值标「未声明」；选项副文字显示声明它的服务，两个及以上只写「多个服务声明」。候选没加载到或为空时不显示任何提示，降级为纯手填 |
| `composables/useScopeCandidates.ts` | `load()` 拉候选（调 `apiKeyApi.getScopes()`，即 `GET /api/manager/api-key/scopes`，失败不向外抛）；`isDeclared(scope)`；`confirmUndeclared(scopes)`——表单里含未声明的值时弹一次确认（「以下 scope 没有任何接口声明，保存后不会生效」），可以选择仍然保存 |
| `utils/scopes.ts` | 三个纯函数：`parseScopes`（拆逗号串，不去重）、`joinScopes`（拼回逗号串）、`normalizeScopes`（去空白、去空、去重、保序）。与后端 `ScopeResolver.ParseWhitelist` 同一口径。`parseScopes` 的入参可空（`string \| null \| undefined`，按空串处理；`create-thirdnet-admin` 0.0.51 及更早直接 `.split(',')`，拿到 null 会抛 `TypeError`）；应用列表接口对库里为 NULL 的 `scopes` / `remark` 回空串 `""`（Admin 模板 0.0.83 起；0.0.82 及更早原样回 `null`，那时列表页的 Scope 单元格渲染失败、后面的列整体左移） |
| `api/modules/manager/api-key.ts`、`api/types/api-key.ts` | `apiKeyApi.getScopes()` 与选项类型 `ApiKeyScopeOption`（`scope` + `domains`） |

- 候选接口要 `api:key:list` / `api:key:add` / `api:key:edit` 任一权限；只管应用、没有 API Key 权限的账号在应用管理页同样降级为手填。前端先于后端发布时两个弹窗拉不到候选，也是降级为手填，保存不受影响。
- 应用管理页给 `ScopeSelect` 传 `ignoreUndeclared`：`offline_access` 与 `*` 是框架应用 scope 白名单里的约定值，没有接口会声明它们，不算「未声明」；列表的 Scope 列用的是同一个 `isDeclared` 判断（Web 前端 v0.3.31 起，随 0.0.51 下发——此前列表列把这两个约定值也标成「未声明」）。API Key 页没有配豁免。
- `views/app/components/AppScopeSelect.vue` 名字相近但管的是「归属应用」（`app_ids`）多选，与 scope 无关。

## Store 清单（5 个）

| Store | 文件 | 职责 |
|-------|------|------|
| auth | `auth.ts` | Token 管理、用户信息、登录/登出、权限码列表、Token 自动刷新 |
| app | `app.ts` | 侧边栏折叠、全局 loading、设备类型 |
| dict | `dict.ts` | 枚举字典缓存：按 dict_type 幂等加载、并发去重、登出清空（供 `useDict` 使用） |
| theme | `theme.ts` | 亮/暗模式切换、Element Plus 主题覆盖、6 套品牌色预设 |
| tagsView | `tagsView.ts` | 标签页导航：添加/关闭/缓存已访问路由 |

## Override 文件机制

脚手架（`create-thirdnet-admin`，0.0.44 起）用 5 个 override 文件覆盖模板里的同名文件；其中 4 个含占位符，由 `create.js` 在创建项目时替换为用户指定的实际值。

### 占位符对照表

占位符 ↔ CLI 参数 ↔ 缺省值 ↔ 落点，见上文「脚手架 CLI（创建模式）」的参数表，这里不重复。

### Override 文件清单

| Override 文件 | 覆盖的模板文件 | 包含的占位符 / 作用 |
|------------------------|---------------|-------------|
| `overrides/package.json.tmpl` | `web/package.json` | `__PROJECT_NAME__` |
| `overrides/index.html` | `web/index.html` | `__BRAND_NAME__` |
| `overrides/src/config/brand.ts` | `web/src/config/brand.ts` | `__BRAND_NAME__`、`__BRAND_INITIAL__`、`__BRAND_ABBR__` |
| `overrides/.env` | `web/.env` | `__API_PROXY_TARGET__`（0.0.44 起占位符从 `vite.config.ts` 挪到这里——原先 `.env` 里的值非空，代理占位符永远轮不到，`--api-target` 静默失效） |
| `overrides/vite.config.ts` | `web/vite.config.ts` | 不含占位符：开发端口改为 3000，代理 target 读 `env.VITE_API_TARGET` |

### 品牌常量在应用中的使用

`src/config/brand.ts` 导出三个常量，被以下组件引用：

- **Navbar.vue** — 导入 `BRAND_NAME`、`BRAND_INITIAL`，渲染顶部导航栏 Logo
- **Sidebar.vue** — 导入 `BRAND_NAME`、`BRAND_INITIAL`、`BRAND_ABBR`，渲染侧边栏 Logo（展开/折叠）
- **login/index.vue** — 导入 `BRAND_NAME`，渲染登录页标题和版权信息
- **welcome/index.vue** — 导入 `BRAND_NAME`，渲染欢迎页标题

## 核心架构模式

### API 策略工厂

每个 API 模块遵循统一的架构模式（落点对齐 `fe-api`「前端按工程分端」）：

```
api/types/{module}.ts               → 类型定义（枚举 + 出入参 interface）
api/interfaces/{module}.ts          → I{Module}Api 接口定义
api/modules/manager/{module}.ts     → Real{Module}Api（Axios HTTP）+ create{Module}Api() 工厂 + 模块单例
mock/api/manager/{module}.ts        → Mock{Module}Api（本地数据）
mock/data/manager/{module}.ts       → 纯数据导出
```

> Admin 模板属管理后台工程，URL 前缀固定为 `/api/manager/...`（由工程所属端决定）。契约层照模板既有布局：Real + 工厂、Mock 实现、Mock 数据都收在 `manager/` 子目录，接口契约与类型在 `api/interfaces/`、`api/types/`——新建模块照邻近模块的落点与命名，不要在 `api/modules/` 下直接放文件。

通过 `VITE_MOCK_ENABLED` 环境变量切换 Real/Mock 实现。生产构建时由 `vite.config.ts` 的 `mockDataStripPlugin()`（实现在 `vite-plugins/` 下，与参考工程同一份）拦截 `/mock/data/**` 导入，按原导出的形状生成空桩（数组 → `[]`、对象 → `{}`、函数 / 类 → 空壳、`Map` / `Set` → 空容器；`create-thirdnet-admin` 0.0.49 起，0.0.44 ~ 0.0.48 一律 `{}`、0.0.43 及更早一律 `[]`；0.0.52 起交不出同形状的桩就让构建失败并点名这条导入——读不到原文件、`?raw` 以外的 query、`.json` 模块，0.0.51 及更早读不到原文件时静默回 `export {}`），配合 `VITE_MOCK_ENABLED=false` + tree-shaking 彻底移除 Mock 代码；同一文件还配有 `stripMockPublicFilesPlugin`（Mock 关闭的构建删除 `dist/` 中来自 `public/` 的演示文件）与 `viteCompression`（详见 `fe-api` 技能「生产构建排除机制」与 [mock-stripping.md](../../fe-api/references/mock-stripping.md)）。

### 动态路由

`router/dynamic.ts` 的 `buildDynamicRoutes()` 在运行时从后端菜单树 API 响应生成 Vue Router 路由配置，支持多层嵌套菜单。

### 权限系统

- **声明式**：`v-permission` 指令（接收数组，如 `v-permission="['sys:user:add']"`），隐藏无权限元素
- **编程式**：`usePermission()` composable，返回 `hasPermi()` 和 `hasPermiOr()` 函数
- **通配符**：支持 `*`（所有权限）、`sys:*`（模块级）、`sys:user:add`（精确匹配）

## CRUD 页面开发

新增业务页面时，参见 [crud-page-development-guide](../../fe-admin/references/crud-page-development-guide.md) 获取完整的代码模板、Composable 使用说明和标准参考实现。
