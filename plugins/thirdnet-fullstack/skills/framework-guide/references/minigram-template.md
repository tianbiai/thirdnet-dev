# 小程序模板（minigram）：结构

> 何时需要读：定位模板内置模块、查导出清单、查启动认证闸门的行为与调用点、了解构建模式与 env 矩阵、配置微信开发者工具时。底本：模板仓库 `frontend/minigram/spec.md` §1–§5、§9；名称与路径以模板实际为准。

## 技术栈

| 项 | 取值 |
|---|---|
| 框架 | uni-app `3.0.0-5030420261029002`（`@dcloudio/uni-app` 等 9 个 `@dcloudio/*` 包同版本：5 个在 dependencies、4 个在 devDependencies；`@dcloudio/types` 另为 `^3.4.8`） |
| 视图 / 状态 | Vue `^3.4.21`、Pinia `^2.1.7` |
| 构建 / 语言 | Vite `5.2.8`、TypeScript `^4.9.4`、`vue-tsc` |
| 样式 | Sass `^1.99.0`（`uni.scss` + `styles/themes.scss`） |
| 测试 | 不带：`create-thirdnet-uniapp` 0.0.11 起 `package.json` 只有 dev / build / `:proto` / type-check，没有 vitest 与 `npm test`；守护测试只在框架仓参考工程 `frontend/minigram` 的 `src/__tests__/` |
| 加密 | `sm-crypto`（AppBasic 的 HMAC-SM3 签名） |

模板锁定 Vue 3.4 / Pinia 2：不要用 3.5 专属 API（`useTemplateRef`、`useId`、响应式 props 解构）与 Pinia 3 专属用法。

## 目录树

```
frontend/minigram/
├── .env  .env.development  .env.prototype  .env.production   # 四层环境文件（见「构建模式与 env 矩阵」）
├── .template-version.json        # 脚手架生成时写出：模板标识 ThirdNet.Uniapp.Minigram、版本、创建参数（参考工程 frontend/minigram/ 自身没有这个文件）
├── index.html                    # H5 入口
├── src/manifest.json             # uni-app 应用配置（name / appid / mp-weixin.appid）
├── src/pages.json                # 页面路由注册 + tabBar + globalStyle
├── src/theme.json                # 深浅色主题变量（@navBg / @tabTxt 等引用）
├── src/uni.scss                  # uni-app 全局样式变量
├── src/App.vue                   # 根组件：onLaunch 启动认证、全局 mixin 采集 PV
├── src/main.ts
├── src/env.ts                    # API_TARGET / APP_KEY / APP_SECRET / MOCK_ENABLED（取自 .env*）
├── src/
│   ├── pages/
│   │   ├── index/index.vue             # 首页（tabBar）
│   │   ├── login/index.vue             # 登录
│   │   ├── password/index.vue          # 强制改密页（需改密令牌经 uni.reLaunch 打开；只能改密或退出登录）
│   │   ├── mine/index.vue          # 我的（tabBar）
│   │   ├── apps/index.vue              # 全部应用
│   │   ├── webview/index.vue           # web-view 包装页
│   │   ├── announcement/list.vue       # 公告列表
│   │   ├── announcement/detail.vue     # 公告详情
│   │   └── doc/index.vue               # 关于我们 / 隐私政策 / 用户协议
│   ├── api/
│   │   ├── types/{entity}.ts           # 类型（auth、user、home、announcement、appConfig、common）
│   │   ├── interfaces/{entity}Api.ts   # 契约 I{Entity}Api
│   │   ├── modules/{entity}Api.ts      # Real{Entity}Api + create{Entity}Api() + 单例
│   │   ├── adapter.ts  request.ts
│   │   └── adapter.uni.ts              # uni.request 实现（AppBasic 签名注入、冷启动认证闸门等待、401 单飞刷新、需改密 403 跳改密页）
│   ├── mock/
│   │   ├── api/{entity}Api.ts          # Mock{Entity}Api
│   │   └── data/{entity}.ts            # 纯数据夹具（home.ts 含 DEFAULT_HOME_APPS 演示应用）
│   ├── stores/
│   │   ├── user.ts                     # useUserStore：会话、静默登录、绑定、登出、mustChangePassword 标志
│   │   ├── portal.ts                   # usePortalStore：home/init 聚合数据、loadFailed
│   │   ├── appConfig.ts                # useAppConfigStore：应用名称 + 三段文案
│   │   └── theme.ts                    # useThemeStore：双主题 + 适老化
│   ├── composables/useTheme.ts
│   ├── tracker/
│   │   ├── tracker.ts                  # 埋点 SDK
│   │   ├── pageViewMixin.ts            # 全局 PV mixin（页面 onShow 自动采 page_view）
│   │   └── pageTitles.ts               # 路由 → 页面名称映射（与 pages.json 同源维护）
│   ├── bootstrap/
│   │   ├── authBootstrap.ts            # 启动认证时序（startAuthBootstrap 单飞执行，引导期间开启认证闸门）
│   │   └── sessionRecovery.ts          # 会话自动恢复：微信身份会话的令牌被否定后，在首个 401 里静默重登（不进登录页、不换号）
│   ├── config/
│   │   ├── routes.ts                   # 页面路径常量（LOGIN_PAGE_PATH / PASSWORD_PAGE_PATH），零依赖叶子
│   │   ├── brand.ts                    # APP_NAME（品牌，创建项目时替换）
│   │   ├── version.ts                  # APP_VERSION
│   │   ├── helpTexts.ts                # 各页帮助文案（MOCK_ENABLED 守卫）
│   │   └── (无 webviewAllowlist：web-view 取址见 utils/appJump.ts)
│   ├── utils/
│   │   ├── token.ts  basicAuth.ts  appJump.ts  platform.ts  datetime.ts  richText.ts
│   │   ├── authGate.ts                 # 启动认证闸门：beginAuthGate / endAuthGate / waitAuthGate（零依赖叶子）
│   │   ├── navigation.ts               # relaunchToPasswordPage：改密页收口导航（闩锁去重、已在改密页不重复跳）
│   │   ├── password.ts                 # 密码复杂度单一事实源（meetsComplexity / PASSWORD_COMPLEXITY_MSG，与后端同一规则）
│   │   └── sessionClaims.ts  sessionRecoveryRegistry.ts   # 会话恢复的旧令牌声明解析与恢复回调登记
│   ├── styles/
│   │   ├── tokens.ts                   # --tn-* 设计 token（双主题 / 适老缩放）
│   │   ├── themes.scss
│   │   └── pages/                      # 页面级样式
│   └── static/                         # changelog.md、viewer.html、marked.min.js（文档页渲染三件套）+ logo.png
├── spec.md  specs/                     # 模板规格与页面级规格（index / login / password / apps / mine / webview / announcement / doc）
├── vite.config.ts  vite.plugins.ts  build-guards.ts  tsconfig.json
├── vite-plugins/                       # Mock 数据剥离插件的实现（0.0.11 起与管理后台同实现，写法见 fe-api 的 mock-stripping.md）
```

