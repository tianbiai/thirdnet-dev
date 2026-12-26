---
name: fe-miniapp
description: >
  小程序（frontend/minigram，uni-app：微信小程序 + H5 双端）模块规则：模板内置模块的保护清单与小程序页面开发约束。
  在小程序模板工程里新增页面、API 模块、埋点、主题样式，或要判断某段模板代码能不能改时加载。
  建项与安装见 flow-scaffold，契约层写法在 fe-api，模板结构与导出清单在 framework-guide，升级模板走 tool-upgrade。
license: MIT
metadata:
  version: "1.3.3"
  author: thirdnet
---

# 小程序模块规则（fe-miniapp）

本技能只管 `frontend/minigram/`（`create-thirdnet-uniapp` 生成的小程序工程）里的开发约束：模板自带的哪些不能动、页面怎么写。开发环节的流程与通用约定在 `flow-frontend`；契约层在 `fe-api`。模板结构与导出清单见 `framework-guide` 手册的 [minigram-template.md](../framework-guide/references/minigram-template.md)。名称、路径与键值以模板实际为准。

## 适用范围

- 适用于 ThirdNet 小程序模板（`ThirdNet.Uniapp.Minigram`）生成的工程。
- 不在这里：建项、安装、参数、凭据与后端对接、安装后验证、安装类常见问题——在 `flow-scaffold` 的 minigram-creation.md；已有工程跟模板新版走 `tool-upgrade`（本技能不处理升级合并）。

## 核心原则

- **新项目必须用模板创建**。模板是已实现完整功能的可运行门户：登录（微信静默 / 手机号 / 账号密码）、强制改密页（需改密令牌 `uni.reLaunch` 打开，不可跳过）、首页门户、全部应用、我的、web-view 包装页、公告列表与详情、法务文档页，以及埋点 SDK、双主题（浅色 / 深色黑金）与适老化、App Basic + JWT 请求层、三模式 Mock。
- **内置模块的业务逻辑受保护，安装后不可修改**，只允许样式微调；扩展靠新建业务模块。内置模块确有缺陷、必须改时：先向用户说明并得到确认，改动记入 `changelog.md`，模板升级时按 `tool-upgrade` 的冲突流程处理。受保护清单：
  - 9 个内置页面（`src/pages/` 下的 index、login、password、apps、mine、webview、announcement/list、announcement/detail、doc）
  - 5 个内置契约模块：`authApi` / `userApi` / `homeApi` / `announcementApi` / `appConfigApi`
  - `tracker/`（埋点 SDK 与 `pageTitles.ts`）、`bootstrap/`（`authBootstrap.ts` 启动认证时序，含需改密分流与认证闸门开关；`sessionRecovery.ts` 令牌被否定后的会话自动恢复）、`api/adapter.uni.ts`（请求层：AppBasic 签名、冷启动认证闸门等待、401 单飞刷新、需改密 403 跳转）、`utils/`、`styles/tokens.ts`（设计 token）
- **依赖 Admin 的 App 认证体系**：后端 `AppAuth:Enabled` 控制整个 `/api/app/*`，应用凭证在框架「API 应用管理」页维护（详见 `be-auth`「App 用户认证体系」）。

## 页面开发规则

**开发新页面时，必须阅读**：[minigram-page-development-guide](references/minigram-page-development-guide.md)——路由注册、契约五件套、埋点、主题 token、启动认证闸门下页面怎么写，都在里面。

| 要做的事 | 读哪里 |
|---|---|
| API 模块规范（策略工厂、契约层落点） | `fe-api` |
| 编码规则 | `vue-best-practices`（模板锁定 Vue 3.4 / Pinia 2，不用 3.5 / Pinia 3 专属 API） |
| 模板规格与历史决策 | 生成项目里的 `spec.md` |

本工程特有、最容易踩的几条（审查清单里逐条核）：页面里不自建登录初始化、不直接调 `uni.login`（启动认证由 `App.onLaunch` 负责，缘由见「常见问题」）；路由走 `pages.json`，不用 vue-router；只用 `uni.xxx` 与 `--tn-*` token；模板锁定 Vue 3.4 / Pinia 2。

## 常见问题

| 现象 | 原因与处理 |
|---|---|
| 冷启动或深链直达业务页被踢到登录页 / 提示「登录已过期」/ 重复跳转 | 页面抢在启动引导完成前发了无凭据请求，或页面自己做了登录初始化。`App.onLaunch` 的 `startAuthBootstrap()` 是异步的，首个页面的 `onLoad` / `onShow` 先于它执行——不要在页面里自建登录初始化（`usePageInit` 之类）或直接调 `uni.login`；业务请求照常调 API（`request()` 会先等 `utils/authGate.ts` 的认证闸门），要按登录态分支的页面先 `await waitAuthGate()`。写法见 [minigram-page-development-guide.md](references/minigram-page-development-guide.md) 第 4 步「写页面」 |

安装与对接类问题（registry 不可达、登录 401、H5 跨域、微信端 web-view 不显示）与连真实后端的凭据写法，见 `flow-scaffold` 的 minigram-creation.md。

## 代码审查清单

- [ ] 受保护清单里的文件未被修改：9 个内置页面、5 个内置契约模块、`tracker/`、`bootstrap/`（`authBootstrap.ts`、`sessionRecovery.ts`）、`api/adapter.uni.ts`、`utils/`、`styles/tokens.ts`（清单见「核心原则」）
- [ ] **工程骨架校验（硬门槛）**：模板标志齐全——`.template-version.json`（`templateIdentity` 为 `ThirdNet.Uniapp.Minigram`）、`src/api/adapter.uni.ts`、`src/bootstrap/authBootstrap.ts`、`src/tracker/tracker.ts`、`src/manifest.json`、`src/pages.json`——缺任一项说明不是由 `create-thirdnet-uniapp` 创建的工程，**停止交付，按 `flow-scaffold` 的 minigram-creation.md 用模板重新创建**
- [ ] 未使用 vue-router（uniapp 路由走 `pages.json` + `uni.navigateTo` / `uni.reLaunch`）
- [ ] 使用 `uni.xxx` 替代 `window`/`document`，无直接 DOM 操作
- [ ] H5 专有功能使用 `#ifdef H5` 条件编译
- [ ] 新页面已在 `src/pages.json` 注册，且 `src/tracker/pageTitles.ts` 的路由→名称映射已同步
- [ ] 颜色只用 `--tn-*` token（`styles/tokens.ts`），无硬编码色值
- [ ] 发布构建命令不带 `:proto`（用 `build:h5` / `build:mp-weixin`）
- [ ] 页面里没有自建登录初始化（`usePageInit` 之类）或直接调 `uni.login`；按登录态分支的页面先 `await waitAuthGate()`
- [ ] 没用 Vue 3.5 / Pinia 3 专属 API（`useTemplateRef`、`useId`、响应式 props 解构；Pinia 3 用法）

## 相关规则

- `flow-frontend`：前端开发环节的流程与通用约定——接口调用与加载、按钮防重复点击、并发错误去重、SFC 行数上限、外部技能依赖
- `fe-api`：API 策略工厂与契约层落点（小程序：契约与实现层 `{entity}Api.ts`、types 与 mock-data 层 `{entity}.ts`，见 `fe-api`「工程内目录（两套既有布局）」）
- `fe-dict`：枚举字典与自定义字典
- `framework-guide`：小程序模板的结构、内置模块职责、导出清单、构建模式与 env 矩阵（minigram-template.md）
- `tool-upgrade`：已有工程跟模板新版
