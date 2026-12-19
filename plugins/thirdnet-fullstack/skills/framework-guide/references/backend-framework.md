# 框架类库可复用能力目录（`ThirdNet.Vibe.Common` / `ThirdNet.Vibe.WebAPI`）

本篇是框架两个类库**所有现成能力**的索引，回答「有什么、叫什么、在哪」。编写任何后端代码前先在此查找——你要的东西大概率框架已经提供，**不要重复造轮子**。用法细节（key、TTL、配置口径等）以指向的规则技能为准（`be-api`、`be-cache` 等），用 Skill 工具加载。

> 路径约定：框架库以 NuGet 引用，列出的文件路径为包内（对应框架仓 `Library/` 下）的相对位置。代码中引用框架类时一律用**命名空间**。随 Admin 模板生成、不在框架 NuGet 里的类见 [admin-template.md](admin-template.md)。

## 框架库（NuGet 包 `ThirdNet.Vibe.Common` / `ThirdNet.Vibe.WebAPI`）

这两个库以 NuGet 形式被项目引用，是**最优先复用**的对象。

### `ThirdNet.Vibe.Common`（通用基础库）

#### 树结构（Tree/）

> ⚠️ `TreeBuilder` 与 `TreeHelper` **是两个不同的静态类，均位于 `ThirdNet.Vibe.Common`**，按用途选用，勿混淆。

| 类 | 文件 | 用途 |
|----|------|------|
| `TreeBuilder` | `Library/ThirdNet.Vibe.Common/Tree/TreeBuilder.cs` | 扁平列表 → 树。`BuildForest<T>(flatList, getId, getParentId, getChildren, setChildren)`，根判定 `parent_id==0` 或孤儿。 |
| `TreeHelper` | `Library/ThirdNet.Vibe.Common/Tree/TreeHelper.cs` | 树 → 扁平 / 名称映射 / 环检测。`FlattenTree<T>`、`BuildNameMap<T>(roots, getId, getName, getChildren)`、`ValidateNoCircularReference<T>(...)`。 |

#### 后台任务与异步缓存（async/）

| 类/接口 | 文件 | 用途 |
|---------|------|------|
| `BackgroundRunner` | `.../async/BackgroundRunner.cs` | 抽象基类（继承 `BackgroundService`）。循环任务：设 `SleepTime`/`Name`/`Check`，实现 `WorkAsync()`。经 `IBackgroundLogger` 自动记日志。 |
| `SessionRunner<Key,Value>` | `.../async/SessionRunner.cs` | 抽象字典缓存型后台任务（继承 `BackgroundRunner`），实现 `ISessionReader<Key,Value>` + `ISessionRefresh`。`TryGet`/`GetAll`/`RefreshAsync`，内部 volatile `Dictionary`。 |
| `AsyncMemo<T>` | `.../async/AsyncMemo.cs` | 轻量异步记忆化：`GetOrFetchAsync(fetchFunc)`。 |
| `IBackgroundLogger` / `BackgroundLog` | `.../async/IBackgroundLogger.cs` | 后台任务日志接口与日志条目 POCO。 |
| `ISessionReader<K,V>` / `ISessionRefresh` | `.../async/ISessionReader.cs`、`ISessionRefresh.cs` | 字典缓存读取/刷新接口。 |

#### 加密算法（algorithm/）—— 国密 + 国际双标准

通过 DI 一次性注册整套算法：`CryptoServiceExtensions.AddCrypto(CryptoStandard standard, int bcryptWorkFactor=11, bool usePbkdf2=false, int pbkdf2Iterations=100000)`，或自定义 `AddCrypto(Action<CryptoBuilder> configure)`。`CryptoBuilder` 提供 `UseHash/UseHmac/UseSymmetric/UseAsymmetric/UsePasswordHasher<TImpl>()`。

