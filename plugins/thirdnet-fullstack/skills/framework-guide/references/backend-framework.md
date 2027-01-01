# 框架类库可复用能力目录（`ThirdNet.Vibe.Common` / `ThirdNet.Vibe.WebAPI`）

本篇是框架两个类库**所有现成能力**的索引，回答「有什么、叫什么、在哪」。编写任何后端代码前先在此查找——你要的东西大概率框架已经提供，**不要重复造轮子**。用法细节（key、TTL、配置口径等）以指向的规则技能为准（`be-api`、`be-cache` 等），用 Skill 工具加载。

> 路径约定：框架库以 NuGet 引用，列出的文件路径为包内（对应框架仓 `backend/Library/` 下）的相对位置。代码中引用框架类时一律用**命名空间**。随 Admin 模板生成、不在框架 NuGet 里的类见 [admin-template.md](admin-template.md)。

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

通过 DI 一次性注册整套算法：`CryptoServiceExtensions.AddCrypto(CryptoStandard standard, int bcryptWorkFactor=11, bool usePbkdf2=false, int pbkdf2Iterations=0)`（Common 0.0.32 起默认 0 = 按算法校准值：国密 PBKDF2-SM3 300000 次、国际 PBKDF2-SHA512 600000 次；存量哈希按自带的迭代次数校验，登录成功时经 `IPasswordHasher.NeedsRehash` 自动升级，不需要批量重算），或自定义 `AddCrypto(Action<CryptoBuilder> configure)`。`CryptoBuilder` 提供 `UseHash/UseHmac/UseSymmetric/UseAsymmetric/UsePasswordHasher<TImpl>()`。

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
| `ThirdNetWebApiExtensions` | `Library/ThirdNet.Vibe.WebAPI/ThirdNetWebApiExtensions.cs` | **`ToPageListAsync<T>(this IQueryable<T> query, int page_index, int page_size, int? count=null)` → `Task<PageListInfo<List<T>>>`**（分页，框架提供，无需手写）。另有三个反射扫描方法：`GetAllFunctions`（端点清单）、`GetAllPermissionCatalogs`（`[PermissionAuthorize]` 权限目录）、`GetAllProviderScopes`（`[ProviderAuthorize]` 声明的 scope，WebAPI 0.0.41 起）。 |
| `PageListInfo<T>` | `.../PageListInfo.cs` | 分页结果 POCO：`List`/`Total`/`Index`/`Pages`。 |
| `DatabaseTransactionExtensions` | `Library/ThirdNet.Vibe.WebAPI/Data/DatabaseTransactionExtensions.cs` | **`ExecuteInSerializableTransactionAsync<T>(this DatabaseFacade, Func<Task<T>> action, int maxAttempts = 10)`**（另有 `Func<Task>` 无返回值重载）：在 SERIALIZABLE 事务中执行，事务被 40001 / 40P01 中止时清空变更跟踪器并自动重跑；委托须自包含（实体在委托内构造、结果用返回值带出、不做缓存 / Redis / HTTP）。另有指定隔离级别、不重跑的 `ExecuteInTransactionAsync`（事务被数据库中止后，回滚不再覆盖原始异常）。用法见 be-api「核心模式」第 5 条。 |
| `WebApiException` | `.../WebApiException.cs` | 业务异常：`HttpStatusCode` + `Error`。 |
| `ErrorInfo` | `.../ErrorInfo.cs` | `error`/`error_description`/`code`。 |
| `DefaultOptions` | `.../DefaultOptions.cs` | 根配置：`DefaultConnectionString`/`VisitLog`/`Timestamp`/`SwaggerAuth`/`AdminSecret`/`IpBlackList`（`IpBlackListOptions.Enabled`：IP 黑名单拦截开关，默认 `true`，WebAPI 0.0.41 起）。 |
> `SaveChangesWithUniqueGuardAsync` / `ConfigureAuditFields()` **不在**本库——它们是 Admin 模板自带的扩展，见 [admin-template.md](admin-template.md)「业务层失效助手与模板扩展」。

#### 框架数据库与实体（model/）

`ThirdNetDbContext`（`.../model/ThirdNetDbContext.cs`）—— 框架库 DbContext（public schema），`DbSet` 清单见下表（`ScopeCatalog` 是 WebAPI 0.0.41 起新增的，0.0.39 及更早没有）：

