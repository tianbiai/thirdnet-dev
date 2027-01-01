# 小程序页面开发指南（minigram-page-development-guide）

> 何时需要读：在小程序模板里新增页面、新增契约模块、接埋点或调样式时。以「新增一个业务页面」为主线；底本：模板 `frontend/minigram/spec.md` §3、§6、§7、§10 与附录 D，标准参考页 `src/pages/announcement/list.vue`。名称与路径以模板实际为准。

## 新增一个业务页面：九步

1. **先写页面规格**：`specs/{页面名}.md`（用 `flow-frontend` 的页面规格模板）。模板是 spec 先行、代码随后。

2. **注册路由与页面名**
   - `src/pages.json` 增加页面条目（`path` 形如 `pages/{name}/index`）。
   - 同步 `src/tracker/pageTitles.ts` 的 `PAGE_TITLES`（路由 → 名称，与 `pages.json` 同源维护；漏了 PV 事件就没有 `page_title`）。
   - 需要帮助文案时加到 `src/config/helpTexts.ts` 并导出 `XXX_HELP` 常量（值用 `MOCK_ENABLED` 守卫，生产为 null）；页面里用 `v-if="XXX_HELP"` 控制帮助入口，不要在页面直接写 `MOCK_ENABLED` 或文案字面量，生产构建剥离。

3. **API 五件套**：`api/types/{e}.ts`、`api/interfaces/{e}Api.ts`、`api/modules/{e}Api.ts`、`mock/api/{e}Api.ts`、`mock/data/{e}.ts`；URL 前缀 `/api/app`。
   - 业务端点**一律 POST + JSON body**，列表与详情也是（如 `POST /api/app/announcement/list`、`/detail`）。
   - 只有登录前可调的端点才由 `adapter.uni.ts` 自动加 AppBasic 签名；新增这类端点要同步 `isBasicEndpoint`。

4. **写页面**：`src/pages/{name}/index.vue`，`<script setup lang="ts">`，节点顺序 `script → template → style`；只用 `uni.*` API（不碰 `window` / `document`）。
   - 尺寸用 `rpx`；颜色**只用 `--tn-*` token**（`var(--tn-border)` 等），禁硬编码色值——双主题与适老化靠 token 生效。
   - 字号写 `calc(28rpx * var(--tn-font-scale))`，适老缩放才会生效。
   - **首屏要多块数据时用一个聚合接口**：门户首页的 `home/init` 是范本（App 冷启动仅此一个业务请求，见 framework-guide 手册 [minigram-template.md](../../framework-guide/references/minigram-template.md) 的 `portal.ts`）。互不依赖的请求用 `Promise.all` 并行；portal / user store 里已有的数据不再请求。规则见 `flow-frontend`「接口调用与加载」。
   - **不在页面里自己做登录初始化**：不新增 `usePageInit` 之类的页面级封装，不在页面里直接调 `uni.login`。`App.onLaunch` 的 `startAuthBootstrap()` 是异步的，首个页面的 `onLoad` / `onShow` 会先于它执行，此时 store 的 `loggedIn` 恒为 `false`；模板用 `utils/authGate.ts` 的认证闸门收口——`request()` 对无凭据的业务请求会先等引导结束再发出，所以业务代码照常调 API，不要抢跑、不要自己补登录。
   - 页面确实要在发请求前按登录态分支时（深链直达的页面、web-view 包装页这类），先 `const waited = await waitAuthGate()`，再读 token / user store；`waited` 为 `true` 且仍无 token，表示启动引导已接管跳登录页，页面静默返回，不重复 toast / `reLaunch`（范例：`src/pages/webview/index.vue` 的 `onLoad`）。认证闸门与运行时 401 单飞刷新是两件事：闸门管冷启动抢跑，401 刷新管运行中 token 过期。

   参考页的样式写法：

   ```scss
   .card {
     padding: 24rpx 24rpx;
     border: 1rpx solid var(--tn-border);
     border-radius: 20rpx;
   }
   .title { font-size: calc(28rpx * var(--tn-font-scale)); }
   ```

