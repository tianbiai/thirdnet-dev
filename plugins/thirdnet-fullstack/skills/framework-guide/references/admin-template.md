# Admin 模板：模板生成层、项目结构与内置模块

本篇讲 `dotnet new thirdnet-admin` 生成的 Admin 项目里**随项目带出**的部分：模板生成层的类（不在框架 NuGet 里）、命名约定与生成后的目录结构、内置模块对照（控制器 ↔ 前端模块）。框架库本身的类清单见 [backend-framework.md](backend-framework.md)；Program.cs 与 Startup.cs 的 DI 管道见 [startup-pipeline.md](startup-pipeline.md)。

> 路径约定：本篇列出的是**生成项目内**的相对路径（相对 Admin 解决方案根），用 `{ProjectName}` 占位（生成后替换为实际项目前缀）。代码中引用这些类时一律用**命名空间**。

## 模板生成层（非框架，随项目生成）

这些类**不在框架 NuGet 里**，而是 `dotnet new thirdnet-admin` 生成项目时带出，位于生成项目的 `Tools/{ProjectName}.Common`、`Tools/{ProjectName}.Cache`、`Admin/{ProjectName}.Admin.APIService`。命名空间以 `{ProjectName}` 前缀，**并非统一带 `.Admin.`**：主机 / 数据库层是 `{ProjectName}.Admin.APIService` / `{ProjectName}.Admin.Database`，公共工具层 `Tools/{ProjectName}.Common`、`Tools/{ProjectName}.Cache` 的命名空间是 `{ProjectName}.Common.*` / `{ProjectName}.Cache.*`（无 `.Admin.` 中缀），注意区分。

### 控制器基类与操作者上下文

| 类 | 命名空间 | 参考文件 | 用途 |
|----|---------|---------|------|
| `AdminControllerBase` | `{ProjectName}.Common.Controllers` | `Tools/{ProjectName}.Common/Controllers/AdminControllerBase.cs` | 抽象 `[ApiController]` + `[Authorize(Policy = ThirdNetPolicies.ManagerUser)]`（Admin 模板 0.0.81 起；Admin 模板 0.0.78 及更早，对应 WebAPI 0.0.39 及更早，是不带策略的 `[Authorize]`——默认策略收 API Key（ApiKey 身份跳过角色检查），API Key 与管理端应用签名能进管理端业务接口；小程序令牌过不了默认策略的应用角色检查，另由全局过滤器 `ManagerUserTypeGuardAttribute` 按控制器命名空间拒收（403 `invalid_user_type`；该过滤器与放行标记 `[AllowMiniAppUser]` 已随 WebAPI 0.0.41 删除））。`ManagerUser` 只接受管理端登录令牌（Bearer 方案，`user_type` 缺省或为 admin），小程序令牌、API Key、管理端应用签名在授权层被拒。属性 `CurrentUserId`/`CurrentUserName`/`CurrentDeptId`；`IActionFilter` 在 Action 前自动 `IOperatorContext.Initialize(CurrentUserId, User.GetUserType())`。 |
| `IOperatorContext` | `{ProjectName}.Common.Interfaces` | `.../Interfaces/IOperatorContext.cs` | `Initialize(long operatorId)` / `Initialize(long operatorId, string userType)`（缺省用户类型按 admin）。 |
| `OperatorContext` | `{ProjectName}.Cache.Context` | `Tools/{ProjectName}.Cache/Context/OperatorContext.cs` | Scoped，基于 `AsyncMemo`。`GetPermissions()`/`HasWildcardPermission()`/`GetUserInfo()`/`GetUserRoleIds()`/`GetVisibleDeptIds()`。 |
| `ClaimsPrincipalExtensions` | `{ProjectName}.Common.Extensions` | `.../Extensions/ClaimsPrincipalExtensions.cs` | `GetUserId()`/`GetUserName()`/`GetDeptId()`（从 JWT claim 取）。 |
| `DeptFilterHelper` | `{ProjectName}.Common.Extensions` | 以模板实际文件为准 | 部门数据范围过滤，`GetVisibleDeptIds()`（把可见 `dept_id` 注入 `Where`）。 |

