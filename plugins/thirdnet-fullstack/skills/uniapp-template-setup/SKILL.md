---
name: uniapp-template-setup
description: >
  ThirdNet 小程序（uni-app，微信小程序 mp-weixin + H5 双端）模板安装与使用指南。模板预置登录（微信静默 /
  手机号 / 账号密码）、首页门户、全部应用、我的、web-view 包装页、公告列表与详情、法务文档页，以及埋点 SDK、
  双主题（浅色 / 深色黑金）与适老化、App Basic + JWT 请求层、三模式 Mock（development / prototype / production）。
  当用户需要只创建小程序 / C 端移动应用项目（`frontend/minigram/`），或在已有模板工程里新增页面、API 模块、埋点、主题样式时必须使用——
  禁止用官方 uni-preset-vue、原生小程序或 Taro 从零搭建。触发关键词：小程序、微信小程序、miniprogram、uniapp、
  uni-app、create-thirdnet-uniapp、minigram、frontend/minigram、C 端、移动端、应用门户、mp-weixin、H5。
  前后端一起建项走 `thirdnet-fullstack`；已有工程跟模板新版走 `thirdnet-template-upgrade`（本技能不处理升级合并）。
  仅适用于 ThirdNet 小程序模板（`ThirdNet.Uniapp.Minigram`）生成的工程。
license: MIT
metadata:
  version: "1.2.3"
  author: thirdnet
---

# ThirdNet 小程序模板安装与使用指南

本技能定义如何用 `create-thirdnet-uniapp` npm 包创建小程序（uni-app，微信小程序 + H5）项目，以及在模板里开发时必须遵守的约束。模板结构与页面开发的细节分别见 [minigram-template-structure.md](references/minigram-template-structure.md) 与 [minigram-page-development-guide.md](references/minigram-page-development-guide.md)。名称、路径与键值以模板实际为准（参考实现：模板仓库 `frontend/minigram/`，规格见其 `spec.md`）。

## 核心原则

- **新项目必须用模板创建**。模板是已实现完整功能的可运行门户：登录（微信静默 / 手机号 / 账号密码）、强制改密页（需改密令牌 `uni.reLaunch` 打开，不可跳过）、首页门户、全部应用、我的、web-view 包装页、公告列表与详情、法务文档页，以及埋点 SDK、双主题（浅色 / 深色黑金）与适老化、App Basic + JWT 请求层、三模式 Mock。
- **内置模块的业务逻辑受保护，安装后不可修改**，只允许样式微调；扩展靠新建业务模块。受保护清单：
  - 9 个内置页面（`src/pages/` 下的 index、login、password、apps、mine、webview、announcement/list、announcement/detail、doc）
  - 5 个内置契约模块：`authApi` / `userApi` / `homeApi` / `announcementApi` / `appConfigApi`
  - `tracker/`（埋点 SDK 与 `pageTitles.ts`）、`bootstrap/authBootstrap.ts`（启动认证时序，含需改密分流与认证闸门开关）、`api/adapter.uni.ts`（请求层：AppBasic 签名、冷启动认证闸门等待、401 单飞刷新、需改密 403 跳转）、`utils/`、`styles/tokens.ts`（设计 token）
- **依赖 Admin 的 App 认证体系**：后端 `AppAuth:Enabled` 控制整个 `/api/app/*`，应用凭证在框架「API 应用管理」页维护（详见 `net-auth`「App 用户认证体系」）。

## 前置条件

| 条件 | 要求 |
|---|---|
| Node.js | ≥ 18 |
| npm registry | Verdaccio 私有仓库 `<NPM_REGISTRY>`，内网不可达时用外网地址（唯一来源：[internal-registry](../backend-workflow/references/internal-registry.md)） |
| 微信开发者工具 | 调试与上传 `mp-weixin`；只跑 H5 可暂不装。E2E 的小程序用例默认跑微信运行时（底座 `auto`，装了开发者工具就跑微信）；没装时先问用户（按 `thirdnet-fullstack:e2e-testing` 引导安装，或这一轮改用 `--mp-runtime h5`），用户主动提出或确认后才用 H5 |

## 安装步骤

**落点约束**：在 `frontend/` 目录内执行，项目名固定传 `minigram`（落地为 `frontend/minigram/`）。生成的项目不带 `.npmrc`，`npm install` 用本机配置的源。

```bash
mkdir -p frontend && cd frontend
npm exec --registry <NPM_REGISTRY> -- create-thirdnet-uniapp minigram --brand <应用名> [--api-target <URL>]
cd minigram && npm install && npm run dev:h5
```

| 参数 | 落点 | 默认值 |
|---|---|---|
| `--brand <应用名>` | `src/manifest.json` 的 `name`、`src/pages.json` 的导航栏标题、`src/config/brand.ts`（Mock 数据的应用名也取自它） | `ThirdNet 小程序` |
| `--api-target <URL>` | `.env.development` 的 `VITE_API_TARGET` | `http://localhost:5000` |

应用名不能含引号、反斜杠或控制字符（会让 `manifest.json` / `pages.json` 变成非法 JSON），CLI 会在创建前报错。不提供密钥类参数：appkey / Key 不走命令行，见下节。

## 凭据与后端对接

