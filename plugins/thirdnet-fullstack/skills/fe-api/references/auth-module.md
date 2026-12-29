# 认证模块完整实现

> 何时需要读：当你要新增/修改认证模块、排查 401 刷新死循环，或从 IdentityServer 写法迁移时再读。普通业务 API 模块无需读。
> 名称、路径与端点均取自模板（以模板实际为准）：管理后台 `frontend/web/src/api/`，小程序 `frontend/minigram/src/api/`。

认证模块同样采用策略工厂模式和文件拆分。两个工程各有一份，登录方式不同：

| 工程 | 登录 / 刷新端点 | 应用身份 | 用户令牌 |
|---|---|---|---|
| 管理后台（web） | `POST /api/manager/auth/public-login`、`POST /api/manager/auth/public-refresh` | `client_id` 放在登录请求体（公开的应用标识，**不是密钥**）；缺省用服务端 `PublicAuth:DefaultClientId` | Bearer JWT |
| 小程序 | `POST /api/app/auth/login`、`POST /api/app/auth/refresh` | AppBasic 签名头 `Authorization: Basic base64(appkey:Base64(HMAC-SM3(path+query)))`，由 `adapter.uni.ts` 的 `isBasicEndpoint(url)` 自动注入，模块内不手写 | Bearer JWT（`user_type=miniapp`） |

后端的机对机登录 `POST /api/manager/auth/login` / `auth/refresh` 要求管理员 Basic 签名，Web 前端**不走**它们（端点全表与 App 用户认证体系见 `be-auth`）。两个工程的请求体都是普通 JSON，**不是** IdentityServer 的 `URLSearchParams` / `grant_type` / form-urlencoded。

## 管理后台（web）

文件：`api/types/auth.ts`（类型）、`api/interfaces/auth.ts`（契约，并重导出类型）、`api/modules/manager/auth.ts`（Real + 工厂 + 单例）、`mock/api/manager/auth.ts`（Mock 实现）、`mock/data/manager/auth.ts`（`mockCurrentUser`、`mockMenuTree`——由 `menu.ts` 的 `mockMenuList` 投影而来，侧边栏与动态路由读的就是它；新增模块要同步哪些模板 Mock 数据见 `flow-frontend` 的 [mock-sync-checklist](../../flow-frontend/references/mock-sync-checklist.md)）。

Token 工具 `src/utils/token.ts`：`sessionStorage`，键名取自 `@/constants/storage-keys` 的 `STORAGE_KEYS`；导出 `getToken` / `setToken` / `getRefreshToken` / `setRefreshToken` / `clearToken`，以及需改密标记的 `setMustChangePwd` / `getMustChangePwd`（登录响应 `must_change_password=true` 时写入，改密成功后清除；刷新浏览器后路由守卫靠它拦住未改密用户）。

**`api/interfaces/auth.ts`**（节选）：

```typescript
export interface IAuthApi {
  login(params: LoginParams): Promise<TokenResponse>
  refreshToken(refresh_token: string): Promise<TokenResponse>
  reissueSelf(): Promise<TokenResponse>
  getCurrentUser(): Promise<CurrentUserResponse>
  logout(): Promise<void>
  changePassword(params: ChangePasswordParams): Promise<void>
  updateProfile(params: UpdateProfileParams): Promise<void>
  getCaptchaStatus(): Promise<CaptchaStatusResponse>
  getCaptcha(): Promise<CaptchaResponse>
}
```