> `Manager` 命名空间下不继承 `AdminControllerBase` 的控制器只有三个：`AuthManagerController` 与两个不读当前用户的范例控制器 `ProviderScopeDemoController`、`ApiKeyScopeDemoController`（见「内置模块对照」的「范例接口」）。`AuthManagerController`（Admin 模板 0.0.81 起）**类上不挂默认 `[Authorize]`**，逐端点标注：`login` / `refresh` 是「应用签名换令牌」的端点，标 `[Authorize(Policy = ThirdNetPolicies.ApplicationSignature)]`——只认 Basic 方案，登录令牌在这里不是凭据（带管理端令牌或小程序令牌调是 401；Admin 模板 0.0.78 及更早类上是不带参数的 `[Authorize]`，管理端令牌也能换到令牌）；`info` / `logout` / `reissue` 标 `ManagerUser`；四个公开端点（`captcha-status`、`captcha`、`public-login`、`public-refresh`）保持 `[AllowAnonymous]`。App 域的管理端控制器经 `AppManagerControllerBase` 继承本基类。

### 分页 / 常量

| 类 | 命名空间 | 用途 |
|----|---------|------|
| `PageQueryDto` | `{ProjectName}.Common.DTOs` | 基础分页入参：`page_index`(默认1)/`page_size`(默认20，上限1000)。 |
| `IdResult` | `{ProjectName}.Common.DTOs` | 新增/更新操作的返回类型，含 `id`。 |
| `UploadResult` | `{ProjectName}.Common.DTOs` | 文件上传响应，含 `file_name`（GUID 文件名 + 扩展名）、`storage_path`（相对存储路径如 `2026/06/xxx.jpg`，与存储引擎/域名解耦——**业务字段应持久化此值**，写入前经 `IFileUrlResolver.NormalizeStoragePathOrThrow` 归一化并校验归属）和 `url`（后端按当前存储配置拼接的**完整绝对地址**：Local 存储补请求 origin，FTP/CDN 用 BaseUrl——仅供即时展示，不要持久化，读时由 `IFileUrlResolver.Resolve` 从 `storage_path` 还原）。 |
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
> **键名不得以敏感后缀结尾**：`OperLogRedactor.IsSensitiveKey` 把键名去 `_` / `-` 转小写后按后缀匹配 `token` / `password` / `passwd` / `secret` / `privatekey` / `salt` / `credential` / `pepper` / `key`（`key` 有白名单 `configkey` / `rolekey` / `dictkey` / `appkey` / `haskey` / `hasadminkey` / `cachekey`；复数形式同样命中；Admin 模板 0.0.86 起 `contact_phone` / `user_mobile` / `id_card` 这类 PII 后缀键同样命中，`phone` / `configvalue` 本身是精确匹配的敏感键）。命中的键在系统配置页会被后端掩码成 `******`（`is_sensitive=true`，敏感行优先渲染为掩码串），布尔开关随之失效——所以同密码口径的两个键刻意命名为 `password_allow_reuse` / `app_password_allow_reuse`，而不是以 `password` 结尾。

### 操作日志（OperLog/）

| 类 | 命名空间 | 用途 |
|----|---------|------|
| `[OperLog]`（`OperLogAttribute`） | `{ProjectName}.Common.OperLog` | 标记 Action 记录操作日志：`Title`/`BusinessType`/`RecordResponse`（默认 `true`）/`RecordFailure`（默认 `false`）。 |
| `OperLogFilter` | 同上 | `IAsyncActionFilter`，拦截 `[OperLog]` 采集请求/响应。 |
| `IOperLogLogger` / `OperLogEntry` | 同上 | 日志接口 / 日志 POCO。 |
| `DatabaseOperLogLogger` | 同上 | `BackgroundRunner` + `IOperLogLogger`，每 30s 经 `IDbAsyncBulk` 批量写 `admin.t_sys_oper_log`。 |
| `OperLogRedactor` | 同上 | 请求 / 响应载荷脱敏：`Redact(json)`、`IsSensitiveKey`、`AddSensitiveKeys`（项目追加业务密钥键）、`Truncate`。口径：签发令牌 / 密钥或返回敏感信息的端点 `RecordResponse = false`，登录类端点 `RecordFailure = true`——见框架仓 `docs/oper-log-security.md`（在框架仓根目录，不随模板下发）与 be-api「权限 + 操作日志组合」。同一套 `IsSensitiveKey` 也用于系统配置页的敏感键掩码——后缀清单与配置键命名约束见上文「分页 / 常量」。 |

