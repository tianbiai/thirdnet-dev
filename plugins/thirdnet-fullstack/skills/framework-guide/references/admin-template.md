# Admin 模板：模板生成层、项目结构与内置模块

本篇讲 `dotnet new thirdnet-admin` 生成的 Admin 项目里**随项目带出**的部分：模板生成层的类（不在框架 NuGet 里）、命名约定与生成后的目录结构、内置模块对照（控制器 ↔ 前端模块）。框架库本身的类清单见 [backend-framework.md](backend-framework.md)；Program.cs 与 Startup.cs 的 DI 管道见 [startup-pipeline.md](startup-pipeline.md)。

> 路径约定：本篇列出的是**生成项目内**的相对路径（相对 Admin 解决方案根），用 `{ProjectName}` 占位（生成后替换为实际项目前缀）。代码中引用这些类时一律用**命名空间**。

## 模板生成层（非框架，随项目生成）

这些类**不在框架 NuGet 里**，而是 `dotnet new thirdnet-admin` 生成项目时带出，位于生成项目的 `Tools/{ProjectName}.Common`、`Tools/{ProjectName}.Cache`、`Admin/{ProjectName}.Admin.APIService`。命名空间以 `{ProjectName}` 前缀，**并非统一带 `.Admin.`**：主机 / 数据库层是 `{ProjectName}.Admin.APIService` / `{ProjectName}.Admin.Database`，公共工具层 `Tools/{ProjectName}.Common`、`Tools/{ProjectName}.Cache` 的命名空间是 `{ProjectName}.Common.*` / `{ProjectName}.Cache.*`（无 `.Admin.` 中缀），注意区分。

### 控制器基类与操作者上下文

| 类 | 命名空间 | 参考文件 | 用途 |
|----|---------|---------|------|
| `AdminControllerBase` | `{ProjectName}.Common.Controllers` | `Tools/{ProjectName}.Common/Controllers/AdminControllerBase.cs` | 抽象 `[ApiController][Authorize]`。属性 `CurrentUserId`/`CurrentUserName`/`CurrentDeptId`；`IActionFilter` 在 Action 前自动 `IOperatorContext.Initialize(CurrentUserId)`（ApiKey 鉴权跳过）。 |
| `IOperatorContext` | `{ProjectName}.Common.Interfaces` | `.../Interfaces/IOperatorContext.cs` | `Initialize(long operatorId)`。 |
| `OperatorContext` | `{ProjectName}.Cache.Context` | `Tools/{ProjectName}.Cache/Context/OperatorContext.cs` | Scoped，基于 `AsyncMemo`。`GetPermissions()`/`HasWildcardPermission()`/`GetUserInfo()`/`GetUserRoleIds()`/`GetVisibleDeptIds()`。 |
| `ClaimsPrincipalExtensions` | `{ProjectName}.Common.Extensions` | `.../Extensions/ClaimsPrincipalExtensions.cs` | `GetUserId()`/`GetUserName()`/`GetDeptId()`（从 JWT claim 取）。 |
| `DeptFilterHelper` | `{ProjectName}.Common.Extensions` | 以模板实际文件为准 | 部门数据范围过滤，`GetVisibleDeptIds()`（把可见 `dept_id` 注入 `Where`）。 |

### 分页 / 常量

| 类 | 命名空间 | 用途 |
|----|---------|------|
| `PageQueryDto` | `{ProjectName}.Common.DTOs` | 基础分页入参：`page_index`(默认1)/`page_size`(默认20，上限1000)。 |
| `IdResult` | `{ProjectName}.Common.DTOs` | 新增/更新操作的返回类型，含 `id`。 |
| `UploadResult` | `{ProjectName}.Common.DTOs` | 文件上传响应，含 `file_name`（GUID 文件名 + 扩展名）、`storage_path`（相对存储路径如 `2026/06/xxx.jpg`，与存储引擎/域名解耦——**业务字段应持久化此值**，写入前经 `IFileUrlResolver.Normalize` 归一化）和 `url`（后端按当前存储配置拼接的**完整绝对地址**：Local 存储补请求 origin，FTP/CDN 用 BaseUrl——仅供即时展示，不要持久化，读时由 `IFileUrlResolver.Resolve` 从 `storage_path` 还原）。 |
| `SystemConfigKeys` | `{ProjectName}.Common.Constants` | 系统配置键常量（对应 `t_sys_config.config_key`，见下表）。 |