| `DbSet` 属性 | 实体 | 内容 |
|----|------|------|
| `IpBlackList` / `IpWhiteList` | `IpBlackList` / `IpWhiteList` | IP 黑名单（含封停时长）/ 白名单 |
| `RolesInfoList` | `RolesInfo` | 角色信息 |
| `ApplicationInfoList` | `ApplicationInfo` | 框架应用配置：应用标识、HMAC 签名密钥、scope 白名单（`scopes` 列）等；管理端 `public-login` 的 `client_id` 对应这里的 `application` |
| `RolesAuthorityList` | `RolesAuthority` | 角色拥有的权限（角色 → 域 / 控制器） |
| `ApplicationAuthorityList` | `ApplicationAuthority` | 应用 ↔ 角色关联 |
| `VisitLogList` / `VisitLogHistoryList` | `VisitLog` / `VisitLogHistory` | 访问日志与清理时归档的历史 |
| `ActionList` | `ActionList` | 系统提供的 Web API 方法清单（服务域 / 控制器 / 方法），启动时同步 |
| `PermissionCatalog` | `PermissionCatalog` | 权限目录：启动时反射 `[PermissionAuthorize]` 收集（只读的「权限查看」页） |
| `BackgroundInfo` | `BackgroundLog` | 后台任务日志（类在 `ThirdNet.Vibe.Common`） |
| `ScopeCatalog` | `ScopeCatalog` | scope 目录表 `t_scope_catalog(domain, scope)`：启动时反射 `[ProviderAuthorize]` 收集、各服务按自己的服务域增删；API Key 的 Scope 候选项从这里来 |

配套实体模型与 EF 配置在 `model/`、`model/configuration/`、`model/cache/`。

#### scope 目录（WebAPI 0.0.41 起）

- 每个服务启动时把本服务 `[ProviderAuthorize]` 声明的 scope 写进 `t_scope_catalog`，联合主键是（服务域, scope），服务域取进程名小写；只增删本域的行，收集结果为空时删掉本域的旧行。各服务的进程名必须唯一，否则域会对不上。
- Admin 模板 0.0.81 起带只读接口 `GET /api/manager/api-key/scopes`（`api:key:list` / `api:key:add` / `api:key:edit` 任一权限即可），返回 `{ scopes: [{ scope, domains }] }`，按 scope 升序，不缓存——管理后台前端 API Key 管理与应用管理两个弹窗的 Scope 候选下拉取的就是它。
- 建表迁移在 Admin 的框架库迁移里：升级顺序是先 Admin 后微服务；微服务先重启时表还不存在，那一次同步记一条错误日志并跳过，Admin 升级后把微服务再重启一次。

#### 认证（Authentication/）

| 类/接口 | 文件（Authentication/） | 用途 |
|---------|------|------|
| `IAccountValidator` | Bearer/Validation/IAccountValidator.cs | `Task<List<Claim>> Validate(account, password)`，校验账密并产出 JWT claims（无 scope）；`Task<List<Claim>> BuildClaimsAsync(long userId)`，不校验密码、按 userId 重建 claims（无密码重签 token 用；默认实现抛 `NotSupportedException`，Admin 的 `AdminAccountValidator` 已覆写）。 |
| `ICheckClient` / `DefaultCheckClient` | Basic/ | 应用（HMAC）认证：`Check(name, password, request)`；默认实现查应用缓存、校验 IP 白名单或 HMAC 签名。 |
| `IRolesProvider` / `DefaultRolesProvider` | Basic/ | `GetRolesAsync(name)`，默认读 `ApplicationAuthorityCache`。 |
| `IApiKeyValidator` / `ApiKeyValidationResult` | ApiKey/ | `ValidateAsync(apiKeyPlain)`；框架默认注册 `DefaultApiKeyValidator`（no-op，Key 认证一律失败），`AddAdminCacheServices` 里覆盖为 `CachedApiKeyValidator`（Admin 模板 0.0.85 / Service 模板 0.0.69 起两个宿主同样生效）。 |
| `BasicAuthenticationHandler` / `ApiKeyAuthenticationHandler` | Basic/、ApiKey/ | "Basic"/"ApiKey" scheme 处理器，写 `client_id`/`scope` claims。API Key 从 WebAPI 0.0.41 起走 `Authorization: Bearer sk-…`（JWT 的 `OnMessageReceived` 遇到 `sk-` 前缀就跳过，由 `ApiKeyAuthenticationHandler.TryExtractBearerApiKey` 取 Key），`X-API-Key` 请求头已停收——令牌、Key、应用签名都走 `Authorization` 头，一个请求只能带一种凭据。 |
| `ScopeResolver` | Authentication/ScopeResolver.cs | scope 的解析、校验与取交集，管理端与小程序的登录、重签共用：`ParseRequested` / `ParseWhitelist`（按逗号拆、去首尾空白、丢空项）、`ResolveStrict`（登录用：请求的每一项都须在应用白名单内，否则 400 `invalid_scope`）、`ResolveLenient`（重签用：按白名单取交集、静默丢弃）。请求为空默认 `offline_access`（`DefaultScope`）；白名单含 `*` 时全部允许；比较区分大小写。 |