### 枚举字典（Enums/）

| 类 | 命名空间 | 用途 |
|----|---------|------|
| `[SystemDict]`（`SystemDictAttribute`） | `{ProjectName}.Common.Enums` | 标记枚举为系统字典：`DictTypeKey`/`DisplayName`，**仅 Admin** 启动时自动同步到 `t_sys_dict_type`/`t_sys_dict_data`（Service 的 `MigrateHelper` 不调用）。 |
| `[EnumMeta]`（`EnumMetaAttribute`） | 同上 | 标记枚举成员：`Label`（显示名）。属性上另有 `DbValue`，但当前基线的 `EnumHelper` / `SystemEnumDictSync` 不读取它，字典入库值固定为数值 `ToString()`——不要依赖它做字符串入库。 |
| `SystemEnumRegistry` | 同上 | 反射扫描带 `[SystemDict]` 的枚举——只扫 `typeof(SystemEnumRegistry).Assembly`，即 **Admin 自己的** `{ProjectName}.Common`；Service 的 Common 副本不在此列。 |
| `SystemEnumDictSync` | `{ProjectName}.Admin.APIService.Data` | `SyncAsync(AdminDbContext)`，幂等同步代码枚举到库（触发点只有 Admin 的 `MigrateHelper`）。 |

> 同步触发点：`Program.cs` 调 `host.InitializeDatabasesAsync()`（即 `MigrateHelper.InitializeDatabasesAsync(this IHost)` 扩展，`Admin/{ProjectName}.Admin.APIService/MigrateHelper.cs`）。顺序是：先迁移框架库 `ThirdNetDbContext`（含框架种子数据）→ 部门同级同名预检 `DeptNameUniquenessGuard.ValidateAsync`（存量数据在同一父级下有同名部门就列出冲突行并抛 `InvalidOperationException` 拒绝启动——唯一索引在这种数据上创建必然失败，先改名再升级）→ 迁移 `AdminDbContext`，迁移后依次执行：`MenuSync.SyncAsync`（菜单对账，见下节；有变更则 `MenuCache.RemoveMenuTree()`）→ `ConfigSync.SyncAsync(db)`（默认配置：缺则补、不覆盖、不删）→ `SeedData.EnsureAdminSeedData`（首次种子）→ `SystemEnumDictSync.SyncAsync(db)`（本节）→ `AppWeChatAppIdBackfill.RunAsync`（微信 AppID 明文列回填：解密失败或撞唯一索引只记日志，不阻断启动）。

### 菜单对账（Data/）——菜单是代码定义，启动自动入库

菜单**不是手插的数据**：Admin 与每个微服务各自在代码里持有菜单定义，每次启动幂等对账进 `admin.t_sys_menu`。新增模块的目录 / 页面 / 按钮要写进定义列表——直接往表里 INSERT 的行换库即丢，对账也不认。