契约层布局是扁平目录 + `Api` 后缀：契约与实现层用 `{entity}Api.ts`，types 与 mock-data 层用 `{entity}.ts`（如 `api/types/home.ts` ↔ `api/interfaces/homeApi.ts`）。新模块照此落点（详见 `fe-api`「前端按工程分端」）。

## 脚手架 CLI（创建模式）

`create-thirdnet-uniapp` 的创建模式：`npx create-thirdnet-uniapp <项目名> [--brand <应用名>] [--api-target <地址>]`。在 `frontend/` 目录内执行、项目名固定传 `minigram`（全栈布局的落点 `frontend/minigram/`），项目生成在当前目录下的 `<项目名>/`，目录已存在则报错。

| 参数 | 写入的占位符 | 缺省值 | 校验 | 落点 |
|------|--------------|--------|------|------|
| `<项目名>`（位置参数，必填） | `__PROJECT_NAME__` | — | 多出的位置参数报「无法识别的参数」 | `package.json` 的 `name` |
| `--brand` | `__APP_NAME__` | `ThirdNet 小程序` | 不能含双引号、单引号、反斜杠或控制字符——占位符是纯文本替换，这些字符会让 `manifest.json` / `pages.json` 变成非法 JSON | `src/manifest.json` 的 `name`、`src/pages.json` 的 `navigationBarTitleText`、`src/config/brand.ts` 的 `APP_NAME` |
| `--api-target` | `__API_TARGET__` | `http://localhost:5000` | 必须是 http(s) 地址，不含空白与控制字符 | `.env.development` 的 `VITE_API_TARGET` |

创建完成时在工程根写出 `.template-version.json`：`templateIdentity` 为 `ThirdNet.Uniapp.Minigram`，`templateVersion` 是脚手架包自身的版本，`tokens` 是本次用到的全部参数值，`overrideFiles` 列出 4 个 override 文件（`package.json`、`src/manifest.json`、`src/pages.json`、`src/config/brand.ts`）；包内的 `gitignore` 同时还原成 `.gitignore`。命令收尾打印的下一步是 `npm install`、`npm run dev:h5`。更新模式（`check` / `diff` / `export-merge`）与升级流程见 `tool-upgrade`；完整的建项步骤见 `flow-scaffold`。