**JWT 签名与 Token（Authentication/Bearer/）：**
`ISigner` / `RSASigner` / `SM2Signer`（Signing/）、`IJtiCheck`/`InMemoryJtiCheck`（JTI 去重）、`JwtTokenManager`/`JwtTokenGenerator`/`JwtHelper`、`JwtOptions`、`JwtSignType`（枚举 `SM2`/`RSA`，定义顺序即如此）、`ThirdNetTokenHandler`（TokenManagement/）。

- 详见 `be-auth` 技能。

#### 授权（Authorization/）—— 策略、权限、范围

| 层 | 类/特性 | 文件（Authorization/，另注者除外） | 用途 |
|----|---------|------|------|
| 默认策略 | 不带参数的 `[Authorize]` | `ThirdNetServiceCollectionExtensions.cs` | 只收管理端应用签名（Basic）与登录令牌（Bearer）两个方案，保留应用角色检查；API Key 不在其中（WebAPI 0.0.41 起；0.0.39 及更早默认策略也收 API Key）。 |
| 终端策略 | `ThirdNetPolicies.ManagerUser` / `ThirdNetPolicies.ApiKey` / `ThirdNetPolicies.ApplicationSignature`（RoleBased/`ThirdNetPolicies.cs`）、`ManagerUserAuthorizationHandler` / `ManagerUserRequirement`、`ApiKeyAuthorizationHandler` / `ApiKeyRequirement`、`ApplicationSignatureAuthorizationHandler` / `ApplicationSignatureRequirement` | RoleBased/ | `ManagerUser`：只接受 Bearer 方案认证成功的身份，且 `user_type` 缺省（旧令牌）或为 admin，保留应用角色检查——小程序令牌、API Key、应用签名都被拒。`ApiKey`：只接受 ApiKey 方案的身份，不查角色、不查 scope。`ApplicationSignature`（WebAPI 0.0.41 起）：只接受 Basic 方案认证成功的身份，保留应用角色检查——**登录令牌在这里不是凭据**，带管理端令牌或小程序令牌调是 401；给「应用签名换令牌」的端点用（Admin 的 `auth/login`、`auth/refresh`，见 [admin-template.md](admin-template.md)「控制器基类与操作者上下文」），不要只写 `[Authorize(AuthenticationSchemes = "Basic")]`，也不要在类上同时挂默认 `[Authorize]`。三个处理器都按「该方案的认证结果」判定，不看合并后的 `context.User`（与 `[ProviderAuthorize]` 组合时策略含两个方案，声明会合并）。策略名用常量 `ThirdNetPolicies.ManagerUser` / `ThirdNetPolicies.ApiKey` / `ThirdNetPolicies.ApplicationSignature`，不写字面量。 |
| 权限（细粒度+通配符） | `[PermissionAuthorize("sys:user:add")]`（`PermissionAuthorizeAttribute`）、`PermissionAuthorizationHandler`、`PermissionAuthorizationRequirement`、`IPermissionProvider`、`PermissionMatcher` | Permission/ | 读 `admin_roles` claim → `IPermissionProvider.GetPermissionsAsync` → `PermissionMatcher.Matches`（支持 `*`、`sys:*`、`sys:user:*`）。多特性为 OR。 |
| 范围（scope） | `[ProviderAuthorize("scope1,scope2")]`、`ProviderAuthorizationHandler`、`ProviderRequirement` | Provider/ | 凭据的 `scope` claim 与声明的 scope 取交集（两边都去首尾空白、区分大小写），命中任一项才放行，否则 `Fail()`。可单独使用，也可叠在 `ManagerUser`、`AppUser`（Admin 模板定义）、`ApiKey` 三种终端策略上，共四种组合；各自放行哪类凭据、401 与 403 怎么分见 `be-auth`「范围授权」。构造特性时校验 scope 名：按逗号拆、去空白后至少一项，每项只含 ASCII 字母、数字与 `: _ - .`，且不得为 `offline_access`（登录令牌默认都带它，声明它等于对所有登录用户开放）；不合法抛 `ArgumentException`，写错在启动构建控制器时就暴露。 |
| 策略路由 | `ProviderPolicyProvider` | Provider/ | `IAuthorizationPolicyProvider`：`Permission*`→权限、`Provider*`→范围、其余回落默认。 |
| 角色 | `ThirdNetAuthorizationHandler`、`ThirdNetAuthorizationRequirement`、`RolesAuthorityComparer` | RoleBased/ | 默认基于角色的授权（应用角色通配符 `*`）。 |