| 类 | 命名空间 | 参考文件 | 用途 |
|----|---------|---------|------|
| `MenuDef` | `{ProjectName}.Common.Data` | `Tools/{ProjectName}.Common/Data/MenuDef.cs` | 菜单定义记录，位置参数依次为 `Key / ParentKey / MenuName / MenuType / Permission / PermissionPrefix / Path / Component / Icon / OrderNum / Visible / Status / IsExternal / Remark`。`Key` 是**合成键**（与 `MenuSyncHelper.DeriveKey` 对库内既有行的推导一致）：通配 → `*`；按钮 → 权限串；目录 → `dir:` + `permission_prefix`；页面 → `page:` + `permission_prefix`；`ParentKey` 填父级的合成键（顶级为 `null`）。 |
| `MenuSyncHelper` | 同上 | `Tools/{ProjectName}.Common/Data/MenuSyncHelper.cs` | 唯一的 upsert 实现：`UpsertAsync(DbConnection, table, IReadOnlyList<MenuDef>)` → `MenuSyncResult`。策略：**缺则插、结构字段变则更、`menu_name` 永不覆盖（保住客户在菜单管理里的改名）、`permission` 永不覆盖（Admin 模板 0.0.81 起：目录 / 页面的权限标识归管理员，界面上改过就保留；按钮以标识为合成键，匹配到的行标识本来就相同；首次插入仍写定义里的标识）、从不硬删**；raw SQL，微服务不引用 `AdminDbContext`，Admin 与各微服务的菜单同表共存。 |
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
- **路由别落在接口前缀下**：`Page(...)` 的最终路由 = 目录 `path` + 页面 `path`（目录 `path` 为空时前端取页面组件路径的首段），首段不要用 `api` / `uploads` / `health`，否则整页加载 404。内置的 `dir:api`（「API 管理」）路由前缀是 `open`（Admin 模板 0.0.88 起）、`permission_prefix` 仍是 `api`——既有目录的 `permission_prefix` 不要改（参与对账合成键）。规则全文与代理键写法见 [web-template.md](web-template.md)「本地启动」。
- **目录的 `permission_prefix` 不只是 Key 的一部分**：角色管理里把整个目录勾满时，后端（`SysRoleService`）会把这条关联压缩成一条 `{目录前缀}:*` 的通配权限（如 `sys:*`），前缀对不上的后代按钮另由兜底逻辑逐条补记。所以页面的权限前缀首段要跟所在目录的前缀一致（`dir:sys` 下用 `sys:notice`，新目录 `dir:biz` 下用 `biz:notice`），整目录授权才干净。存量有例外——「系统运维」`dir:maint` 下的页面用的是 `sys:*`，靠兜底逻辑覆盖，新模块不要照这个例外写。
- **权限标识的三条规则**（Admin 模板 0.0.81 起，`SysMenuService.Update`）：① **内置按钮的标识不允许修改**——当前标识在 `MenuSync.BuiltInButtonPermissions` 里（定义里非通配、非空标识的按钮，清单以生成项目的 `MenuSync.cs` 实际内容为准）而新标识不同时 400「内置按钮的权限标识与接口授权绑定，不允许修改」，客户自建按钮不受影响（改掉内置按钮的标识，下次启动对账会按代码定义补插一条原标识的新按钮，改过的那条没有任何角色关联）；② **目录 / 页面的标识由管理员维护**，启动同步不再改回代码里的值（即上面 `MenuSyncHelper` 的「`permission` 永不覆盖」）；③ **改了菜单的标识，角色里的权限码快照跟着改**——库中该菜单「快照等于旧标识」的角色菜单记录（`t_sys_role_menu.permission_string`）在同一次保存里改成新标识：授权与 `auth/info` 的 `permissions` 读的是这份快照，不回写的话已分配该菜单的角色重新登录拿到的还是旧码；通配快照（`*`、`sys:*`）表达的是一组权限，不回写。
- `PermissionCatalog` 同步的是**权限目录**（只读的「权限查看」页），与菜单对账是两件事；操作步骤见 `be-auth`「新增权限保护模块的步骤」。

### 缓存域（{ProjectName}.Cache.Domain）

均继承框架 `RedisCacheManager`，作为 Singleton 经 `AddAdminCacheServices()` 注册（**例外：`OnlineCache` 不继承 `RedisCacheManager`、无 Read-Through 语义，构造时直接注入 `IDatabase`**）。参考实现中的缓存域（以模板实际为准，来源目录 `Tools/{ProjectName}.Cache/Domain/`）：