**`SystemConfigKeys` 全部键**：

| 常量 | 值 | 默认 |
|------|----|------|
| `MaxLoginAttempts` | `max_login_attempts` | 5 |
| `LockoutDurationHours` | `lockout_duration_hours` | 12 |
| `SessionTimeoutMinutes` | `session_timeout_minutes` | 15 |
| `PasswordExpiryDays` | `password_expiry_days` | 0（永不过期；密码超过天数则登录时 `must_change_password=true`） |
| `PasswordAllowReuse` | `password_allow_reuse` | true（后台自助改密允许新密码与旧密码相同；false 时 400 `password_reused`） |
| `AppPasswordExpiryDays` | `app_password_expiry_days` | 0（永不过期；小程序独立配置） |
| `AppPasswordAllowReuse` | `app_password_allow_reuse` | true（小程序自助改密同上，独立配置） |
| `ShowLoginErrorDetail` | `show_login_error_detail` | false |
| `CaptchaEnabled` | `captcha_enabled` | false |
| `UploadAllowedExtensions` | `upload_allowed_extensions` | 15 种 |
| `UploadMaxFileSize` | `upload_max_file_size` | 10（MB） |
| `HeartbeatIntervalSeconds` | `heartbeat_interval_seconds` | 180（在线阈值 3×） |
| `MenuCollapseThreshold` | `menu_collapse_threshold` | 20（前端菜单总数超过时侧边栏目录默认收起） |

> 默认值的事实源是 `ConfigSync.Defaults`（Admin 模板 `Data/ConfigSync.cs`）：启动时缺则插、不覆盖已有值、从不删除。布尔键种子为 `"true"` / `"false"` 字面量、`config_type=2`，经 `ConfigCache.GetConfigBool(key, defaultValue)` 读取——仅值为 null 才回退默认值，其余只有 `"true"` 为真（服务端不做写入校验，配置页开关只产生这两个值）。
>
> **键名不得以敏感后缀结尾**：`OperLogRedactor.IsSensitiveKey` 把键名去 `_` / `-` 转小写后按后缀匹配 `token` / `password` / `passwd` / `secret` / `privatekey` / `salt` / `credential` / `pepper` / `key`（`key` 有白名单 `configkey` / `rolekey` / `dictkey` / `appkey`；复数形式同样命中，`phone` / `configvalue` 为精确匹配的敏感键）。命中的键在系统配置页会被后端掩码成 `******`（`is_sensitive=true`，敏感行优先渲染为掩码串），布尔开关随之失效——所以同密码口径的两个键刻意命名为 `password_allow_reuse` / `app_password_allow_reuse`，而不是以 `password` 结尾。

### 操作日志（OperLog/）

| 类 | 命名空间 | 用途 |
|----|---------|------|
| `[OperLog]`（`OperLogAttribute`） | `{ProjectName}.Common.OperLog` | 标记 Action 记录操作日志：`Title`/`BusinessType`/`RecordResponse`（默认 `true`）/`RecordFailure`（默认 `false`）。 |
| `OperLogFilter` | 同上 | `IAsyncActionFilter`，拦截 `[OperLog]` 采集请求/响应。 |
| `IOperLogLogger` / `OperLogEntry` | 同上 | 日志接口 / 日志 POCO。 |
| `DatabaseOperLogLogger` | 同上 | `BackgroundRunner` + `IOperLogLogger`，每 30s 经 `IDbAsyncBulk` 批量写 `admin.t_sys_oper_log`。 |
| `OperLogRedactor` | 同上 | 请求 / 响应载荷脱敏：`Redact(json)`、`IsSensitiveKey`、`AddSensitiveKeys`（项目追加业务密钥键）、`Truncate`。口径：签发令牌 / 密钥或返回敏感信息的端点 `RecordResponse = false`，需失败审计的登录类端点 `RecordFailure = true`——见模板 `docs/oper-log-security.md` 与 be-api「权限 + 操作日志组合」。同一套 `IsSensitiveKey` 也用于系统配置页的敏感键掩码——后缀清单与配置键命名约束见上文「分页 / 常量」。 |

### 枚举字典（Enums/）

