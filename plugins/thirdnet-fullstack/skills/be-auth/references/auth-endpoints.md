# 认证端点与组件速查

> 本文件是 `be-auth`「一、认证」的配套速查：端点表、组件表、验证流程与接口定义。判定规则（前端只走 `public-*`、管理端与 App 双向隔离、API Key 能调哪些接口、需改密令牌的触发 / 拦截 / 解除）在正文，这里只放查得到就行的内容。

## Token 端点（管理端 `/api/manager/auth`）

| 端点 | 方法 | 权限 | 需改密令牌 | 说明 |
|------|------|------|------|------|
| `/api/manager/auth/captcha-status` | GET | AllowAnonymous | 匿名豁免 | 验证码启用状态 |
| `/api/manager/auth/captcha` | GET | AllowAnonymous | 匿名豁免 | 验证码图片 |
| `/api/manager/auth/public-login` | POST | AllowAnonymous | 匿名豁免 | **浏览器直登**（Web 前端唯一登录路径）：`client_id` 取请求体，缺省用 `PublicAuth:DefaultClientId`，须为框架已知应用，否则 400 `invalid_client`；可选 `scope`（逗号分隔）按该应用配置的 scope 白名单严格校验——为空授予默认 `offline_access`，任一项不在白名单 400 `invalid_scope`。校验顺序「验证码 → scope → 账号密码」（WebAPI 0.0.41 起），scope 不合法不进入密码校验、不计入登录失败次数 |
| `/api/manager/auth/public-refresh` | POST | AllowAnonymous | 匿名豁免（声明随新令牌透传） | 公开刷新令牌（令牌安全由 refresh_token 自身保证：签名校验 + jti 一次性消费 + 用户状态 / 失效时间检查；新令牌保持原令牌的 scope，按当前白名单取交集） |
| `/api/manager/auth/login` | POST | `ApplicationSignature`（只认 Basic 应用签名，HMAC-SM3） | 白名单 `[AllowDuringPasswordChange]` | 机对机登录：请求头带 Basic Auth + HMAC-SM3 签名。**登录令牌不是凭据**——带管理端令牌或小程序令牌调它是 401（WebAPI 0.0.41 起；0.0.39 及更早类上是不带参数的 `[Authorize]`，管理端令牌也能换到令牌） |
| `/api/manager/auth/refresh` | POST | `ApplicationSignature`（只认 Basic 应用签名，HMAC-SM3） | 白名单（声明自旧令牌透传） | 机对机刷新，行为与 `public-refresh` 一致；同样只认应用签名，带令牌调是 401 |
| `/api/manager/auth/info` | GET | `ManagerUser`（JWT） | 403 `password_change_required` | 当前用户 + 权限 + 菜单树 |
| `/api/manager/auth/logout` | POST | `ManagerUser`（JWT） | 白名单 `[AllowDuringPasswordChange]` | 登出（写令牌失效时间） |
| `/api/manager/auth/reissue` | POST | `ManagerUser`（JWT） | 403 `password_change_required` | 无密码重签自己的令牌（自改角色后立即生效，前端随即重建动态路由） |

登录 / 刷新响应（`TokenMap`）：`{ "access_token": "...", "refresh_token": "...", "must_change_password": false }`——`password_changed_time` 为 null（首次登录 / 管理员重置后）或密码超过 `password_expiry_days` 天（0 = 不过期）时，登录响应的 `must_change_password` 为 `true`，此时 access + refresh 均携带 `pwd_change_required` 声明（常量 `UserClaimTypes.PasswordChangeRequired`），除白名单端点外一律 403 `password_change_required`；refresh 自旧令牌透传该声明，而刷新响应的 `must_change_password` 仍为 `false`——判断令牌是否受限不能只看这个字段，要按 403 错误码分流；仅改密成功后重新登录才解除。没有 `expires_in` 字段；refresh_token 一次性，使用后失效。登录后端点里另有白名单 `POST /api/manager/user/password`（自助改密）。

> 操作日志口径：登录端点标 `[OperLog(RecordResponse = false, RecordFailure = true)]`——令牌不落日志载荷（持日志查看权限的账号不得取到他人有效令牌），登录失败也落审计（`status=Fail` + 失败原因）。签发令牌、密钥或返回敏感信息的端点一律 `RecordResponse = false`（详见 be-api「权限 + 操作日志组合」）。

## HttpContext 用户信息