| 缓存域 | 参考文件（Tools/{ProjectName}.Cache/Domain/） | 主要职责 |
|--------|------|---------|
| `UserCache` | UserCache.cs | 用户信息、权限、角色缓存；`UserCacheInvalidation` 配套失效。 |
| `MenuCache` | MenuCache.cs | 菜单树缓存（用 `TreeBuilder.BuildForest`）。 |
| `RoleCache` | RoleCache.cs | 角色→权限（`GetRolePermissions`）。 |
| `TokenCache` | TokenCache.cs | Token 失效时间（纯 Redis，无 DB 回退；实现 `IAccountTokenTimeCache`）。键 `token.time.{userType}.{userId}`，TTL 7 天；会话级键再加 `.s.{sid}`。写入：`SetTokenInvalidationTime`（用户级，改密 / 踢人 / 禁用）、`SetSessionInvalidationTime`（会话级，登出 / 刷新轮换）；读取：`TryGetAsync`、`TryGetSessionAsync`；清除：`ClearTokenInvalidationTime`（登录 / 重签 / 刷新令牌的路径不得调用）。注意：`GetUserRoleIds` 在 `UserCache` 上，不在 `TokenCache`。 |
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
| `BuiltInAdminGuard` | `{ProjectName}.Admin.APIService.Services` | `Admin/{ProjectName}.Admin.APIService/Services/BuiltInAdminGuard.cs` | 内置超管的护栏集合（`internal static`）：`ValidateWritableAsync`（非通配符操作者不得改动内置 admin 账号，403「无权操作超级管理员账户」）、`ValidateRoleWritableAsync`（不得改动内置超管角色）、`ValidatePrivilegeLevelAsync(OperatorContext, targetPermissions)`——权限层级护栏，目标用户拥有操作者不具备的权限时 403「不能操作权限高于自己的用户」（通配符操作者跳过）。修改 / 删除 / 重置密码 / 解锁 / 分配角色（`SysUserService`）与强制下线（`OnlineUserService.KickUser`，Admin 模板 0.0.81 起补上）六条写路径共用；新增涉及账号状态的写操作同样要调。 |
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

- Manager 端的终端隔离由 `AdminControllerBase` 上的 `ManagerUser` 策略表达（见上文「控制器基类与操作者上下文」）；框架的全局守卫只剩需改密令牌一项，见 [backend-framework.md](backend-framework.md)「过滤器」的「全局守卫」。
- 详见 `be-auth` 技能的「App 用户认证体系」「需改密令牌服务端强制」与 `be-api` 的「App 端（用户端）端点模板」。

### DI 扩展（{ProjectName}.Common 与 .Cache）

`AdminServiceCollectionExtensions`（`Extensions/AdminServiceCollectionExtensions.cs`）：`AddAdminCommonInfrastructure(config, assemblyName)`（框架 DB+JWT+Redis+限流+加密+MVC）、`AddAdminCommonHelpPage(config)`、`AddAdminCommonControllers(...)`。缓存域的注册在 Cache 工程：`CacheServiceExtensions`（`Tools/{ProjectName}.Cache/Extensions/CacheServiceExtensions.cs`）的 `AddAdminCacheServices()`（所有缓存域 Singleton）。`AdminApplicationBuilderExtensions`（`Extensions/AdminApplicationBuilderExtensions.cs`）：`UseAdminCommonMiddleware(IApplicationBuilder, ILoggerFactory, IApiVersionDescriptionProvider, HelpPageOptions)` —— 依次 `UseResponseCompression` → `UseThirdNetMvc`（框架层 `UseThirdNetMvc()` 的管线顺序）→ `UseThirdNetVersioningHelpPage`（Admin 模板 0.0.85 起帮助页排在 `UseThirdNetMvc` 之后、经整条安全管道；不存在 `UseAdminCommonMvc()` 方法）。`AdminHostBuilder`（`Hosting/AdminHostBuilder.cs`，命名空间 `{ProjectName}.Common.Hosting`）：`BuildAdminWebHost<TStartup>(args) → IHost`（名字含"Admin"但为通用构建方法）。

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
    ├── {ProjectName}.Common/       # Auth/Constants/Data/Enums/Controllers/DTOs/Extensions/Hosting/Interfaces/OperLog/Storage/Validation
    └── {ProjectName}.Cache/        # Auth/Context/DbContext/Domain/Extensions/View