### 安装后验证要点

创建完成后，生成项目应满足下面各条；哪条不满足，说明创建参数没生效或模板包不完整。

| 核对点 | 应满足 |
|---|---|
| `.template-version.json` | `templateIdentity` 是 `ThirdNet.Uniapp.Minigram`；`templateVersion` 等于所用脚手架的版本；`tokens.API_TARGET` 等于传入的 `--api-target`（没传则是 `http://localhost:5000`）；`overrideFiles` 列了上面 4 个文件 |
| 占位符已替换 | `src/manifest.json`、`src/pages.json`、`src/config/brand.ts`、`package.json`、`.env.development` 里搜不到 `__APP_NAME__` / `__API_TARGET__` / `__PROJECT_NAME__` |
| 应用名落点 | `manifest.json` 的 `name`、`pages.json` 的 `navigationBarTitleText`、`brand.ts` 的 `APP_NAME` 三处是同一个应用名 |
| `.env.development` | `VITE_API_TARGET` 等于 `--api-target`；`VITE_MOCK_ENABLED=true`，带演示凭据（`mock-appkey` / `mock-app-secret`，仅开发 / 演示用） |
| 类型检查 | `npm run type-check`（小程序工程是 `vue-tsc --noEmit`）无报错 |
| 生产产物 | `npm run build:mp-weixin`（不带 `:proto`）的产物里不应出现 `mock-appkey` / `mock-app-secret`：`.env` 与 `.env.production` 的凭据留空，未注入 `VITE_API_TARGET` / `VITE_APP_KEY` / `VITE_APP_SECRET` 即构建会被 `build-guards` 在构建期拒绝（脚手架 ≥ 0.0.11 起；此前是静默产出登录必然失败的包） |

## 内置模块职责

| 层 | 模块 | 职责 |
|---|---|---|
| 页面 | `pages/index` | 首页（Banner / 公告条 / 金刚区），tabBar 页 |
| 页面 | `pages/login` | 登录页（微信两种形态 + 账号密码 + 底部协议位） |
| 页面 | `pages/password` | 强制改密页：密码登录响应 `must_change_password=true`、冷启动 `authBootstrap` 读到该标志、或任一请求 403 `password_change_required` 时，经 `utils/navigation.ts` 的 `relaunchToPasswordPage` 以 `uni.reLaunch` 打开（页面栈仅本页，不能跳过——只能改密或「退出登录」，退出后下次登录仍须改密）；提交调 `userApi.changePassword`，成功后新令牌落本地并 `reLaunch` 首页 |
| 页面 | `pages/apps` | 全部应用页（金刚区第 9 格进入） |
| 页面 | `pages/mine` | 我的（用户卡 / 绑定入口 / 主题 / 适老化 / 三段文档 / 退出），tabBar 页 |
| 页面 | `pages/webview` | 通用 web-view 包装页：只收 `?app_id=`，按 id 从门户应用数据反查 https 地址后渲染（无域名白名单） |
| 页面 | `pages/announcement/list`、`detail` | 公告列表（滚动分页）与详情（正文全文） |
| 页面 | `pages/doc` | 文档页（关于我们 / 隐私政策 / 用户协议，`?type=` 区分） |
| 状态 | `stores/user` | 会话状态与登录 / 绑定 / 登出动作 |
| 状态 | `stores/portal` | 门户 `home/init` 聚合数据；失败时 `loadFailed`（加载失败 + 点击重试） |
| 状态 | `stores/appConfig` | 应用公开配置（应用名称 + 三段法务 / 介绍文案） |
| 状态 | `stores/theme` | 双主题 + 适老化（两开关独立） |
| 契约 | `authApi` / `userApi` / `homeApi` / `announcementApi` / `appConfigApi` | 5 个内置契约模块（`/api/app/auth`、`/user`、`/home`、`/announcement`、`/config`） |
| 请求 | `api/*` | 策略工厂 + `adapter.uni.ts` 请求层（AppBasic 签名注入、冷启动闸门等待、401 单飞刷新、需改密 403 跳改密页） |
| Mock | `mock/{api,data}/*` | Mock 实现与纯数据夹具 |
| 埋点 | `tracker/tracker.ts` | 事件采集 → 队列 → 批量上报（`POST /api/app/track/batch`） |
| 工具 | `utils/*` | token 双端存取 / Basic 签名 / 启动认证闸门 / 应用跳转 / 平台判定 / 日期格式化 / 富文本归一 / 改密页收口导航 / 密码复杂度 |
| 引导 | `bootstrap/authBootstrap.ts` | 启动认证时序：`startAuthBootstrap()` 单飞执行引导（`App.onLaunch` → 恢复会话 / 静默登录 / 引导登录；`mustChangePassword=true` → `reLaunch` 改密页），并在引导期间开启认证闸门（`utils/authGate.ts`） |