5. **导航**：普通页 `uni.navigateTo`；登录完成 / 登出 / 会话失效用 `uni.reLaunch`（清页面栈）；tabBar 页（首页、我的）用 `uni.switchTab`。跳转失败给 `uni.showToast` 兜底，不留死按钮。

6. **埋点**
   - PV 由全局 mixin 自动采集（`page_view` 带 `page_title`，名称来自 `tracker/pageTitles.ts`），页面不用手报。
   - 业务点击用 `trackEvent('app_click', { app_id, … })`。
   - **不在业务代码里直接请求 `track/batch`**（tracker 直发 `uni.request`，豁免 401 刷新链）。

7. **按钮**：API 调用按钮 Loading + disabled 绑**同一个**变量，`try/finally` 恢复（参考页的 `loading`：加载中早退，空态与加载态分离）。

8. **测试**：生成的项目不带测试基建（`create-thirdnet-uniapp` 0.0.11 起 `package.json` 只有 dev / build / `:proto` / type-check；守护测试只在框架仓参考工程）。要给新页面写单测，先在项目里自行接入 Vitest + happy-dom + `@vue/test-utils`（参考工程的 `vitest.config.ts` 可照抄），测试放 `src/__tests__/{页面名}.test.ts`；`uni` 全局在测试内按需 mock，不引全局 polyfill。

9. **发布检查**：构建命令不带 `:proto`；生产凭据由构建环境注入；`.env` 与 `.env.production` 保持凭据留空。

标准参考页 `src/pages/announcement/list.vue`：`onShow` 触发首屏加载、`onReachBottom` 滚动分页（`loading` / `hasMore` 双判断）、`computed` 空态、跳详情 `navigateTo` 带 `fail` 兜底。

## 契约层落点（小程序布局）

| 文件 | 路径 | 说明 |
|---|---|---|
| 类型 | `api/types/{e}.ts` | 出入参 interface / enum |
| 契约 | `api/interfaces/{e}Api.ts` | `I{Entity}Api` |
| Real + 工厂 | `api/modules/{e}Api.ts` | `Real{Entity}Api` + `create{Entity}Api()` + 单例 `{e}Api` |
| Mock 实现 | `mock/api/{e}Api.ts` | `Mock{Entity}Api`，数据取自 `mock/data/` |
| Mock 数据 | `mock/data/{e}.ts` | 纯数据导出 |

types 与 mock-data 层用 `{e}.ts`、契约与实现层用 `{e}Api.ts` 是既有历史约定，新模块照做。时间字段是 `yyyy-MM-dd HH:mm:ss` 字符串（非 ISO 8601），展示用 `utils/datetime.ts` 的 `formatMonthDay` / `formatDateTime`。后端错误码经 `ApiError.code` 透传（如 `captcha_required`），页面按 `code` 分支而不是按提示文案。

## 约束清单（spec 附录 D）

| 编号 | 约束 |
|---|---|
| D1 凭据安全 | 密码永不落存储；token 仅存 `app:token` / `app:refresh_token`；secret 只用于无 token 端点签名；本地不留账号历史 |
| D2 请求纪律 | 仅 GET / POST、snake_case、无信封、错误走状态码；portal 5 分钟节流 |
| D3 双端兼容 | `uni.xxx` 优先于 window / document；平台分支优先条件编译（H5 专有 DOM 操作用 `#ifdef H5` + 运行时守卫共存） |
| D4 容错降级 | portal 失败回退并静默重试；退出登录无论服务端成败必清本地会话 |
| D5 外部输入校验 | web-view 页不接收 url 参数：只收 `?app_id=`，经 `utils/appJump.resolveWebviewUrl` 从门户应用数据反查，命中 https 地址才渲染，否则 toast + 返回（无域名白名单） |
| D6 埋点 SDK | 队列上限 100、30s 定时批量 + onHide flush、会话 30 分钟滚动、`track/batch` 自身豁免错误上报、单批 ≤ 50 且 at-most-once 不重试、`launch` 只在 onLaunch 记一次、无 token / Mock 模式整体 no-op |