| 类 | 命名空间 | 用途 |
|----|---------|------|
| `[SystemDict]`（`SystemDictAttribute`） | `{ProjectName}.Common.Enums` | 标记枚举为系统字典：`DictTypeKey`/`DisplayName`，**仅 Admin** 启动时自动同步到 `t_sys_dict_type`/`t_sys_dict_data`（Service 的 `MigrateHelper` 不调用）。 |
| `[EnumMeta]`（`EnumMetaAttribute`） | 同上 | 标记枚举成员：`Label`（显示名）。属性上另有 `DbValue`，但当前基线的 `EnumHelper` / `SystemEnumDictSync` 不读取它，字典入库值固定为数值 `ToString()`——不要依赖它做字符串入库。 |
| `SystemEnumRegistry` | 同上 | 反射扫描带 `[SystemDict]` 的枚举——只扫 `typeof(SystemEnumRegistry).Assembly`，即 **Admin 自己的** `{ProjectName}.Common`；Service 的 Common 副本不在此列。 |
| `SystemEnumDictSync` | `{ProjectName}.Admin.APIService.Data` | `SyncAsync(AdminDbContext)`，幂等同步代码枚举到库（触发点只有 Admin 的 `MigrateHelper`）。 |

> 同步触发点：`Program.cs` 调 `host.InitializeDatabasesAsync()`（即 `MigrateHelper.InitializeDatabasesAsync(this IHost)` 扩展，`Admin/{ProjectName}.Admin.APIService/MigrateHelper.cs`），迁移 `AdminDbContext` 后依次执行：`MenuSync.SyncAsync`（菜单对账，见下节；有变更则 `MenuCache.RemoveMenuTree()`）→ `ConfigSync.SyncAsync(db)`（默认配置：缺则补、不覆盖、不删）→ `SeedData.EnsureAdminSeedData`（首次种子）→ `SystemEnumDictSync.SyncAsync(db)`（本节）。

### 菜单对账（Data/）——菜单是代码定义，启动自动入库

菜单**不是手插的数据**：Admin 与每个微服务各自在代码里持有菜单定义，每次启动幂等对账进 `admin.t_sys_menu`。新增模块的目录 / 页面 / 按钮要写进定义列表——直接往表里 INSERT 的行换库即丢，对账也不认。

| 类 | 命名空间 | 参考文件 | 用途 |
|----|---------|---------|------|
| `MenuDef` | `{ProjectName}.Common.Data` | `Tools/{ProjectName}.Common/Data/MenuDef.cs` | 菜单定义记录，位置参数依次为 `Key / ParentKey / MenuName / MenuType / Permission / PermissionPrefix / Path / Component / Icon / OrderNum / Visible / Status / IsExternal / Remark`。`Key` 是**合成键**（与 `MenuSyncHelper.DeriveKey` 对库内既有行的推导一致）：通配 → `*`；按钮 → 权限串；目录 → `dir:` + `permission_prefix`；页面 → `page:` + `permission_prefix`；`ParentKey` 填父级的合成键（顶级为 `null`）。 |
| `MenuSyncHelper` | 同上 | `Tools/{ProjectName}.Common/Data/MenuSyncHelper.cs` | 唯一的 upsert 实现：`UpsertAsync(DbConnection, table, IReadOnlyList<MenuDef>)` → `MenuSyncResult`。策略：**缺则插、结构字段变则更、`menu_name` 永不覆盖（保住客户在菜单管理里的改名）、从不硬删**；raw SQL，微服务不引用 `AdminDbContext`，Admin 与各微服务的菜单同表共存。 |
| `MenuSyncResult` | 同上 | `Tools/{ProjectName}.Common/Data/MenuSyncResult.cs` | `WildcardMenuId`（通配菜单 id，供首次 bootstrap 建角色-菜单关联）+ `Changed`（本次是否产生写入，供调用方清菜单树缓存）。 |
| `MenuSync` | `{ProjectName}.Admin.APIService.Data` | `Admin/{ProjectName}.Admin.APIService/Data/MenuSync.cs` | Admin 的菜单定义：`Definitions`（由私有 `BuildDefinitions()` 返回）是 **Admin 菜单的唯一事实源**；`SyncAsync(connectionString)` 对账到 `admin.t_sys_menu`。私有构造辅助：`Page(dirPrefix, name, path, component, prefix, icon, order, remark = "")`（合成 `page:`+prefix，父为 `dir:`+dirPrefix）与 `Buttons(pagePrefix, pageName, names, keys)`（按页面权限前缀批量生成按钮，权限串 = `{pagePrefix}:{key}`）。 |
| `ServiceMenuSync` | `{ServiceName}.API.Data` | `{ServiceName}.API/Data/ServiceMenuSync.cs` | 微服务的菜单定义：私有 `BuildDefinitions()` 默认空列表（空则不触库，不要求 Admin 先在线）。挂菜单时在此追加 `MenuDef`，**用服务专属权限前缀**（如 `order:*`），避免与 Admin 的 `sys:*` / `api:*` 碰撞。 |