## 各模块导出清单

| 文件 | 导出 |
|---|---|
| `tracker/tracker.ts` | `initTracker`、`trackEvent(type, props)`、`trackApiError`、`flushTracker`、`TrackEventType`、`TrackEventProps` |
| `tracker/pageViewMixin.ts` | `pageViewMixin`（全局 mixin，`main.ts` 注册）、`reportPageView(page)` |
| `tracker/pageTitles.ts` | `resolvePageTitle(route)` |
| `bootstrap/authBootstrap.ts` | `startAuthBootstrap()`（`App.onLaunch` 入口：单飞执行 `authBootstrap`，引导期间开启认证闸门，成功 / 失败都在 `finally` 放行）、`authBootstrap`；测试专用 `__resetAuthBootstrapForTest()` |
| `utils/appJump.ts` | `jumpToApp(item)`——按 `jump_type` 分派内部页 / web-view 包装页 / 其他小程序；`resolveWebviewUrl(apps, appId)`——web-view 页唯一取址途径（命中门户应用的 https 地址才返回，否则 null） |
| `utils/platform.ts` | `isWeixinMp` |
| `utils/richText.ts` | `normalizeRichTextContent`、`normalizeRichTextHtml`、`plainTextToHtml`、`isRichTextEmpty`、`isLegacyPlainText` |
| `utils/datetime.ts` | `formatMonthDay`、`formatDateTime` |
| `utils/token.ts` | `getToken`、`setToken`、`getRefreshToken`、`setRefreshToken`、`clearToken`、`getAuthEpoch`（微信端 `uni.*StorageSync`，H5 端 `localStorage`） |
| `utils/authGate.ts` | `beginAuthGate()`、`endAuthGate()`、`waitAuthGate()`（返回 `Promise<boolean>`：`true` = 等待过进行中的引导，`false` = 当前无引导、立即返回）；测试专用 `__resetAuthGateForTest()` |
| `utils/navigation.ts` | `relaunchToPasswordPage()`——`uni.reLaunch` 到强制改密页（闩锁去重、已在改密页不重复跳）；页面路径常量 `PASSWORD_PAGE_PATH`（`/pages/password/index`）定义在 `config/routes.ts`（`stores/user.ts` 只是 re-export） |
| `utils/password.ts` | `meetsComplexity(password)`（≥ 8 位且含字母、数字、符号）、`PASSWORD_COMPLEXITY_MSG`——改密页预检与 Mock 共用，与后端 `ValidatePasswordComplexity` 同一规则 |
| `config/helpTexts.ts` | `INDEX_HELP`、`LOGIN_HELP`、`APPS_HELP`、`MINE_HELP`、`ANNOUNCEMENT_HELP`、`DOC_HELP`、`WEBVIEW_HELP`（值由 `MOCK_ENABLED` 守卫，生产为 null） |
| `config/version.ts` | `APP_VERSION`（与 `static/changelog.md` 最新条目同步） |
| `config/brand.ts` | `APP_NAME` |
| `composables/useTheme.ts` | `useTheme`（`themeClass`、`elderMode`、`setElderMode` 等） |

## 启动认证闸门（utils/authGate.ts）

`App.onLaunch` 的 `startAuthBootstrap()` 是异步的，首个页面的 `onLoad` / `onShow` 与首屏请求会先于它完成（spec §6.3「启动期竞态收口」）。`utils/authGate.ts` 是零依赖叶子模块（它自己不 import 任何模块；`moduleGraph.test.ts` MG-002 守护的是 `api/`、`utils/` 的传递依赖不触及 `stores/`、`pages/`、`bootstrap/`、`composables/`），把「引导进行中」这个信号提供给请求层与页面：