| 方法 | 说明 |
|-----|------|
| `User.FindFirst("user_id")?.Value` | 用户 ID（long） |
| `User.FindFirst("user_type")?.Value` | 用户域（管理员固定 `admin`，小程序为 `miniapp`） |
| `User.FindFirst("dept_id")?.Value` | 用户部门 ID |
| `User.FindFirst("admin_roles")?.Value` | 角色标识（逗号分隔） |
| `User.FindFirst("name")?.Value` | 用户名 |
| `User.FindFirst("pwd_change_required")` | 需改密声明（`UserClaimTypes.PasswordChangeRequired`）：存在即表示令牌受限，取值不参与判定；拦截由框架守卫全局完成，业务代码一般无需读它 |
| `HttpContext.GetCurrentClientId()` | 客户端应用 ID |
| `HttpContext.User.Identity?.IsAuthenticated` | 是否已认证 |

## API Key 认证：验证流程与组件

验证流程：

```
请求 Authorization: Bearer sk-…
  → ApiKeyAuthenticationHandler（Scheme: "ApiKey"）
  → IApiKeyValidator.ValidateAsync(明文Key)
  → CachedApiKeyValidator（Admin 层实现）
      → SHA256 哈希明文 Key
      → ApiKeyCache.GetByHash(哈希值)
      → Redis 查找（未命中 → DB 回退 SQL 查 admin.t_sys_api_key）
      → 检查 status（0=启用）+ expires_at（未过期）
      → 解析 scopes（逗号分隔；按与保存时相同的口径归一化——去首尾空白、去空项、去重，
        库里存量数据带的空格不影响 scope 匹配）
  → 验证通过：创建 ClaimsIdentity（client_id + scope Claims）
  → 验证失败：返回 null → 401
```

| 组件 | 命名空间 | 说明 |
|------|---------|------|
| `IApiKeyValidator` | `ThirdNet.Vibe.WebAPI` | 验证接口：`ValidateAsync(apiKeyPlain) -> ApiKeyValidationResult?` |
| `DefaultApiKeyValidator` | `ThirdNet.Vibe.WebAPI` | 框架默认实现（no-op，始终返回 null） |
| `CachedApiKeyValidator` | `{ProjectName}.Cache.Auth` | Admin 层实现：SHA256 哈希 → Redis 缓存 → DB 回退 |
| `ApiKeyCache` | `{ProjectName}.Cache.Domain` | 缓存域：key `admin.apikey.hash.{hash[:16]}`，TTL 8h |
| `ApiKeyAuthenticationHandler` | `ThirdNet.Vibe.WebAPI` | 认证处理器（Scheme "ApiKey"，从 `Authorization: Bearer sk-…` 取 Key） |

注册（`CachedApiKeyValidator` 的覆盖在 `AddAdminCacheServices` 里——Admin 模板 0.0.85 / Service 模板 0.0.69 起两个宿主同样生效，项目 Startup 不用再写）：

```csharp
services.AddAdminCacheServices();  // 注册 ApiKeyCache（Singleton），并把 IApiKeyValidator 替换为 CachedApiKeyValidator
// 更早的 Service 模板（0.0.68 及更早）才要自己补这一行：
// services.AddSingleton<IApiKeyValidator>(sp => sp.GetRequiredService<CachedApiKeyValidator>());
```

## IAccountValidator 与 ICheckClient

`IAccountValidator` 验证用户账号密码并返回自定义 Claims：

```csharp
namespace ThirdNet.Vibe.WebAPI
{
    public interface IAccountValidator
    {
        Task<List<Claim>> Validate(string account, string password);

        /// <summary>
        /// 按 userId 构建 JWT Claims（不校验密码），用于无密码重签 token（自改角色后刷新 claims）
        /// </summary>
        Task<List<Claim>> BuildClaimsAsync(long userId);
    }
}
```

Admin 项目中的 `AdminAccountValidator` 查询 `AdminDbContext`，用 PBKDF2 验证密码，含账户锁定和原子 SQL 操作：

- 注入 `IDbContextFactory<AdminDbContext>`、`IPasswordHasher`、`ConfigCache`、`UserCache`、`RoleCache`、`ILogger`
- 通过 `ConfigCache` 读取锁定策略配置（`MaxLoginAttempts` 默认 5、`LockoutDurationHours` 默认 12、`ShowLoginErrorDetail`）
- 查 `SysUsers` → 校验 `status`（禁用抛错）→ 检查账户锁定状态
- 用 `IPasswordHasher.Verify` 校验密码；失败时**原子递增**失败次数（防并发竞态），达上限抛锁定错误；成功时**原子重置**
- 从 `UserCache`/`RoleCache` 查用户关联的启用角色 key 集合
- 构造 Claims：`user_id`、`user_type=admin`（`UserClaimTypes.UserType`，与 miniapp 域隔离的关键声明）、`dept_id`、`admin_roles`（逗号分隔）、`name`
- `BuildClaimsAsync(long userId)`：不校验密码，按 userId 重建同一套 Claims——供 `POST /api/manager/auth/reissue` 无密码重签自己的令牌（用户自改角色后令牌立即反映新角色）；Admin 的 `AdminAccountValidator` 已覆写，框架默认实现抛 `NotSupportedException`。需改密声明（`pwd_change_required`）**不在**其产物里——Admin 服务层的 `Login` 与 `ReissueSelfTokenAsync` 按 DB 现值（`SecurityHelper.MustChangePassword`）计算后追加（见正文「需改密令牌服务端强制」）