- **页面与前端的关系**：页面 `Component` 填相对 `src/views/` 的路径（不带 `views/` 前缀与 `.vue` 后缀，如 `system/user/index` ↔ `src/views/system/user/index.vue`），管理后台登录后按菜单树动态注册路由——没有页面定义的新模块在后台里进不去。按钮级定义的 `Permission` 就是 `[PermissionAuthorize]` 用的权限串，角色在「角色管理」里关联后才拥有。
- **新增模块怎么写**（Admin）：在 `MenuSync.BuildDefinitions()` 追加。挂到已有目录下（示例：挂到「系统管理」`dir:sys`）：

  ```csharp
  // 页面：父目录前缀 sys；路由段 notice；组件 src/views/notice/index.vue；权限前缀 sys:notice
  list.Add(Page("sys", "通知管理", "notice", "notice/index", "sys:notice", "list", 6));
  // 按钮：名称与权限 action 一一对应，权限串 = {权限前缀}:{action}
  list.AddRange(Buttons("sys:notice", "通知管理",
      ["列表", "查询", "新增", "修改", "删除"], ["list", "query", "add", "edit", "remove"]));
  ```

  需要新目录时再加一行 `new("dir:biz", null, "业务管理", MenuTypeEnum.Directory, "", "biz", "", "", "tools", 5, VisibleEnum.Show, StatusEnum.Normal, false, "")`（图标名取前端 `utils/iconMap.ts` 里已有的，如 `tools` / `list` / `bell`），随后页面的首参改填 `biz`、权限前缀换成 `biz:notice`。
- **目录的 `permission_prefix` 不只是 Key 的一部分**：角色管理里把整个目录勾满时，后端（`SysRoleService`）会把这条关联压缩成一条 `{目录前缀}:*` 的通配权限（如 `sys:*`），前缀对不上的后代按钮另由兜底逻辑逐条补记。所以页面的权限前缀首段要跟所在目录的前缀一致（`dir:sys` 下用 `sys:notice`，新目录 `dir:biz` 下用 `biz:notice`），整目录授权才干净。存量有例外——「系统运维」`dir:maint` 下的页面用的是 `sys:*`，靠兜底逻辑覆盖，新模块不要照这个例外写。
- `PermissionCatalog` 同步的是**权限目录**（只读的「权限查看」页），与菜单对账是两件事；操作步骤见 `be-auth`「新增权限保护模块的步骤」。

### 缓存域（{ProjectName}.Cache.Domain）

均继承框架 `RedisCacheManager`，作为 Singleton 经 `AddAdminCacheServices()` 注册（**例外：`OnlineCache` 不继承 `RedisCacheManager`、无 Read-Through 语义，构造时直接注入 `IDatabase`**）。参考实现中的缓存域（以模板实际为准，来源目录 `Tools/{ProjectName}.Cache/Domain/`）：