| 抽象 | 文件（algorithm/abstractions/） | 国际实现（international/） | 国密实现（national/） |
|------|------|------|------|
| `IHashAlgorithm` | IHashAlgorithm.cs | `SHA512HashAlgorithm` | `SM3HashAlgorithm` |
| `IHmacAlgorithm` | IHmacAlgorithm.cs | `HMACSHA512Algorithm` | `HMACSM3Algorithm` |
| `ISymmetricAlgorithm` | ISymmetricAlgorithm.cs | `AESSymmetricAlgorithm`（AES-128-CBC） | `SM4SymmetricAlgorithm`（SM4-CBC） |
| `IAsymmetricAlgorithm` | IAsymmetricAlgorithm.cs | `RSAAsymmetricAlgorithm` | `SM2AsymmetricAlgorithm` |
| `IPasswordHasher` | IPasswordHasher.cs、`Pbkdf2PasswordHasherBase` | `BCryptPasswordHasher`、`Pbkdf2PasswordHasher`（HMAC-SHA512） | `Pbkdf2SM3PasswordHasher`（HMAC-SM3） |

- `CryptoStandard`（枚举）：`International` / `NationalStandard`。
- DI 入口与构建器：`.../algorithm/CryptoServiceExtensions.cs`。`CryptoUtility` 为内部工具。
- 详见 `be-auth` 技能。

#### 数据库批量与工具（database/）

| 类/接口 | 文件 | 用途 |
|---------|------|------|
| `IDbAsyncBulk` / `PostgresqlAsyncBulk` | `.../database/IDbAsyncBulk.cs`、`PostgresqlAsyncBulk.cs` | PostgreSQL 批量：`InitDefaultMappings<T>()`、`CopyToServer`/`CopyToServerWithoutUniqueKey`/`MergeToServer`/`UpdateToServer`/`MergeAndDeleteToServer`/`CreateTempTable`（均有连接串与 DbConnection 两重载）。基于 `NpgsqlBinaryImport`。 |
| `[DbBulk]`（`DbBulkAttribute`） | `.../database/DbBulkAttribute.cs` | 批量列映射特性：`Ignore`/`ColumnName`/`Type(NpgsqlDbType)`/`UnknownType`。 |
| `DbBulkExtension` | `.../database/DbBulkExtension.cs` | `ToNpgsqlType(this Type)` CLR→NpgsqlDbType 映射。 |
| `NpgMappingInfo` | `.../database/NpgMappingInfo.cs` | 列映射 POCO：`DbKey`/`ObjectKey`/`Type`/`UnknownType`。 |
| `ExpressionExtensions` | `.../database/ExpressionExtensions.cs` | LINQ 表达式组合：`Compose<T>`/`And<T>`/`Or<T>`（动态拼 where）。 |
| `PostgresqlToCsvExporter` | `.../database/PostgresqlToCsvExporter.cs` | `TableToCsv`/`SelectToCsv`/`ToCsv`（`COPY ... TO STDOUT` 导出）。 |
| `BulkCopyException` / `NpgSqlParameterCreater` | 同目录 | 异常类 / `IDbParameterCreater` 实现。 |

- 详见 `be-data` 技能（批量操作小节）。

#### 分组查询构建器（query/）

用于维度 / 筛选条件需在运行时动态组合的**分组 / 聚合**查询：按分组类型与查询数据生成 WHERE / JOIN / GROUP BY / ORDER BY 片段和参数，不必手拼这些片段；生成的片段仍包进一条原生 SQL 执行（统计类查询的选型见 `be-data`「统计与复杂查询」）。