- WebAPI 0.0.41 起没有 `Logon` / `Basic` / `Both` 三个具名策略（0.0.39 及更早有，已删除）：老项目自定义接口上写了它们的，换成 `ManagerUser` 或对应的新策略，否则请求时报 500。
- 策略怎么选、组合怎么标、升级时哪些控制器要改见 `be-auth` 技能。

#### 过滤器（Filters/）

`ValidateModelAttribute`（`ModelState` 无效抛 `WebApiException(BadRequest)`，`validation_error`）、`CustomExceptionFilter`（捕获 `WebApiException`→结构化 JSON 错误；其它→500 `server_error`）、`DefaultResultHeaderFilter`（加 `X-Content-Type-Options:nosniff`/`X-Frame-Options:deny`）、`AdminSecretAuthorizeAttribute`（校验 `X-Admin-Secret` 头，常量时间比较）。

**全局守卫**（`AddThirdNetDefaultMvc` 随 `AddMvc` 默认注册，Admin / Service 等全部宿主自动获得——**Startup 不要重复注册**；JWT 信任域横跨宿主，守卫放框架层才能保证各宿主行为一致）：

| 类 | 行为 | 豁免 / 开关 |
|----|------|------|
| `PasswordChangeRequiredAttribute` | 令牌携带 `pwd_change_required` 声明（`UserClaimTypes.PasswordChangeRequired`，存在即生效）且端点未标 `[AllowDuringPasswordChange]` → 403 `password_change_required`。实现 `IOrderedFilter`，顺序在 `AddThirdNetDefaultMvc` 的注册处指定（`ExecutionOrder = -1000`，WebAPI 0.0.41 起）——先于模型校验（`ValidateModelAttribute`）执行：需改密令牌带不合法的请求体调写接口也是 403，不再先给 400 的字段校验信息（请求体仍会被读取，只是响应统一成 403） | 匿名端点（`[AllowAnonymous]`）自动豁免；白名单端点标 `[AllowDuringPasswordChange]`（类 / 方法级） |
| `ThirdNetGuardOptions` | 配置节 `ThirdNetGuard`：`EnablePasswordChangeGuard`（默认 true）、`PasswordChangeRequiredErrorCode` / `PasswordChangeRequiredMessage`（`password_change_required` / 请先修改密码后再继续操作） | 未配置的项取默认值；被拦抛 `WebApiException`，由 `CustomExceptionFilter` 转结构化 JSON |

- 全局守卫只剩这一项（WebAPI 0.0.41 起）。WebAPI 0.0.41 起没有按命名空间拒收小程序令牌的 `ManagerUserTypeGuardAttribute`（0.0.39 及更早有，已删除）：终端隔离改由模板 `AdminControllerBase` 上的 `ManagerUser` 策略表达（见 [admin-template.md](admin-template.md)「控制器基类与操作者上下文」），不继承该基类、走默认策略的管理端接口对小程序令牌返回 403——拦它的是授权层的应用角色检查（小程序令牌没有应用角色声明），响应体为空，0.0.39 及更早也是这样；旧守卫是动作过滤器，授权放行后才执行，0.0.39 及更早带小程序令牌访问管理端的匿名接口时才由它拒绝（403 `invalid_user_type`），现在匿名接口带小程序令牌访问则放行；只标 `[ProviderAuthorize]` 的接口按 scope 判定（带该 scope 的小程序令牌也放行）；现在只有刷新接口在「请求体里的刷新令牌属于另一个终端」时仍返回 401 `invalid_user_type`。
- 白名单清单、触发与解除规则见 `be-auth` 技能「需改密令牌服务端强制」。