| 缓存域 | 参考文件（Tools/{ProjectName}.Cache/Domain/） | 主要职责 |
|--------|------|---------|
| `UserCache` | UserCache.cs | 用户信息、权限、角色缓存；`UserCacheInvalidation` 配套失效。 |
| `MenuCache` | MenuCache.cs | 菜单树缓存（用 `TreeBuilder.BuildForest`）。 |
| `RoleCache` | RoleCache.cs | 角色→权限（`GetRolePermissions`）。 |
| `TokenCache` | TokenCache.cs | Token 失效时间（实现 `IAccountTokenTimeCache`：`SetTokenInvalidationTime`/`ClearTokenInvalidationTime`/`TryGetAsync`）。注意：`GetUserRoleIds` 在 `UserCache` 上，不在 `TokenCache`。 |
| `ConfigCache` | ConfigCache.cs | 系统配置缓存（`GetConfigInt`/`GetConfigBool`/`RemoveConfig(key)`/`RemoveAllConfigs()`）。 |
| `DictCache` | DictCache.cs | 字典数据按 dict_type 缓存（含系统枚举和自定义字典）；key 与 TTL 见 [Admin 缓存域参考](../../be-cache/references/admin-cache-domains.md) |
| `DeptCache` | DeptCache.cs | 部门树/可见部门。 |
| `OnlineCache` | OnlineCache.cs | 在线状态（`BatchCheckOnlineStatus`）。**例外**：不继承 `RedisCacheManager`、无 Read-Through，直接注入 `IDatabase`；在线阈值 = 3× 心跳（默认 180s → 540s）。 |
| `ApiKeyCache` | ApiKeyCache.cs | API Key SHA256 哈希验证；key 与 TTL 见 [Admin 缓存域参考](../../be-cache/references/admin-cache-domains.md) |
| `AppItemCache` | AppItemCache.cs | 启用门户应用全集（`GetEnabledItems`），管理端写操作（门户应用 / 标签增改删启停）主动失效；key 与 TTL 见 [Admin 缓存域参考](../../be-cache/references/admin-cache-domains.md) |
| `AppUserTagCache` | AppUserTagCache.cs | 用户启用标签 code 集（`GetUserTagCodes`），`set-tags` 写后失效；key 与 TTL 见 [Admin 缓存域参考](../../be-cache/references/admin-cache-domains.md) |

### 业务层失效助手与模板扩展

| 类 | 命名空间 | 参考文件 | 用途 |
|----|---------|---------|------|
| `UserCacheInvalidation` | `{ProjectName}.Admin.APIService.Services` | `Admin/{ProjectName}.Admin.APIService/Services/UserCacheInvalidation.cs` | 静态 `InvalidateUserAuthAsync(UserCache, TokenCache, userId)`：清权限+角色缓存并设 Token 失效时间。**用户/角色变更后必须调用**。 |
| `AdminAccountValidator` | `{ProjectName}.Admin.APIService.Auth` | `.../Auth/AdminAccountValidator.cs` | `IAccountValidator` 实现：校验账密、查锁定（用 `SystemConfigKeys`）、产出 JWT claims。 |
| `CachePermissionProvider` | `{ProjectName}.Cache.Auth` | `Tools/{ProjectName}.Cache/Auth/CachePermissionProvider.cs` | `IPermissionProvider` 实现：经 `RoleCache` 解析角色权限。 |
| `CachedApiKeyValidator` | `{ProjectName}.Cache.Auth` | `Tools/{ProjectName}.Cache/Auth/CachedApiKeyValidator.cs` | `IApiKeyValidator` 实现：SHA256 哈希 → `ApiKeyCache` 查找 → 状态/过期检查。 |
| `SaveChangesWithUniqueGuardAsync` / `IsUniqueViolation`（`DbConcurrencyExtensions`） | `{ProjectName}.Admin.APIService.Services` | `Admin/{ProjectName}.Admin.APIService/Services/DbConcurrencyExtensions.cs` | **模板层扩展**（不在框架库 `ThirdNet.Vibe.WebAPI`）：`db.SaveChangesWithUniqueGuardAsync(HttpStatusCode, string)`——保存变更，唯一约束冲突（PostgreSQL SQLSTATE 23505）时转译为 `WebApiException`，兜底 `AnyAsync` 查重与落库之间的 TOCTOU 竞态，避免裸 `DbUpdateException` 冒泡成 500。Admin 模板自带；**Service 微服务模板不带**，需要时照此文件移植一份。详见 `be-data`「保存变更 / 唯一冲突兜底」。 |
| `ConfigureAuditFields()`（`AuditPropertyExtensions`） | `{ProjectName}.Admin.Database.EntityConfigurations` | `Admin/{ProjectName}.Admin.Database/EntityConfigurations/AuditPropertyExtensions.cs` | **模板层扩展**：一行配置 `IAuditableEntity` 的 5 个审计字段（仅 `created_time` 带 `HasDefaultValueSql("now()")`，`updated_time` 无默认值）。同样只有 Admin 模板带；Service 微服务需要时移植或手写。 |