| 文件 | 内容 | 用途 |
|---|---|---|
| `.env.development` / `.env.prototype` | Mock 开启 + 演示凭据（`mock-appkey` / `mock-app-secret`） | 日常开发、原型演示 |
| `.env` / `.env.production` | 共享默认值，凭据留空 | 生产由构建环境注入 `VITE_API_TARGET` / `VITE_APP_KEY` / `VITE_APP_SECRET` |
| `.env.development.local` / `.env.production.local`（不入库） | 连真实后端时写 | 覆盖同 mode 的 `.env.development` / `.env.production`（`.env.local` 无效，见下） |

连真实后端：在 `minigram/.env.development.local`（`dev:*` 即 development 模式）写 `VITE_MOCK_ENABLED=false` 与真实的 `VITE_API_TARGET`、`VITE_APP_KEY`、`VITE_APP_SECRET`（取自框架「API 应用管理」里关联应用的 application 与 Key）；生产构建同理写 `.env.production.local`。**不要**写 `.env.local`：Vite 按 `.env` → `.env.local` → `.env.[mode]` → `.env.[mode].local` 的顺序加载、后者覆盖前者，而 `.env.development` / `.env.production` 都已定义这四个键，写在 `.env.local` 里的值会被 mode 文件盖掉（`dev:*` 下应用仍停留在 Mock 模式）。**不要**把真实凭据写进 `.env`、`.env.development`、`.env.production`——它们随仓库提交。

## 生成项目结构概览

```
frontend/minigram/
├── .template-version.json     # 模板标识 ThirdNet.Uniapp.Minigram + 版本 + 创建参数（升级依据）
├── src/
│   ├── pages.json  manifest.json  theme.json   # 页面路由注册 / 应用配置 / 主题变量
│   ├── pages/                 # 9 个内置页面 + 你的业务页面
│   ├── api/                   # types / interfaces / modules（{entity}Api.ts）
│   ├── mock/                  # api / data
│   ├── stores/                # user / portal / theme / appConfig
│   ├── tracker/  bootstrap/   # 埋点 SDK、启动认证时序
│   ├── config/                # brand、helpTexts、version
│   ├── styles/                # tokens.ts、themes.scss
│   ├── composables/           # useTheme.ts
│   ├── static/                # changelog.md + viewer.html + marked.min.js（文档三件套）+ logo.png
│   └── utils/
└── spec.md  specs/            # 模板规格文档（新页面先写 specs/{页面名}.md）
```

完整目录树、内置模块职责、导出清单与构建模式见 [minigram-template-structure.md](references/minigram-template-structure.md)。

## 安装后验证清单

- [ ] `npm run dev:h5` 可用 Mock 登录：账号 `demo` + 密码 `123456`（微信静默登录走演示 code `mock-wx-code`）
- [ ] `npm run type-check` 0 错误
- [ ] `npm run build:mp-weixin` 成功，且 `dist/build/mp-weixin` 的 js / wxml 不含 `mock-wx-code`、`mock-app-secret`
- [ ] `.template-version.json` 的 `templateIdentity` 为 `ThirdNet.Uniapp.Minigram`
- [ ] 应用名已替换（登录页标题、导航栏不再是默认的 `ThirdNet 小程序`）

## 常见问题

| 现象 | 原因与处理 |
|---|---|
| `npm exec` 报 404 或连接超时 | registry 不可达：按 [internal-registry](../backend-workflow/references/internal-registry.md) 换外网地址重试 |
| 登录 401 | appkey / Key 与后端「API 应用管理」不一致；或后端 `AppAuth:Enabled=false`（此时返回 503 `app_auth_disabled`） |
| H5 能打开、请求被浏览器拦截（CORS） | 小程序工程没有 dev 代理，请求直连 `VITE_API_TARGET`。Admin 后端 appsettings 的 `Cors:AllowedOrigins`（字符串数组，支持 `*` 通配）为空时不放行任何来源（框架 `CorsOriginMatcher` 对空数组返回 false）——把 H5 开发地址（默认 `http://localhost:5173`）加进去 |
| 微信端 web-view 不显示 | 先确认小程序后台「业务域名」已配置该 https 域名（微信平台限制）。模板没有域名白名单：web-view 页只收 `?app_id=`，地址由 `utils/appJump.ts` 的 `resolveWebviewUrl` 从门户应用数据（`home/init` 下发）反查，查无此 id、非 Web 类型或非 https 一律拒绝——外部链接要先在管理后台的门户应用里登记 |
| 冷启动或深链直达业务页被踢到登录页 / 提示「登录已过期」/ 重复跳转 | 页面抢在启动引导完成前发了无凭据请求，或页面自己做了登录初始化。`App.onLaunch` 的 `startAuthBootstrap()` 是异步的，首个页面的 `onLoad` / `onShow` 先于它执行——不要在页面里自建登录初始化（`usePageInit` 之类）或直接调 `uni.login`；业务请求照常调 API（`request()` 会先等 `utils/authGate.ts` 的认证闸门），要按登录态分支的页面先 `await waitAuthGate()`。写法见 [minigram-page-development-guide.md](references/minigram-page-development-guide.md) 第 4 步「写页面」 |

## 开发指引入口

| 要做的事 | 读哪里 |
|---|---|
| 新增页面（路由注册、五件套、埋点、主题 token） | [minigram-page-development-guide.md](references/minigram-page-development-guide.md) |
| API 模块规范（策略工厂、契约层落点） | `api-typescript-spec` |
| 编码规则 | `vue-best-practices`（模板锁定 Vue 3.4 / Pinia 2，不用 3.5 / Pinia 3 专属 API） |
| 模板规格与历史决策 | 生成项目里的 `spec.md` |
| 升级到新版本模板 | `thirdnet-template-upgrade` |