```

## Admin 主工程 `appsettings.json` 配置节

`Admin/{ProjectName}.Admin.APIService/appsettings.json`（入库；敏感值是说明性占位串）的顶层键以下表为准（对照模板源码核过；模板包直接打包参考实现的这份文件，只把 `appsettings.Development.json` 换成随包的占位版）：

| 配置键 | 子项 | 说明 |
|---|---|---|
| `DefaultConnectionString` | — | 框架库连接串：应用信息与应用授权、框架应用角色、IP 黑白名单、访问日志及其历史、权限目录、scope 目录、功能表、后台任务日志（public schema；表清单见 `tool-mcp`；模板文件里「系统配置、操作日志」的注释与代码不符——系统配置与操作日志都在管理库） |
| `ConnectionString` | — | 管理库连接串：用户、角色、菜单、部门、字典、配置等业务数据（admin schema） |
| `Urls` | — | 服务监听地址，模板值 `http://*:5000` |
| `KnownProxies` / `KnownIPNetworks` | — | 反向代理 / 网关 / 网闸的可信代理 IP 与网段（`AddThirdNetForwardedHeaders` 读取）；两个列表都为空时框架只信任本机回环地址，网关与应用不同机就拿不到真实客户端 IP |
| `RedisExtension` | `Connection` / `KeyPrefix` / `DefaultDatabase` | Redis 连接、缓存键前缀（模板值 `admin.api`）、库编号 |
| `JwtOptions` | `public_key` / `private_key` / `type` | JWT 国密 SM2 密钥对；模板固定按国密注册签名器（`AddThirdNetJwt(config, CryptoStandard.NationalStandard)`，`JwtHelper.cs` 按传入标准选 `SM2Signer` / `RSASigner`），`type` 配置没有读取点、不参与算法选择 |
| `HelpPage` | `CompanyName` / `ConfigFiles` / `Description` / `Title` / `Url` / `Versions` | Swagger 帮助页：UI 在 `/help/index.html`，分组文档在 `/help/{分组名}/swagger.json`。分组名有两个来源——API 版本组（业务 Controller 不标 `[ApiVersion]`，落在默认版本组，如 `1.0`；这是业务接口文档）与 `Versions` 配的键（「分组名 → 显示名」，模板值 `admin`，指向框架自己的运维接口 `HelpController`，不是业务文档）；`/swagger/*` 全部 404。访问要直连后端（见 `flow-backend`「Swagger 自查」） |
| `RateLimiting` | `Enabled` / `Times` | 全局限流开关与每个客户端每分钟的请求上限（模板值 `false` / 5000）；`/health*` 探活路径豁免 |
| `DisplayTimeZone` / `DisplayTimeZoneStrict` | — | 页面时间口径的时区（模板值 `Asia/Shanghai`）。进程时区与它不一致时默认拒绝启动（`Program.cs` 的 `DisplayTimeZoneValidator`），`DisplayTimeZoneStrict=false` 降级为告警 |
| `Cors` | `AllowedOrigins` | 允许跨域的前端来源数组，支持 `*` 通配符（`*.example.com`）。**空数组不放行任何来源**；没有 `Cors` 节时 `AddThirdNetCors` 不注册任何策略——模板文件里「为空则允许所有来源」的注释与代码相反，以代码为准 |
| `VisitLog` | `CleanupStrategy` / `CleanupEnabled` / `CleanupRetentionDays` | 访问日志自动清理：`Archive`（归档后删除）或 `Delete`、是否启用、保留天数（模板值 30） |
| `IpBlackList` | `Enabled` | IP 黑名单拦截开关（Admin 模板 0.0.81 起，模板值 `true`，与框架默认一致）：WebAPI 0.0.41 起 `UseThirdNetMvc` 自动挂 `BlackIpMiddleware`（Admin 与微服务都生效，排在限流之前），来源 IP 命中未过期的精确地址或 CIDR 网段时回 403、不写响应体。置 `false` 只保留黑名单的管理功能、不拦截请求（`api/manager/api-blacklist`）；`/health*` **不**豁免——限流豁免探活路径，黑名单不豁免。从 Admin 模板 0.0.78 及更早升上来时，库里已有的未过期封禁记录升级后立即被拦，上线前先核对黑名单表 |
| `AdminSecret` | — | 系统级管理密钥（`X-Admin-Secret`）；未配置时管理密钥接口拒绝所有请求 |
| `PublicAuth` | `DefaultClientId` | `public-login` 请求未传 `client_id` 时用的默认应用标识（模板值 `swkj_web`）；置空则登录请求必须显式传 |
| `AppAuth` | `Enabled` / `access_ttl_minutes` / `refresh_ttl_days` | App 用户认证模块总开关（关闭时所有 `/api/app/*` 返回 503 `app_auth_disabled`）与两种令牌有效期（模板值 120 分钟 / 7 天） |
| `CryptoOptions` | `sm4_key` / `sm3_pepper` | SM4 数据加密密钥（手机号密文与渠道凭据共用）与 SM3 查重哈希 pepper；占位串未替换时启动守卫拒绝启动 |
| `Storage` | `Provider` / `Local` / `Ftp` | 文件存储引擎（`AddThirdNetStorage`，实现在 `Tools/{ProjectName}.Common`）：`local`（`RootPath` 留空为项目内 `ContentRoot/uploads`，`BaseUrl` 留空为同源 `/uploads/...`；模板 `appsettings.json` 的 `RootPath`：Admin 模板 0.0.84 起为空串（生成即回退项目内 `uploads/`）；0.0.83 及更早的模板值是模板作者机器上的本地路径，没有对应盘符的机器上以默认开发配置启动即崩——`Startup.Configure` 创建上传目录时抛 `DirectoryNotFoundException`，旧项目升级到 0.0.84 时这一项会被换成空串，生成项目后可把它清空或改成实际路径）或 `ftp`（`Host` / `Port` / `User` / `Password` / `BasePath` / `BaseUrl`，模板里整段注释掉） |