#### 中间件（Middleware/）

`AccountTokenCheckMiddleware`（Token `nbf` 与缓存失效时间比对，过期抛 `WebApiException(Unauthorized,"token_need_change")`）、`BlackIpMiddleware`（IP 黑名单：来源 IP 命中未过期的精确地址或 CIDR 网段〔网段只认 IPv4 来源〕时回 403、不写响应体；**由 `UseThirdNetMvc` 自动注册**——WebAPI 0.0.41 起排在 `UseForwardedHeaders` 之后（看到的是代理还原后的客户端 IP）、RateLimiter 之前；开关 `IpBlackList:Enabled` 默认 `true`，设为 `false` 时不注册、黑名单只保留管理功能；`/health*` 不豁免，`IpWhiteListCache` 同）、`RequestLoggerMiddleware`（经 `IVisitLogger` 记访问日志）；配套 `IAccountTokenTimeCache`/`DefaultAccountTokenTimeCache`、`IGetAccountTokenKey`/`DefaultGetAccountTokenKey`。

**IP 黑名单（WebAPI 0.0.41 起真正拦截）**：名单来自 `IpBlackListCache`（框架注册的单例、兼作后台服务，从框架库加载），命中且未过期（`Time` 加 `Duration` 小时）时回 403、不写响应体；排在限流之前，被封禁的来源不占限流配额；**`/health*` 不豁免**——健康检查的豁免只在限流器里，封禁了探活来源时健康检查也会 403。管理接口在 Admin 模板：`api/manager/api-blacklist`（`list` / `create` / `update` / `delete/{ip}`，权限 `api:blacklist:list` / `add` / `edit` / `remove`）。项目里不要再手动 `UseMiddleware<BlackIpMiddleware>`。从 Admin 模板 0.0.78 及更早升级：库里有未过期封禁记录的来源升级后立即被拦，上线前核对黑名单表。

#### 限流（ratelimit/）

`ThirdNetRateLimitingExtensions`：`AddThirdNetIpRateLimiting()` / `AddThirdNetIpAndApplicationRateLimiting()` / `AddThirdNetIpAndApplicationPathRateLimiting()`（基于 ASP.NET Core 内置 `RateLimiter`，固定窗口/分钟，超限 429）。配置 `"RateLimiting": { "Enabled": true, "Times": 500 }`——`Enabled` 默认 `false`：历史版本只注册命名策略、没有 `[EnableRateLimiting]` 消费点，因此默认不生效；显式置 `true` 后按 `Times` 启用全局 IP 限流（`/health` 豁免），或给端点加 `[EnableRateLimiting("<策略名>")]` 消费命名策略。**Admin 模板在 `AddAdminCommonInfrastructure` 内实际注册的是 `AddThirdNetIpAndApplicationPathRateLimiting(config)`（IP+应用+路径 变体），而非 IP-only 版本。**

#### Multipart 上传（multipart/）

`MultipartData`：`Files`（`List<MultipartFileInfo>`）+ `DataList`（`List<MultipartStringInfo>`）。

#### 访问日志（Logging/）

`IVisitLogger` / `DefaultVisitLogger` / `DatabaseVisitLogger`、`NpgsqlVisitLogRunner`（`BackgroundRunner` 批量写访问日志）、`VisitLogCleanupRunner`（清理历史访问日志）、`VisitLogAuthMasker`（访问日志落库前对 `Authorization` 头掩码——Bearer 访问令牌 / Basic 凭据不得明文落 `t_visitlog.auth`；口径见框架仓 `docs/oper-log-security.md`（在框架仓根目录，不随模板下发））。

#### 内置管理控制器（controller/）

`CacheManagerController`、`RedisManagerController`、`LogManagerController`、`BackgroundLogController`（开箱即用的管理端点）、`DatabaseBackgroundLogger`（`IBackgroundLogger` 写库实现）、`ManagerControllerHelper`（`Check(context, server_secret)` 校验 admin secret）。

#### DI 与管线扩展