| 类/接口 | 文件 | 用途 |
|---------|------|------|
| `ISqlGroupHandler` / `DefaultSqlGroupHandler` | `.../query/ISqlGroupHandler.cs`、`DefaultSqlGroupHandler.cs` | 从分组类型 + 查询数据构建 WHERE/JOIN/GROUP BY/ORDER BY。 |
| `NpgsqlGroupHandler` / `SqlServerGroupHandler` | 同目录 | 数据库方言特化（Npgsql 保留键为独立列；SqlServer 用 `+','+` 拼接）。 |
| `IQueryHandler` / `DefaultQueryHandlerFactory` | `IQueryHandler.cs`、`IQueryHandlerFactory.cs` | 按 `WhereQueryType` 生成条件片段的处理器工厂。 |
| `BetweenQueryHandler`/`InOrNotQueryHandler`/`LikeQueryHandler`/`SingleSymbolQueryHandler` | 同目录 | 各条件处理器（BETWEEN、IN/NOT IN、LIKE/前缀/后缀/包含、=/>/>=/</<=）。 |
| `SqlGroup` / `GroupQueryData` | 同目录 | 结果 POCO（GroupKey/SelectGroupKey/Where/Join/OrderBy/List）/ 输入 POCO（GroupType/QueryType/Values）。 |
| `WhereQueryType`（枚举） | `.../query/WhereQueryType.cs` | `Equals,Between,In,NotIn,Greater,GreaterEquals,Less,LessEquals,Like,NotLike,StartsWith,EndsWith,Contains,NotContains`。 |

- 详见 `be-data` 技能。

#### Redis 缓存与分布式锁（redis/）

| 类 | 文件 | 用途 |
|----|------|------|
| `RedisCacheManager` | `.../redis/RedisCacheManager.cs` | 缓存域基类（**非抽象**）。构造 `(IRedisDatabase redis, ILogger log)`。内置：Polly 熔断（`ExceptionAllowed` 默认 3、`Duration` 默认 5 分钟，熔断期返回默认值）、防击穿（每 key `SemaphoreSlim` + double-check）、TTL ±10% 抖动防雪崩。方法：`GetSingle<TResult>(key, func, timespan?, default_value)`、`GetMultiple<TResult>(keys, func, offset?, default_value)`、`RemoveSingle(key)`、`RemoveMultiple(keys)`、`AddOrUpdate<TResult>(key, model, timespan?)`、`AddOrUpdateMultiple<TResult>(Tuple<string,TResult>[], offset?)`。 |
| `RedisLock` | `.../redis/RedisLock.cs` | 分布式锁，`IAsyncDisposable`。`Lock(key, timespan?)` 返回 `Task<bool>`（是否抢到）、`UnLock()` 返回 `Task<bool>`，`StringSet When.NotExists` + Lua 原子释放，`await using` 自动释放。 |
| `RedisExtension` | `.../redis/RedisExtension.cs` | DI：`AddRedisExtensionService(services, config)` 注册 `RedisLock`/`IRedisClient`/`IRedisDatabase`/`RedisOptions` 等；`AddRedisHealthCheck()`。配置节 `"RedisExtension"`。 |
| `RedisOptions` / `RedisHealthCheck` | 同目录 | `Connection`/`KeyPrefix`/`DefaultDatabase`；健康检查。 |

- 详见 `be-cache` 技能。

#### JSON 序列化（json/）

`DateTimeConverter`、`DateTimeNullableConverter`、`DateTimeOffsetConverter`、`DateTimeOffsetNullableConverter`（统一 `yyyy-MM-dd HH:mm:ss` 格式）、`JsonLowercasePolicy`（属性名全小写）。文件均在 `.../json/`。输出为**进程本地时间**（`Write` 里 `value.ToLocalTime()`），不是 ISO 8601；`DateTimeConverter` 的读取按 `DateTimeStyles.AssumeLocal` 解析。转换器只作用于 JSON body——查询串与路由参数绑定的日期不经它，调用方必须带时区（或与后端约定统一的时区口径）。

#### 其它工具（根目录）

`GpsHelper`、`TransGPS`（WGS-84/GCJ-02/BD-09 转换）、`PinYinConverter`（汉字转拼音）、`TimestampHelper`（Unix 时间戳）、`SocketExtension`、`UdpReceiveSocket`、`PdfSanitizer`。

