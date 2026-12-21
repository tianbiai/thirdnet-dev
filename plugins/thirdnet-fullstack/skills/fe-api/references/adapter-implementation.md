# 请求适配器参考实现

> 何时需要读：当你要实现或修改 `adapter.uni.ts` / `adapter.web.ts`，或排查双平台请求 / 401 跳转问题时再读。日常新建 API 模块无需读。

适配器层实现双平台统一，业务代码只调用 `request<T>()`。Mock 拦截不在适配器层，由策略模式在 API 模块层面处理。两个模板各有一份完整实现（以模板实际为准）：

- 管理后台：`frontend/web/src/api/adapter.ts`（`RequestAdapter` 接口）、`adapter.web.ts`（`AxiosAdapter`）、`request.ts`
- 小程序：`frontend/minigram/src/api/adapter.ts`、`adapter.uni.ts`（`UniAdapter`）、`request.ts`

**接口定义** — `adapter.ts`：
```typescript
interface RequestAdapter {
  request<TResponse>(config: RequestConfig): Promise<TResponse>
}
```

**`adapter.uni.ts`（小程序模板）要点** —— 不要另写简化版，改之前先读模板文件：

| 要点 | 说明 |
|---|---|
| 401 单飞刷新 | 第一个 401 触发刷新（`pendingRequests` 队列），同时到达的其他 401 请求等待同一个刷新结果，成功后重放、失败一并拒绝；避免并发 401 各自刷新，把一次性的 refresh_token 互相作废 |
| 认证端点不刷新 | `skipAuthRefresh: true` 的请求与 AppBasic 签名端点的 401 是凭据 / 应用认证错误，直接抛出，不进刷新链 |
| Basic 端点识别 | `isBasicEndpoint(url)` 命中 `/auth/login`、`/auth/refresh`、`/auth/methods`、`/api/app/config/info`：适配器自动加 `Authorization: Basic base64(appkey:Base64(HMAC-SM3(path+query)))` 与秒级 `timestamp`（appkey / 密钥取 `@/env` 的 `APP_KEY` / `APP_SECRET`）；新增此类端点要同步该函数 |
| `ApiError.code` | 把后端 `{ message, error }` 转成 `ApiError { status, message, code }`，`code` 即后端 `WebApiException` 的 `error`（如 `captcha_required`），供页面按错误码分支 |
| 刷新失败按原因分流 | 只有凭据被服务端明确否定（`isCredentialRejection`：刷新接口 4xx，408 / 429 除外；无 refresh token 视同否定）才登出——先尝试会话自动恢复（`utils/sessionRecoveryRegistry` 取回调，未注册时与恢复上线前一致），不可恢复才 `clearToken()` + `uni.reLaunch` 回登录页（清空页面栈；小程序端无 window / router，不能用 `router.push`）；网络层失败 / 5xx / 408 / 429 属临时故障，保留凭据只提示，下一个请求重新触发刷新 |
| 需改密 403 | 响应 403 且 `code === 'password_change_required'`（需改密令牌访问了非白名单端点）→ `uni.reLaunch` 到强制改密页 `pages/password/index`（页面栈仅本页、无返回路径，不弹 toast，错误继续抛出）；冷启动 `authBootstrap` 按 `store.mustChangePassword` 同样分流到该页。改密走 `userApi.changePassword`（白名单端点），成功后覆盖本地令牌 |
| 平台差异 | `uni.request` 不自动处理 query string，GET 需手动拼接；错误用 `statusCode >= 400` 判断 |

**`adapter.web.ts`（管理后台模板）要点**：`AxiosAdapter` 请求拦截加 `Authorization: bearer {token}`；401 同样单飞刷新（`isRefreshing` 标志，走 `public-refresh`）；凭据端点不注入本地令牌、其 401 不进刷新链：显式 `skipAuthRefresh: true`，或 URL 命中兜底正则 `/\/auth\/(public-)?(login|refresh)(\?|$)/`（`isAuthEndpoint`）——同时覆盖 Basic 版与 Web 实际使用的 `public-login` / `public-refresh`。只匹配旧名会让兜底对现行端点失效（v0.3.19 回归的成因：去 Basic 化后登录请求带上本地旧令牌）。刷新失败按原因分流：凭据被服务端明确否定（`isCredentialRejection`：刷新接口 4xx，408 / 429 除外）才 `clearToken` + 重置 auth store + `router.push('/login')`；无响应 / 5xx / 408 / 429 属临时故障，保留令牌、提示「登录状态刷新失败，请稍后重试」，下一个请求重新触发刷新。登录走 `public-login`，**不做 Basic 签名**。

**统一导出** — `request.ts`（两个工程各一份，只差适配器类；小程序版末尾另有 `export { adapter }`，导出模块级单例）：
```typescript
import { UniAdapter } from './adapter.uni'   // 管理后台模板：import { AxiosAdapter } from './adapter.web'
import type { RequestConfig } from './types/common'

const adapter = new UniAdapter()              // 管理后台模板：const adapter: RequestAdapter = new AxiosAdapter()

export function request<TResponse>(config: RequestConfig): Promise<TResponse> {
  return adapter.request<TResponse>(config)
}
```

小程序工程的 H5 与小程序两个平台都走 `UniAdapter`，不需要条件编译选择适配器。Token 存取同理，各工程一份 `utils/token.ts`：web 用 `sessionStorage`；小程序按运行平台分支——微信端 `uni.getStorageSync` 等，H5 端 `localStorage`（`utils/platform.ts` 的 `isWeixinMp()` 运行时判定）。