| 类 | 文件 | 用途 |
|----|------|------|
| `ThirdNetServiceCollectionExtensions` | `.../ThirdNetServiceCollectionExtensions.cs` | `AddThirdNetMvcWithPostgresql()`（MVC+认证+缓存 runner+过滤器+批量等一站式注册）、`AddThirdNetDefaultDatabaseAndCache()`、`AddThirdNetDefaultMvc()`。 |
| `ThirdNetApplicationBuilderExtensions` | `.../ThirdNetApplicationBuilderExtensions.cs` | `UseThirdNetMvc()` 管线顺序：ForwardedHeaders → IpBlackList（`UseThirdNetIpBlackList` / `BlackIpMiddleware`，WebAPI 0.0.41 起；`IpBlackList:Enabled` 为 `false` 时不注册）→ RateLimiter（只在宿主注册了 `RateLimiterOptions` 时才挂，WebAPI 0.0.42 起）→ ExceptionHandler → Routing → RequestLogger → Authentication → Authorization → AccountTokenCheck → MapControllers；帮助页由宿主的 `UseAdminCommonMiddleware` 排在 `UseThirdNetMvc` 之后（Admin 模板 0.0.85 / Service 模板 0.0.69 起，见 [service-template.md](service-template.md)「中间件执行顺序」）。 |
| `HttpContextHelper` | `.../HttpContextHelper.cs` | `GetRemoteIp()`/`GetCurrentClientId()`/`GetCurrentUserName()`/`GetCurrentRoles()`/`GetCurrentIdentityProvider()`/`GetCurrentNameIdentifier()`。 |
| `DatabaseMigrationExtensions` | Data/DatabaseMigrationExtensions.cs | EF Core 迁移辅助。 |
| `CidrMatcher` | `.../CidrMatcher.cs` | CIDR 表示法 IP 匹配。 |
| `CorsOptions` / `ThirdNetCorsExtensions` | 根 | CORS 配置与辅助（`AddThirdNetCors`：`Cors` 节的 `AllowedOrigins` 支持 `*` 通配符——域名写法 `*.example.com` 跨点匹配多级子域、不含本身，IP 网段写法只对 IPv4 形态的来源 host 生效、不足四段时按前缀匹配（WebAPI 0.0.42 起）；空数组不匹配任何来源，没有 `Cors` 节不注册）。 |
| `ThirdNetDatabaseHelper` | `.../ThirdNetDatabaseHelper.cs` | 启动同步的三个 `IHost` 扩展：`InitializeFunctionTableAsync()`（端点功能表 `ActionList`）、`InitializePermissionCatalogTableAsync()`（权限目录 `PermissionCatalog`）、`InitializeScopeCatalogTableAsync()`（scope 目录，WebAPI 0.0.41 起）。三项都按服务域（进程名小写）分区、只增删本域的行；另有 `SeedThirdNetDbAsync(ThirdNetDbContext)`（框架库种子，Admin 的 `MigrateHelper` 调）、`AddInitDbWithPostgresql(...)`、`GetConnectionStringWithAppName(...)`。 |

#### 可复用扩展点（集中清单）

框架与模板按接口暴露的替换点，散在各节的收在这里。「框架默认」列是 `AddThirdNetMvcWithPostgresql` 里注册的实现；「模板里谁替换」列对照 Admin 主工程的 Startup（`Admin` = Admin 主工程，`Service` = 微服务模板）。