## 防回归锚点（spec §10 Review Focus）

> 锚定测试只存在于模板源码仓库（`src/__tests__/` 不随脚手架包分发，生成的项目里没有）。在模板源码仓库里改动下列区域时，先跑对应锚定测试再改；在生成的项目里改动时，按「一句话」列的行为描述做回归（可自行在 `src/__tests__/` 下补测试）。

| 焦点 | 一句话 | 锚定测试（`src/__tests__/`） |
|---|---|---|
| #1 | `phone_bound=true` 绝不渲染 `getPhoneNumber`（收费组件至多一次） | `loginPage.test.ts` LP-001 / LP-002 |
| #2 | 401 单飞刷新：并发只发一次 refresh，成功后重放队列 | `adapter.test.ts` |
| #4 | token 双端存取分支（`UNI_PLATFORM` 运行时等价条件编译） | `token.test.ts` TK-004 |
| #5 | refresh 自身 401 不递归 → `clearToken` + `reLaunch` 登录页 | `adapter.test.ts` |
| #6 | 手动主题值覆盖系统变化（仅 system 模式跟随） | `themeStore.test.ts` TH-002 |
| #7 | 协议未勾选 → 确认框点「确定」自动勾选并放行本次登录；点「取消」不发登录请求 | `loginPage.test.ts` LP-027 / 028 / 032 / 033 / 036 |
| #8 | 绑定手机号入口仅在应用启用 `wechat_phone` 时存在，且仅微信小程序端渲染（`getPhoneNumber` 为微信专属能力，其他平台不产生授权码） | `minePage.test.ts` MINE-004~008、`homePage.test.ts` HOME-008/009、`userStore.test.ts` US-006 |
| B7 | web-view 取址只走 `app_id` 反查：伪造 id / 非 Web 类型 / 无地址 / 非 https 一律拒绝（`evil.com\.example.com` 这类靠后缀匹配的绕过面已随白名单移除而不存在） | `appJump.test.ts` WV-101~106（原 `webviewAllowlist.test.ts` 已随白名单删除） |
| #12 | 需改密会话**绝不进首页**：密码登录响应 `must_change_password=true`、冷启动 profile 同标志、业务端点 403 `password_change_required`（adapter 兜底、不 toast）三者都 `reLaunch` 改密页；改密成功新令牌落本地并回首页，「退出登录」后下次登录仍须改密 | `loginPage.test.ts` LP-050、`userStore.test.ts` US-020~022 / BS-011~012、`adapter.test.ts` AD-PWD-001~003、`passwordPage.test.ts` PW-001~008、`navigation.test.ts` NV-001~003 |
| #15 | 启动认证时序竞态：冷启动直达业务页不抢跑（无 token 的业务请求等认证闸门再发，放行后仍无 token 静默 401）、不被误踢登录页、不重复提示；闸门成功 / 失败必放行，`startAuthBootstrap` 单飞 | `authGate.test.ts` AG-001~004、`adapter.test.ts` AD-021~024、`webviewPage.test.ts` WV-204~205（spec #15 还覆盖登录页守卫、portal 并发共享、refresh 在途登出等，完整锚定测试见 spec §10） |

## 模板内置模块不要改

9 个内置页面、5 个内置契约模块（`authApi` / `userApi` / `homeApi` / `announcementApi` / `appConfigApi`）、`tracker/`、`bootstrap/`、`api/adapter.uni.ts`、`utils/`、`styles/tokens.ts` 的业务逻辑受保护（见 `fe-miniapp`「核心原则」）；扩展一律新建业务模块与页面。