---

### `ThirdNet.Vibe.WebAPI`（Web 框架库）

#### 分页与通用扩展（根 + controller/）

| 类 | 文件 | 用途 |
|----|------|------|
| `ThirdNetWebApiExtensions` | `Library/ThirdNet.Vibe.WebAPI/ThirdNetWebApiExtensions.cs` | **`ToPageListAsync<T>(this IQueryable<T> query, int page_index, int page_size, int? count=null)` → `Task<PageListInfo<List<T>>>`**（分页，框架提供，无需手写）。另有 `GetAllFunctions`/`GetAllPermissionCatalogs`（反射扫描端点与权限目录）。 |
| `PageListInfo<T>` | `.../PageListInfo.cs` | 分页结果 POCO：`List`/`Total`/`Index`/`Pages`。 |
| `WebApiException` | `.../WebApiException.cs` | 业务异常：`HttpStatusCode` + `Error`。 |
| `ErrorInfo` | `.../ErrorInfo.cs` | `error`/`error_description`/`code`。 |
| `DefaultOptions` | `.../DefaultOptions.cs` | 根配置：`DefaultConnectionString`/`VisitLog`/`Timestamp`/`SwaggerAuth`/`AdminSecret`。 |
> `SaveChangesWithUniqueGuardAsync` / `ConfigureAuditFields()` **不在**本库——它们是 Admin 模板自带的扩展，见 [admin-template.md](admin-template.md)「业务层失效助手与模板扩展」。

#### 框架数据库与实体（model/）

`ThirdNetDbContext`（`.../model/ThirdNetDbContext.cs`）—— 框架库 DbContext（public schema），管理：`IpBlackList`/`IpWhiteList`/`RolesInfoList`/`ApplicationInfoList`/`RolesAuthorityList`/`ApplicationAuthorityList`/`VisitLogList`/`VisitLogHistoryList`/`ActionList`/`PermissionCatalog`/`BackgroundInfo` 等。配套实体模型与 EF 配置在 `model/`、`model/configuration/`、`model/cache/`。

#### 认证（Authentication/）

| 类/接口 | 文件（Authentication/） | 用途 |
|---------|------|------|
| `IAccountValidator` | Bearer/Validation/IAccountValidator.cs | `Task<List<Claim>> Validate(account, password)`，校验账密并产出 JWT claims（无 scope）；`Task<List<Claim>> BuildClaimsAsync(long userId)`，不校验密码、按 userId 重建 claims（无密码重签 token 用；默认实现抛 `NotSupportedException`，Admin 的 `AdminAccountValidator` 已覆写）。 |
| `ICheckClient` / `DefaultCheckClient` | Basic/ | 应用（HMAC）认证：`Check(name, password, request)`；默认实现查应用缓存、校验 IP 白名单或 HMAC 签名。 |
| `IRolesProvider` / `DefaultRolesProvider` | Basic/ | `GetRolesAsync(name)`，默认读 `ApplicationAuthorityCache`。 |
| `IApiKeyValidator` / `ApiKeyValidationResult` | ApiKey/ | `ValidateAsync(apiKeyPlain)`；默认 no-op，Admin 项目用 `CachedApiKeyValidator` 覆盖。 |
| `BasicAuthenticationHandler` / `ApiKeyAuthenticationHandler` | Basic/、ApiKey/ | "Basic"/"ApiKey" scheme 处理器，写 `client_id`/`scope` claims。 |

**JWT 签名与 Token（Authentication/Bearer/）：**
`ISigner` / `RSASigner` / `SM2Signer`（Signing/）、`IJtiCheck`/`InMemoryJtiCheck`（JTI 去重）、`JwtTokenManager`/`JwtTokenGenerator`/`JwtHelper`、`JwtOptions`、`JwtSignType`（枚举 `SM2`/`RSA`，定义顺序即如此）、`ThirdNetTokenHandler`（TokenManagement/）。

