---
name: be-auth
description: >
  ThirdNet 认证与授权规则：三层认证（Basic 国密/Bearer JWT/API Key）、AddCrypto、Token 登录/刷新/失效、App 用户认证（/api/app/*）、RBAC 权限串、scope 范围授权、OperatorContext、需改密令牌与全局守卫。
  在 ThirdNet 模板项目里做登录、Token、JWT、ApiKey、权限标注、scope 授权、小程序/App 登录、需改密强制时用。
  只管后端 C# 侧：按钮级权限与登录页按 fe-admin/fe-miniapp，类清单在 framework-guide。
license: MIT
metadata:
  version: "1.6.1"
  author: thirdnet
---

# ThirdNet 认证与授权

## 适用范围

- 仅适用于 ThirdNet 模板生成的项目（Admin 解决方案根有 .template-version.json）或使用 ThirdNet.Vibe 框架的后端。
- 只管后端 C# 侧的安全域：认证（三层认证、`AddCrypto` 加密、Token 端点与失效、App 用户认证体系、需改密令牌与全局守卫）与授权（RBAC 数据模型、权限字符串、三层授权、`PermissionCatalog`、`OperatorContext`、新增权限保护模块的步骤）。
- 只管后端 C# 侧（校验器 / 过滤器 / 策略 / 权限表）；前端按钮级 `v-permission`、路由与登录页写法按 `fe-admin` / `fe-miniapp` 的模板约定。
- 不在这里：带权限标注的端点怎么写在 `be-api`；权限与用户信息缓存域的实现在 `be-cache`；用户 / 角色 / 菜单表的实体在 `be-data`；类在框架库还是模板生成层——在 `framework-guide` 手册。

认证（你是谁）与授权（你能做什么）本就是一个安全域，合并为一份技能。

> 授权口径按框架仓 `main` 源码校准（校准基线的版本号统一记在 framework-guide「校准基线」，2026-12-24 复核）。涉及行为差异的地方写明「X 起」与「及更早」各自的行为；类清单、范例接口与未验证项见 framework-guide 手册。

> 类的归属：授权相关类（`[PermissionAuthorize]`/`[ProviderAuthorize]`/`PermissionMatcher`/`IPermissionProvider`）命名空间在框架库 `ThirdNet.Vibe.WebAPI`；`OperatorContext`/`CachePermissionProvider` 在模板生成层 `{ProjectName}.Cache.*`（即 `Tools/{ProjectName}.Cache`，命名空间**无 `.Admin.` 中缀**）。完整可复用类清单见 framework-guide 手册的 [backend-framework.md](../framework-guide/references/backend-framework.md)（框架库）与 [admin-template.md](../framework-guide/references/admin-template.md)（模板生成层）。

---

## 一、认证（Authentication）

### 认证方式概览

框架支持三层认证：Basic（应用级）+ Bearer/JWT（用户级）+ API Key（外部调用级）。

#### Basic 认证

框架支持两种 Basic 认证方式：

**1. IP 认证**（适用于有固定 IP 的应用）：

```
Authorization: Basic base64(application:)
```

- `application` 为管理员分配的应用标识；冒号后为空（无密码）；需将调用方 IP 加到白名单。

**2. 应用加密认证**（适用于无固定 IP 的应用）：

```
Authorization: Basic base64(application:base64(HMacSM3(url,key)))
```

- `url` 为当前请求的相对路径（含查询参数）；`key` 为应用密钥（框架应用配置的 `Key`）本身，直接用于 HMAC 签名，**不拼接 prekey**；`timestamp` 仅在启用时间戳校验（`DefaultOptions.Timestamp.Check`，默认 `false`）时必须携带，启用后须在 `ValidSeconds`（默认 300 秒，即 5 分钟）内有效。

#### Bearer 认证

基于 JWT Token 的用户认证。Admin 项目使用 SM2 算法签名 JWT，也支持 RSA。

使用流程（Web 前端走 `public-login` / `public-refresh`；能保密应用密钥的机对机客户端走 Basic 签名的 `login` / `refresh`，端点全表见下文「Token 端点」）：
1. 获取 Token：`POST /api/manager/auth/public-login`（浏览器）或 `POST /api/manager/auth/login`（机对机）
2. 刷新 Token：`POST /api/manager/auth/public-refresh`（浏览器）或 `POST /api/manager/auth/refresh`（机对机）
3. 使用 Token：`Authorization: bearer {access_token}`

#### API Key 认证

适用于外部应用通过密钥调用 API 的场景（开放平台、第三方集成），无需用户登录流程。

```
Authorization: Bearer {api_key}
```

- 请求头（WebAPI 0.0.41 起）：`Authorization: Bearer sk-…`，值为明文 API Key（如 `sk-a1b2c3d4...`）。JWT 的 `OnMessageReceived` 遇到 `sk-` 前缀就跳过，由 `ApiKeyAuthenticationHandler.TryExtractBearerApiKey` 从 Bearer 里取 Key；`X-API-Key` 请求头已停收，还发旧请求头的调用方按未带凭据处理（Key 不用重新生成）。令牌、Key、应用签名都走 `Authorization` 头，一个请求只能带一种凭据。
- 验证器先把明文 Key 做 SHA256 哈希再查库（Admin 模板的 `CachedApiKeyValidator`，带 Redis 缓存）；认证不出结果时返回 `NoResult`，不阻断其他认证方式。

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

**API Key 能调哪些接口**（WebAPI 0.0.41 起）：默认策略（不带参数的 `[Authorize]`）不再收 API Key，继承 `AdminControllerBase` 的管理端业务控制器对 API Key 一律拒绝。Key 只能到达两类接口——

- 动作标了 `[ProviderAuthorize("scope")]`：Key 的 scope 命中声明才放行（四种组合见下文「范围授权」）；
- 标了 `ApiKey` 策略（`[Authorize(Policy = ThirdNetPolicies.ApiKey)]`）：任何有效 Key 都放行，不带 `[ProviderAuthorize]` 时不查 scope。

被 Key 访问的结果（两种拒绝响应都没有响应体，没有开关）：

- 没标 `[ProviderAuthorize]`、没标 `ApiKey`（含继承 `AdminControllerBase`、只标不带参数的 `[Authorize]`）：401
- `[ProviderAuthorize]` 叠 `ManagerUser` / `AppUser`：403
- 只标 `[ProviderAuthorize]`，或叠 `ApiKey`：Key 的 scope 命中才放行，不命中是 403

老项目要让某个业务接口继续接受 API Key，把它放到不继承 `AdminControllerBase` 的控制器上、按上面的规则标注（0.0.39 及更早默认策略收 API Key，无需标注）。

注册（`CachedApiKeyValidator` 在 Admin Startup.cs 第 6 步注册）：

```csharp
services.AddAdminCacheServices();  // 注册 ApiKeyCache（Singleton）
services.AddSingleton<IApiKeyValidator>(sp =>
    sp.GetRequiredService<CachedApiKeyValidator>());
```

Service 微服务的 Startup **没有**注册 `IApiKeyValidator`（只注册了 `IPermissionProvider`、`OperatorContext` 等），沿用框架默认的 `DefaultApiKeyValidator`（no-op），API Key 认证一律失败。因此接受 API Key 的微服务**必须像 Admin 一样自行注册** `IApiKeyValidator`（上式写法），并让目标端点按上面的规则标注；不开放 API Key 的微服务无需注册。

> 与 `IApiKeyValidator` 不同，全局守卫（`PasswordChangeRequiredAttribute`）由框架 `AddThirdNetDefaultMvc` 随 `AddMvc` **默认注册**，Service 宿主自动获得同一份守卫——无需、也不能在 Startup 重复添加。终端隔离不走守卫：微服务自己的管理端业务控制器继承自带 Common 副本里的 `AdminControllerBase`（`ManagerUser` 策略）即可。

> API Key 的 scope Claims 与 JWT 的 scope Claim 使用相同的类型名称，因此 `[ProviderAuthorize("scope1")]`（见下「范围授权」）对 API Key 和 JWT 用户同样生效，无需区分；登录取 scope 的 `ScopeResolver` 两侧也是同一份实现。

### 加密算法框架（AddCrypto）

密码哈希、JWT 签名、应用 HMAC 都建立在框架加密套件上——**国密（GM）与国际双标准统一通过 `AddCrypto(CryptoStandard.xxx)` DI 注册，不要手写加密算法**。完整算法族对应表（IHashAlgorithm/IHmacAlgorithm/ISymmetricAlgorithm/IAsymmetricAlgorithm/IPasswordHasher 在国密与国际标准下的实现）与 JWT 签名机制见 [crypto-catalog.md](references/crypto-catalog.md)。

### IAccountValidator 实现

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
- `BuildClaimsAsync(long userId)`：不校验密码，按 userId 重建同一套 Claims——供 `POST /api/manager/auth/reissue` 无密码重签自己的令牌（用户自改角色后令牌立即反映新角色）；Admin 的 `AdminAccountValidator` 已覆写，框架默认实现抛 `NotSupportedException`。需改密声明（`pwd_change_required`）**不在**其产物里——Admin 服务层的 `Login` 与 `ReissueSelfTokenAsync` 按 DB 现值（`SecurityHelper.MustChangePassword`）计算后追加（见下文「需改密令牌服务端强制」）

> 完整源码（含 `AtomicIncrementFailedAttempts`/`AtomicResetFailedAttempts` 等原子 SQL）见生成项目 `Admin/{ProjectName}.Admin.APIService/Auth/AdminAccountValidator.cs`。上例用到的 `SystemConfigKeys`（`{ProjectName}.Common.Constants`）对应 `t_sys_config.config_key`，避免硬编码字符串；本处相关键：`MaxLoginAttempts`（默认 5）、`LockoutDurationHours`（默认 12）、`ShowLoginErrorDetail`，经 `ConfigCache.GetConfigInt/GetConfigBool` 读取，完整键清单见 framework-guide 手册的 [admin-template.md](../framework-guide/references/admin-template.md)「分页 / 常量」。

注册：
- **AdminService（Admin 主项目）**：必须注册 `services.AddScoped<IAccountValidator, AdminAccountValidator>();`
- **WebApiService（微服务）**：不需要注册，仅验证 Token 即可。

### ICheckClient 客户端验证

`ICheckClient` 验证 Basic 认证中的客户端应用，框架提供 `DefaultCheckClient` 默认实现（从配置库验证应用信息，支持两种 Basic 认证方式）：

```csharp
public interface ICheckClient
{
    Task<bool> Check(string name, string password, HttpRequest request);
}
```

自定义场景（特殊客户端验证逻辑）可实现此接口。

### Token 端点（管理端 `/api/manager/auth`）

Web 前端**只走** `public-login` / `public-refresh`（浏览器无法保密应用密钥，不做 Basic 签名）；`login` / `refresh` 保留给能保密密钥的机对机客户端。两条路径共用同一认证服务，签发的令牌结构一致。完整登录→授权流程见 [rbac-flow.md](references/rbac-flow.md)。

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

登录 / 刷新响应（`TokenMap`）：`{ "access_token": "...", "refresh_token": "...", "must_change_password": false }`——`password_changed_time` 为 null（首次登录 / 管理员重置后）或密码超过 `password_expiry_days` 天（0 = 不过期）时，登录响应的 `must_change_password` 为 `true`，此时 access + refresh 均携带 `pwd_change_required` 声明（常量 `UserClaimTypes.PasswordChangeRequired`），除白名单端点外一律 403 `password_change_required`（见下文「需改密令牌服务端强制」）；refresh 自旧令牌透传该声明，而刷新响应的 `must_change_password` 仍为 `false`——判断令牌是否受限不能只看这个字段，要按 403 错误码分流；仅改密成功后重新登录才解除。没有 `expires_in` 字段；refresh_token 一次性，使用后失效。登录后端点里另有白名单 `POST /api/manager/user/password`（自助改密）。

> 操作日志口径：登录端点标 `[OperLog(RecordResponse = false, RecordFailure = true)]`——令牌不落日志载荷（持日志查看权限的账号不得取到他人有效令牌），登录失败也落审计（`status=Fail` + 失败原因）。签发令牌、密钥或返回敏感信息的端点一律 `RecordResponse = false`（详见 be-api「权限 + 操作日志组合」）。

### HttpContext 用户信息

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

### Token 过期检查（失效链路）

用户信息（密码、权限、角色）变更后需要让旧 Token 失效，框架提供完整链路（命名空间均在 `ThirdNet.Vibe.WebAPI`）：

| 组件 | 角色 |
|------|------|
| `AccountTokenCheckMiddleware` | 每次请求比对 Token 的 `nbf`（签发时间）与缓存中的失效时间；若失效时间更新则抛 `WebApiException(Unauthorized, "token_need_change")`。 |
| `IGetAccountTokenKey` / `AccountTokenKeyProvider` | 从 `HttpContext` 生成失效缓存的 key 段 `{userType}.{userId}`。框架默认的 `DefaultGetAccountTokenKey` 按用户名取键；Admin 与 Service 都注册模板生成层的 `AccountTokenKeyProvider`（`{ProjectName}.Common.Auth`）。 |
| `IAccountTokenTimeCache` | 存取失效时间戳。框架默认的 `DefaultAccountTokenTimeCache` 恒返回未命中（失效检查永不生效）；Admin 与 Service 都经 `AddAdminCacheServices()` 换成模板生成层的 `TokenCache`（见 framework-guide 手册 [backend-framework.md](../framework-guide/references/backend-framework.md)「可复用扩展点」）。 |

**触发失效**：业务侧**不要直接调用** `_tokenCache.SetTokenInvalidationTime(userId)`，改用统一助手 `UserCacheInvalidation.InvalidateUserAuthAsync(_userCache, _tokenCache, userId)`（`{ProjectName}.Admin.APIService.Services`）——一次清掉权限缓存 + 角色缓存并写 Token 失效时间，用户下次请求即被中间件拦截重签；用法以 be-cache 为权威定义。

### App 用户认证体系（`/api/app/*`）

面向小程序 / App 终端用户的独立认证模块（模板 `Services/AppAuth/`），与管理员认证体系**双向隔离**。事实源：框架仓 `backend/src/Admin/spec.md` §4.16（参考实现路径，不是生成项目路径）、`Controllers/App/*`、`Services/AppAuth/`、`Filters/App*Attribute.cs`（端点与键值以模板实际为准）。

**两层认证**（常量在 `AppAuthSchemes`，控制器与 Startup 一律引用常量、不写字面量）：

| 层 | 名称 | 形态 | 用在 |
|------|------|------|------|
| 应用认证 | `AppAuthSchemes.AppBasic`（scheme，处理器 `AppBasicAuthHandler`） | `Authorization: Basic base64(appkey:Base64(HMAC-SM3(path+query)))`——`path+query` 为完整编码路径与查询串，含秒级 `timestamp` 参数；±容差窗口校验（窗口是防重放唯一屏障），签名恒时比较 | 登录前可调的端点：`auth/login`、`auth/refresh`、`auth/methods`、`config/info` |
| 用户认证 | `AppAuthSchemes.AppUserPolicy`（policy） | Bearer JWT，claims `user_id` / `user_type=miniapp` / `app_id`（渠道登录含 `openid`） | 已登录端点：`auth/bind_phone`、`/api/app/user/*`、`/api/app/home` 等 |

- **应用凭证复用框架表**：appkey 即关联的框架应用标识（= `t_applicationinfo.application`），签名密钥为框架表的 `Key`；密钥维护（含重置）走框架「API 应用管理」页，`t_app` 不存密钥。appkey 不存在 / 应用禁用 / 框架 Key 缺失 → 401。与管理员 Basic scheme（框架 `BasicAuthenticationHandler`）相互独立。
- **模块总开关**：appsettings `AppAuth:Enabled=false` → 所有 `/api/app/*` 返回 503 `app_auth_disabled`（`AppAuthGateAttribute`，类级标注在 App 端控制器）。
- **令牌时长**：`AppAuth:access_ttl_minutes` 默认 120、`AppAuth:refresh_ttl_days` 默认 7（`AppAuthOptions`）；refresh_token 一次性轮换（使用即作废换新，跨应用拒收，`t_app.status` 现值复查——中途禁用在 refresh 时生效）。
- **与管理员体系双向隔离**（WebAPI 0.0.41 起）：管理端业务控制器继承 `AdminControllerBase`，类上的 `ManagerUser` 策略只收管理端登录令牌（Bearer，`user_type` 缺省或为 admin）——不叠 `[ProviderAuthorize]` 时，小程序令牌打这类端点是 403，API Key 与管理端应用签名是 401；不继承该基类、仍走默认策略的管理端接口对小程序令牌也是 403——拦它的是默认策略的应用角色检查（读令牌的应用角色声明，小程序令牌没有），授权层拒绝的响应体为空，0.0.39 及更早同样如此（`AuthManagerController` 从 WebAPI 0.0.41 起已不走默认策略：`login` / `refresh` 标只认应用签名的 `ApplicationSignature`，任何令牌都是 401；`info` / `logout` / `reissue` 标 `ManagerUser`，小程序令牌 403）；只标 `[ProviderAuthorize]` 的接口按 scope 判定，带该 scope 的小程序令牌放行（见下文「范围授权」）；匿名端点带小程序令牌访问照常放行（WebAPI 0.0.39 及更早带小程序令牌访问管理端的匿名端点，由全局动作过滤器 `ManagerUserTypeGuardAttribute` 拦下，403 `invalid_user_type`；该过滤器与放行标记 `[AllowMiniAppUser]` 已删除；现在只有刷新接口在「请求体里的刷新令牌属于另一个终端」时仍返回 401 `invalid_user_type`）。manager 令牌打 `/api/app/*` 拒收（refresh 链路校验 `user_type=miniapp` + `app_id` 归属）。微服务宿主同理：管理端业务控制器继承自带 Common 副本里的 `AdminControllerBase`。
- **密码失败分层防护**（`AppPasswordThrottle`，按 login_name 计连续失败）：≥3 次下次登录必带有效验证码（缺失 400 `captcha_required`、错码 400 `captcha_invalid`）；≥5 次叠加退避 `1s × 2^(failures−5)`（上限 30s，只延迟不拒绝）；成功登录清零。
- **登录方法扩展点**：`IAppAuthMethodHandler` 按 `method` 字典分发（`password` / `wechat_openid`，`sms` 预留；渠道未配置报 `channel_not_configured`）；处理器只负责「验证凭据、产出渠道用户标识」，匹配级联与令牌签发由 `AppAuthService` 统一处理。
- **微信服务端统一出口**：App 侧所有微信服务端调用只经 `IWeChatClient`（`Services/AppAuth/WeChatClient.cs`）——不新建 `HttpClient` 直连微信，不另写 access_token 缓存；方法与约定见下「微信服务端统一出口」。

**微信服务端统一出口**（`Services/AppAuth/IWeChatClient.cs` / `WeChatClient.cs`；调用方是 `WeChatOpenidHandler` 与 `AppPhoneService`）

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

### 需改密令牌服务端强制（后台与小程序同一套机制）

事实源：框架仓 `backend/src/Admin/spec.md` §4.16.4、§7.2（参考实现路径，不是生成项目路径）；守卫与选项在框架库 `ThirdNet.Vibe.WebAPI/Filters/`（库 README「全局守卫」）。

- **触发**：登录时用同一判定函数 `SecurityHelper.MustChangePassword(password_changed_time, expiry_days)`——`password_changed_time` 为 null（首次登录 / 管理员重置后）或密码超过有效期天数 → 响应 `must_change_password=true`，access + refresh 均签入 `pwd_change_required` 声明。有效期两端各自配置：后台 `password_expiry_days`、小程序 `app_password_expiry_days`（0 = 不过期，默认 0）；只在登录时判定，已登录会话不受影响；小程序仅 password 登录方式签入。
- **拦截**：全局 Action 过滤器 `PasswordChangeRequiredAttribute`——令牌含该声明且端点未标 `[AllowDuringPasswordChange]` → 403 `password_change_required`（「请先修改密码后再继续操作」）。白名单按**端点特性**判定、不按路径；匿名端点（`[AllowAnonymous]`）自动豁免——`public-login` / `public-refresh` 走的是匿名豁免，不是白名单。现白名单：后台 `POST /api/manager/user/password`、`auth/login`、`auth/refresh`、`auth/logout`；小程序 `user/password`、`user/logout`、`user/profile`（冷启动 `authBootstrap` 先拉 profile）。`auth/info`、`auth/reissue`、`auth/bind_phone` 等其余登录后端点一律拦截；新增自服务端点默认也在拦截之列。
- **解除**：仅改密成功（`SysUserService.ChangePassword` / `AppPasswordService.ChangePasswordAsync` 写 `password_changed_time = now`）——小程序改密接口直接返回重签的无声明令牌对，后台沿用「改密后用新密码自动重登」；登出 / 取消不清声明，只作废会话。声明的**签发**在应用层（Admin 服务层 `Login` / `ReissueSelfTokenAsync` 按 DB 现值追加，`BuildClaimsAsync` 不含），框架只拦不签、不查用户表——取消强制改密的正形是停止签发该声明。
- **同密码口径**：两端自助改密仅在对应配置为 `false` 时拒绝新密码与旧密码相同（400 `password_reused`）——后台 `password_allow_reuse`、小程序 `app_password_allow_reuse`（默认 true）；管理员重置他人密码不受该配置约束。
- **选项 `ThirdNetGuardOptions`**（配置节 `ThirdNetGuard`，未配置的项取默认值）：`EnablePasswordChangeGuard`（默认 true，关闭位只用于个别宿主的临时豁免）；错误码与文案 `PasswordChangeRequiredErrorCode`（`password_change_required`）/ `PasswordChangeRequiredMessage`（请先修改密码后再继续操作）。被拦抛 `WebApiException(403)`，由 `CustomExceptionFilter` 转为结构化错误，前端按 `error` 码分流。WebAPI 0.0.39 及更早另有 `EnableUserTypeGuard` / `InvalidUserTypeErrorCode` / `InvalidUserTypeMessage` 三项，已随终端守卫删除，留在配置里没有影响。

---

## 二、授权（Authorization / RBAC）

### RBAC 数据模型

```
用户 (SysUserModel)
  │  N:M (SysUserRoleModel)
  ▼
角色 (SysRoleModel)
  │  N:M (SysRoleMenuModel)
  ▼
菜单/按钮 (SysMenuModel) + permission_string
```

| 实体 | 表名 | 用途 |
|------|------|------|
| SysUserModel | t_sys_user | 用户账户 |
| SysRoleModel | t_sys_role | 角色定义 |
| SysMenuModel | t_sys_menu | 目录/菜单/按钮（三级树形） |
| SysUserRoleModel | t_sys_user_role | 用户-角色多对多关联 |
| SysRoleMenuModel | t_sys_role_menu | 角色-菜单多对多关联（含 permission_string） |

`SysMenuModel` 菜单类型：

```csharp
public enum MenuTypeEnum
{
    Directory = 0,  // 目录（一级，如"系统管理"）
    Page = 1,       // 菜单页面（二级，如"用户管理"）
    Button = 2      // 按钮/操作（三级，如"新增用户"）
}
```

菜单树结构示例：
```
系统管理 (Directory, id=1)
  ├── 用户管理 (Page, id=10, path="/system/user")
  │     ├── 用户新增 (Button, permission="sys:user:add")
  │     ├── 用户编辑 (Button, permission="sys:user:edit")
  │     ├── 用户删除 (Button, permission="sys:user:remove")
  │     └── 用户查询 (Button, permission="sys:user:query")
  ├── 角色管理 (Page, id=20, path="/system/role")
  │     └── ...
```

### 权限字符串格式

格式为 `module:entity:action`，三级结构：

| 级别 | 含义 | 示例 |
|------|------|------|
| module | 模块 | `sys`（系统管理）、`api`（API 管理）、`app`（App 管理） |
| entity | 实体 | `user`、`role`、`menu`、`dict` |
| action | 操作 | `list`、`query`、`add`、`edit`、`remove` |

常见权限标识：

```
sys:user:list      — 用户列表
sys:user:query     — 用户详情
sys:user:add       — 新增用户
sys:user:edit      — 编辑用户
sys:user:remove    — 删除用户
sys:user:resetpwd   — 重置密码
sys:user:kick      — 踢下线
sys:cache:info     — 缓存查看
sys:cache:clear    — 缓存清理
api:service:view-key   — API 密钥查看
sys:role:list      — 角色列表
sys:menu:list      — 菜单列表
api:service:list   — API 服务列表
```

> `sys:user:kick`（踢下线）、`sys:cache:info` / `sys:cache:clear`（缓存查看/清理）、`api:service:view-key` / `api:application:view-key`（API 密钥查看）等为模块特例——以控制器实际 `[PermissionAuthorize]` 标注为准。module 前缀除 `sys` / `api` / `app` 外，业务模块可自定义前缀（如 `biz:notice`），以前缀实际使用为准。权限字符串恒为小写（`PermissionMatcher` 大小写敏感；模板以 `PermissionLowercaseConventionTests` 断言全部 `[PermissionAuthorize]` 权限串全小写，重置密码是 `sys:user:resetpwd` 而非 `resetPwd`）。

### 三层授权体系

Admin 项目使用三层授权机制（三层之外，控制器或动作上的具名策略限定哪类凭据能调该接口：框架的 `ManagerUser` / `ApiKey` / `ApplicationSignature`（`ThirdNetPolicies`）与 Admin 模板定义的 `AppUser`，前两种与 `AppUser` 的组合见下文「四种组合与 401 / 403」）。`ApplicationSignature`（WebAPI 0.0.41 起）只给「应用签名换令牌」的端点用：只认 Basic 方案、保留应用角色检查，登录令牌在这里不是凭据（带令牌调是 401）；写 `[Authorize(Policy = ThirdNetPolicies.ApplicationSignature)]`，**不要**只写 `[Authorize(AuthenticationSchemes = "Basic")]`，也**不要**在类上同时挂默认 `[Authorize]`——类级与动作级的授权声明是「都要满足」，动作上再限定方案也压不过类上的默认策略（框架仓缺陷 D15 的根因：登录令牌因此能代替应用签名换到令牌）。

**第一层：角色授权**（较少使用）

```csharp
// ThirdNetAuthorizationHandler（ThirdNet.Vibe.WebAPI）——应用角色的实际检查方式。
// 默认策略（不带参数的 [Authorize]）与 ManagerUser 策略都带这一步；[PermissionAuthorize] 的策略不带，
// 但它叠在 AdminControllerBase 上时两步都要过（这里 Fail 会否决整个授权）
var roles = context.User.GetCurrentRoles();        // 令牌的应用角色声明：登录所用应用被分配的角色，每个角色一项
//   小程序令牌、所用应用没分配角色的登录，这里取到的是空集合
foreach (var role in roles)
{
    if (_cache.TryGet(role, out var authorities))   // RolesAuthorityCache：角色 → 域 / 控制器 / 方法
        result.AddRange(authorities);
}
if (result.Count == 0) { context.Fail(); return; }  // 没有任何应用角色授权 → 403（响应体为空）
// 合并去重后逐条比对，都比对不上才 context.Fail()：
//   Domain == "*"                                                     → 通过
//   Domain == 本服务（进程名小写）且 Controller == "*" 或相同，
//   且 Action == "*" 或相同                                            → 通过
```

管理端的角色 key 由 JWT 的 `admin_roles` claim 承载（登录时构造，逗号分隔多角色；角色名以该 claim 中的 key 为准），但它**不是** ASP.NET Core 的角色声明：框架 `ThirdNetTokenHandler` 创建 `ClaimsIdentity` 时角色声明类型是 `ClaimTypes.Role`，而 JWT 里这一类声明装的是**应用角色**——登录时按所用应用追加（`public-login` 在 `AuthManagerController` 里经 `IRolesProvider` 取这个应用被分配的角色；机对机 `login` 沿用 Basic 认证写入的同类声明），给上面第一步的应用角色检查读，与 `admin_roles` 之间没有映射。因此 `[Authorize(Roles = "admin,editor")]` 对得上的只会是应用角色，匹配不到 admin 的角色 key，模板中也没有这种用法，不要用它做角色级控制；角色 key 的检查统一走 `[PermissionAuthorize]`（下式，见第三层）：处理器读取 `admin_roles`、按逗号拆成角色 key，经 `IPermissionProvider` 查出这些角色的权限串后再与标注的权限串比对。

**第二层：范围授权（`[ProviderAuthorize]`）**

`[ProviderAuthorize("scope")]`（`ThirdNet.Vibe.WebAPI`，`Authorization/Provider/ProviderAuthorizeAttribute.cs`）读凭据的 **scope claim**：声明的 scope 与凭据里的 scope 取交集（两边都去首尾空白、区分大小写），命中任一即通过，否则拒绝。多个 scope 逗号分隔（`"order:read,order:write"`）。策略路由由 `ProviderPolicyProvider` 完成：`Permission*` 策略走权限授权、`Provider*` 策略走范围授权。常用于 API Key / 第三方接口的 scope 控制（如 `[ProviderAuthorize("order:read")]`），也可叠加在登录令牌上按 scope 收窄。

**scope 名规则**（构造特性时校验）：按逗号拆、去空白后至少一项；每项只含 ASCII 字母、数字与 `: _ - .`；不得为 `offline_access`（登录令牌默认都带它，声明它等于对所有登录用户开放）。不合法抛 `ArgumentException`——写错在启动构建控制器时就暴露，不会留到运行时每个请求都被拒。

**登录取 scope 的口径**（`ScopeResolver`，管理端与小程序的登录 / 重签共用一份实现；WebAPI 0.0.41 起）：

- 登录严格：请求的每一项都必须在应用配置的白名单内（管理端按 `client_id`、小程序按 appkey 对应到框架应用，白名单是框架应用表的 `scopes` 列），否则 400 `invalid_scope`；请求为空默认 `offline_access`；白名单含 `*` 时全部允许。
- 重签宽松：刷新、绑手机号、改密三条重签路径保持原令牌的 scope，按当前白名单取交集、静默丢弃不在白名单里的项。
- 校验顺序：管理端登录「验证码 → scope → 账号密码」，小程序登录 scope 先于凭据——scope 不合法不进入密码比对、不计入登录失败次数，也不消耗微信一次性 code。
- 登录令牌默认只带 `offline_access`，而 `offline_access` 不允许出现在 `[ProviderAuthorize]` 里——所以调「只标 Provider」的接口，令牌须在登录时申请到对应 scope（应用的白名单里得有它），或者用带 scope 的 API Key。

**scope 目录**（WebAPI 0.0.41 / Admin 模板 0.0.81 起）：`[ProviderAuthorize]` 声明的 scope 不用手工登记——各服务启动时 `InitializeScopeCatalogTableAsync()` 反射收集本服务的 `[ProviderAuthorize]`，按服务域（进程名小写）同步进框架库的 `t_scope_catalog(domain, scope)`（只增删本域的行；表结构与升级顺序见 framework-guide [backend-framework.md](../framework-guide/references/backend-framework.md)「scope 目录」）。候选接口 `GET /api/manager/api-key/scopes`（`api:key:list` / `api:key:add` / `api:key:edit` 任一权限）返回按 scope 去重的候选与所属服务域，按 scope 升序、不缓存；前端的 API Key 管理与应用管理两个弹窗的候选下拉读它，未声明的值可手填、保存前确认（见 framework-guide [web-template.md](../framework-guide/references/web-template.md)）。目录里只有各服务 `[ProviderAuthorize]` 声明过的 scope：模板直接生成的项目没有业务声明，目录表里只有范例接口的 `demo:echo`——这时手填的其它 scope 都算「未声明」，保存前弹一次确认，保存了也不会放开任何接口（设计如此，不是缺陷；这些范例接口是 E2E 权限矩阵的被测对象，不要为了「目录太空」删掉）。API Key 的 scope 不必填（`ApiKeyCreateMap.scopes` 没有必填校验）；接入应用页的候选把 `offline_access` 与 `*` 按约定值豁免，不算未声明。

**四种组合与 401 / 403**（WebAPI 0.0.41 起；随 Admin 模板下发的范例接口见 framework-guide 手册 [admin-template.md](../framework-guide/references/admin-template.md)「范例接口」）：

| 动作上的标注 | 哪类凭据能调通 | API Key 访问时 |
|---|---|---|
| 只标 `[ProviderAuthorize("s")]`（控制器继承 `ControllerBase`，不叠终端策略） | 带 `s` 的 Bearer 令牌（管理端或小程序）或 API Key | scope 命中 → 放行；不命中 → 403 |
| `ManagerUser` + `[ProviderAuthorize("s")]`（继承 `AdminControllerBase`） | 带 `s` 的管理端登录令牌 | 403（`ManagerUser` 只认 Bearer 方案的身份，Key 不算） |
| `AppUser` + `[ProviderAuthorize("s")]` | 带 `s` 的小程序令牌 | 403 |
| `ApiKey` + `[ProviderAuthorize("s")]` | 带 `s` 的 API Key | scope 命中 → 放行；不命中 → 403 |

- 不标 `[ProviderAuthorize]`：API Key 打默认策略或 `ManagerUser` 端点是 401（这两个策略的方案里没有 ApiKey）；只标 `ApiKey` 策略时任何有效 Key 都放行、不查 scope。scopes 留空保存的 Key 不带任何 scope（不是「不限制」）：上表里标了 `[ProviderAuthorize]` 的接口它一个都调不了（403），仍能调只标 `ApiKey` 策略的接口。
- 两种拒绝响应（401 / 403）都没有响应体。
- 不叠 `[ProviderAuthorize]` 时，小程序令牌打 `ManagerUser` 端点 403、API Key 与应用签名打 `ManagerUser` 端点 401——前者是「认证通过、策略拒绝」，后者是「该方案的认证不成立」；叠了 `[ProviderAuthorize]` 的 `ManagerUser` 端点，API Key 能认证成功，改由 403 拒绝（见上表）。

```csharp
[ProviderAuthorize("order:read")]   // 要求凭据的 scope claim 含 order:read
[HttpGet("list")]
public async Task<IActionResult> GetList() { ... }
```

> 与 `[PermissionAuthorize]` 的区别：权限授权读 `admin_roles` claim → 经 `CachePermissionProvider` 查角色权限；范围授权直接读 `scope` claim、不查角色，适合无用户身份的 API Key 场景。范围授权不读当前用户，给 API Key 调的这类控制器直接继承 `ControllerBase`，不继承 `AdminControllerBase`——它的 `ManagerUser` 会拒收 Key，`OnActionExecuting` 还会按令牌初始化操作者上下文。

**第三层：权限 + 通配符授权（最常用）**

```csharp
[PermissionAuthorize("sys:user:add")]
```

这是 Admin 项目最核心的授权方式：`[PermissionAuthorize]` 触发 `PermissionAuthorizationHandler` → 从 JWT 取 `admin_roles` → `CachePermissionProvider`/`RoleCache`（Redis 命中或 DB 回退）取权限 → `PermissionMatcher` 匹配（精确 / 模块通配 / 实体通配 / 全局通配，无匹配→403）。完整运行时流程见 [rbac-flow.md](references/rbac-flow.md)「§3 PermissionAuthorize 权限校验流程」。

```csharp
// PermissionAuthorizationHandler（ThirdNet.Vibe.WebAPI）——角色 key 的实际检查方式
var rolesClaim = context.User.FindFirst("admin_roles")?.Value;   // 角色标识（逗号分隔）
if (string.IsNullOrEmpty(rolesClaim)) { context.Fail(); return; }   // 没有这个 claim 直接拒绝
var roleKeys = rolesClaim.Split(',');
var permissions = await permissionProvider.GetPermissionsAsync(roleKeys);
if (PermissionMatcher.Matches(permissions, requirement.Permission))
    context.Succeed(requirement);   // OR 语义：命中任一权限即放行；不匹配时不 Fail，留给同一动作上其它的 [PermissionAuthorize]
```

### CachePermissionProvider

参考文件：生成项目 `Tools/{ProjectName}.Cache/Auth/CachePermissionProvider.cs`。连接缓存层与授权框架：`IPermissionProvider` → `CachePermissionProvider` → `RoleCache` → Redis/DB。接口 + 实现类 + `RoleCache` 内部（Redis key 与 SQL fallback）见 [rbac-flow.md](references/rbac-flow.md)「CachePermissionProvider 代码追踪」。

### PermissionCatalog 自动同步

框架在启动时自动扫描所有 Controller 中的 `[PermissionAuthorize]` 属性，将发现的权限字符串写入 `ThirdNetDbContext` 的权限目录表：

```csharp
// 在 Program.cs 中
await host.InitializePermissionCatalogTableAsync();
```

这意味着：只需在 Controller 端点上标注 `[PermissionAuthorize("sys:notice:list")]`，权限字符串就会自动出现在管理后台的权限目录中，无需手动注册。

### 通配符匹配规则

| 用户权限 | 请求的权限 | 是否匹配 |
|---------|----------|---------|
| `*` | 任何 | ✅ 匹配所有 |
| `sys:*` | `sys:user:list` | ✅ 模块级通配 |
| `sys:*` | `api:service:list` | ❌ 不同模块 |
| `sys:user:*` | `sys:user:add` | ✅ 实体级通配 |
| `sys:user:add` | `sys:user:add` | ✅ 精确匹配 |
| `sys:user:add` | `sys:user:edit` | ❌ 操作不同 |

### OperatorContext 详解

参考文件：生成项目 `Tools/{ProjectName}.Cache/Context/OperatorContext.cs`。命名空间 `{ProjectName}.Cache.Context`，实现 `IOperatorContext`（`{ProjectName}.Common.Interfaces`）。

OperatorContext 是请求级别的 Memoization 容器（Scoped 生命周期），避免同一请求内重复的 Redis 查询：

```csharp
// 初始化（幂等，通常由 AdminControllerBase 自动调用）
_operatorContext.Initialize(operatorId);

// 获取当前用户的权限列表（第一次 Redis 查询，后续直接返回缓存值）
var permissions = await _operatorContext.GetPermissions();

// 检查是否有通配符权限（permissions 包含 "*"）
var isAdmin = await _operatorContext.HasWildcardPermission();

// 获取用户信息
var userInfo = await _operatorContext.GetUserInfo();

// 获取用户的角色 ID 列表
var roleIds = await _operatorContext.GetUserRoleIds();

// 获取用户可见的部门 ID 列表（用于数据范围过滤）
var visibleDeptIds = await _operatorContext.GetVisibleDeptIds();
```

> **操作别的账号的写路径要过两道护栏**（都在模板自带的 `BuiltInAdminGuard`）：`ValidateWritableAsync`——非通配符操作者不得改动内置 admin 账号（403「无权操作超级管理员账户」）；`ValidatePrivilegeLevelAsync(_operatorContext, targetPermissions)`——权限层级护栏，目标用户拥有操作者不具备的权限时 403「不能操作权限高于自己的用户」，通配符操作者跳过（`targetPermissions` 传 null）。修改 / 删除 / 重置密码 / 解锁 / 分配角色（`SysUserService`）与强制下线（`OnlineUserService.KickUser`，Admin 模板 0.0.81 起补上）六条写路径都调它；新增「改动别的账号状态」的写路径照这六条调用，不要自己写一份权限比较。类清单见 framework-guide 手册的 [admin-template.md](../framework-guide/references/admin-template.md)「业务层失效助手与模板扩展」。

> **数据范围过滤列必须建索引**：`GetVisibleDeptIds()` 返回的部门集合最终会拼成 `Where(x => visibleDeptIds.Contains(x.dept_id))`，对应的 `dept_id` 等过滤列**必须建索引**（`HasIndex(x => x.dept_id)`），否则每次权限过滤触发 Seq Scan。框架不做 RLS、数据权限走应用层（设计取舍理由见 `thirdnet-fullstack:be-data`「设计取舍说明」，用 Skill 工具加载），所以应用层过滤列的索引是性能关键。

### 新增权限保护模块的步骤

1. **定义权限字符串**（`module:entity:action`）：

   ```
   sys:notice:list      — 通知列表
   sys:notice:query     — 通知详情
   sys:notice:add       — 新增通知
   sys:notice:edit      — 编辑通知
   sys:notice:remove    — 删除通知
   ```

2. **在 Controller 端点标注权限**：

   ```csharp
   [PermissionAuthorize("sys:notice:list")]
   [HttpGet("list")]
   public async Task<IActionResult> GetList([FromQuery] NoticeQueryMap query)
   {
       // ...
   }
   ```

3. **定义菜单树**（目录/页面/按钮三级）——写**代码**，不手改库：菜单由代码定义、启动时幂等对账进 `admin.t_sys_menu`（缺则插、结构变则更、`menu_name` 与 `permission` 不覆盖、从不硬删）。Admin 的菜单全部在 `Admin/{ProjectName}.Admin.APIService/Data/MenuSync.cs` 的 `BuildDefinitions()` 里，手插的行换库即丢。把上一步的权限串登记为页面 + 按钮定义（示例：挂到已有目录「系统管理」`dir:sys` 下）：

   ```csharp
   // 页面：父目录前缀 sys；路由段 notice；组件对应前端 src/views/notice/index.vue；权限前缀 sys:notice
   list.Add(Page("sys", "通知管理", "notice", "notice/index", "sys:notice", "list", 6));
   // 按钮：名称与权限 action 一一对应，权限串 = {权限前缀}:{action}
   list.AddRange(Buttons("sys:notice", "通知管理",
       ["列表", "查询", "新增", "修改", "删除"], ["list", "query", "add", "edit", "remove"]));
   ```

   需要新目录时先加一行目录定义（`new("dir:biz", null, "业务管理", MenuTypeEnum.Directory, "", "biz", "", "", "tools", 5, VisibleEnum.Show, StatusEnum.Normal, false, "")`），页面再挂到它下面。页面权限前缀的首段要跟所在目录的 `permission_prefix` 一致（`dir:sys` → `sys:notice`，新目录 `dir:biz` → `biz:notice`）——角色管理里整目录授权会压缩成 `{目录前缀}:*`。写法、合成键约定与对账策略见 framework-guide 手册的 [admin-template.md](../framework-guide/references/admin-template.md)「菜单对账（Data/）」。微服务的菜单写进 `{ServiceName}.API/Data/ServiceMenuSync.cs` 的 `BuildDefinitions()`，用服务专属权限前缀。

4. **分配权限给角色**：通过管理后台的角色管理界面，将菜单/按钮权限分配给角色。

   > 菜单管理里有一道防提权护栏（Admin 模板 0.0.81 起）：非通配符操作者新增或修改菜单时，权限标识必须是自己持有的码（清空不受影响），否则 403「不能设置自己不具备的权限标识」（`SysMenuService`）。否则只有 `sys:menu:edit` 的操作者可以把菜单标识改成自己没有的权限、再把角色存一遍就拿到它。
   >
   > 权限标识另有三条规则（Admin 模板 0.0.81 起）：**内置按钮的标识不允许修改**——改了返回 400「内置按钮的权限标识与接口授权绑定，不允许修改」（接口授权与前端按钮显隐都绑在标识上，改掉后启动对账还会补插一条原标识的孤儿按钮），客户自建按钮不受影响；**目录 / 页面的标识归管理员**——在菜单管理里改过就保留，启动同步不再改回代码里的值；**改自建菜单的标识时，角色里的权限码快照跟着改**（角色菜单表的 `permission_string` 在同一次保存里改成新码，已分配该菜单的角色重新登录后权限里是新码、不再有旧码）。所以新增模块的按钮标识要一次定好，不要上线后再改。

   > **预置角色走种子时**（种子里建角色、绑账号）：用模板的 `BusinessSeedHelper`（Admin 模板 ≥ 0.0.86 的 `Data/BusinessSeedHelper.cs`：取根部门、建角色挂真实 `dept_id`、挂菜单、失效权限缓存）；手写时角色挂 `dept_id = 0` 的 `role/list` 看不见，不失效缓存则账号持续 403。缘由与失效链路见 [rbac-flow](references/rbac-flow.md)「预置角色走种子」。

5. **Service 层使用 OperatorContext**（需要范围校验时）：

   ```csharp
   _operatorContext.Initialize(operatorId);
   var hasWildcard = await _operatorContext.HasWildcardPermission();
   var visibleDeptIds = await _operatorContext.GetVisibleDeptIds();
   ```

## 代码审查清单

- [ ] 需要权限的端点标了 `[PermissionAuthorize]`，权限串是全小写的 `module:entity:action`（模块前缀按项目实际，特例 action 以控制器实际标注为准）
- [ ] App 端（`/api/app/*`）控制器继承 `ControllerBase`，类级 `[Authorize(Policy = AppAuthSchemes.AppUserPolicy)]` + `[AppAuthGate]` + `[AppUserActive]`，业务端点不用权限串；scheme / 策略名引用 `AppAuthSchemes` 常量，不写字面量
- [ ] 管理端业务控制器继承 `AdminControllerBase`——终端隔离靠它类上的 `ManagerUser` 策略（WebAPI 0.0.41 起；不再有 `[AllowMiniAppUser]` 与用户类型守卫），给 API Key 调的接口放在不继承它的控制器上并标 `[ProviderAuthorize]` 或 `ApiKey` 策略；「应用签名换令牌」的端点标 `ApplicationSignature`，没有只在类上挂默认 `[Authorize]`
- [ ] 改动别的账号状态的写路径调了 `BuiltInAdminGuard` 的两道护栏；新模块的按钮权限标识没有上线后再改（内置按钮禁改 400）
- [ ] `[ProviderAuthorize]` 声明的 scope 名合法（ASCII 字母、数字与 `: _ - .`，不是 `offline_access`）；scope 的取法走 `ScopeResolver`，没有自己写交集
- [ ] 没有在 Startup 重复注册全局守卫（`PasswordChangeRequiredAttribute` 由框架默认注册）；要在强制改密期间可用的端点标 `[AllowDuringPasswordChange]`，没有用 `[AllowAnonymous]` 规避守卫
- [ ] Admin 注册了 `IAccountValidator`；接受 API Key 的微服务自行注册了 `IApiKeyValidator`（不开放的无需注册），调用方用 `Authorization: Bearer sk-…` 而不是已停收的 `X-API-Key`
- [ ] 加密走 `AddCrypto(...)` 注册的算法接口，没有手写加密算法；密码哈希用 `IPasswordHasher`
- [ ] 登录类端点标 `[OperLog(RecordResponse = false, RecordFailure = true)]`；签发令牌 / 密钥或返回敏感信息的端点 `RecordResponse = false`
- [ ] 用户 / 角色权限变更后调用统一助手 `UserCacheInvalidation.InvalidateUserAuthAsync(...)`，没有直接调 `_tokenCache.SetTokenInvalidationTime`
- [ ] 新模块的菜单与按钮写进 `MenuSync.BuildDefinitions()`（微服务写 `ServiceMenuSync.BuildDefinitions()`，用服务专属权限前缀），没有手工往 `t_sys_menu` 插行；页面权限前缀的首段与所在目录一致
- [ ] Service 里做数据范围校验时用 `OperatorContext`（`Initialize` 幂等，`AdminControllerBase` 已自动初始化）；被过滤的列建了索引

## 相关规则

- 从登录到授权完成的完整请求生命周期图见 [rbac-flow.md](references/rbac-flow.md)。
- `flow-backend`：后端开发环节的流程与端通用约定（代码注释规范）。
- `framework-guide`：认证 / 授权 / 过滤器各在框架库的哪个文件（[backend-framework.md](../framework-guide/references/backend-framework.md)），模板生成层的校验器、缓存权限提供者、App 认证类（[admin-template.md](../framework-guide/references/admin-template.md)）；微服务宿主要自己注册什么见 [service-template.md](../framework-guide/references/service-template.md)。
- `be-api`：`[PermissionAuthorize]` / `[OperLog]` 在端点上的组合、App 端端点模板、`[ProducesResponseType]`。
- `be-cache`：`UserCache` / `RoleCache` / `TokenCache` 的实现与 `UserCacheInvalidation` 的失效时机。
- `be-data`：RBAC 相关表（用户、角色、菜单、部门）的实体定义；数据权限过滤列的索引。
- `fe-admin` / `fe-miniapp`（对端）：按钮级 `v-permission`、路由与登录页的模板约定。
- `thirdnet-fullstack`：前后端权限串、类型映射的同步检查清单在它的 `references/cross-side-contracts.md`。