> 完整源码（含 `AtomicIncrementFailedAttempts`/`AtomicResetFailedAttempts` 等原子 SQL）见生成项目 `Admin/{ProjectName}.Admin.APIService/Auth/AdminAccountValidator.cs`。上例用到的 `SystemConfigKeys`（`{ProjectName}.Common.Constants`）对应 `t_sys_config.config_key`，避免硬编码字符串；本处相关键：`MaxLoginAttempts`（默认 5）、`LockoutDurationHours`（默认 12）、`ShowLoginErrorDetail`，经 `ConfigCache.GetConfigInt/GetConfigBool` 读取，完整键清单见 framework-guide 手册的 [admin-template.md](../../framework-guide/references/admin-template.md)「分页 / 常量」。

`ICheckClient` 验证 Basic 认证中的客户端应用，框架提供 `DefaultCheckClient` 默认实现（从配置库验证应用信息，支持两种 Basic 认证方式）；自定义场景（特殊客户端验证逻辑）可实现此接口：

```csharp
public interface ICheckClient
{
    Task<bool> Check(string name, string password, HttpRequest request);
}
```

## Token 过期检查（失效链路）的组件

| 组件 | 角色 |
|------|------|
| `AccountTokenCheckMiddleware` | 每次请求比对 Token 的 `nbf`（签发时间）与缓存中的失效时间；若失效时间更新则抛 `WebApiException(Unauthorized, "token_need_change")`。 |
| `IGetAccountTokenKey` / `AccountTokenKeyProvider` | 从 `HttpContext` 生成失效缓存的 key 段 `{userType}.{userId}`。框架默认的 `DefaultGetAccountTokenKey` 按用户名取键；Admin 与 Service 都注册模板生成层的 `AccountTokenKeyProvider`（`{ProjectName}.Common.Auth`）。 |
| `IAccountTokenTimeCache` | 存取失效时间戳。框架默认的 `DefaultAccountTokenTimeCache` 恒返回未命中（失效检查永不生效）；Admin 与 Service 都经 `AddAdminCacheServices()` 换成模板生成层的 `TokenCache`（见 framework-guide 手册 [backend-framework.md](../../framework-guide/references/backend-framework.md)「可复用扩展点」）。 |

## App 端：微信服务端统一出口与认证 / 用户端点

`IWeChatClient`（`Services/AppAuth/IWeChatClient.cs` / `WeChatClient.cs`）的三个方法，调用方是 `WeChatOpenidHandler` 与 `AppPhoneService`：

| 方法 | 微信接口 | 用途 |
|------|---------|------|
| `Code2SessionAsync(appid, secret, jsCode)` | `GET sns/jscode2session` | `js_code` 换 openid / unionid（unionid 仅在满足开放平台绑定条件时返回）——微信静默登录 |
| `GetStableAccessTokenAsync(appid, secret)` | `POST cgi-bin/stable_token` | 稳定 access_token，按 appid 走 Redis 缓存（规则见下表） |
| `GetPhoneNumberAsync(appid, secret, phoneCode)` | `POST wxa/business/getuserphonenumber` | `phone_code` 换手机号明文；内部自动取 access_token，带 40001 / 42001 强刷重试——绑定手机号（`auth/bind_phone`） |