- **代码还读、模板文件里没写的键**：`AppAuth:WeChatApiBase`（微信网关基址，缺省 `https://api.weixin.qq.com`；Production 环境配了非默认值时启动即失败，非生产环境可指向 E2E 的微信接口桩）；`ThirdNetGuard` 节（可选，只剩 `EnablePasswordChangeGuard` / `PasswordChangeRequiredErrorCode` / `PasswordChangeRequiredMessage` 三项，未配置的取默认值，见 [backend-framework.md](backend-framework.md)「过滤器」）。
- 随包的 `appsettings.Development.json` 指向解决方案根 `docker-compose.yml` 的本地库与 Redis；占位串怎么替换、开发配置怎么改的约定见 `flow-scaffold`「配置口径」与 `flow-backend`「配置文件约定」，这里不重复。

## `ThirdNet.Migrate` —— 模板升级工具（非数据库工具）

模板升级工具 `ThirdNet.Migrate`，CLI：

```
thirdnet-migrate check          # 检查模板是否有更新版本，报告清单状态
thirdnet-migrate diff           # 预览用户项目与最新模板的差异（按状态分组 + 推荐，不修改文件）
thirdnet-migrate export-merge   # 把冲突文件导出为 AI 合并工作目录（3-way：base/mine/theirs + meta）
thirdnet-migrate init-manifest  # 为项目生成/重建 .template-manifest.json（不改业务文件）
thirdnet-migrate init-config    # 按自动识别结果写出 .thirdnet-migrate.json 配置模板
thirdnet-migrate --version      # 查看升级工具自身版本（唯一参数）
```

升级由 **AI 主导**：工具只出对比素材，不回写项目文件（没有落盘套用类命令）。内部组件（`ThirdNet.Migrate` 的 `Program.cs`）：`ProjectScanner`、`TemplateExtractor`、`SourceNameReplacer`、`FileDiffer`、`ManifestWriter`、`MigrationPreparer`、`InstanceDiscoverer`、`MigrateConfigLoader`、`MultiInstanceRunner`，命令类 `CheckCommand` / `DiffCommand` / `InitManifestCommand` / `ExportMergeCommand` / `InitConfigCommand`，完成「扫描→下载→替换 sourceName→三方 diff→导出素材 / 写清单」。用于让已生成的项目跟进模板更新。

> 这里只给出命令速查。**完整的升级流程**——manifest 模式、6 态文件分类（框架文件 vs 业务文件）、冲突决策矩阵——见独立的 `tool-upgrade` 技能（模板升级的单一事实来源）。`flow-scaffold` 技能则覆盖「新建项目」场景。

## 内置模块对照

ThirdNet Admin 模板 0.0.81 起带范例控制器（0.0.78 及更早没有）；内置的 Manager / App 控制器清单见下面两张表，以生成项目的实际代码为准。管理后台工程 `frontend/web/` 的 `src/api/modules/manager/` 与后端 `Controllers/Manager/` 基本一一对应（URL 走 `/api/manager/...`）；小程序工程 `frontend/minigram/` 的 `{entity}Api.ts` 契约模块对应后端 `Controllers/App/`（URL 走 `/api/app/...`）。下表用于新增业务模块时的命名参考；范例接口单列在后。