### App 认证（Admin 模板自带，`/api/app/*` 小程序 / App 用户体系）

| 类 | 命名空间 | 参考文件 | 用途 |
|----|---------|---------|------|
| `AppAuthSchemes` | `{ProjectName}.Admin.APIService.Services.AppAuth` | `Admin/{ProjectName}.Admin.APIService/Services/AppAuth/AppAuthSchemes.cs` | 常量 `AppBasic`（应用认证 scheme）/ `AppUserPolicy`（App 用户授权策略名）；控制器与 Startup 一律引用常量，不写字面量。 |
| `AppBasicAuthHandler` | 同上 | `.../Services/AppAuth/AppBasicAuthHandler.cs` | App 应用认证：`Basic base64(appkey:Base64(HMAC-SM3(path+query)))` + 秒级 `timestamp` 容差窗口；密钥取框架应用表。 |
| `AppAuthOptions` | 同上 | `.../Services/AppAuth/AppAuthOptions.cs` | appsettings `AppAuth` 节：`Enabled`（模块总开关）、`access_ttl_minutes`（默认 120）、`refresh_ttl_days`（默认 7）。 |
| `IAppAuthMethodHandler` | 同上 | `.../Services/AppAuth/IAppAuthMethodHandler.cs` | 登录方法扩展点：一个 `Method` 一个实现（`WeChatOpenidHandler`、`PasswordHandler`）。 |
| `AppAuthGateAttribute` | `{ProjectName}.Admin.APIService.Filters` | `.../Filters/AppAuthGateAttribute.cs` | 模块关闭时所有 `/api/app/*` 返回 503 `app_auth_disabled`。与 `AppUserActiveAttribute` 都是自包含 Attribute 过滤器，无需 `ServiceFilter` 注册。 |
| `AppUserActiveAttribute` | 同上 | `.../Filters/AppUserActiveAttribute.cs` | App 业务端点进 Action 前记录用户活跃（`t_app_user.last_active_time`）。 |
| `UploadThrottle` | `{ProjectName}.Admin.APIService.Services` | `.../Services/UploadThrottle.cs` | 文件上传限流：按用户限制每分钟上传次数与每日上传流量（Scoped，Redis 计数）。 |

- Manager 端用户域守卫 `ManagerUserTypeGuardAttribute` 已从本表（Admin 模板 `Filters/`）下沉到框架库，见 [backend-framework.md](backend-framework.md)「过滤器」的「全局守卫」。
- 详见 `be-auth` 技能的「App 用户认证体系」「需改密令牌服务端强制」与 `be-api` 的「App 端（用户端）端点模板」。

### DI 扩展（{ProjectName}.Common 与 .Cache）

`AdminServiceCollectionExtensions`（`Extensions/AdminServiceCollectionExtensions.cs`）：`AddAdminCommonInfrastructure(config, assemblyName)`（框架 DB+JWT+Redis+限流+加密+MVC）、`AddAdminCacheServices()`（所有缓存域 Singleton）、`AddAdminCommonHelpPage(config)`、`AddAdminCommonControllers(...)`。`AdminApplicationBuilderExtensions`（`Extensions/AdminApplicationBuilderExtensions.cs`）：`UseAdminCommonMiddleware(IApplicationBuilder, ILoggerFactory, IApiVersionDescriptionProvider, HelpPageOptions)` —— 依次 `UseResponseCompression` → `UseThirdNetVersioningHelpPage` → `UseThirdNetMvc`（最内层即框架层 `UseThirdNetMvc()` 的管线顺序；不存在 `UseAdminCommonMvc()` 方法）。`AdminHostBuilder`（`Hosting/AdminHostBuilder.cs`，命名空间 `{ProjectName}.Common.Hosting`）：`BuildAdminWebHost<TStartup>(args) → IHost`（名字含"Admin"但为通用构建方法）。

## 命名约定与生成项目结构

### 命名约定

- 模板 `sourceName` 为 `"ThirdNetVibe"`，生成时按 `-n` 前缀替换为 `{ProjectName}`，所有类命名空间随之变为 `{ProjectName}.*`。
- 技能中描述「文件放在哪」时一律用**生成项目路径**（`Admin/{ProjectName}.Admin.APIService/...`、`Tools/{ProjectName}.Common/...`）。