| 约定 | 内容 |
|------|------|
| appid / secret 来源 | 由调用方从 `t_app.channel_config` 解密后传入（`WeChatMpCredential.Resolve(app)`，SM4 密文的 `{appid, secret}`），`IWeChatClient` 不持有渠道配置；缺失 / 解密失败 / 字段不全 → 500 `channel_not_configured` |
| access_token 缓存 | key `app:wechat_token:{appid}`（`AdminCacheKeys.WechatTokenPrefix`，按 appid），TTL = `expires_in` − 300 秒（提前 5 分钟失效，防边缘过期），`expires_in` ≤ 300 秒不缓存；缓存的读 / 写 / 删遇到 Redis 异常只记 Warning 并降级直取微信，不阻断业务 |
| 失效重试 | `GetPhoneNumberAsync` 遇 errcode 40001 / 42001（access_token 无效 / 已过期）：清缓存 → `force_refresh=true` 强刷 → 回写 → 重试一次；仍失败落 500 `wechat_token_error` |
| 错误映射（`WeChatErrors`） | 40029 / 40163（code 无效 / 已使用）→ 400 `invalid_code`（换新 code 可重试）；40013（appid 无效）→ 500 `invalid_appid`；40001 / 42001 → 500 `wechat_token_error`；其余 errcode → 502 `wechat_error`；网络异常 / 超时 → 502 `wechat_unreachable`，非 2xx → 502 `wechat_http_error` |
| HttpClient 与日志 | 命名客户端 `wechat`（`WeChatClient.HttpClientName`，Startup 注册 10 秒超时），DI 为 `AddScoped<IWeChatClient, WeChatClient>()`；挂 `WeChatHttpClientLogger` 替换 `IHttpClientFactory` 的默认日志——只记请求方法与去掉查询串的 URL，不记查询串 / 请求头 / 请求体，secret / access_token / js_code / phone_code 不落日志。新增微信调用沿用该客户端，不要另建 `HttpClient` |

App 端认证与用户端点（`/api/app/auth`、`/api/app/user`）：

| 端点 | 方法 | 凭证 | 需改密令牌 | 说明 |
|------|------|------|------|------|
| `/api/app/auth/methods` | GET | AppBasic + AppAuthGate | 不涉及（无 Bearer 用户身份） | 当前应用启用的登录方式（登录前渲染入口形态用） |
| `/api/app/auth/captcha` | GET | 匿名 + AppAuthGate | 匿名豁免 | 防暴破验证码（4 位、一次性 id，5 分钟 TTL） |
| `/api/app/auth/login` | POST | AppBasic + AppAuthGate | 签发点 | 通用登录（`method` + `credential` 按处理器分发，可选 `scope` 与 `method` 并列；返回令牌对 + `login_methods` + `phone_bound`；password 方式连续失败 ≥3 次后须带 `captcha_id` / `captcha_code`；password 方式且 `password_changed_time` 为 null **或超过 `app_password_expiry_days` 天** → `must_change_password=true` 且令牌带 `pwd_change_required`，微信静默登录不签入）。scope 口径（WebAPI 0.0.41 起）：校验先于凭据校验，不合法 400 `invalid_scope`、不消耗微信一次性 code、不进入密码比对与失败计数；白名单取当前应用关联的框架应用的 `scopes`；不带 scope 得默认 `offline_access`。新签发的令牌带 `client_id` 声明（值是 appkey；升级前签发的老令牌没有它，属正常现象） |
| `/api/app/auth/refresh` | POST | AppBasic + AppAuthGate | 不涉及（无 Bearer 用户身份） | 刷新令牌（一次性轮换，响应与登录同构；需改密声明自旧令牌透传，scope 保持原令牌的、按当前白名单取交集） |
| `/api/app/auth/bind_phone` | POST | AppUserPolicy + AppAuthGate | 403 `password_change_required` | 绑定手机号（`source=wechat_phone_code` + `credential=phone_code`；查重合并，统一重签，scope 保持原令牌的） |
| `/api/app/user/profile` | POST | AppUserPolicy + AppAuthGate | 白名单 `[AllowDuringPasswordChange]` | 用户信息（手机号密文 / 哈希 / unionid 不下发） |
| `/api/app/user/password` | POST | AppUserPolicy + AppAuthGate | 白名单 `[AllowDuringPasswordChange]` | 自助改密（`old_password` / `new_password`（≥ 8 位）/ 可选 `captcha_id` / `captcha_code`）：旧密码错误与登录共用 `AppPasswordThrottle` 计数（≥3 次须带验证码）；成功先作废该用户其他会话，再直接返回重签的、不含需改密声明的令牌对（与登录同构，`must_change_password=false`，scope 保持原令牌的），客户端覆盖本地令牌后继续使用；错误码 `password_not_set`（渠道静默注册、未设过密码的账号）/ `captcha_required` / `captcha_invalid` / `invalid_old_password` / `password_reused`（`app_password_allow_reuse=false` 时新密码与旧密码相同） |
| `/api/app/user/logout` | POST | AppUserPolicy + AppAuthGate | 白名单 `[AllowDuringPasswordChange]` | 登出（写 miniapp 维度会话级失效时间戳，作废当前会话 `sid` 的 access + refresh；多端并存只登出当前设备；存量无 `sid` 令牌退回用户级作废全部会话） |

App 端控制器的完整写法（直接继承 `ControllerBase`、业务端点仅 POST、类级 `[AppAuthGate]` + `[AppUserActive]`）见 **be-api** 的「App 端（用户端）端点模板」。