| 方法 | 请求 | 说明 |
|---|---|---|
| `login` | `POST /api/manager/auth/public-login` | `LoginParams`：`user_name`、`password`、可选 `captcha_id` / `captcha_code`（系统启用验证码时必填）、`scope`；配置了 `AUTH_CLIENT_ID` 才附带 `client_id` |
| `refreshToken` | `POST /api/manager/auth/public-refresh` | body `{ refresh_token }` |
| `reissueSelf` | `POST /api/manager/auth/reissue` | 无密码重签自己的令牌（自改角色 / 资料后调用，再 `reloadUserInfo`） |
| `getCurrentUser` | `GET /api/manager/auth/info` | 用户 + 权限 + 菜单树 |
| `logout` | `POST /api/manager/auth/logout` | — |
| `changePassword` | `POST /api/manager/user/password` | `ChangePasswordParams`：`old_password`、`new_password`；成功无返回（不带回令牌，强制改密场景由登录页用新密码自动重登）；系统配置 `password_allow_reuse=false` 时新密码与旧密码相同 → 400 `password_reused`（后端文案经适配器 toast） |
| `updateProfile` | `POST /api/manager/user/profile` | — |
| `getCaptchaStatus` / `getCaptcha` | `GET /api/manager/auth/captcha-status`、`GET /api/manager/auth/captcha` | 匿名端点 |

`TokenResponse`：`access_token`、`refresh_token`、`must_change_password`（首次登录或密码过期时为 `true`）。需改密令牌（access / refresh 均签发 `pwd_change_required` 声明）除 `changePassword` / `logout` / `login` / `refresh` 外的端点一律 403 `password_change_required`（规则见 `be-auth`「需改密令牌服务端强制」）。

**`api/modules/manager/auth.ts`** — Real 实现节选（工厂函数与模块单例同普通模块）：

```typescript
import { request } from '@/api/request'
import { MOCK_ENABLED, AUTH_CLIENT_ID } from '@/config'
import type { IAuthApi, LoginParams, TokenResponse } from '@/api/interfaces/auth'
import { MockAuthApi } from '@/mock/api/manager/auth'

class RealAuthApi implements IAuthApi {
  /** 用户登录（公开直登接口，无需 Basic 签名；client_id 可选，缺省走服务端配置默认值） */
  async login(params: LoginParams): Promise<TokenResponse> {
    return request<TokenResponse>({
      url: '/api/manager/auth/public-login',
      method: 'POST',
      // client_id 是公开应用标识（非密钥）；配置了才携带，留空由服务端默认值兜底
      data: AUTH_CLIENT_ID ? { ...params, client_id: AUTH_CLIENT_ID } : params,
      // 登录失败 (401) 是凭据错误，不应触发 token 刷新循环
      skipAuthRefresh: true,
    })
  }

  /** 刷新 Token（公开刷新接口；令牌安全由 refresh_token 本身保证） */
  async refreshToken(refresh_token: string): Promise<TokenResponse> {
    return request<TokenResponse>({
      url: '/api/manager/auth/public-refresh',
      method: 'POST',
      data: { refresh_token },
      // 刷新接口自身 401 表示 refresh_token 也过期了，应当跳登录而不是再次刷新
      skipAuthRefresh: true,
    })
  }

  // getCurrentUser / reissueSelf / logout / changePassword / updateProfile / getCaptchaStatus / getCaptcha 略
}

export function createAuthApi(): IAuthApi {
  return MOCK_ENABLED ? new MockAuthApi() : new RealAuthApi()
}

export const authApi = createAuthApi()
```

**要点**：
- `login` / `refreshToken` 必须设 `skipAuthRefresh: true`——否则 401 会触发「刷新 → 再 401 → 再刷新」死循环
- `client_id` 来自 `.env` 的 `VITE_AUTH_CLIENT_ID`（`@/config` 的 `AUTH_CLIENT_ID`），是公开标识，可以进前端包
- Mock 实现与 Real 同接口，不校验凭据，直接返回固定 token（开发阶段无需真实账号）
- 强制改密：`must_change_password=true` 时登录页弹强制改密弹窗（`layouts/components/ChangePasswordDialog.vue` 的 `forceMode`，底部按钮为「返回登录」）；点「返回登录」**先调 `logout` 作废服务端令牌**再清本地（`logout` 正是后端为此设的白名单端点；登出失败也以本地清理为准，不提示）；提交 `changePassword` 成功后用新密码自动重登换得无声明令牌，再进入应用