| 项 | 行为 |
|---|---|
| 开关 | `startAuthBootstrap()` 开始时 `beginAuthGate()`，`finally` 里 `endAuthGate()`——成功、失败、提前 return 都放行；重复调用返回同一个 Promise，不重复开闸 |
| `waitAuthGate()` | 无引导在跑（单测直接挂载页面、引导已结束）立即返回 `false`；有引导则等它结束再返回 `true` |
| adapter 的冷启动闸门等待 | `request()` 开头：非 Basic 端点 + 未显式带 `Authorization` + 本地无 token，三者同时满足才 `await waitAuthGate()`。放行后有 token → 注入 Bearer 正常发出；等待过且仍无 token → 静默抛 401（`未登录`），不 toast、不 `reLaunch`——跳登录页由启动引导负责 |
| 不等待的请求 | Basic 端点（login / methods / config）、已显式带 `Authorization`、本地已有 token 的请求 |
| 其他调用点 | `pages/webview/index.vue` 的 `onLoad`（按登录态分支的范例）、`stores/user.ts` 的 `logout()`、登录页 `useLoginActions` 的登录动作（与后台引导串行，防并发登录互相覆盖 token）、`tracker/tracker.ts` 的 flush（无 token 先等，冷启动的 launch / 首屏 PV 不被当作未登录丢弃） |
| 与 401 单飞刷新的分工 | 闸门只管冷启动抢跑（引导完成前不发无凭据的业务请求）；运行中 token 过期仍走 401 单飞刷新 |

页面侧的写法（不自建登录初始化、何时 `await waitAuthGate()`）见 [minigram-page-development-guide](../../fe-miniapp/references/minigram-page-development-guide.md) 第 4 步「写页面」。

## 构建模式与 env 矩阵

| 命令 | mode | Mock | 用途 |
|---|---|---|---|
| `dev:h5` / `dev:mp-weixin` | development | **开**（`.env.development`） | 日常开发（Mock 演示，无需后端） |
| `build:h5:proto` / `build:mp-weixin:proto` | prototype | **开**（`.env.prototype`） | 原型演示包 |
| `build:h5` / `build:mp-weixin` | production | **关**（`.env.production`，`.env` 默认亦关） | 生产发布 |

| 文件 | Mock | 凭据 |
|---|---|---|
| `.env` | 关（`VITE_MOCK_ENABLED=false`） | `VITE_API_TARGET` / `VITE_APP_KEY` / `VITE_APP_SECRET` 留空 |
| `.env.development` | 开 | 演示凭据 + `VITE_API_TARGET=http://localhost:5000`（创建项目时由 `--api-target` 替换） |
| `.env.prototype` | 开 | 演示凭据 |
| `.env.production` | 关 | 留空，由构建环境注入 |
| `.env.development.local` / `.env.production.local`（不入库） | 按所写值 | 连真实后端时在此覆盖同 mode 的 `.env.development` / `.env.production`。**不要用 `.env.local`**：Vite 先加载它再加载 `.env.[mode]`，mode 文件已定义全部四个键，会被盖掉 |

- **规范豁免**：通用 env 矩阵默认 `.env.development` 连真实 API；本工程有意开启 Mock——App 端日常开发以前端独立联调为主。这是本工程对通用矩阵的唯一显式偏离。
- **发布检查**：构建命令不带 `:proto`（`--mode prototype` 产出全 Mock 演示包）；生产构建且 Mock 关闭时 `vite.config.ts` 里内联的 `mockDataStripPlugin()` 把 `/mock/data/` 导入替换为空桩（每个具名导出的桩是 `{}`——没有跟 Web 工程的「按原导出形状生成」），Mock 代码被 tree-shaking 移除。
- 凭据分层：演示凭据只落 `.env.development` / `.env.prototype`；`.env` 与 `.env.production` 留空，未注入即构建会被 `build-guards` 在构建期拒绝并点名缺哪几个变量（刻意让配置缺失显性化）；无后端的演示包走 `:proto` 脚本。

## 微信端配置

| 项 | 说明 |
|---|---|
| AppID | `src/manifest.json` 的 `mp-weixin.appid`（模板留空，发布前填入小程序的 AppID） |
| 调试 | `npm run dev:mp-weixin` 产出 `dist/dev/mp-weixin/`，用微信开发者工具「导入项目」选择该目录 |
| 业务域名 | web-view 只能打开小程序后台「业务域名」里配置过的 https 域名（微信平台限制，发布前配好）。工程内**没有**域名白名单：web-view 页只收 `?app_id=`，地址由 `utils/appJump.ts` 的 `resolveWebviewUrl` 从门户应用数据（`home/init` 下发、管理后台维护）反查，查无此 id / 非 Web 类型 / 非 https 一律拒绝。运营新增外部链接只需在后台门户应用里登记，不改代码 |
| 手机号授权 | `getPhoneNumber` 为微信小程序专属能力，其他平台不渲染绑定入口 |