### 生成项目结构（`dotnet new thirdnet-admin -n {ProjectName} -o {ProjectName}.Admin`）

```
{ProjectName}.Admin/
├── Admin/
│   ├── {ProjectName}.Admin.APIService/   # Controllers/Services/DTOs/Auth/Data/Jobs, Program.cs, Startup.cs, MigrateHelper.cs
│   └── {ProjectName}.Admin.Database/     # AdminDbContext + Models + EntityConfigurations + SeedData
└── Tools/
    ├── {ProjectName}.Common/       # Constants/Enums/Controllers/DTOs/Extensions/Hosting/Interfaces/OperLog/Validation
    └── {ProjectName}.Cache/        # Auth/Context/DbContext/Domain/Extensions/View
```

## `ThirdNet.Migrate` —— 模板升级工具（非数据库工具）

模板升级工具 `ThirdNet.Migrate`，CLI：

```
thirdnet-migrate check          # 检查模板是否有更新版本，报告清单状态
thirdnet-migrate diff           # 预览用户项目与最新模板的差异（按状态分组 + 推荐，不修改文件）
thirdnet-migrate export-merge   # 把冲突文件导出为 AI 合并工作目录（3-way：base/mine/theirs + meta）
thirdnet-migrate init-manifest  # 为项目生成/重建 .template-manifest.json（不改业务文件）
thirdnet-migrate init-config    # 按自动识别结果写出 .thirdnet-migrate.json 配置模板
```

升级由 **AI 主导**：工具只出对比素材，不回写项目文件（没有落盘套用类命令）。内部组件（`ThirdNet.Migrate` 的 `Program.cs`）：`ProjectScanner`、`TemplateExtractor`、`SourceNameReplacer`、`FileDiffer`、`ManifestWriter`、`MigrationPreparer`、`InstanceDiscoverer`、`MigrateConfigLoader`、`MultiInstanceRunner`，命令类 `CheckCommand` / `DiffCommand` / `InitManifestCommand` / `ExportMergeCommand` / `InitConfigCommand`，完成「扫描→下载→替换 sourceName→三方 diff→导出素材 / 写清单」。用于让已生成的项目跟进模板更新。

> 这里只给出命令速查。**完整的升级流程**——manifest 模式、6 态文件分类（框架文件 vs 业务文件）、冲突决策矩阵——见独立的 `tool-upgrade` 技能（模板升级的单一事实来源）。`flow-scaffold` 技能则覆盖「新建项目」场景。

## 内置模块对照

ThirdNet Admin 模板内置 26 个 Manager 控制器 + 6 个 App 控制器（以模板实际为准）。管理后台工程 `frontend/web/` 的 `src/api/modules/manager/` 与后端 `Controllers/Manager/` 基本一一对应（URL 走 `/api/manager/...`）；小程序工程 `frontend/minigram/` 的 `{entity}Api.ts` 契约模块对应后端 `Controllers/App/`（URL 走 `/api/app/...`）。下表用于新增业务模块时的命名参考。

### 管理端（`Controllers/Manager/` ↔ `frontend/web/src/`）