- 详见 `be-auth` 技能。

#### 授权（Authorization/）—— 三层

| 层 | 类/特性 | 文件（Authorization/） | 用途 |
|----|---------|------|------|
| 权限（细粒度+通配符） | `[PermissionAuthorize("sys:user:add")]`（`PermissionAuthorizeAttribute`）、`PermissionAuthorizationHandler`、`PermissionAuthorizationRequirement`、`IPermissionProvider`、`PermissionMatcher` | Permission/ | 读 `admin_roles` claim → `IPermissionProvider.GetPermissionsAsync` → `PermissionMatcher.Matches`（支持 `*`、`sys:*`、`sys:user:*`）。多特性为 OR。 |
| 范围（scope） | `[ProviderAuthorize("scope1,scope2")]`、`ProviderAuthorizationHandler`、`ProviderRequirement` | Provider/ | 基于 JWT **scope claim** 的范围授权，按逗号拆分匹配。API Key 场景常用。 |
| 策略路由 | `ProviderPolicyProvider` | Provider/ | `IAuthorizationPolicyProvider`：`Permission*`→权限、`Provider*`→范围、其余回落默认。 |
| 角色 | `ThirdNetAuthorizationHandler`、`ThirdNetAuthorizationRequirement`、`RolesAuthorityComparer` | RoleBased/ | 默认基于角色的授权。 |

- 详见 `be-auth` 技能。

#### 过滤器（Filters/）

`ValidateModelAttribute`（`ModelState` 无效抛 `WebApiException(BadRequest)`）、`CustomExceptionFilter`（捕获 `WebApiException`→结构化 JSON 错误；其它→500 `server_error`）、`DefaultResultHeaderFilter`（加 `X-Content-Type-Options:nosniff`/`X-Frame-Options:deny`）、`AdminSecretAuthorizeAttribute`（校验 `X-Admin-Secret` 头，常量时间比较）。

**全局守卫**（`AddThirdNetDefaultMvc` 随 `AddMvc` 默认注册，Admin / Service 等全部宿主自动获得——**Startup 不要重复注册**；JWT 信任域横跨宿主，守卫放框架层才能保证各宿主行为一致）：

| 类 | 行为 | 豁免 / 开关 |
|----|------|------|
| `PasswordChangeRequiredAttribute` | 令牌携带 `pwd_change_required` 声明（`UserClaimTypes.PasswordChangeRequired`，存在即生效）且端点未标 `[AllowDuringPasswordChange]` → 403 `password_change_required` | 匿名端点（`[AllowAnonymous]`）自动豁免；白名单端点标 `[AllowDuringPasswordChange]`（类 / 方法级） |
| `ManagerUserTypeGuardAttribute` | 命名空间以 `.Controllers.Manager` 结尾的控制器拒收 `user_type=miniapp` 令牌 → 403 `invalid_user_type` | 端点或控制器标 `[AllowMiniAppUser]`（类 / 方法级）显式放行 |
| `ThirdNetGuardOptions` | 配置节 `ThirdNetGuard`：`EnablePasswordChangeGuard` / `EnableUserTypeGuard`（默认 true）、`PasswordChangeRequiredErrorCode` / `PasswordChangeRequiredMessage`（`password_change_required` / 请先修改密码后再继续操作）、`InvalidUserTypeErrorCode` / `InvalidUserTypeMessage`（`invalid_user_type` / 小程序令牌无权访问管理端） | 未配置的项取默认值；被拦抛 `WebApiException`，由 `CustomExceptionFilter` 转结构化 JSON |

- 白名单清单、触发与解除规则见 `be-auth` 技能「需改密令牌服务端强制」。

#### 中间件（Middleware/）