| 接口 | 定义位置 | 框架默认 | 模板里谁替换 | 用途 |
|----|---------|--------|------------|------|
| `IAccountValidator` | WebAPI `Authentication/Bearer/Validation/` | 无（框架不注册） | Admin：`AdminAccountValidator`（`Auth/`，Scoped）；Service 不登录、不注册 | 校验账密、产出 JWT claims；无密码重签时按 userId 重建 claims |
| `IApiKeyValidator` | WebAPI `Authentication/ApiKey/` | `DefaultApiKeyValidator`（Transient，no-op） | Admin 与 Service：`AddAdminCacheServices` 里替换为 `CachedApiKeyValidator`（Admin 模板 0.0.85 / Service 模板 0.0.69 起） | API Key 校验。不替换时 Key 认证一律失败 |
| `IPermissionProvider` | WebAPI `Authorization/Permission/` | 无（框架只注册处理器 `PermissionAuthorizationHandler`） | Admin 与 Service 都注册 `CachePermissionProvider`（`Tools/{ProjectName}.Cache/Auth/`，Scoped） | 按角色解析权限串，供 `[PermissionAuthorize]` |
| `ICheckClient` / `IRolesProvider` | WebAPI `Authentication/Basic/` | `DefaultCheckClient` / `DefaultRolesProvider`（Transient） | 模板不替换 | 应用签名认证（查应用缓存、校验 IP 白名单或 HMAC 签名）与取应用角色 |
| `IGetAccountTokenKey` | WebAPI `Middleware/` | `DefaultGetAccountTokenKey`（Singleton） | Admin 与 Service 都注册 `AccountTokenKeyProvider`（`{ProjectName}.Common.Auth`） | 强退 / 改密后令牌失效检查的取键；不替换则与 Admin 写入的 `token.time.{userType}.{userId}` 对不上，强退对 Service 不生效 |
| `IAccountTokenTimeCache` | WebAPI `Middleware/` | `DefaultAccountTokenTimeCache`（Singleton，恒返回未命中） | Admin 与 Service 都经 `AddAdminCacheServices()` 用 `Replace` 换成 `TokenCache`（`Tools/{ProjectName}.Cache/Domain/`） | 令牌失效时间（未替换时失效检查永不命中） |
| `IJtiCheck` | WebAPI `Authentication/Bearer/Signing/` | `InMemoryJtiCheck`（Singleton，`JwtHelper.AddThirdNetJwt` 注册） | Admin 与 Service 都经 `AddAdminCacheServices()` 用 `Replace` 换成 `RedisJtiCheck`（`Tools/{ProjectName}.Cache/Auth/`，SET NX 原子消费） | refresh token 的 jti 一次性消费 |
| `IVisitLogger` | WebAPI `Logging/` | `NpgsqlVisitLogRunner`（Singleton + HostedService） | 模板不替换 | 访问日志落库 |
| `IBackgroundLogger` | Common `async/` | `DatabaseBackgroundLogger`（WebAPI `controller/`） | 模板不替换；操作日志另有模板层的 `IOperLogLogger` | 后台任务日志 |
| `IStorageProvider` / `IFileUrlResolver` | 模板 `Tools/{ProjectName}.Common/Storage/`（`IStorageProvider` 在框架库 `Storage/`） | — | 按 `Storage:Provider` 注册 `LocalStorageProvider` 或 `FtpStorageProvider`，`FileUrlResolver`（`AddThirdNetStorage`） | 上传文件的落盘与 `storage_path` ↔ 访问地址换算 |

模板层（不在框架库）的扩展点：

| 扩展点 | 位置 | 怎么扩展 |
|----|------|------|
| `IAppAuthMethodHandler` | Admin `Services/AppAuth/` | 小程序登录方法：一个 `Method` 一个实现（现有 `WeChatOpenidHandler`、`PasswordHandler`，均 Scoped 注册），登录服务按方法名分发 |
| 菜单定义 | Admin `Data/MenuSync.cs` 的 `BuildDefinitions()`；微服务 `Data/ServiceMenuSync.cs` 的 `BuildDefinitions()` | 追加 `MenuDef`，启动时幂等对账进 `admin.t_sys_menu`（见 [admin-template.md](admin-template.md)「菜单对账」） |
| 权限目录 | 控制器动作上的 `[PermissionAuthorize("…")]` | 无需登记：启动时反射收集，按服务域同步到权限目录 |
| scope 目录 | 动作上的 `[ProviderAuthorize("…")]` | 无需登记：启动时反射收集，按服务域同步到 `t_scope_catalog` |
| 系统枚举字典 | Admin `Tools/{ProjectName}.Common/Enums/` 里带 `[SystemDict]` 的枚举、带 `[EnumMeta]` 的成员 | `SystemEnumRegistry` 只扫 Admin 自己的 Common 程序集，启动时同步到字典表（Service 的 Common 副本不在此列） |
| 操作日志落库 | Admin `OperLog/` 的 `IOperLogLogger` | 默认 `DatabaseOperLogLogger`（每 30s 批量写）；另可经 `OperLogRedactor.AddSensitiveKeys` 追加业务敏感键 |

- 这些接口怎么用（注册顺序、替换时的注意事项）见 `be-auth`「认证」「授权」、`be-api`「DI 注册」与 `be-data`。