## 小程序

文件：`api/types/auth.ts`（类型）、`api/interfaces/authApi.ts`（契约）、`api/modules/authApi.ts`（Real + 工厂 + 单例 `authApi`）、`mock/api/authApi.ts`、`mock/data/auth.ts`。

Token 工具 `src/utils/token.ts`：微信端用 `uni.getStorageSync` / `uni.setStorageSync` / `uni.removeStorageSync`，H5 端用 `localStorage`（按 `utils/platform.ts` 的 `isWeixinMp()` 运行时分支）；导出 `getToken` / `setToken` / `getRefreshToken` / `setRefreshToken` / `clearToken`，以及凭据代际 `getAuthEpoch`（每次写入 / 清除令牌递增，适配器据此识别刷新在途期间本地凭据已被登出、换账号或另一次登录改写）。

**`api/interfaces/authApi.ts`**（节选）：

```typescript
export interface IAuthApi {
  /** 通用登录：method 为 wechat_openid（静默）/ password（账号密码） */
  login(method: LoginMethod, credential: LoginCredential): Promise<LoginResult>
  /** 刷新 token（refresh_token 单次失效） */
  refresh(refreshToken: string): Promise<LoginResult>
  /** 绑定手机号（Bearer 端点；响应统一重签发 token） */
  bindPhone(source: BindPhoneSource, phoneCode: string): Promise<BindPhoneResult>
  /** 防暴破验证码（匿名只读端点） */
  captcha(): Promise<CaptchaResult>
  /** 应用启用的登录方式（登录前调用） */
  loginMethods(): Promise<LoginMethodsResult>
}
```

| 方法 | 请求 | 说明 |
|---|---|---|
| `login` | `POST /api/app/auth/login` | body `{ method, credential }`；password 方式连续失败 ≥3 次后须带 `captcha_id` / `captcha_code`（错误码 `captcha_required` / `captcha_invalid`） |
| `refresh` | `POST /api/app/auth/refresh` | body `{ refresh_token }` |
| `bindPhone` | `POST /api/app/auth/bind_phone` | body `{ source, credential }`（`credential` 为手机号授权码字符串） |
| `captcha` | `GET /api/app/auth/captcha` | 匿名端点，不在签名清单 |
| `loginMethods` | `GET /api/app/auth/methods` | AppBasic 签名端点 |

`userApi`（`api/modules/userApi.ts`，同为内置契约模块，接口 `IUserApi`，Bearer 端点 `/api/app/user/*`）：`profile()` / `logout()` / `changePassword(params): Promise<LoginResult>` → `POST /api/app/user/password`（`old_password` / `new_password` / 可选 `captcha_id` / `captcha_code`；`silent: true`，错误由强制改密页统一弹出）。成功响应为重签的令牌对（与登录同构，`must_change_password` 恒 `false`），覆盖本地令牌后继续使用；系统配置 `app_password_allow_reuse=false` 时新密码与旧密码相同 → 400 `password_reused`。这三个端点都是需改密令牌白名单；其余登录后端点在强制改密期间返回 403 `password_change_required`，由 `adapter.uni.ts` 统一 `reLaunch` 到强制改密页 `pages/password/index`。

**要点**：
- `login` / `refresh` / `loginMethods` 设 `skipAuthRefresh: true`：它们的 401 是凭据 / 应用认证错误，不触发刷新链
- 登录前端点的 AppBasic 签名、401 单飞刷新、刷新失败后的 `clearToken` + `uni.reLaunch` 回登录页，全部在 `src/api/adapter.uni.ts` 内实现，业务模块不感知（要点见 [adapter-implementation.md](adapter-implementation.md)）
- 适配层把后端 `{ message, error }` 透传为 `ApiError { status, message, code? }`，登录页据 `code === 'captcha_required'` 展示验证码区块
- 页面与业务代码只调 `authApi` / `userStore`，不直接拼接 `Authorization` 头