`AccountTokenCheckMiddleware`（Token `nbf` 与缓存失效时间比对，过期抛 `WebApiException(Unauthorized,"token_need_change")`）、`BlackIpMiddleware`（CIDR 黑名单，403——**需显式接入中间件管道**，现行模板的 `UseThirdNetMvc` 未自动挂载）、`RequestLoggerMiddleware`（经 `IVisitLogger` 记访问日志）；配套 `IAccountTokenTimeCache`/`DefaultAccountTokenTimeCache`、`IGetAccountTokenKey`/`DefaultGetAccountTokenKey`。

#### 限流（ratelimit/）

`ThirdNetRateLimitingExtensions`：`AddThirdNetIpRateLimiting()` / `AddThirdNetIpAndApplicationRateLimiting()` / `AddThirdNetIpAndApplicationPathRateLimiting()`（基于 ASP.NET Core 内置 `RateLimiter`，固定窗口/分钟，超限 429）。配置 `"RateLimiting": { "Enabled": true, "Times": 500 }`——`Enabled` 默认 `false`：历史版本只注册命名策略、没有 `[EnableRateLimiting]` 消费点，因此默认不生效；显式置 `true` 后按 `Times` 启用全局 IP 限流（`/health` 豁免），或给端点加 `[EnableRateLimiting("<策略名>")]` 消费命名策略。**Admin 模板在 `AddAdminCommonInfrastructure` 内实际注册的是 `AddThirdNetIpAndApplicationPathRateLimiting(config)`（IP+应用+路径 变体），而非 IP-only 版本。**

#### Multipart 上传（multipart/）

`MultipartData`：`Files`（`List<MultipartFileInfo>`）+ `DataList`（`List<MultipartStringInfo>`）。

#### 访问日志（Logging/）

`IVisitLogger` / `DefaultVisitLogger` / `DatabaseVisitLogger`、`NpgsqlVisitLogRunner`（`BackgroundRunner` 批量写访问日志）、`VisitLogCleanupRunner`（清理历史访问日志）、`VisitLogAuthMasker`（访问日志落库前对 `Authorization` 头掩码——Bearer 访问令牌 / Basic 凭据不得明文落 `t_visitlog.auth`；口径见模板 `docs/oper-log-security.md`）。

#### 内置管理控制器（controller/）

`CacheManagerController`、`RedisManagerController`、`LogManagerController`、`BackgroundLogController`（开箱即用的管理端点）、`DatabaseBackgroundLogger`（`IBackgroundLogger` 写库实现）、`ManagerControllerHelper`（`Check(context, server_secret)` 校验 admin secret）。

#### DI 与管线扩展

| 类 | 文件 | 用途 |
|----|------|------|
| `ThirdNetServiceCollectionExtensions` | `.../ThirdNetServiceCollectionExtensions.cs` | `AddThirdNetMvcWithPostgresql()`（MVC+认证+缓存 runner+过滤器+批量等一站式注册）、`AddThirdNetDefaultDatabaseAndCache()`、`AddThirdNetDefaultMvc()`。 |
| `ThirdNetApplicationBuilderExtensions` | `.../ThirdNetApplicationBuilderExtensions.cs` | `UseThirdNetMvc()` 管线顺序：ForwardedHeaders → RateLimiter → ExceptionHandler → Routing → RequestLogger → Authentication → Authorization → AccountTokenCheck → MapControllers。 |
| `HttpContextHelper` | `.../HttpContextHelper.cs` | `GetRemoteIp()`/`GetCurrentClientId()`/`GetCurrentUserName()`/`GetCurrentRoles()`/`GetCurrentIdentityProvider()`/`GetCurrentNameIdentifier()`。 |
| `DatabaseMigrationExtensions` | Data/DatabaseMigrationExtensions.cs | EF Core 迁移辅助。 |
| `CidrMatcher` | `.../CidrMatcher.cs` | CIDR 表示法 IP 匹配。 |
| `CorsOptions` / `ThirdNetCorsExtensions` | 根 | CORS 配置与辅助。 |
