# 小程序（minigram）创建参考（minigram-creation）

> 本文件是 `flow-scaffold` 技能的安装参考：用 `create-thirdnet-uniapp` 新建小程序工程（`frontend/minigram/`）与连真实后端时用 Read 打开，按步骤执行。生成后的目录、内置模块与构建模式见 `framework-guide` 手册的 [minigram-template.md](../../framework-guide/references/minigram-template.md)；页面开发规则在 `fe-miniapp`。

## 前置条件

| 条件 | 要求 |
|---|---|
| Node.js | ≥ 18 |
| npm registry | Verdaccio 私有仓库 `<NPM_REGISTRY>`，内网不可达时用外网地址（唯一来源：[registries](../../framework-guide/references/registries.md)） |
| 微信开发者工具 | 调试与上传 `mp-weixin`；只跑 H5 可暂不装。E2E 的小程序用例默认跑微信运行时（底座 `auto`，装了开发者工具就跑微信）；没装时先问用户（按 `flow-test` 引导安装，或这一轮改用 `--mp-runtime h5`），用户主动提出或确认后才用 H5 |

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

## 安装后验证清单

- [ ] `npm run dev:h5` 可用 Mock 登录：账号 `demo` + 密码 `123456`（微信静默登录走演示 code `mock-wx-code`）
- [ ] `npm run type-check` 0 错误
- [ ] `npm run build:mp-weixin:proto` 成功（编译验证用演示构建：直接跑 `build:mp-weixin` 会被脚手架 ≥ 0.0.11 的 `build-guards` 拒绝——报「生产构建缺少必需的环境变量：VITE_API_TARGET、VITE_APP_KEY、VITE_APP_SECRET」属预期；`:proto` 产物含 `mock-wx-code` / `mock-app-secret` 也属预期）
- [ ] 生产构建成功：注入三个 `VITE_*`（`.env.production.local` 或 CI）后跑 `npm run build:mp-weixin`，且 `dist/build/mp-weixin` 的 js / wxml 不含 `mock-wx-code`、`mock-app-secret`——无泄漏检查只对这一步成立
- [ ] `.template-version.json` 的 `templateIdentity` 为 `ThirdNet.Uniapp.Minigram`
- [ ] 应用名已替换（登录页标题、导航栏不再是默认的 `ThirdNet 小程序`）

## 常见问题

安装与对接时的常见问题（页面开发时的常见问题在 `fe-miniapp`）：

| 现象 | 原因与处理 |
|---|---|
| `npm exec` 报 404 或连接超时 | registry 不可达：按 [registries](../../framework-guide/references/registries.md) 换外网地址重试 |
| 登录 401 | appkey / Key 与后端「API 应用管理」不一致；或后端 `AppAuth:Enabled=false`（此时返回 503 `app_auth_disabled`） |
| H5 能打开、请求被浏览器拦截（CORS） | 小程序工程没有 dev 代理，请求直连 `VITE_API_TARGET`。Admin 后端 appsettings 的 `Cors:AllowedOrigins`（字符串数组，支持 `*` 通配）为空时不放行任何来源（框架 `CorsOriginMatcher` 对空数组返回 false）——把 H5 开发地址（默认 `http://localhost:5173`）加进去 |
| 微信端 web-view 不显示 | 先确认小程序后台「业务域名」已配置该 https 域名（微信平台限制）。模板没有域名白名单：web-view 页只收 `?app_id=`，地址由 `utils/appJump.ts` 的 `resolveWebviewUrl` 从门户应用数据（`home/init` 下发）反查，查无此 id、非 Web 类型或非 https 一律拒绝——外部链接要先在管理后台的门户应用里登记 |
