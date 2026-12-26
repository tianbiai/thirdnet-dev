# [子项目名称] - 子项目功能说明书

> 本文档是子项目的唯一权威文档，提供全局定位、业务规划、设计规范和技术架构。

## 必读技能文档

| 优先级 | 技能 | 适用场景 |
|--------|------|----------|
| ⭐⭐⭐ | `vue-best-practices` | 所有 Vue 开发工作 |
| ⭐⭐ | `fe-style` | 模板 Admin / Web 工程的落地视觉规范 |
| ⭐⭐ | `frontend-design` | 仅非模板的 C 端创意页面确定设计方向时 |
| ⭐⭐ | `fe-api` | 创建 API 接口、Mock 数据、请求类型 |

---

## 项目概述

### 项目背景

[在此描述项目背景、业务背景、市场定位...]

**项目类型**：

- [ ] 移动端应用（ThirdNet 小程序模板，uni-app）- 必须以 H5 模式开发验证（`npm run dev:h5`），最终发布为微信小程序（mp-weixin），代码需兼容微信小程序
- [ ] Web 应用（Vue 3）
- [ ] 双端应用（小程序 + Web 两个工程）

### 核心定位

**项目愿景**：[在此描述项目愿景...]

**核心价值**：
- [价值点1]：[描述]
- [价值点2]：[描述]

### 目标用户

**用户群体**：
- **主要用户**：[用户群体描述]
- **次要用户**：[用户群体描述]

**核心痛点**：
- [痛点1]：[描述]
- [痛点2]：[描述]

---

## 功能架构

### 功能模块

**P0 核心功能**：
- **[模块A]**：[功能描述]
- **[模块B]**：[功能描述]

**P1 重要功能**：
- **[模块C]**：[功能描述]

**P2 增强功能**：
- **[模块E]**：[功能描述]

### 功能依赖关系

```
[模块A] → [模块B] → [模块C]
   ↓
[模块D]
```

---

## 设计系统

> Web 工程的落地视觉以 `fe-style` 为强制规范（Apple 风格：Apple Blue 色板、Element Plus 主题覆盖；字体以模板既有字体栈为准），Admin 模板项目照模板既有 token 填写本节；非模板的 C 端创意页面由 `frontend-design` 主导设计方向（`fe-style` 仅作可选原则），并填写下列设计风格项；小程序只用模板的 `--tn-*` token。偏离须记录在本 spec 并经用户确认。

### 设计风格

- **设计基调**：[极简主义/极繁主义/复古未来主义/有机自然主义/奢华精致/玩趣玩具感/编辑杂志风/野兽派/装饰艺术/工业实用主义/赛博朋克...]
- **情感定位**：[专业/友好/活力/冷静/奢华/亲民/科技感/艺术感]
- **差异化亮点**：[什么让这个设计难以忘怀？]

### 严禁使用

- [X] 通用字体（Inter, Roboto, Arial，系统字体）——仅针对采用 `frontend-design` 的创意页面；Admin 模板保持模板既有字体栈
- [X] 陈词滥调配色（尤其是紫色渐变）
- [X] 预测性布局和组件模式
- [X] 缺乏个性的千篇一律设计

### 色彩系统

**主色调**：
- **--primary-[颜色名]**：[色值] - [用途]

**功能色**：
- **--success**：[色值] - 成功状态
- **--warning**：[色值] - 警告状态
- **--error**：[色值] - 错误状态
- **--info**：[色值] - 信息提示

### 布局规范

- **整体布局**：[单栏/双栏/三栏/网格]
- **响应式策略**：[移动优先/桌面优先]
- **断点**（模板 `src/styles/variables.css` 的 `--breakpoint-*`）：`sm` 480px、`md` 768px、`lg` 1024px、`xl` 1200px；管理后台按 ≥1200px（桌面）设计，768–1199px（平板）保证可用

---

## 技术架构

### 技术栈

**小程序项目**（`frontend/minigram/`）：H5 模式开发（`npm run dev:h5`），最终发布为微信小程序，需兼容小程序环境（详见 `fe-miniapp` 与 fe-api 技能）

**默认版本**：
- **移动端**：uni-app（`3.0.0-5030420261029002`）、Vue 3.4.x、Vite 5.x、Pinia 2.x；UI 用 uni 内置组件 + `--tn-*` token；路由：pages.json（禁 vue-router）；请求：uni.request（adapter.uni.ts）
- **Web端**：Vue 3.5.x、Vite 8.x、Element Plus 2.x、Vue Router 4.x、Pinia 3.x（以 npm 最新稳定版为准）、Axios 1.x

### 项目结构