| 模块 | 后端 Controller | 前端 API 模块 |
|------|----------------|--------------|
| 认证 | `AuthManagerController`（浏览器登录 / 刷新走 `/api/manager/auth/public-login`、`public-refresh`；机对机客户端走 `login` / `refresh`（HMAC-SM3 Basic）。JWT 国密 SM2 + Basic + API-Key 三 scheme 由 `ThirdNet.Vibe.WebAPI` 框架内置，**非 IdentityServer**） | `api/modules/manager/auth.ts` |
| 用户管理 | `UserManagerController` | `api/modules/manager/user.ts` |
| 角色管理 | `RoleManagerController` | `api/modules/manager/role.ts` |
| 菜单管理 | `MenuManagerController` | `api/modules/manager/menu.ts` |
| 部门管理 | `DeptManagerController` | `api/modules/manager/dept.ts` |
| 字典管理 | `DictManagerController` | `api/modules/manager/dict.ts` |
| 配置管理 | `SysConfigManagerController` | `api/modules/manager/config.ts` |
| 权限管理 | `PermissionManagerController` | `api/modules/manager/permission.ts` |
| 操作日志 | `OperLogManagerController` | `api/modules/manager/oper-log.ts` |
| 缓存管理 | `CacheAdminManagerController` | `api/modules/manager/cache.ts` |
| API Key | `ApiKeyManagerController` | `api/modules/manager/api-key.ts` |
| API 应用 | `ApiApplicationManagerController` | `api/modules/manager/api-application.ts` |
| API 服务 | `ApiServiceManagerController` | `api/modules/manager/api-service.ts` |
| API 操作 | `ApiActionListManagerController` | `api/modules/manager/api-action.ts` |
| IP 黑名单 | `ApiBlacklistManagerController` | `api/modules/manager/api-blacklist.ts` |
| IP 白名单 | `ApiWhitelistManagerController` | `api/modules/manager/api-whitelist.ts` |
| API 角色 | `ApiRoleManagerController` | `api/modules/manager/api-role.ts` |
| 访问日志 | `ApiVisitLogManagerController` | `api/modules/manager/api-visitlog.ts` |
| 客户端应用 | `AppManagerController`（`/api/manager/app`） | `api/modules/manager/app.ts` |
| App 用户 | `AppUserManagerController`（`/api/manager/appuser`） | `api/modules/manager/appuser.ts` |
| 应用标签 | `AppTagManagerController`（`/api/manager/apptag`） | `api/modules/manager/apptag.ts` |
| 门户应用 | `AppItemManagerController`（`/api/manager/appitem`） | `api/modules/manager/appitem.ts` |
| 运营公告 / 文案 | `AppAnnouncementManagerController`（`/api/manager/appannouncement`） | `api/modules/manager/announcement.ts` |
| 数据分析 | `AppAnalyticsManagerController`（`/api/manager/appanalytics`） | `api/modules/manager/analytics.ts` |
| 埋点明细 | `AppTrackManagerController`（`/api/manager/apptrack`） | `api/modules/manager/track.ts` |
| 在线用户 | （无独立控制器，已并入 `UserManagerController`） | `api/modules/manager/online-user.ts` |
| 文件上传 / 下载 | `CommonManagerController`（`/api/manager/common`） | `api/modules/manager/file.ts` |

> **关于「在线用户」**：前端保留 `api/modules/manager/online-user.ts`，但其列表 / 强退功能在后端**没有独立控制器**——已合并进 `UserManagerController`（`/api/manager/user/heartbeat`、`/api/manager/user/kick`）+ `OnlineUserService` + `OnlineUserHeartbeatLogger` 后台任务；前端 `online-user.ts` 现仅保留心跳上报，列表 / 强退调用走 `user.ts`。新增业务模块时不要照搬一个「在线用户控制器」。

### App 端（`Controllers/App/` ↔ `frontend/minigram/src/`）

| App 控制器 | 路由 | 小程序契约模块 |
|-----------|------|---------------|
| `AppAuthController` | `/api/app/auth` | `api/modules/authApi.ts`（`authApi`：login / refresh / bindPhone / captcha / loginMethods） |
| `AppUserController` | `/api/app/user` | `api/modules/userApi.ts`（`userApi`：profile / logout / changePassword——三者均为需改密令牌白名单） |
| `AppHomeController` | `/api/app/home` | `api/modules/homeApi.ts` |
| `AppAnnouncementController` | `/api/app/announcement` | `api/modules/announcementApi.ts` |
| `AppConfigController` | `/api/app/config` | `api/modules/appConfigApi.ts` |
| `AppTrackController` | `/api/app/track` | 不走契约模块：`tracker/tracker.ts` 直发 `track/batch` |

App 端业务端点只有 POST + JSON body（列表、详情也是）；两端的认证、模块开关与用户域隔离见 `be-auth`「App 用户认证体系」，控制器写法见 `be-api`「App 端（用户端）端点模板」。

### 命名模式

新增业务模块时，参考上表的命名模式：

- 上述 Manager 控制器命名遵循 `{Entity}ManagerController` 模式（多数系统 / 业务实体**不带** `Sys` 前缀，仅 `SysConfigManagerController` 等个别带前缀——以生成代码实际类名为准），权限字符串遵循 `{module}:{entity}:{action}` 格式。
- 管理端新增模块的前端文件落在 `manager/` 子目录（契约与类型仍在 `api/interfaces/`、`api/types/`）；小程序新增模块用 `{entity}Api.ts` 命名（见 `fe-api`「前端按工程分端」）。