### 管理端（`Controllers/Manager/` ↔ `frontend/web/src/`）

| 模块 | 后端 Controller | 前端 API 模块 |
|------|----------------|--------------|
| 认证 | `AuthManagerController`（不继承 `AdminControllerBase`：浏览器登录 / 刷新走 `/api/manager/auth/public-login`、`public-refresh`；机对机客户端走 `login` / `refresh`（HMAC-SM3 Basic，只认应用签名的 `ApplicationSignature` 策略，逐端点的标注见上文「控制器基类与操作者上下文」）。Basic 应用签名 / Bearer 登录令牌 / ApiKey 三个认证 scheme 由 `ThirdNet.Vibe.WebAPI` 框架内置，**非 IdentityServer**） | `api/modules/manager/auth.ts` |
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
| `AppTrackController` | `/api/app/track` | 不走契约模块：`tracker/tracker.ts` 直发 `track/batch`；上报前按令牌 `app_id` 复查应用，应用不存在或已停用 → 401 `app_disabled`（与绑手机号同口径，Admin 模板 0.0.81 起） |
| `AppScopeDemoController` | `/api/app/scope-demo` | 不走契约模块：范例接口（Admin 模板 0.0.81 起，见下文「范例接口」） |

App 端业务端点只有 POST + JSON body（列表、详情也是）；两端的认证、模块开关与用户域隔离见 `be-auth`「App 用户认证体系」，控制器写法见 `be-api`「App 端（用户端）端点模板」。

### 范例接口（Admin 模板 0.0.81 起）

随模板下发的 `POST …/echo` 接口（清单见下表），动作都声明 `demo:echo`，分别演示 `[ProviderAuthorize]` 的不同组合，是框架仓 E2E 的被测对象——升级模板时不要删。0.0.78 及更早的模板没有它们。项目没有自己的 `[ProviderAuthorize]` 声明时，scope 目录表（`t_scope_catalog`）里只有下表这几个接口声明的 `demo:echo`：API Key / 应用管理里手填的其它 scope 都算「未声明」（保存前确认一次，保存了也不放开任何接口），这是设计如此，详见 `be-auth`「范围授权」。

| 控制器 | 继承 | 动作上的标注 | 哪类凭据能调通 |
|---|---|---|---|
| `ProviderScopeDemoController`（`Controllers/Manager/`，`api/manager/provider-scope-demo/echo`） | `ControllerBase` | 只标 `[ProviderAuthorize("demo:echo")]` | 带 `demo:echo` 的令牌（Bearer）或 API Key |
| `ManagerScopeDemoController`（`Controllers/Manager/`，`api/manager/manager-scope-demo/echo`） | `AdminControllerBase`（`ManagerUser` 策略） | `[ProviderAuthorize("demo:echo")]` | 带 `demo:echo` 的管理端登录令牌 |
| `AppScopeDemoController`（`Controllers/App/`，`api/app/scope-demo/echo`） | `ControllerBase`，类上标 `[AppAuthGate]` | `[Authorize(Policy = AppUser)]` + `[ProviderAuthorize("demo:echo")]` | 带 `demo:echo` 的小程序令牌 |
| `ApiKeyScopeDemoController`（`Controllers/Manager/`，`api/manager/api-key-scope-demo/echo`） | `ControllerBase` | `[Authorize(Policy = ApiKey)]` + `[ProviderAuthorize("demo:echo")]` | 带 `demo:echo` 的 API Key |

四种组合各自的放行条件与 401 / 403 口径见 `be-auth`「范围授权」。

### 命名模式

新增业务模块时，参考上表的命名模式：

- 上述 Manager 控制器命名遵循 `{Entity}ManagerController` 模式（多数系统 / 业务实体**不带** `Sys` 前缀，仅 `SysConfigManagerController` 等个别带前缀——以生成代码实际类名为准），权限字符串遵循 `{module}:{entity}:{action}` 格式。
- 管理端新增模块的前端文件落在 `manager/` 子目录（契约与类型仍在 `api/interfaces/`、`api/types/`）；小程序新增模块用 `{entity}Api.ts` 命名（见 `fe-api`「前端按工程分端」）。