```
frontend/[子系统名]/
├── spec.md                    # 子项目级功能说明书（本文档）
├── specs/                     # 页面级规格说明目录
│   └── [页面名].md
├── public/ 或 src/static/     # changelog 三件套：Web 在工程根 public/；小程序在 src/static/
│   ├── changelog.md           # 变更日志
│   ├── viewer.html            # 通用 Markdown 查看器
│   └── marked.min.js          # Markdown 解析库
├── src/
│   ├── main.ts                # 应用入口
│   ├── App.vue                # 根组件
│   ├── config/ 或 env.ts      # Web：config/index.ts（MOCK_ENABLED、API_BASE_URL、AUTH_CLIENT_ID、LOGIN_SCOPE）；小程序：env.ts（API_TARGET、APP_KEY、APP_SECRET、MOCK_ENABLED）
│   ├── {pages 或 views}/      # 移动端: pages/  Web端: views/
│   ├── components/            # 通用组件（Web 含 HelpBubble；小程序模板无此目录）
│   ├── composables/           # 可复用逻辑
│   ├── api/                   # API 接口层（TypeScript）——落点按工程：web 收在 manager/ 子目录，小程序扁平 + Api 后缀
│   │   ├── types/            # DTO 类型
│   │   │   ├── common.ts     # 基础类型（PaginationParams、PaginatedResponse、RequestConfig）
│   │   │   ├── enums.ts      # 跨模块枚举类型（enum + JSDoc 注释）
│   │   │   └── {module}.ts   # 模块专属类型
│   │   ├── interfaces/       # 接口契约（I{Entity}Api）：web {module}.ts / 小程序 {entity}Api.ts
│   │   │   └── {module}.ts
│   │   ├── adapter.ts        # RequestAdapter 接口定义
│   │   ├── adapter.web.ts    # Web 端 Axios 实现（仅 web 工程）
│   │   ├── adapter.uni.ts    # 小程序 uni.request 实现（仅小程序工程）
│   │   ├── request.ts        # 统一 request<T>() 导出
│   │   └── modules/          # API 模块（策略工厂：IXxxApi + Real + Mock + factory）
│   │       ├── manager/{module}.ts     # web：Real + 工厂 + 单例收在 manager/
│   │       └── {entity}Api.ts          # 小程序：扁平 + Api 后缀
│   ├── mock/                  # Mock 数据（TypeScript）
│   │   ├── api/              # Mock 实现（与 api/modules 一一对应）：web manager/{module}.ts / 小程序 {entity}Api.ts
│   │   └── data/             # Mock 数据：web manager/{module}.ts / 小程序 {entity}.ts
│   ├── stores/                # 状态管理（Pinia）
│   ├── router/                # 路由配置（Web端）
│   ├── utils/                 # 工具函数
│   │   └── token.ts          # Token 存取（web 用 sessionStorage；小程序用 uni.*StorageSync，各工程一份）
│   ├── styles/                # 全局样式
│   └── assets/                # 静态资源（按需新建；两个模板的 src/ 都不带）
└── ...
```

### API 规范

> 详细规范见 `fe-api` 技能

- **架构**：接口契约的策略工厂模式，每个 API 模块包含 `IXxxApi` 接口 + `RealXxxApi`（HTTP）+ `MockXxxApi`（本地数据）+ `createXxxApi()` 工厂函数
- **设计模式**：策略模式（可互换实现）+ 简单工厂（配置驱动创建）+ 适配器模式（多数据源适配同一契约）
- **类型安全**：`request<T>()` 泛型请求，`PaginationParams`/`PaginatedResponse<T>` 分页类型，`RequestConfig<TData>` 请求配置
- **枚举规范**：所有枚举使用 `enum` 关键字 + JSDoc 注释，禁止 union type 替代
- **适配器**：web 工程用 Axios（`adapter.web.ts`），小程序工程用 uni.request（`adapter.uni.ts`）；各工程一份 `request.ts`，不做条件编译切换
- **端点组织**：前端按工程分端（`frontend/web/` 管理后台、`frontend/minigram/` 小程序是独立工程），契约层照各工程的既有布局——web：`api/modules/manager/{module}.ts`、`api/interfaces/{module}.ts`、`api/types/{module}.ts`；小程序：`api/modules/{entity}Api.ts`、`api/interfaces/{entity}Api.ts`、`api/types/{entity}.ts`；通用类型 `api/types/common.ts`（web 另有 `enums.ts`）；端由工程决定，对应后端 Controller 目录
- **路径**：`/api/{endpoint}/{模块名}/{操作}`，`{endpoint}` 由工程所属端决定（admin 工程=`manager`、小程序工程=`app`、第三方=`third`），是工程级常量
- **字段命名强制 snake_case**：所有 API 入参、出参、Mock 数据的字段名必须使用 `snake_case`（`user_name`, `order_id`, `created_at`），与后端 DTO 保持一致，**禁止使用 camelCase**
- **响应**：直接返回数据或 `PaginatedResponse<T>`，HTTP 状态码表达结果，禁止 `code` 字段
- **认证**：web（`api/modules/manager/auth.ts`）登录走 `public-login` / `public-refresh`（不做 Basic 签名）；小程序（`api/modules/authApi.ts`）走 `/api/app/auth/*`，AppBasic 签名由 `adapter.uni.ts` 注入。均**非 IdentityServer `/connect/token`**；`utils/token.ts` 各工程一份
- **无缝切换**：`.env` 中 `VITE_MOCK_ENABLED=true/false` 控制，业务代码零修改

### 演示模式控制

- **开关**：`MOCK_ENABLED`（位于 `src/config/index.ts`）
- **演示模式（true）**：显示帮助气泡（HelpBubble），使用 Mock 数据
- **生产模式（false）**：帮助气泡完全移除（`v-if`），使用真实 API
